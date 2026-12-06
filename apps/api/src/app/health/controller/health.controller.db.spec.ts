import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { TestingModule } from "@nestjs/testing";
import { HealthController } from "./health.controller";
import { PrismaService } from "../../prisma/prisma.service";
import { createFastifyApp, createTestModule } from "../../../../test/test-module";

// RNX-142: GET /health through Fastify, written before its database call moved into a repository and unchanged
// after it. Up: 200 "ok". A database call that throws: still 200, "degraded" and "disconnected".
describe("GET /health (RNX-142)", () => {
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

    it("answers 200 with status \"ok\" and database \"connected\"", async () => {
      const actual = await app.inject({ method: "GET", url: "/health" });

      expect(actual.statusCode).toBe(200);
      expect(actual.json()).toEqual({ status: "ok", database: "connected" });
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

    afterAll(async () => {
      await app?.close();
      await moduleRef?.close();
    });

    it("answers 200 with status \"degraded\" and database \"disconnected\", having tried the database once", async () => {
      const actual = await app.inject({ method: "GET", url: "/health" });

      expect(actual.statusCode).toBe(200);
      expect(actual.json()).toEqual({ status: "degraded", database: "disconnected" });
      expect(mockExecuteRaw).toHaveBeenCalledTimes(1);
    });
  });
});
