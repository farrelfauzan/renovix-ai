import { BadRequestException, ConflictException, Injectable, Logger } from "@nestjs/common";
import { CompanyRepository } from "../../billing/repository/company.repository";
import type { CompanyOwnershipChange } from "../../billing/types/company-ownership-change";
import { PurchaseSnapshotTransferRepository } from "../../offers/repository/purchase-snapshot-transfer.repository";
import type { DbTransaction } from "../../prisma/db-transaction";
import { TransactionService } from "../../prisma/transaction.service";
import { WorkspaceMemberRepository } from "../../workspace/repository/workspace-member.repository";
import { WorkspaceRepository } from "../../workspace/repository/workspace.repository";
import { COMPANY_MESSAGES } from "../config/company-messages";
import type { CompanyTransferRequest } from "../types/company-transfer-request";
import { CompanyRoleService } from "./company-role.service";

/**
 * RNX-56: hands a company to another member, in one transaction (option A, D615, D616). The company's owner_user_id
 * moves (a conditional update, so a stale actor or a racing transfer changes nothing: 409); every live, non-default
 * workspace of the previous owner (archived ones included) moves to the new owner with its member rows, the previous
 * owner staying an active member and the new owner becoming its owner member; the default workspace and the agents
 * stay; the company's Enterprise snapshots get one transfer row each, so the plan follows the company. A failure
 * anywhere rolls all of it back.
 */
@Injectable()
export class CompanyTransferService {
  private readonly logger = new Logger(CompanyTransferService.name);

  constructor(
    private readonly transactions: TransactionService,
    private readonly roles: CompanyRoleService,
    private readonly companies: CompanyRepository,
    private readonly workspaces: WorkspaceRepository,
    private readonly members: WorkspaceMemberRepository,
    private readonly snapshotTransfers: PurchaseSnapshotTransferRepository,
  ) {}

  /**
   * The owner or second admin hands the company to `toUserId`, an active member of one of its workspaces. 403 for
   * anyone else, 400 for the owner or a non-member, 409 when the target manages another company or the company changed
   * meanwhile.
   */
  async transfer({ actorUserId, toUserId }: CompanyTransferRequest): Promise<void> {
    const company = await this.roles.requireManagedCompany(actorUserId, "transfer");
    if (toUserId === company.ownerUserId) throw new BadRequestException(COMPANY_MESSAGES.alreadyOwner);
    const other = await this.companies.findManagedCompany(toUserId);
    if (other && other.id !== company.id) throw new ConflictException(COMPANY_MESSAGES.managesOtherCompany);
    const change = { companyId: company.id, fromUserId: company.ownerUserId, toUserId, actorUserId };
    const moved = await this.transactions.run((tx) => this.moveCompany(change, tx));
    this.logger.log(`Company ${company.id} transferred (${moved} workspaces moved), actor ${actorUserId}`);
  }

  /** The transfer's writes, in `tx`; returns the number of workspaces moved. */
  private async moveCompany(change: CompanyOwnershipChange, tx: DbTransaction): Promise<number> {
    if ((await this.companies.transferOwnership(change, tx)) === 0) throw new ConflictException(COMPANY_MESSAGES.changedMeanwhile);
    const target = await this.members.findCompanyMember({ ownerUserId: change.fromUserId, userId: change.toUserId }, tx);
    if (!target) throw new BadRequestException(COMPANY_MESSAGES.notMember);
    const workspaceIds = await this.workspaces.moveCompanyWorkspaces(change.fromUserId, change.toUserId, tx);
    await this.members.upsertActiveMembers({ workspaceIds, userId: change.fromUserId, role: "member" }, tx);
    await this.members.upsertActiveMembers({ workspaceIds, userId: change.toUserId, role: "owner" }, tx);
    await this.snapshotTransfers.createCompanyTransfers(change, tx);
    return workspaceIds.length;
  }
}
