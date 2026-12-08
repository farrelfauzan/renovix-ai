import { ConflictException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { WorkspaceRepository } from "../../workspace/repository/workspace.repository";
import { WorkspaceMemberRepository } from "../../workspace/repository/workspace-member.repository";
import { WorkspaceQuotaService } from "../../workspace/service/workspace-quota.service";
import { EntitlementService } from "../../offers/service/entitlement.service";
import { CreditPayerService } from "../../billing/service/credit-payer.service";
import type { CreditAccountOwner } from "../../billing/types/credit-account-owner";
import type { RunScope } from "../types/run-scope";
import type { RunPolicyAgent } from "../types/run-policy-agent";
import type { RunDecision } from "../types/run-decision";

/**
 * RNX-260 (D259, 77): no new run starts in a workspace with one of these statuses, for anyone. RNX-125: a deleted
 * workspace is not a status; its agents are hidden (PrismaService default filter), so they are not found (404).
 */
const CLOSED_WORKSPACE_STATUSES: readonly string[] = ["archived"];

/**
 * RNX-119 (D257): the one run policy, used by every run entry (agent chat, channel chat, reminder fire). The runner
 * may run the agent INSIDE its workspace when they own it or are a current (active) member of it and the owner's plan
 * allows collaboration (D64, WorkspaceQuotaService.isCollaborationAllowed); OUTSIDE it when the agent is public and
 * active (R17: alone); anyone else is refused (404, as for an agent they cannot see). The runner pays (their own
 * paid wallet), so the D192 active-subscription gate applies to the runner on every entry; RNX-31: unless the company
 * pool of the run's workspace pays (CreditPayerService), which skips the gate. RNX-260 (D259): the owner
 * runs an agent of any status, a collaborator or an outsider only an active one (76); no new run starts in an archived
 * workspace (77: 409 for everyone, the owner included).
 */
@Injectable()
export class AgentRunPolicyService {
  constructor(
    private readonly workspaces: WorkspaceRepository,
    private readonly workspaceMembers: WorkspaceMemberRepository,
    private readonly quotaService: WorkspaceQuotaService,
    private readonly entitlements: EntitlementService,
    private readonly payers: CreditPayerService,
  ) {}

  /** Where this runner's run of this agent happens, or null when they may not run it. */
  async findRunScope(agent: RunPolicyAgent, runnerUserId: string): Promise<RunScope | null> {
    if (await this.workspaces.findOwnedWorkspace(agent.workspaceId, runnerUserId)) return "inside";
    if (agent.status !== "active") return null;
    if (await this.isCollaborator(agent.workspaceId, runnerUserId)) return "inside";
    return agent.isPublic ? "outside" : null;
  }

  /** The run's scope; 404 "Agent not found" for an agent this runner may not run (as for an agent they cannot see). */
  async assertRunScope(agent: RunPolicyAgent, runnerUserId: string): Promise<RunScope> {
    const scope = await this.findRunScope(agent, runnerUserId);
    if (!scope) throw new NotFoundException("Agent not found");
    return scope;
  }

  /** The start of a new run: the run's scope (404 as assertRunScope), then 409 when the workspace is closed (D259, 77). */
  async assertRunStart(agent: RunPolicyAgent, runnerUserId: string): Promise<RunScope> {
    const scope = await this.assertRunScope(agent, runnerUserId);
    if (await this.isWorkspaceClosed(agent.workspaceId)) {
      throw new ConflictException("This workspace is archived: no new run can start in it");
    }
    return scope;
  }

  /**
   * The agent subscription gate (D192, D202 item 8): 403 unless the runner has a package (RNX-251: a purchase
   * snapshot, bought or granted by a code). A read only: no counter is written (RX-22b, D190); credits are charged
   * through the run's reservation.
   */
  async assertActiveSubscription(runnerUserId: string): Promise<void> {
    if (!(await this.hasPackage(runnerUserId))) {
      throw new ForbiddenException("Active subscription required to use AI Agents.");
    }
  }

  /**
   * RNX-31: the payer of this runner's run in this workspace (CreditPayerService), behind the subscription gate: 403 as
   * assertActiveSubscription when the runner pays from their own wallet; none when the company pool pays.
   */
  async assertRunPayer(runnerUserId: string, workspaceId?: string): Promise<CreditAccountOwner> {
    const payer = await this.payers.resolvePayer(runnerUserId, workspaceId);
    if (payer.companyId === undefined) await this.assertActiveSubscription(runnerUserId);
    return payer;
  }

  /**
   * The policy and the subscription gate in one answer, for an entry that skips instead of answering (a reminder).
   * RNX-31: the gate is skipped when the company pool of the agent's workspace pays.
   */
  async decideRun(agent: RunPolicyAgent, runnerUserId: string): Promise<RunDecision> {
    const scope = await this.findRunScope(agent, runnerUserId);
    if (!scope) return { allowed: false, reason: "not_runnable" };
    if (await this.isWorkspaceClosed(agent.workspaceId)) return { allowed: false, reason: "workspace_closed" };
    if (!(await this.canPay(agent.workspaceId, runnerUserId))) return { allowed: false, reason: "no_subscription" };
    return { allowed: true, scope };
  }

  /** The workspace owner (by `ownerId`), or an active member of a workspace whose owner's plan allows collaboration. */
  async isInsideWorkspace(workspaceId: string, userId: string): Promise<boolean> {
    if (await this.workspaces.findOwnedWorkspace(workspaceId, userId)) return true;
    return this.isCollaborator(workspaceId, userId);
  }

  /** An active member (not the owner) of a workspace whose owner's plan allows collaboration (D64). */
  private async isCollaborator(workspaceId: string, userId: string): Promise<boolean> {
    const member = await this.workspaceMembers.findMembership(workspaceId, userId);
    if (member?.status !== "active") return false;
    return this.quotaService.isCollaborationAllowed(workspaceId, userId);
  }

  private async isWorkspaceClosed(workspaceId: string): Promise<boolean> {
    const workspace = await this.workspaces.findWorkspaceStatus(workspaceId);
    return CLOSED_WORKSPACE_STATUSES.includes(workspace?.status ?? "");
  }

  /** RNX-31: the company pool of the workspace pays the run, or the runner has a package (D192). */
  private async canPay(workspaceId: string, runnerUserId: string): Promise<boolean> {
    const payer = await this.payers.resolvePayer(runnerUserId, workspaceId);
    return payer.companyId !== undefined || (await this.hasPackage(runnerUserId));
  }

  /** RNX-251: a package snapshot (EntitlementService: null is no package). */
  private async hasPackage(userId: string): Promise<boolean> {
    return (await this.entitlements.getForUser(userId)) !== null;
  }
}
