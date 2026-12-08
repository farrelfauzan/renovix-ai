/**
 * RNX-56: what the company-role check decides (D590, D591). RNX-38's usage view asks for "viewUsage" and RNX-464's
 * top-up for "topUp"; "manageSecondAdmin" is setting or clearing the second admin (the owner's only).
 */
export type CompanyAction = "viewUsage" | "topUp" | "transfer" | "manageSecondAdmin";
