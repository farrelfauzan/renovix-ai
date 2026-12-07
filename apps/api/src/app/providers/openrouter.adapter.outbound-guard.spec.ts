import { ConfigService } from "@nestjs/config";
import type { HostResolver } from "../../common/types/host-resolver";
import { OUTBOUND_ADDRESS_REFUSED } from "../../common/config/outbound-address-refused";
import { createGuardedDispatcher } from "../../common/utils/create-guarded-dispatcher";
import { chatCompletion, sendJson, sendSse, startStubHttpServer, StubHttpServer } from "../../../test/llm-stub";
import { ProviderRedirectError } from "./errors/provider-redirect-error";
import { OpenRouterAdapter } from "./openrouter.adapter";
import type { ChatRequest } from "./provider.interface";

// RNX-445: the call-time half of the outbound guard. A provider host that passed the base URL check at save time can
// resolve to a private address later (DNS rebinding) or answer with a redirect; neither may be followed. The stubs
// listen on 127.0.0.1; the fake DNS maps "localhost" there, as a rebound host would map to an internal address.

const KEY = "rnx445-marker-key-not-real";
const REDIRECT_TEXT = "Provider answered with a redirect; redirects are not followed";
const fakeResolver: HostResolver = async (hostname) => (hostname === "localhost" ? ["127.0.0.1"] : Promise.reject(new Error("ENOTFOUND")));

const dispatcher = createGuardedDispatcher(fakeResolver);

type Call = { name: string; run: (baseUrl: string) => Promise<unknown> };

const adapterAt = (baseUrl: string): OpenRouterAdapter => {
  process.env.LLM_BASE_URL = baseUrl;
  process.env.LLM_API_KEY = KEY;
  return new OpenRouterAdapter(new ConfigService(), dispatcher);
};
const chatRequest = (baseUrl: string): ChatRequest => ({
  model: "standard-cheap",
  connection: { slug: "fake/model", baseUrl, apiKey: KEY, providerName: "stub" },
  messages: [{ role: "user", content: "hi" }],
});
const CALLS: Call[] = [
  { name: "non-streaming chat", run: (baseUrl) => adapterAt(baseUrl).chat(chatRequest(baseUrl)) },
  {
    name: "streaming chat",
    run: async (baseUrl) => {
      for await (const chunk of adapterAt(baseUrl).chatStream(chatRequest(baseUrl))) void chunk;
    },
  },
  { name: "models list", run: (baseUrl) => adapterAt(baseUrl).listModels() },
];

describe("RNX-445: provider calls go through the guarded dispatcher and never follow redirects", () => {
  const savedEnv = ["ALLOW_PRIVATE_PROVIDER_URLS", "LLM_BASE_URL", "LLM_API_KEY"].map((name) => [name, process.env[name]] as const);
  let provider: StubHttpServer;
  let elsewhere: StubHttpServer;
  const localhostUrl = (stub: StubHttpServer): string => stub.baseUrl.replace("127.0.0.1", "localhost");

  beforeAll(async () => {
    [provider, elsewhere] = await Promise.all([startStubHttpServer(), startStubHttpServer()]);
  });

  beforeEach(() => {
    delete process.env.ALLOW_PRIVATE_PROVIDER_URLS;
    for (const stub of [provider, elsewhere]) stub.requests.length = 0;
    const answer = (_req: unknown, res: Parameters<Parameters<StubHttpServer["respond"]>[0]>[1]): void => {
      if (_req && (_req as { url: string }).url.endsWith("/models")) return sendJson(res, 200, { data: [] });
      if ((_req as { body?: { stream?: boolean } }).body?.stream) return sendSse(res, ['{"choices":[{"delta":{"content":"x"}}]}']);
      sendJson(res, 200, chatCompletion("answer"));
    };
    provider.respond(answer);
    elsewhere.respond(answer);
  });

  afterAll(async () => {
    await Promise.all([provider.close(), elsewhere.close(), dispatcher.close()]);
    for (const [name, value] of savedEnv) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });

  it("control: with the dev flag on, the same call reaches the stub through the dispatcher", async () => {
    process.env.ALLOW_PRIVATE_PROVIDER_URLS = "true";

    await adapterAt(localhostUrl(provider)).chat(chatRequest(localhostUrl(provider)));

    expect(provider.requests).toHaveLength(1);
  });

  it.each(CALLS)("AC6: $name to a host that resolves to a private address at call time gets no connection", async ({ run }) => {
    const inputBaseUrl = localhostUrl(provider);

    const actualError = await run(inputBaseUrl).catch((err: unknown) => err);

    expect((actualError as { cause?: { code?: string } }).cause?.code).toBe(OUTBOUND_ADDRESS_REFUSED);
    expect(provider.requests).toHaveLength(0);
  });

  it.each(CALLS)("AC7: $name answered 302 to another host is not followed and fails as a provider error", async ({ run }) => {
    process.env.ALLOW_PRIVATE_PROVIDER_URLS = "true";
    const inputBaseUrl = localhostUrl(provider);
    provider.respond((_req, res) => {
      res.writeHead(302, { Location: `http://127.0.0.1:${new URL(elsewhere.baseUrl).port}/v1/chat/completions` });
      res.end();
    });

    const actualError = await run(inputBaseUrl).catch((err: unknown) => err);

    expect(actualError).toBeInstanceOf(ProviderRedirectError);
    expect(actualError).toMatchObject({ status: 302, message: REDIRECT_TEXT });
    expect((actualError as Error).message).not.toContain("127.0.0.1");
    expect(provider.requests).toHaveLength(1);
    expect(elsewhere.requests).toHaveLength(0);
  });
  it.each(CALLS)("AC6: $name to an IP-literal private base URL (no lookup happens) gets no connection", async ({ run }) => {
    const inputBaseUrl = provider.baseUrl;

    const actualError = await run(inputBaseUrl).catch((err: unknown) => err);

    expect((actualError as { cause?: { code?: string } }).cause?.code).toBe(OUTBOUND_ADDRESS_REFUSED);
    expect(provider.requests).toHaveLength(0);
  });
});
