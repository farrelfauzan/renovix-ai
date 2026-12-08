/**
 * RNX-454: whose company's seats to count (the company owner), and the person about to be added, if known (counted once
 * if they already hold a seat).
 */
export type CompanySeatsQuery = {
  readonly ownerUserId: string;
  readonly candidateUserId?: string;
};
