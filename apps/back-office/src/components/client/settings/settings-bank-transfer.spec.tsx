import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ReauthRequiredError } from "@/lib/admins/reauth-required-error";
import type { AdminProfile } from "@/lib/session/admin-profile";
import type { SessionApi } from "@/lib/session/session-api";
import { RefusedError } from "@/lib/sign-in/refused-error";
import type { BankTransferDetails } from "@/lib/settings/bank-transfer-details";
import type { PlatformSetting } from "@/lib/settings/platform-setting";
import type { SettingsApi } from "@/lib/settings/settings-api";
import { SettingsScreen } from "./settings-screen";

// RNX-471 AC1: the Enterprise bank-transfer form on the settings screen, against a fake of SettingsApi that keeps what was
// saved; the API's schema, permissions, re-authentication and audit are tested in apps/api.

const NAME = "enterpriseBankTransfer";
const LABEL = "Enterprise bank-transfer details (RNX-471)";
const DETAILS: BankTransferDetails = { bankName: "Bank Example", accountNumber: "0000-1111", accountHolder: "PT Example", paymentInstructions: "Transfer, then email the receipt.", invoiceContactLine: "billing@example.test" };

const profile = (permissions: string[]): AdminProfile => ({ id: "a", email: "a@example.com", name: "a", role: "r", permissions, scope: "full", mustChangePassword: false, mfaEnrolled: true, idleExpiresAt: "2026-10-14T08:30:00.000Z", absoluteExpiresAt: "2026-10-14T20:00:00.000Z" });
const sessionOf = (permissions: string[]): SessionApi => ({ me: async () => profile(permissions), changePassword: async () => undefined, signOut: async () => undefined });
/** A fake API holding the one setting; `saveSetting` replaces it, as the API does. */
const apiHolding = (initial: BankTransferDetails | null, saveSetting: SettingsApi["saveSetting"] = jest.fn(async () => undefined)) => {
  let stored: PlatformSetting["value"] = initial;
  const api: SettingsApi = {
    listSettings: async () => [{ name: "seatCeiling", value: 100 }, { name: NAME, value: stored }],
    saveSetting: async (name, value, reason) => {
      await saveSetting(name, value, reason);
      stored = value as BankTransferDetails;
    },
  };
  return api;
};
const fill = (details: BankTransferDetails, reason: string) => {
  fireEvent.change(screen.getByLabelText("Bank name"), { target: { value: details.bankName } });
  fireEvent.change(screen.getByLabelText("Account number"), { target: { value: details.accountNumber } });
  fireEvent.change(screen.getByLabelText("Account holder"), { target: { value: details.accountHolder } });
  fireEvent.change(screen.getByLabelText("Payment instructions"), { target: { value: details.paymentInstructions } });
  fireEvent.change(screen.getByLabelText("Invoice contact line"), { target: { value: details.invoiceContactLine } });
  fireEvent.change(screen.getByLabelText("Reason (required, audited)"), { target: { value: reason } });
};

