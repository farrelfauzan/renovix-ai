import { ForbiddenException, Injectable } from "@nestjs/common";
import { CompanyRepository } from "../../billing/repository/company.repository";
import { COMPANY_MESSAGES } from "../config/company-messages";
import type { CompanyAction } from "../types/company-action";
import { companyRightsOf } from "../utils/company-rights-of";

/**
 * RNX-56: the one company-role check every company action uses (D590, D591): it reads the companies row only and
 * applies companyRightsOf. RNX-38's usage view and RNX-464's top-up call canDo; the transfer and the second-admin
 * controls call requireManagedCompany.
 */
@Injectable()
export class CompanyRoleService {
  constructor(private readonly companies: CompanyRepository) {}

  /** Whether this user may do this action on this company; false for an unknown company. */
  async canDo(userId: string, companyId: string, action: CompanyAction): Promise<boolean> {
    const company = await this.companies.findCompany(companyId);
    return company ? companyRightsOf(company, userId)[action] : false;
  }

  /**
   * The company this user owns or is the second admin of, with its owner and second admin, when this user may do this
   * action on it; 403 otherwise (also when they manage no company).
   */
  async requireManagedCompany(userId: string, action: CompanyAction) {
    const company = await this.companies.findManagedCompany(userId);
    if (company && companyRightsOf(company, userId)[action]) return company;
    throw new ForbiddenException(action === "manageSecondAdmin" ? COMPANY_MESSAGES.ownerOnly : COMPANY_MESSAGES.forbidden);
  }
}
