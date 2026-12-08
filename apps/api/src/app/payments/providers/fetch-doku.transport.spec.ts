import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { FetchDokuTransport } from "./fetch-doku.transport";

// RNX-401: the default DOKU transport over a stubbed global fetch. No network, made-up values only.
const SIGNED = { clientId: "MCH-test", requestId: "req-1", requestTimestamp: "2026-12-08T01:00:00Z", signature: "HMACSHA256=test-not-real", timeoutMs: 10_000 } as const;

describe("FetchDokuTransport (RNX-401)", () => {
  afterEach(() => jest.restoreAllMocks());

  it("POSTs the JSON body to the base URL plus the path with exactly the named non-SNAP headers and an abort signal", async () => {
    const mockFetch = jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response('{"response":{}}', { status: 200 }));
    const transport = new FetchDokuTransport("https://api-sandbox.doku.com");

    const actual = await transport.send({ ...SIGNED, method: "POST", path: "/checkout/v1/payment", digest: "ZGlnZXN0", body: '{"a":1}' });

    expect(mockFetch).toHaveBeenCalledWith("https://api-sandbox.doku.com/checkout/v1/payment", {
      method: "POST",
      headers: {
        "Client-Id": "MCH-test",
        "Request-Id": "req-1",
        "Request-Timestamp": "2026-12-08T01:00:00Z",
        "Request-Target": "/checkout/v1/payment",
        Signature: "HMACSHA256=test-not-real",
        Digest: "ZGlnZXN0",
        "content-type": "application/json",
        accept: "application/json",
      },
      body: '{"a":1}',
      redirect: "manual",
      signal: expect.any(AbortSignal),
    });
    expect(actual).toEqual({ status: 200, body: { response: {} } });
  });

  it("a GET has no Digest, content type or body; a body that is not JSON answers undefined", async () => {
    const mockFetch = jest.spyOn(globalThis, "fetch").mockResolvedValue(new Response("<html>bad gateway</html>", { status: 502 }));
    const transport = new FetchDokuTransport("https://api.doku.com");

    const actual = await transport.send({ ...SIGNED, method: "GET", path: "/orders/v1/status/inv-1", digest: null, body: null });

    expect(mockFetch.mock.calls[0][0]).toBe("https://api.doku.com/orders/v1/status/inv-1");
    expect(mockFetch.mock.calls[0][1]?.headers).toEqual({ "Client-Id": "MCH-test", "Request-Id": "req-1", "Request-Timestamp": "2026-12-08T01:00:00Z", "Request-Target": "/orders/v1/status/inv-1", Signature: "HMACSHA256=test-not-real", accept: "application/json" });
    expect(mockFetch.mock.calls[0][1]?.body).toBeNull();
    expect(actual).toEqual({ status: 502, body: undefined });
  });

  it("never follows a redirect: a 302 is returned as it is and the signed headers never reach the Location host (real sockets)", async () => {
    const reached: string[] = [];
    const target = createServer((req, res) => {
      reached.push(String(req.headers["signature"]));
      res.end("{}");
    });
    await new Promise<void>((resolve) => target.listen(0, "127.0.0.1", resolve));
    const targetPort = (target.address() as AddressInfo).port;
    const redirector = createServer((_req, res) => {
      res.writeHead(302, { location: `http://127.0.0.1:${targetPort}/elsewhere` });
      res.end();
    });
    await new Promise<void>((resolve) => redirector.listen(0, "127.0.0.1", resolve));
    const transport = new FetchDokuTransport(`http://127.0.0.1:${(redirector.address() as AddressInfo).port}`);

    const actual = await transport.send({ ...SIGNED, method: "GET", path: "/orders/v1/status/inv-1", digest: null, body: null });

    await Promise.all([target, redirector].map((server) => new Promise((resolve) => server.close(resolve))));
    expect(actual).toEqual({ status: 302, body: undefined });
    expect(reached).toEqual([]);
  });

  it("aborts with a TimeoutError after the call's total timeout", async () => {
    jest.spyOn(globalThis, "fetch").mockImplementation(
      (_url, init) => new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal?.reason))),
    );
    const transport = new FetchDokuTransport("https://api.doku.com");

    await expect(transport.send({ ...SIGNED, method: "GET", path: "/orders/v1/status/inv-1", digest: null, body: null, timeoutMs: 20 })).rejects.toMatchObject({ name: "TimeoutError" });
  });
});
