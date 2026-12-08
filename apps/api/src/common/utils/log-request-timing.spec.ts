import { request as httpRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { Controller, Get, Logger, Param, Res } from "@nestjs/common";
import type { FastifyReply } from "fastify";
import { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Test } from "@nestjs/testing";
import { captureOutput } from "../../../test/capture-output";
import { AppLogger } from "../logger/app-logger";
import { createFastifyAdapter } from "./create-fastify-adapter";

// RNX-420: one timing line per request, written by the real AppLogger configured as production is (JSON, only errors
// and warnings enabled), so the spec also proves the line is written where `log` is off.
const STREAM_WAIT_MS = 300;
const PLANTED_TOKEN = "planted-secret-123";
const PLANTED_COOKIE = "planted-secret-456";
const TIMING_FIELDS = ["durationMs", "method", "requestId", "route", "status"];

@Controller("timing-probe")
class TimingProbeController {
  @Get("plain")
  readPlain(): { ok: boolean } {
    return { ok: true };
  }

  @Get("items/:id")
  readItem(@Param("id") id: string): { id: string } {
    return { id };
  }

  @Get("stream")
  async stream(@Res() reply: FastifyReply): Promise<void> {
    reply.raw.writeHead(200, { "Content-Type": "text/event-stream" });
    reply.raw.write("data: first\n\n");
    await new Promise((resolve) => setTimeout(resolve, STREAM_WAIT_MS));
    reply.raw.end("data: [DONE]\n\n");
  }
}

/** The timing lines among the captured output (every line is parsed; a line without the timing context is not one). */
function readTimingLines(lines: string[]): Record<string, unknown>[] {
  return lines
    .join("")
    .split("\n")
    .filter(Boolean)
    .map((text) => JSON.parse(text) as Record<string, unknown>)
    .filter((line) => line.context === "RequestTiming");
}

describe("RNX-420: request timing log", () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [TimingProbeController] }).compile();
    app = moduleRef.createNestApplication<NestFastifyApplication>(createFastifyAdapter());
    app.useLogger(new AppLogger({ json: true, logLevels: ["error", "warn"] }));
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(() => jest.restoreAllMocks());

  it("AC1: each request writes exactly one line with the exact field set, whose route is the pattern", async () => {
    const { lines } = captureOutput();

    await app.inject({ method: "GET", url: "/timing-probe/plain" });
    await app.inject({ method: "GET", url: "/timing-probe/items/42" });

    const actualLines = readTimingLines(lines);
    expect(actualLines).toHaveLength(2);
    expect(actualLines.map((line) => line.message)).toEqual([
      expect.objectContaining({ method: "GET", route: "/timing-probe/plain", status: 200 }),
      expect.objectContaining({ method: "GET", route: "/timing-probe/items/:id", status: 200 }),
    ]);
    for (const line of actualLines) {
      const message = line.message as Record<string, unknown>;
      expect(Object.keys(message).sort()).toEqual(TIMING_FIELDS);
      expect(typeof message.durationMs).toBe("number");
      expect(typeof message.requestId).toBe("string");
    }
  });

  it("AC1: with `log` off, the timing line is written and another `log` call still is not", async () => {
    const { lines } = captureOutput();

    new Logger("Other").log("not written in production");
    await app.inject({ method: "GET", url: "/timing-probe/plain" });

    expect(lines.join("")).not.toContain("not written in production");
    expect(readTimingLines(lines)[0]).toMatchObject({ level: "log", severity: "INFO", context: "RequestTiming" });
  });

  it("AC1: a request that matches no route writes one line with the placeholder, not the URL", async () => {
    const { lines } = captureOutput();

    await app.inject({ method: "GET", url: "/nowhere/at-all" });

    const actualLines = readTimingLines(lines);
    expect(actualLines).toHaveLength(1);
    expect(actualLines[0].message).toMatchObject({ route: "unmatched", status: 404 });
    expect(JSON.stringify(actualLines)).not.toContain("nowhere");
  });

  it("AC2: a token in the query string and a cookie value appear in no line", async () => {
    const { lines } = captureOutput();

    await app.inject({
      method: "GET",
      url: `/timing-probe/items/9?token=${PLANTED_TOKEN}`,
      headers: { cookie: `session=${PLANTED_COOKIE}`, authorization: `Bearer ${PLANTED_COOKIE}` },
    });

    const actualOutput = lines.join("");
    expect(readTimingLines(lines)).toHaveLength(1);
    expect(actualOutput).not.toContain(PLANTED_TOKEN);
    expect(actualOutput).not.toContain(PLANTED_COOKIE);
  });

  it("AC3: an SSE route's line is written once, when the stream ends, with the whole stream duration", async () => {
    const { lines } = captureOutput();

    const actualResponse = await app.inject({ method: "GET", url: "/timing-probe/stream" });

    const actualLines = readTimingLines(lines);
    expect(actualResponse.body).toContain("[DONE]");
    expect(actualLines).toHaveLength(1);
    const message = actualLines[0].message as { durationMs: number; route: string; status: number };
    expect(message.route).toBe("/timing-probe/stream");
    expect(message.status).toBe(200);
    expect(message.durationMs).toBeGreaterThanOrEqual(STREAM_WAIT_MS - 10);
  });

  it("AC3: a client leaving mid-stream still writes exactly one line", async () => {
    const { lines } = captureOutput();
    await app.listen(0, "127.0.0.1");
    const { port } = app.getHttpServer().address() as AddressInfo;

    await new Promise<void>((resolve) => {
      const clientRequest = httpRequest({ port, host: "127.0.0.1", path: "/timing-probe/stream" }, (res) => {
        res.once("data", () => {
          clientRequest.destroy();
          resolve();
        });
      });
      clientRequest.on("error", () => undefined);
      clientRequest.end();
    });
    await new Promise((resolve) => setTimeout(resolve, STREAM_WAIT_MS + 200));

    expect(readTimingLines(lines)).toHaveLength(1);
  });
});
