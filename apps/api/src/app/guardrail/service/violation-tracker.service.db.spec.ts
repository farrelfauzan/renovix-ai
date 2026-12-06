import { TestingModule } from "@nestjs/testing";
import { ViolationTrackerService } from "./violation-tracker.service";
import { PrismaService } from "../../prisma/prisma.service";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createUser } from "../../../../test/factories";
import { captureLogLines } from "../../../../test/capture-log-lines";

const TRUNCATED_LENGTH = 1000;

// RNX-142: ViolationTrackerService on the test database, written before its query moved into a repository and
// unchanged after it. A violation row is written for analytics only; a failed write never reaches the caller.
describe("ViolationTrackerService.logViolation (test database, RNX-142)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: ViolationTrackerService;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({ providers: [ViolationTrackerService] }));
    service = moduleRef.get(ViolationTrackerService);
  });

  beforeEach(() => resetDatabase(prisma));

  afterEach(() => jest.restoreAllMocks());

  afterAll(() => moduleRef?.close());

  it("writes one guardrail_violations row with the action \"logged\", input and output cut to 1000 characters, and the metadata", async () => {
    const user = await createUser(prisma);
    const inputLongInput = "i".repeat(TRUNCATED_LENGTH + 50);
    const inputLongOutput = "o".repeat(TRUNCATED_LENGTH + 20);

    await service.logViolation({
      userId: user.id,
      type: "prompt_injection",
      severity: "high",
      input: inputLongInput,
      output: inputLongOutput,
      metadata: { pattern: "ignore previous instructions" },
    });

    const actualRows = await prisma.guardrailViolation.findMany();
    expect(actualRows).toHaveLength(1);
    expect(actualRows[0]).toMatchObject({
      userId: user.id,
      agentId: null,
      type: "prompt_injection",
      severity: "high",
      input: "i".repeat(TRUNCATED_LENGTH),
      output: "o".repeat(TRUNCATED_LENGTH),
      action: "logged",
      metadata: { pattern: "ignore previous instructions" },
    });
  });

  it("writes a row without input, output or metadata as nulls", async () => {
    const user = await createUser(prisma);

    await service.logViolation({ userId: user.id, type: "pii_leak", severity: "low" });

    const actualRows = await prisma.guardrailViolation.findMany();
    expect(actualRows).toHaveLength(1);
    expect(actualRows[0]).toMatchObject({ type: "pii_leak", severity: "low", input: null, output: null, metadata: null, action: "logged" });
  });

  it("a write the database refuses (no such user) resolves, writes no row, and logs the failure without the record's content", async () => {
    const capture = captureLogLines();
    const inputSecretInput = "rnx142-violation-input-content";
    const inputSecretOutput = "rnx142-violation-output-content";
    const inputSecretMetadata = "rnx142-violation-metadata-content";

    const actual = await service.logViolation({
      userId: "no-such-user",
      type: "content_policy",
      severity: "critical",
      input: inputSecretInput,
      output: inputSecretOutput,
      metadata: { note: inputSecretMetadata },
    });

    expect(actual).toBeUndefined();
    expect(await prisma.guardrailViolation.count()).toBe(0);
    const actualFailureLines = capture.lines.filter((line) => line.includes("Failed to log violation"));
    expect(actualFailureLines).toHaveLength(1);
    const allLines = capture.lines.join("\n");
    expect(allLines).not.toContain(inputSecretInput);
    expect(allLines).not.toContain(inputSecretOutput);
    expect(allLines).not.toContain(inputSecretMetadata);
  });
});
