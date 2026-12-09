import type { CompanyRights } from "../types/company-rights";
import type { CompanyRoles } from "../types/company-roles";

/**
 * RNX-56: the one company-role rule (D590, D591). The owner may view usage, top up, transfer and manage the second
 * admin; the second admin may top up and transfer, never view usage; anyone else may do none of these.
 */
export function companyRightsOf(company: CompanyRoles, userId: string): CompanyRights {
  const isOwner = company.ownerUserId === userId;
  const isSecondAdmin = company.secondAdminUserId === userId;
  return { viewUsage: isOwner, topUp: isOwner || isSecondAdmin, transfer: isOwner || isSecondAdmin, manageSecondAdmin: isOwner };
}
