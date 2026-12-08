import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createAdminsApi } from "@/lib/admins/admins-api";
import type { PriceDiff } from "@/lib/providers/price-diff";
import { PRICE_DIFF_CHANGED_MESSAGE } from "@/lib/providers/price-diff-changed-message";
import type { Provider } from "@/lib/providers/provider";
import { createProvidersApi } from "@/lib/providers/providers-api";
import type { AdminProfile } from "@/lib/session/admin-profile";
import type { SessionApi } from "@/lib/session/session-api";
import { createRecordingClient } from "@/test/create-recording-client";
import { pickOption } from "@/test/pick-option";
import { ModelsAndProvidersScreen } from "./models-and-providers-screen";

// RNX-433: /models-and-providers through the real providers and admins API modules over a recording request double, so
// each user action is asserted as the exact method, path and JSON body it sends. The API's own rules (permissions,
// re-authentication, the 409 on a changed diff) are tested in apps/api; here its answers are scripted. Made-up values only.
// jsdom has no scrollIntoView or ResizeObserver, which the shared Select uses.
Element.prototype.scrollIntoView = jest.fn();
global.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const ADMIN = "/api/v1/admin";
const REASON = "RNX-433 spec: reviewed with finance";
const KEY_UNREADABLE = "the stored key can't be decrypted with the current LLM_KEY_ENCRYPTION_KEY; re-enter the key";
const LISTED_AT = "2026-12-08T06:00:00.000Z";
const CHANGED_AT = "2026-12-08T06:05:00.000Z";
const REAUTH_REQUIRED = { status: 403, body: { message: "Re-authentication required" } };
const READ = ["providers:read", "models:read"];
const WRITE = [...READ, "providers:write", "models:write"];

const openRouter: Provider = {
  id: "p-open", type: "openai_compatible", name: "OpenRouter", baseUrl: "https://router.example.test/v1", status: "active", apiKeyHint: "a7Kq",
  lastTestedAt: "2026-12-08T05:00:00.000Z", lastTestResult: "success", modelCount: 2,
};
const unreadable: Provider = {
  id: "p-anth", type: "9router", name: "Anthropic direct", baseUrl: "https://anth.example.test/v1", status: "inactive", apiKeyHint: "9mXe",
  lastTestedAt: "2026-12-08T05:30:00.000Z", lastTestResult: KEY_UNREADABLE, modelCount: 1,
};
const diff = (id: string, modelName: string, updatedAt = LISTED_AT): PriceDiff => ({
  id, slug: `vendor/${id}`, modelName, oldInputPrice: "0.000001", newInputPrice: "0.0000012", oldOutputPrice: "0.000002", newOutputPrice: "0.000002",
  flagged: id === "d1", flagReasons: id === "d1" ? ["moved more than 10%"] : [], updatedAt,
});
const profile = (permissions: string[]): AdminProfile => ({
  id: "admin-1", name: "Ops", email: "ops@example.test", role: "custom", permissions, scope: "full", mfaEnrolled: true, mustChangePassword: false,
  idleExpiresAt: "2026-12-08T08:30:00.000Z", absoluteExpiresAt: "2026-12-08T20:00:00.000Z",
});

type Answer = { readonly status: number; readonly body?: unknown };
type World = {
  readonly permissions?: string[];
  /** The successive answers of GET /models/price-diff; the last one repeats. */
  readonly diffLists?: PriceDiff[][];
  /** The answers of the writes (not the re-authentication), in order; then 200. */
  readonly writeAnswers?: Answer[];
  readonly reauthAnswer?: Answer;
};

