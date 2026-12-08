import { BadRequestException, ConflictException, Injectable, Logger } from "@nestjs/common";
import { CompanyRepository } from "../../billing/repository/company.repository";
import { TransactionService } from "../../prisma/transaction.service";
import { WorkspaceMemberRepository } from "../../workspace/repository/workspace-member.repository";
import { COMPANY_MESSAGES } from "../config/company-messages";
import type { MyCompany } from "../types/my-company";
import { companyRightsOf } from "../utils/company-rights-of";
import { CompanyRoleService } from "./company-role.service";

/**
 * RNX-56: the company controls in chat besides the transfer: what the owner or second admin sees, and the second
 * admin (D591: at most one; set and cleared by the owner only; an active member of a company workspace).
 */
@Injectable()
export class CompanyAdminService {
  private readonly logger = new Logger(CompanyAdminService.name);

  constructor(
    private readonly transactions: TransactionService,
    private readonly roles: CompanyRoleService,
    private readonly companies: CompanyRepository,
    private readonly members: WorkspaceMemberRepository,
  ) {}

  /** The caller's company with their rights, its owner, second admin and members; null for anyone else. */
  async getMine(userId: string): Promise<MyCompany> {
    const company = await this.companies.findManagedCompany(userId);
    if (!company) return { company: null };
    const members = await this.members.listCompanyMembers(company.ownerUserId);
    return {
      company: {
        id: company.id,
        rights: companyRightsOf(company, userId),
        owner: company.owner,
        secondAdmin: company.secondAdmin,
        members: members.map((member) => member.user),
      },
    };
  }

  /**
   * The owner makes `userId` the second admin. 403 for anyone else, 400 for the owner or a non-member, 409 when the
   * company already has one (nothing written) or the person manages another company.
   */
  async setSecondAdmin(actorUserId: string, userId: string): Promise<void> {
    const company = await this.roles.requireManagedCompany(actorUserId, "manageSecondAdmin");
    if (userId === company.ownerUserId) throw new BadRequestException(COMPANY_MESSAGES.ownerCannotBeSecondAdmin);
    const other = await this.companies.findManagedCompany(userId);
    if (other && other.id !== company.id) throw new ConflictException(COMPANY_MESSAGES.managesOtherCompany);
    await this.transactions.run(async (tx) => {
      if (!(await this.members.findCompanyMember({ ownerUserId: company.ownerUserId, userId }, tx))) {
        throw new BadRequestException(COMPANY_MESSAGES.notMember);
      }
      if ((await this.companies.setSecondAdmin(company.id, actorUserId, userId, tx)) === 0) {
        throw new ConflictException(COMPANY_MESSAGES.secondAdminTaken);
      }
    });
    this.logger.log(`Company ${company.id}: second admin set, actor ${actorUserId}`);
  }

  /** The owner removes the second admin (none is fine). 403 for anyone else, 409 when the company changed meanwhile. */
  async clearSecondAdmin(actorUserId: string): Promise<void> {
    const company = await this.roles.requireManagedCompany(actorUserId, "manageSecondAdmin");
    if ((await this.companies.clearSecondAdmin(company.id, actorUserId)) === 0) {
      throw new ConflictException(COMPANY_MESSAGES.changedMeanwhile);
    }
    this.logger.log(`Company ${company.id}: second admin cleared, actor ${actorUserId}`);
  }
}
