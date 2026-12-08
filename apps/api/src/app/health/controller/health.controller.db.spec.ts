import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { TestingModule } from "@nestjs/testing";
import { HealthController } from "./health.controller";
import { PrismaService } from "../../prisma/prisma.service";
import { createFastifyApp, createTestModule } from "../../../../test/test-module";

// RNX-142 / RNX-73: the health endpoints through Fastify. GET /health is the alive check: 200 {"status":"ok"} and no
// database call, whatever the database does. GET /health/ready is the ready check: 200 "connected" when the database
// answers, 503 {"database":"disconnected"} when the call throws.
describe("GET /health and GET /health/ready (RNX-142, RNX-73)", () => {
  describe("the database answers (test database)", () => {
    let moduleRef: TestingModule;
    let app: NestFastifyApplication;

    beforeAll(async () => {
      ({ moduleRef } = await createTestModule({ controllers: [HealthController] }));
      app = await createFastifyApp(moduleRef);
    });

    afterAll(async () => {
      await app?.close();
      await moduleRef?.close();
    });

    it("alive answers 200 with status \"ok\"", async () => {
      const actual = await app.inject({ method: "GET", url: "/health" });

      expect(actual.statusCode).toBe(200);
      expect(actual.json()).toEqual({ status: "ok" });
    });

    it("ready answers 200 with database \"connected\"", async () => {
      const actual = await app.inject({ method: "GET", url: "/health/ready" });

      expect(actual.statusCode).toBe(200);
      expect(actual.json()).toEqual({ database: "connected" });
    });
  });

  describe("the database call throws", () => {
    let moduleRef: TestingModule;
    let app: NestFastifyApplication;
    const mockExecuteRaw = jest.fn(async () => {
      throw new Error("connect ECONNREFUSED 127.0.0.1:5432");
    });

    beforeAll(async () => {
      ({ moduleRef } = await createTestModule({ controllers: [HealthController] }, (builder) =>
        builder.overrideProvider(PrismaService).useValue({ $executeRaw: mockExecuteRaw }),
      ));
      app = await createFastifyApp(moduleRef);
    });

    beforeEach(() => mockExecuteRaw.mockClear());

    afterAll(async () => {
      await app?.close();
      await moduleRef?.close();
    });

    it("alive still answers 200 with status \"ok\", without trying the database", async () => {
      const actual = await app.inject({ method: "GET", url: "/health" });

      expect(actual.statusCode).toBe(200);
      expect(actual.json()).toEqual({ status: "ok" });
      expect(mockExecuteRaw).not.toHaveBeenCalled();
    });

    it("ready answers 503 with database \"disconnected\", having tried the database once", async () => {
      const actual = await app.inject({ method: "GET", url: "/health/ready" });

      expect(actual.statusCode).toBe(503);
      expect(actual.json()).toEqual({ database: "disconnected" });
      expect(mockExecuteRaw).toHaveBeenCalledTimes(1);
    });
  });
});
