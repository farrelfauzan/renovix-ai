import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createAdminsApi } from "@/lib/admins/admins-api";
import type { Provider } from "@/lib/providers/provider";
import type { ProviderModel } from "@/lib/providers/provider-model";
import { createProvidersApi } from "@/lib/providers/providers-api";
import type { AdminProfile } from "@/lib/session/admin-profile";
import type { SessionApi } from "@/lib/session/session-api";
import { createRecordingClient } from "@/test/create-recording-client";
import { pickOption } from "@/test/pick-option";
import { ProviderDetailScreen } from "./provider-detail-screen";

// RNX-433: one provider's page through the real providers and admins API modules over a recording request double: each
// user action is asserted as the exact method, path and JSON body it sends. The API's rules are tested in apps/api.
// Made-up values only. jsdom has no scrollIntoView or ResizeObserver, which the shared Select and Checkbox use.
Element.prototype.scrollIntoView = jest.fn();
global.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const ADMIN = "/api/v1/admin";
const REASON = "RNX-433 spec: provider rotated its keys";
const KEY_UNREADABLE = "the stored key can't be decrypted with the current LLM_KEY_ENCRYPTION_KEY; re-enter the key";
const NEW_KEY = "made-up-key-rotated-0002";
const REAUTH_REQUIRED = { status: 403, body: { message: "Re-authentication required" } };
const READ = ["providers:read", "models:read"];
const WRITE = [...READ, "providers:write", "models:write"];

const provider = (status = "inactive", lastTestResult: string | null = KEY_UNREADABLE): Provider => ({
  id: "p-anth", type: "9router", name: "Anthropic direct", baseUrl: "https://anth.example.test/v1", status, apiKeyHint: "9mXe",
  lastTestedAt: "2026-12-08T05:30:00.000Z", lastTestResult, modelCount: 2,
});
const other: Provider = { ...provider("active", "success"), id: "p-open", name: "OpenRouter", baseUrl: "https://router.example.test/v1", modelCount: 1 };
const model = (id: string, modelName: string, fields: Partial<ProviderModel> = {}): ProviderModel => ({
  id, slug: `vendor/${id}`, modelName, tier: "premium", inputPrice: "0.000002", outputPrice: "0.00001", cachedInputPrice: "0.0000001", active: true, fallbackModelIds: [], ...fields,
});
const sonnet = model("m-sonnet", "Claude Sonnet", { fallbackModelIds: ["m-router"] });
const haiku = model("m-haiku", "Claude Haiku", { tier: "standard", active: false });
const routed = model("m-router", "Routed Sonnet");
const profile = (permissions: string[]): AdminProfile => ({
  id: "admin-1", name: "Ops", email: "ops@example.test", role: "custom", permissions, scope: "full", mfaEnrolled: true, mustChangePassword: false,
  idleExpiresAt: "2026-12-08T08:30:00.000Z", absoluteExpiresAt: "2026-12-08T20:00:00.000Z",
});

type Answer = { readonly status: number; readonly body?: unknown };
type World = { readonly permissions?: string[]; readonly status?: string; readonly lastTestResult?: string | null; readonly writeAnswers?: Answer[]; readonly reauthAnswer?: Answer };

function renderPage({ permissions = WRITE, status = "inactive", lastTestResult = KEY_UNREADABLE, writeAnswers = [], reauthAnswer = { status: 204 } }: World = {}) {
  const answers = [...writeAnswers];
  const reads: Record<string, unknown> = {
    [`${ADMIN}/providers/p-anth`]: provider(status, lastTestResult),
    [`${ADMIN}/providers`]: [other, provider(status, lastTestResult)],
    [`${ADMIN}/providers/p-anth/models`]: [sonnet, haiku],
    [`${ADMIN}/providers/p-open/models`]: [routed],
  };
  const recording = createRecordingClient(({ method, path }) => {
    if (method === "GET") return { status: 200, body: reads[path] };
    if (path === `${ADMIN}/auth/reauth`) return reauthAnswer;
    return answers.shift() ?? { status: 200, body: {} };
  });
  const sessionApi: SessionApi = { me: async () => profile(permissions), changePassword: async () => undefined, signOut: async () => undefined };
  render(<ProviderDetailScreen providerId="p-anth" api={createProvidersApi(recording.client)} sessionApi={sessionApi} reauth={createAdminsApi(recording.client, recording.client).reauth} />);
  return recording;
}
const providerSection = () => screen.findByRole("region", { name: "Provider Anthropic direct" });
const modelsSection = async (): Promise<HTMLElement> => {
  const section = await screen.findByRole("region", { name: "Models" });
  await within(section).findByText("Claude Sonnet");
  return section;
};
const typeInto = (container: HTMLElement, label: string, value: string) => fireEvent.change(within(container).getByLabelText(label), { target: { value } });
const PROVIDER_WRITES = ["Test…", "Rotate key…", "Activate…", "Pause…"];