function renderScreen({ permissions = WRITE, diffLists = [[diff("d1", "DeepSeek V4 Pro"), diff("d2", "Kimi K2.6")]], writeAnswers = [], reauthAnswer = { status: 204 } }: World = {}) {
  const lists = [...diffLists];
  const answers = [...writeAnswers];
  const recording = createRecordingClient(({ method, path }) => {
    if (path === `${ADMIN}/providers` && method === "GET") return { status: 200, body: [openRouter, unreadable] };
    if (path === `${ADMIN}/models/price-diff`) return { status: 200, body: lists.length > 1 ? lists.shift() : lists[0] };
    if (path === `${ADMIN}/auth/reauth`) return reauthAnswer;
    return answers.shift() ?? { status: 200, body: {} };
  });
  const sessionApi: SessionApi = { me: async () => profile(permissions), changePassword: async () => undefined, signOut: async () => undefined };
  const adminsApi = createAdminsApi(recording.client, recording.client);
  const view = render(<ModelsAndProvidersScreen heading={<h1>Models and providers</h1>} api={createProvidersApi(recording.client)} sessionApi={sessionApi} reauth={adminsApi.reauth} />);
  return { ...recording, unmount: view.unmount };
}
const rowOf = async (name: string): Promise<HTMLElement> => (await screen.findByRole("link", { name })).closest("tr") as HTMLElement;
const confirmReason = (title: string, reason = REASON) => {
  const dialog = screen.getByRole("dialog", { name: title });
  fireEvent.change(within(dialog).getByLabelText("Reason (required, audited)"), { target: { value: reason } });
  fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
};
const enterCredentials = async () => {
  const prompt = await screen.findByRole("dialog", { name: "Confirm it is you" });
  fireEvent.change(within(prompt).getByLabelText("Password"), { target: { value: "made-up-password" } });
  fireEvent.change(within(prompt).getByLabelText("Authenticator code"), { target: { value: "123456" } });
  fireEvent.click(within(prompt).getByRole("button", { name: "Confirm" }));
  return prompt;
};
const fillAddProvider = () => {
  fireEvent.click(screen.getByRole("button", { name: "Add provider" }));
  const form = screen.getByRole("dialog", { name: "Add provider" });
  pickOption(within(form).getByRole("combobox", { name: "Type" }), "9Router");
  fireEvent.change(within(form).getByLabelText("Name"), { target: { value: "  Router Two  " } });
  fireEvent.change(within(form).getByLabelText("Base URL"), { target: { value: "https://two.example.test/v1" } });
  fireEvent.change(within(form).getByLabelText("API key"), { target: { value: "made-up-key-0001" } });
  fireEvent.change(within(form).getByLabelText("Reason (required, audited)"), { target: { value: `  ${REASON}  ` } });
  fireEvent.click(within(form).getByRole("button", { name: "Add provider" }));
};
const ADD_REQUEST = { method: "POST", path: `${ADMIN}/providers`, body: { type: "9router", name: "Router Two", baseUrl: "https://two.example.test/v1", apiKey: "made-up-key-0001", reason: REASON } };

