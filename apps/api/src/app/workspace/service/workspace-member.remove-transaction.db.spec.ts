import { TestingModule } from "@nestjs/testing";
import { WorkspaceMemberService } from "./workspace-member.service";
import { WorkspaceQuotaService } from "./workspace-quota.service";
import { WorkspaceMemberRepository } from "../repository/workspace-member.repository";
import { WorkspaceMcpConnectionRepository } from "../../mcp/repository/workspace-mcp-connection.repository";
import { PrismaService } from "../../prisma/prisma.service";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createUser, createWorkspace } from "../../../../test/factories";

// RNX-292 / RNX-391: a member set to removed (updateMember with status "removed", or removeMember) loses their MCP switches
// in the same transaction (TransactionService.run). A failure of the switch erase (which runs after the member write
// and then throws here) rolls the member write back: the role and the status stay as they were. Test database.
describe("RNX-391: WorkspaceMemberService removes a member and erases the MCP switches in one transaction (test database)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let service: WorkspaceMemberService;
  let members: WorkspaceMemberRepository;
  let mcpConnections: WorkspaceMcpConnectionRepository;
  const plantedError = new Error("rnx391 planted failure of the MCP switch erase");

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({ providers: [WorkspaceMemberService, WorkspaceQuotaService] }));
    service = moduleRef.get(WorkspaceMemberService);
    members = moduleRef.get(WorkspaceMemberRepository);
    mcpConnections = moduleRef.get(WorkspaceMcpConnectionRepository);
  });

  beforeEach(async () => {
    await resetDatabase(prisma);
  });

  afterEach(() => jest.restoreAllMocks());

  afterAll(() => moduleRef?.close());

  /** Makes the switch erase fail after the member write has run (the spy proves the write happened first). */
  const planFailingErase = () => {
    jest.spyOn(mcpConnections, "deleteMemberConnections").mockRejectedValue(plantedError);
    return jest.spyOn(members, "updateMember");
  };

  /** A workspace with an active member whose role is not the default, so a role change is visible. */
  const seed = async () => {
    const owner = await createUser(prisma);
    const workspace = await createWorkspace(prisma, { ownerId: owner.id });
    await prisma.workspaceMember.create({ data: { workspaceId: workspace.id, userId: owner.id, role: "owner", status: "active", joinedAt: new Date() } });
    const user = await createUser(prisma);
    const member = await prisma.workspaceMember.create({
      data: { workspaceId: workspace.id, userId: user.id, role: "viewer", status: "active", joinedAt: new Date("2026-01-01T00:00:00Z") },
    });
    return { workspace, member };
  };

  it("updateMember to removed: the switch erase fails → the member's role and status are unchanged", async () => {
    const { workspace, member } = await seed();
    const memberWrite = planFailingErase();

    await expect(service.updateMember(workspace.id, member.id, { role: "member", status: "removed" })).rejects.toBe(plantedError);

    expect(memberWrite).toHaveBeenCalledTimes(1);
    expect(mcpConnections.deleteMemberConnections).toHaveBeenCalledTimes(1);
    expect(await prisma.workspaceMember.findUniqueOrThrow({ where: { id: member.id } })).toEqual(member);
  });

  it("removeMember: the switch erase fails → the member's role and status are unchanged", async () => {
    const { workspace, member } = await seed();
    const memberWrite = planFailingErase();

    await expect(service.removeMember(workspace.id, member.id)).rejects.toBe(plantedError);

    expect(memberWrite).toHaveBeenCalledTimes(1);
    expect(mcpConnections.deleteMemberConnections).toHaveBeenCalledTimes(1);
    expect(await prisma.workspaceMember.findUniqueOrThrow({ where: { id: member.id } })).toEqual(member);
  });

  it("control: without the planted failure both calls set the member to removed", async () => {
    const first = await seed();
    const second = await seed();

    await service.updateMember(first.workspace.id, first.member.id, { role: "member", status: "removed" });
    await service.removeMember(second.workspace.id, second.member.id);

    expect(await prisma.workspaceMember.findUniqueOrThrow({ where: { id: first.member.id } })).toMatchObject({ role: "member", status: "removed" });
    expect(await prisma.workspaceMember.findUniqueOrThrow({ where: { id: second.member.id } })).toMatchObject({ role: "viewer", status: "removed" });
  });
});