describe("ProviderDetailScreen (RNX-433)", () => {
  it("shows the provider's facts with the key's last 4 characters only, and its models with tier, prices, active flag and fallbacks by name", async () => {
    renderPage();
    const section = await providerSection();
    expect(within(section).getByText("••••9mXe")).toBeTruthy();
    expect(within(section).getByText("https://anth.example.test/v1")).toBeTruthy();
    const row = (await screen.findByText("Claude Sonnet")).closest("tr") as HTMLElement;
    for (const text of ["premium", "2.00", "0.10", "10.00", "on", "Routed Sonnet"]) expect(within(row).getByText(text)).toBeTruthy();
    expect(within((screen.getByText("Claude Haiku").closest("tr") as HTMLElement)).getByText("off")).toBeTruthy();
  });

  it("AC9: a provider whose last test stored the unreadable-key reason shows the failure and that reason, not a success", async () => {
    renderPage({ status: "active" });
    const section = await providerSection();
    expect(within(section).getByText("failed")).toBeTruthy();
    expect(within(section).getByText(KEY_UNREADABLE)).toBeTruthy();
    expect(within(section).queryByText("passed")).toBeNull();
  });

  describe("AC2: visibility follows the permissions (the API stays the authority)", () => {
    it("with providers:read and models:read only: no provider or model write", async () => {
      const { writes } = renderPage({ permissions: READ });
      await modelsSection();
      for (const name of [...PROVIDER_WRITES, "Edit Claude Sonnet", "Fallback order of Claude Sonnet"]) expect(screen.queryByRole("button", { name })).toBeNull();
      expect(writes()).toEqual([]);
    });

    it("models:write without providers:write: the model writes only", async () => {
      renderPage({ permissions: [...READ, "models:write"] });
      await modelsSection();
      expect(screen.getByRole("button", { name: "Edit Claude Sonnet" })).toBeTruthy();
      for (const name of PROVIDER_WRITES) expect(screen.queryByRole("button", { name })).toBeNull();
    });

    it("providers:write without models:write: the provider writes only", async () => {
      renderPage({ permissions: [...READ, "providers:write"] });
      await modelsSection();
      expect(screen.getByRole("button", { name: "Test…" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Edit Claude Sonnet" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Fallback order of Claude Sonnet" })).toBeNull();
    });

    it("without models:read the models are not shown or requested", async () => {
      const { reads } = renderPage({ permissions: ["providers:read"] });
      await providerSection();
      expect(screen.queryByRole("region", { name: "Models" })).toBeNull();
      expect(reads(`${ADMIN}/providers/p-anth/models`)).toEqual([]);
    });
  });

  it("Test sends one minimal request with the first active model's slug (no reason), shows the result and reloads the provider", async () => {
    const { writes, reads } = renderPage({ writeAnswers: [{ status: 200, body: { isSuccessful: false, reason: "Provider unavailable (503)", testedAt: "2026-12-08T06:00:00.000Z" } }] });
    await modelsSection();
    fireEvent.click(screen.getByRole("button", { name: "Test…" }));
    const form = screen.getByRole("dialog", { name: "Test Anthropic direct" });
    expect((within(form).getByLabelText("Model slug") as HTMLInputElement).value).toBe("vendor/m-sonnet");
    fireEvent.click(within(form).getByRole("button", { name: "Run test" }));
    expect(await screen.findByText("The test failed: Provider unavailable (503)")).toBeTruthy();
    expect(writes()).toEqual([{ method: "POST", path: `${ADMIN}/providers/p-anth/test`, body: { slug: "vendor/m-sonnet" } }]);
    expect(reads(`${ADMIN}/providers/p-anth`)).toHaveLength(2);
  });

  describe("Rotate key", () => {
    const rotate = async (baseUrl?: string) => {
      fireEvent.click(await screen.findByRole("button", { name: "Rotate key…" }));
      const form = screen.getByRole("dialog", { name: "Rotate the key of Anthropic direct" });
      expect(within(form).getByText("••••9mXe")).toBeTruthy();
      typeInto(form, "New API key", NEW_KEY);
      if (baseUrl) typeInto(form, "Base URL", baseUrl);
      typeInto(form, "Reason (required, audited)", REASON);
      fireEvent.click(within(form).getByRole("button", { name: "Rotate key" }));
    };

    it("sends the new key and the reason (the base URL only when it changed), and the key is never shown afterwards", async () => {
      const { writes } = renderPage();
      await providerSection();
      await rotate();
      await waitFor(() => expect(writes()).toHaveLength(1));
      expect(writes()).toEqual([{ method: "PATCH", path: `${ADMIN}/providers/p-anth`, body: { apiKey: NEW_KEY, reason: REASON } }]);
      await waitFor(() => expect(screen.queryByRole("dialog", { name: "Rotate the key of Anthropic direct" })).toBeNull());
      expect(document.body.innerHTML).not.toContain(NEW_KEY);
      await rotate("https://anth-two.example.test/v1");
      await waitFor(() => expect(writes()).toHaveLength(2));
      expect(writes()[1]).toEqual({ method: "PATCH", path: `${ADMIN}/providers/p-anth`, body: { apiKey: NEW_KEY, baseUrl: "https://anth-two.example.test/v1", reason: REASON } });
    });

    it("AC3: the API asks for the re-authentication; a refused one shows its message and sends no second write", async () => {
      const { writes, reads } = renderPage({ writeAnswers: [REAUTH_REQUIRED], reauthAnswer: { status: 401, body: { message: "Invalid password or authenticator code" } } });
      await providerSection();
      await rotate();
      const prompt = await screen.findByRole("dialog", { name: "Confirm it is you" });
      expect(within(prompt).getByRole("heading").textContent).toBe("Confirm it is you to rotate the key of Anthropic direct");
      typeInto(prompt, "Password", "made-up-password");
      typeInto(prompt, "Authenticator code", "123456");
      fireEvent.click(within(prompt).getByRole("button", { name: "Confirm" }));
      expect((await within(prompt).findByRole("alert")).textContent).toBe("Invalid password or authenticator code");
      expect(writes()).toEqual([
        { method: "PATCH", path: `${ADMIN}/providers/p-anth`, body: { apiKey: NEW_KEY, reason: REASON } },
        { method: "POST", path: `${ADMIN}/auth/reauth`, body: { password: "made-up-password", totp: "123456" } },
      ]);
      expect(reads(`${ADMIN}/providers/p-anth`)).toHaveLength(1);
    });
  });

  it.each([
    ["inactive", "Activate…", "Activate Anthropic direct", { method: "POST", path: `${ADMIN}/providers/p-anth/activate`, body: { reason: REASON } }],
    ["active", "Pause…", "Pause Anthropic direct", { method: "PATCH", path: `${ADMIN}/providers/p-anth`, body: { status: "inactive", reason: REASON } }],
  ])("a %s provider: %s asks for the reason and sends exactly one request with it", async (status, button, title, expected) => {
    const { writes } = renderPage({ status });
    fireEvent.click(await screen.findByRole("button", { name: button }));
    const dialog = screen.getByRole("dialog", { name: title });
    typeInto(dialog, "Reason (required, audited)", REASON);
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()).toEqual([expected]);
  });

  describe("Edit sends only the fields the admin changed, with the reason (the PATCH is partial)", () => {
    const openEdit = async (): Promise<HTMLElement> => {
      await modelsSection();
      fireEvent.click(screen.getByRole("button", { name: "Edit Claude Sonnet" }));
      return screen.getByRole("dialog", { name: "Edit Claude Sonnet" });
    };
    const save = (form: HTMLElement) => {
      typeInto(form, "Reason (required, audited)", REASON);
      fireEvent.click(within(form).getByRole("button", { name: "Save model" }));
    };
    const MODEL_PATH = `${ADMIN}/providers/p-anth/models/m-sonnet`;

    it("toggling only Active sends exactly { active, reason }, never the prices it loaded", async () => {
      const { writes } = renderPage();
      const form = await openEdit();
      fireEvent.click(within(form).getByRole("checkbox", { name: "Active" }));
      save(form);
      await waitFor(() => expect(writes()).toHaveLength(1));
      expect(writes()).toEqual([{ method: "PATCH", path: MODEL_PATH, body: { active: false, reason: REASON } }]);
    });

    it("changing only the input price sends exactly { inputPrice, reason } (compared after trimming)", async () => {
      const { writes } = renderPage();
      const form = await openEdit();
      typeInto(form, "Input price (USD per token)", "  0.0000025  ");
      typeInto(form, "Output price (USD per token)", " 0.00001 ");
      save(form);
      await waitFor(() => expect(writes()).toHaveLength(1));
      expect(writes()).toEqual([{ method: "PATCH", path: MODEL_PATH, body: { inputPrice: "0.0000025", reason: REASON } }]);
    });

    it("tier and output price together send just those two", async () => {
      const { writes } = renderPage();
      const form = await openEdit();
      pickOption(within(form).getByRole("combobox", { name: "Tier" }), "frontier");
      typeInto(form, "Output price (USD per token)", "0.000012");
      save(form);
      await waitFor(() => expect(writes()).toHaveLength(1));
      expect(writes()).toEqual([{ method: "PATCH", path: MODEL_PATH, body: { tier: "frontier", outputPrice: "0.000012", reason: REASON } }]);
    });

    it("with nothing changed it says Nothing to save and sends no request", async () => {
      const { writes } = renderPage();
      const form = await openEdit();
      typeInto(form, "Input price (USD per token)", " 0.000002 ");
      save(form);
      expect(await within(form).findByText("Nothing to save")).toBeTruthy();
      expect(writes()).toEqual([]);
    });
  });

  it("the fallback order editor adds a model of any provider, moves it, and sends the new order with the reason", async () => {
    const { writes } = renderPage();
    await modelsSection();
    fireEvent.click(screen.getByRole("button", { name: "Fallback order of Claude Sonnet" }));
    const editor = screen.getByRole("dialog", { name: "Fallback order of Claude Sonnet" });
    expect(within(within(editor).getByRole("list", { name: "Fallback models" })).getByText(/Routed Sonnet/)).toBeTruthy();
    pickOption(within(editor).getByRole("combobox", { name: "Add a fallback" }), "Claude Haiku · Anthropic direct · standard");
    fireEvent.click(within(editor).getByRole("button", { name: "Add fallback" }));
    fireEvent.click(within(editor).getByRole("button", { name: "Move Claude Haiku up" }));
    typeInto(editor, "Reason (required, audited)", REASON);
    fireEvent.click(within(editor).getByRole("button", { name: "Save order" }));
    await waitFor(() => expect(writes()).toHaveLength(1));
    expect(writes()).toEqual([{ method: "PATCH", path: `${ADMIN}/providers/p-anth/models/m-sonnet`, body: { fallbackModelIds: ["m-haiku", "m-router"], reason: REASON } }]);
  });

  it("a form saved without a reason sends nothing", async () => {
    const { writes } = renderPage();
    await modelsSection();
    fireEvent.click(screen.getByRole("button", { name: "Edit Claude Sonnet" }));
    const form = screen.getByRole("dialog", { name: "Edit Claude Sonnet" });
    fireEvent.click(within(form).getByRole("checkbox", { name: "Active" }));
    fireEvent.submit(form);
    expect(await screen.findByText("Give the reason for this change. It is stored in the audit log.")).toBeTruthy();
    expect(writes()).toEqual([]);
  });
});