describe("ModelsAndProvidersScreen (RNX-433)", () => {
  it("lists each provider's name, type, base URL with the key's last 4 characters only, status, model count and last test", async () => {
    renderScreen();
    const row = await rowOf("OpenRouter");
    for (const text of ["OpenAI-compatible", "https://router.example.test/v1", "key ••••a7Kq", "active", "2", "passed"]) expect(within(row).getByText(text)).toBeTruthy();
  });

  it("AC9: a provider whose last test stored the unreadable-key reason shows the failure and that reason, not a success", async () => {
    renderScreen();
    const row = await rowOf("Anthropic direct");
    expect(within(row).getByText("failed")).toBeTruthy();
    expect(within(row).getByText(KEY_UNREADABLE)).toBeTruthy();
    expect(within(row).queryByText("passed")).toBeNull();
  });

  describe("AC2: visibility follows the permissions (the API stays the authority)", () => {
    it("with providers:read and models:read only: the lists show, and no write action at all", async () => {
      const { writes } = renderScreen({ permissions: READ });
      await rowOf("OpenRouter");
      await screen.findByText("DeepSeek V4 Pro");
      for (const name of ["Add provider", "Pause OpenRouter", "Activate Anthropic direct", "Apply…", "Dismiss…"]) expect(screen.queryByRole("button", { name })).toBeNull();
      expect(writes()).toEqual([]);
    });

    it("models:write without providers:write: Apply and Dismiss, but no provider write", async () => {
      renderScreen({ permissions: [...READ, "models:write"] });
      await rowOf("OpenRouter");
      expect(await screen.findByRole("button", { name: "Apply…" })).toBeTruthy();
      for (const name of ["Add provider", "Pause OpenRouter", "Activate Anthropic direct"]) expect(screen.queryByRole("button", { name })).toBeNull();
    });

    it("providers:write without models:write: the provider writes, but no Apply or Dismiss", async () => {
      renderScreen({ permissions: [...READ, "providers:write"] });
      expect(await screen.findByRole("button", { name: "Pause OpenRouter" })).toBeTruthy();
      await screen.findByText("DeepSeek V4 Pro");
      expect(screen.queryByRole("button", { name: "Apply…" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Dismiss…" })).toBeNull();
    });

    it("without models:read the price changes are not shown or requested; without providers:read nothing is", async () => {
      const first = renderScreen({ permissions: ["providers:read"] });
      await rowOf("OpenRouter");
      expect(screen.queryByRole("region", { name: "Pending price changes" })).toBeNull();
      expect(first.reads(`${ADMIN}/models/price-diff`)).toEqual([]);
      first.unmount();
      const second = renderScreen({ permissions: ["users:read"] });
      expect(await screen.findByText("Your role has no access to providers.")).toBeTruthy();
      expect(second.requests).toEqual([]);
    });
  });

  it("Add provider sends exactly the typed fields and the trimmed reason, then reloads the list", async () => {
    const { writes, reads } = renderScreen();
    await rowOf("OpenRouter");
    fillAddProvider();
    await waitFor(() => expect(reads(`${ADMIN}/providers`)).toHaveLength(2));
    expect(writes()).toEqual([ADD_REQUEST]);
  });

  describe("AC3: a write asks for the reason, then the re-authentication", () => {
    it("a re-authentication the API accepts sends the write once more", async () => {
      const { writes } = renderScreen({ writeAnswers: [REAUTH_REQUIRED] });
      await rowOf("OpenRouter");
      fillAddProvider();
      await enterCredentials();
      await waitFor(() => expect(writes()).toHaveLength(3));
      expect(writes()).toEqual([ADD_REQUEST, { method: "POST", path: `${ADMIN}/auth/reauth`, body: { password: "made-up-password", totp: "123456" } }, ADD_REQUEST]);
    });

    it("a refused re-authentication shows the API's message, sends no second write and changes nothing", async () => {
      const { writes, reads } = renderScreen({ writeAnswers: [REAUTH_REQUIRED], reauthAnswer: { status: 401, body: { message: "Invalid password or authenticator code" } } });
      await rowOf("OpenRouter");
      fillAddProvider();
      const prompt = await enterCredentials();
      expect(await within(prompt).findByRole("alert")).toBeTruthy();
      expect(within(prompt).getByRole("alert").textContent).toBe("Invalid password or authenticator code");
      expect(writes()).toEqual([ADD_REQUEST, { method: "POST", path: `${ADMIN}/auth/reauth`, body: { password: "made-up-password", totp: "123456" } }]);
      expect(reads(`${ADMIN}/providers`)).toHaveLength(1);
      expect(screen.queryByRole("link", { name: "Router Two" })).toBeNull();
    });
  });

  it.each([
    ["Pause OpenRouter", { method: "PATCH", path: `${ADMIN}/providers/p-open`, body: { status: "inactive", reason: REASON } }],
    ["Activate Anthropic direct", { method: "POST", path: `${ADMIN}/providers/p-anth/activate`, body: { reason: REASON } }],
  ])("%s asks for the reason and sends exactly one request with it", async (action, expected) => {
    const { writes } = renderScreen();
    await rowOf("OpenRouter");
    fireEvent.click(screen.getByRole("button", { name: action }));
    expect(writes()).toEqual([]);
    confirmReason(action);
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()).toEqual([expected]);
  });

  describe("the pending price changes (RNX-431)", () => {
    it.each(["Apply", "Dismiss"])("AC4: the pending diff shows with Apply and Dismiss; %s asks for a reason, then the re-authentication", async (verb) => {
      const { writes } = renderScreen({ writeAnswers: [REAUTH_REQUIRED] });
      const section = await screen.findByRole("region", { name: "Pending price changes" });
      expect(await within(section).findByText("DeepSeek V4 Pro")).toBeTruthy();
      expect(within(section).getByText("Kimi K2.6")).toBeTruthy();
      fireEvent.click(within(section).getByRole("button", { name: `${verb}…` }));
      expect(within(screen.getByRole("dialog", { name: `${verb} 2 price changes` })).getByLabelText("Reason (required, audited)")).toBeTruthy();
      confirmReason(`${verb} 2 price changes`);
      expect(await screen.findByRole("dialog", { name: "Confirm it is you" })).toBeTruthy();
      expect(screen.getByRole("heading", { name: `Confirm it is you to ${verb.toLowerCase()} 2 price changes` })).toBeTruthy();
      expect(writes()).toHaveLength(1);
    });

    it.each([["apply", "Apply"], ["dismiss", "Dismiss"]])("AC5: %s sends exactly the { id, updatedAt } pairs it showed, not a newer list; a 409 says the diff changed and decides nothing", async (action, verb) => {
      const { writes, reads } = renderScreen({
        diffLists: [[diff("d1", "DeepSeek V4 Pro"), diff("d2", "Kimi K2.6")], [diff("d1", "DeepSeek V4 Pro"), diff("d2", "Kimi K2.6", CHANGED_AT)]],
        writeAnswers: [{ status: 409, body: { message: "The pending price diff changed since it was listed" } }],
      });
      const section = await screen.findByRole("region", { name: "Pending price changes" });
      await within(section).findByText("Kimi K2.6");
      fireEvent.click(within(section).getByRole("button", { name: `${verb}…` }));
      confirmReason(`${verb} 2 price changes`);
      expect(await within(section).findByText(PRICE_DIFF_CHANGED_MESSAGE)).toBeTruthy();
      expect(writes()).toEqual([{ method: "POST", path: `${ADMIN}/models/price-diff/${action}`, body: { reason: REASON, diffs: [{ id: "d1", updatedAt: LISTED_AT }, { id: "d2", updatedAt: LISTED_AT }] } }]);
      expect(reads(`${ADMIN}/models/price-diff`)).toHaveLength(1);
      expect(within(section).queryByRole("button", { name: `${verb}…` })).toBeNull();
      expect(within(section).getByText("Kimi K2.6")).toBeTruthy();
      fireEvent.click(within(section).getByRole("button", { name: "Reload the list" }));
      await waitFor(() => expect(reads(`${ADMIN}/models/price-diff`)).toHaveLength(2));
      expect(await within(section).findByRole("button", { name: `${verb}…` })).toBeTruthy();
    });

    it("AC5: when the API accepts after the job added a row, the listed rows leave pending and the new row is still pending after the reload", async () => {
      const { writes, reads } = renderScreen({
        diffLists: [[diff("d1", "DeepSeek V4 Pro"), diff("d2", "Kimi K2.6")], [diff("d3", "GLM 5.3 Flash")]],
        writeAnswers: [{ status: 200, body: { applied: 2 } }],
      });
      const section = await screen.findByRole("region", { name: "Pending price changes" });
      await within(section).findByText("Kimi K2.6");
      fireEvent.click(within(section).getByRole("button", { name: "Apply…" }));
      confirmReason("Apply 2 price changes");
      expect(await within(section).findByText("GLM 5.3 Flash")).toBeTruthy();
      expect(writes()).toEqual([{ method: "POST", path: `${ADMIN}/models/price-diff/apply`, body: { reason: REASON, diffs: [{ id: "d1", updatedAt: LISTED_AT }, { id: "d2", updatedAt: LISTED_AT }] } }]);
      expect(reads(`${ADMIN}/models/price-diff`)).toHaveLength(2);
      expect(within(section).queryByText("DeepSeek V4 Pro")).toBeNull();
      expect(within(section).queryByText("Kimi K2.6")).toBeNull();
      expect(within(section).getByText("Applied 2 price changes.")).toBeTruthy();
      expect(within(section).getByRole("button", { name: "Apply…" })).toBeTruthy();
    });
  });
});
