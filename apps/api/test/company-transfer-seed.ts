import type { Agent, Company, PurchaseSnapshot, User, Workspace } from "@generated/prisma/client.js";
import type { PrismaService } from "../src/app/prisma/prisma.service";
import { MODEL_TIERS } from "../src/app/offers/config/model-tiers";
import { ensureDefaultWorkspace } from "../src/app/workspace/repository/ensure-default-workspace";
import { createCompanyPool } from "./company-pool";
import { createAgent, createPackageSnapshot, createUser, createWorkspace } from "./factories";

/** RNX-56: a company ready to be transferred, as seedTransferableCompany builds it. */
export type TransferableCompany = {
  readonly owner: User;
  readonly company: Company;
  /** The owner's Enterprise snapshot: collaboration and every model tier. */
  readonly enterprise: PurchaseSnapshot;
  readonly defaultWorkspace: Workspace;
  readonly workspace: Workspace;
  readonly archived: Workspace;
  /** An active member of `workspace` (the usual transfer target). */
  readonly member: User;
  /** The owner's agent in `workspace` (built by the owner). */
  readonly agent: Agent;
};

/** RNX-56: a member row of this user in this workspace (active unless told otherwise). */
export function addWorkspaceMember(prisma: PrismaService, workspaceId: string, userId: string, status = "active", role = "member") {
  return prisma.workspaceMember.create({ data: { workspaceId, userId, role, status, joinedAt: new Date() } });
}

/**
 * RNX-56: an Enterprise owner (an Enterprise snapshot with collaboration and every tier) with a company whose pool holds
 * `poolCredits`, their default workspace, a live workspace and an archived one (each with the owner's member row), an
 * active member of the live workspace, and the owner's active agent in it.
 */
export async function seedTransferableCompany(prisma: PrismaService, { poolCredits = "1" } = {}): Promise<TransferableCompany> {
  const owner = await createUser(prisma);
  const enterprise = await createPackageSnapshot(prisma, { userId: owner.id, collaborationEnabled: true, displayOrder: 3, allowedTiers: [...MODEL_TIERS] });
  const company = await createCompanyPool(prisma, owner.id, poolCredits);
  const defaultWorkspace = await ensureDefaultWorkspace(prisma, owner.id);
  const workspace = await createWorkspace(prisma, { ownerId: owner.id });
  const archived = await createWorkspace(prisma, { ownerId: owner.id, status: "archived" });
  for (const { id } of [workspace, archived]) await addWorkspaceMember(prisma, id, owner.id, "active", "owner");
  const member = await createUser(prisma);
  await addWorkspaceMember(prisma, workspace.id, member.id);
  const agent = await createAgent(prisma, { userId: owner.id, workspaceId: workspace.id, status: "active" });
  return { owner, company, enterprise, defaultWorkspace, workspace, archived, member, agent };
}
