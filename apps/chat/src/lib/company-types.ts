/** RNX-56: a person as GET /companies/me shows them. */
export interface CompanyPerson {
  id: string;
  name: string | null;
  email: string;
}

/** RNX-56: what the signed-in user may do on their company (the server decides; chat only hides controls). */
export interface CompanyRights {
  viewUsage: boolean;
  topUp: boolean;
  transfer: boolean;
  manageSecondAdmin: boolean;
}

/** RNX-56: the company of its owner or second admin (GET /companies/me). */
export interface CompanyView {
  id: string;
  rights: CompanyRights;
  owner: CompanyPerson;
  secondAdmin: CompanyPerson | null;
  members: CompanyPerson[];
}

/** RNX-56: GET /companies/me: null for anyone who is neither the owner nor the second admin. */
export interface MyCompany {
  company: CompanyView | null;
}
