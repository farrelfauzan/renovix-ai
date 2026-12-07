import type { FastifyReply, FastifyRequest } from "fastify";

// RNX-445 (AC4): the URL handed to Better Auth comes from API_PUBLIC_URL, never from the request's Host header.
const mockHandler = jest.fn(async (_request: Request) => new Response(null, { status: 204 }));
jest.mock("../../../lib/auth", () => ({ auth: { handler: (request: Request) => mockHandler(request) } }));

import { BetterAuthController } from "./better-auth.controller";

const SPOOFED_HOST = "evil.example";

const mockReply = (): FastifyReply => {
  const reply = { status: jest.fn(), header: jest.fn(), send: jest.fn() };
  reply.status.mockReturnValue(reply);
  reply.header.mockReturnValue(reply);
  return reply as unknown as FastifyReply;
};
const spoofedRequest = (): FastifyRequest =>
  ({ method: "GET", url: "/api/auth/better/session", protocol: "http", hostname: SPOOFED_HOST, headers: { host: SPOOFED_HOST } }) as unknown as FastifyRequest;
const forwardedUrl = (): string => mockHandler.mock.calls[0][0].url;

describe("BetterAuthController URL", () => {
  const savedPublicUrl = process.env.API_PUBLIC_URL;

  beforeEach(() => mockHandler.mockClear());

  afterEach(() => {
    if (savedPublicUrl === undefined) delete process.env.API_PUBLIC_URL;
    else process.env.API_PUBLIC_URL = savedPublicUrl;
  });

  it("uses API_PUBLIC_URL even when the Host header differs", async () => {
    process.env.API_PUBLIC_URL = "https://api.renovix.test";
    await new BetterAuthController().handleAuth(spoofedRequest(), mockReply());
    expect(forwardedUrl()).toBe("https://api.renovix.test/api/auth/better/session");
  });

  it("with API_PUBLIC_URL unset (development and test) uses the local default, not the Host header", async () => {
    delete process.env.API_PUBLIC_URL;
    await new BetterAuthController().handleAuth(spoofedRequest(), mockReply());
    expect(forwardedUrl()).toBe("http://localhost:3000/api/auth/better/session");
    expect(forwardedUrl()).not.toContain(SPOOFED_HOST);
  });
});
