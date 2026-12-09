/** RNX-56: the refusals of the company controls (no person's data in them). */
export const COMPANY_MESSAGES = {
  forbidden: "Only the company's owner or second admin can do this.",
  ownerOnly: "Only the company's owner can do this.",
  alreadyOwner: "This person already owns the company.",
  notMember: "Choose an active member of one of the company's workspaces.",
  managesOtherCompany: "This person already manages another company.",
  changedMeanwhile: "The company changed meanwhile. Reload and try again.",
  secondAdminTaken: "The company already has a second admin. Remove them first.",
  ownerCannotBeSecondAdmin: "The owner cannot also be the second admin.",
} as const;
