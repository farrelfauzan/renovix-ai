import type { CompanyAction } from "./company-action";

/** RNX-56: each company action and whether this person may do it. */
export type CompanyRights = Readonly<Record<CompanyAction, boolean>>;
