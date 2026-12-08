import type { CompanyView } from "./company-view";

/** RNX-56: GET /companies/me: the caller's company, or null when they are neither its owner nor its second admin. */
export type MyCompany = {
  readonly company: CompanyView | null;
};