describe("SettingsScreen: the Enterprise bank-transfer details (RNX-471)", () => {
  it("settings:write: saves the five trimmed fields with the reason and the screen then shows the new values", async () => {
    const save = jest.fn(async () => undefined);
    render(<SettingsScreen api={apiHolding(null, save)} sessionApi={sessionOf(["settings:read", "settings:write"])} reauth={async () => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: `Edit ${LABEL}` }));

    fill({ ...DETAILS, bankName: "  Bank Example  " }, "  first details  ");
    fireEvent.click(screen.getByRole("button", { name: "Save setting" }));

    await waitFor(() => expect(save).toHaveBeenCalledWith(NAME, DETAILS, "first details"));
    const row = (await screen.findByText(LABEL)).closest("tr") as HTMLElement;
    await waitFor(() => expect(within(row).getByText(/Bank name: Bank Example/)).toBeTruthy());
    expect(within(row).getByText(/Account number: 0000-1111/).textContent).toContain("Invoice contact line: billing@example.test");
    expect(screen.queryByRole("form", { name: `Edit ${LABEL}` })).toBeNull();
  });

  it("starts the form with the stored values and says not set while there are none", async () => {
    render(<SettingsScreen api={apiHolding(DETAILS)} sessionApi={sessionOf(["settings:read", "settings:write"])} reauth={async () => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: `Edit ${LABEL}` }));

    expect((screen.getByLabelText("Account holder") as HTMLInputElement).value).toBe("PT Example");
    expect((screen.getByLabelText("Payment instructions") as HTMLTextAreaElement).value).toBe(DETAILS.paymentInstructions);
  });

  it("shows not set without values, and the five fields as text with only settings:read, with no Edit button", async () => {
    const { unmount } = render(<SettingsScreen api={apiHolding(null)} sessionApi={sessionOf(["settings:read"])} />);
    expect(within((await screen.findByText(LABEL)).closest("tr") as HTMLElement).getByText("not set")).toBeTruthy();
    unmount();

    render(<SettingsScreen api={apiHolding(DETAILS)} sessionApi={sessionOf(["settings:read"])} />);

    expect(within((await screen.findByText(LABEL)).closest("tr") as HTMLElement).getByText(/Payment instructions: Transfer, then email the receipt\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Edit/ })).toBeNull();
  });

  it("asks to confirm it is you when the API requires re-authentication, then saves once", async () => {
    let isReauthed = false;
    const save = jest.fn(async () => {
      if (!isReauthed) throw new ReauthRequiredError("Re-authentication required", 403);
    });
    render(<SettingsScreen api={apiHolding(null, save)} sessionApi={sessionOf(["settings:read", "settings:write"])} reauth={async () => { isReauthed = true; }} />);
    fireEvent.click(await screen.findByRole("button", { name: `Edit ${LABEL}` }));
    fill(DETAILS, "first details");
    fireEvent.click(screen.getByRole("button", { name: "Save setting" }));

    const prompt = await screen.findByRole("dialog", { name: "Confirm it is you" });
    fireEvent.change(within(prompt).getByLabelText("Password"), { target: { value: "pw" } });
    fireEvent.change(within(prompt).getByLabelText("Authenticator code"), { target: { value: "123456" } });
    fireEvent.click(within(prompt).getByRole("button", { name: "Confirm" }));

    await waitFor(() => expect(within((screen.getByText(LABEL)).closest("tr") as HTMLElement).getByText(/Bank name: Bank Example/)).toBeTruthy());
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("shows the API's refusal and keeps the form open and the stored values unchanged", async () => {
    const save = jest.fn(async () => { throw new RefusedError("accountNumber: Too big: expected string to have <=34 characters", 400); });
    render(<SettingsScreen api={apiHolding(null, save)} sessionApi={sessionOf(["settings:read", "settings:write"])} reauth={async () => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: `Edit ${LABEL}` }));
    fill(DETAILS, "first details");

    fireEvent.click(screen.getByRole("button", { name: "Save setting" }));

    expect(await screen.findByText(/expected string to have <=34 characters/)).toBeTruthy();
    expect(screen.getByRole("form", { name: `Edit ${LABEL}` })).toBeTruthy();
    expect(within(screen.getByText(LABEL).closest("tr") as HTMLElement).getByText("not set")).toBeTruthy();
  });

  it("says in plain words under the field that markup or a link is refused, and sends nothing", async () => {
    const save = jest.fn(async () => undefined);
    render(<SettingsScreen api={apiHolding(null, save)} sessionApi={sessionOf(["settings:read", "settings:write"])} reauth={async () => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: `Edit ${LABEL}` }));
    fill({ ...DETAILS, paymentInstructions: "Pay <b>now</b> at https://pay.example" }, "first details");

    fireEvent.click(screen.getByRole("button", { name: "Save setting" }));

    const actualField = await screen.findByLabelText("Payment instructions");
    expect(actualField.getAttribute("aria-invalid")).toBe("true");
    expect(document.getElementById(actualField.getAttribute("aria-describedby") ?? "")?.textContent).toBe("Use plain text only: no <, > or links.");
    expect(screen.getByLabelText("Bank name").getAttribute("aria-invalid")).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it("D610: plain text with newlines shows no such message and is sent", async () => {
    const save = jest.fn(async () => undefined);
    render(<SettingsScreen api={apiHolding(null, save)} sessionApi={sessionOf(["settings:read", "settings:write"])} reauth={async () => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: `Edit ${LABEL}` }));
    fill({ ...DETAILS, paymentInstructions: "Transfer the amount.\nWrite the invoice number." }, "first details");

    fireEvent.click(screen.getByRole("button", { name: "Save setting" }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(screen.queryByText("Use plain text only: no <, > or links.")).toBeNull();
  });

  it("limits the fields to the API's lengths in the form", async () => {
    render(<SettingsScreen api={apiHolding(null)} sessionApi={sessionOf(["settings:read", "settings:write"])} reauth={async () => undefined} />);
    fireEvent.click(await screen.findByRole("button", { name: `Edit ${LABEL}` }));

    expect(["Bank name", "Account number", "Account holder", "Payment instructions", "Invoice contact line"].map((label) => screen.getByLabelText(label).getAttribute("maxlength"))).toEqual(["100", "34", "100", "1000", "200"]);
  });
});
