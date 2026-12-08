import type { CompanyPerson } from "./company-person";
import type { CompanyRights } from "./company-rights";

/**
 * RNX-56: the company as its owner or second admin sees it in chat: the caller's rights, the owner, the second admin
 * and the people who can be made owner or second admin (active members of the company workspaces, the owner left out).
 */
export type CompanyView = {
  readonly id: string;
  readonly rights: CompanyRights;
  readonly owner: CompanyPerson;
  readonly secondAdmin: CompanyPerson | null;
  readonly members: readonly CompanyPerson[];
};
