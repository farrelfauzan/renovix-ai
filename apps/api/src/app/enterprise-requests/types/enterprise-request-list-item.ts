/**
 * RNX-32 (Q9): one Enterprise request in the back-office list, with the review flags: the work email is on a free-mail
 * domain, its domain matches the requester's sign-up email's, and how many users signed up with that domain. No DNS
 * lookup. The list shows the work email's domain only; the full profile is on the detail.
 */
export type EnterpriseRequestListItem = {
  readonly id: string;
  readonly status: string;
  readonly createdAt: Date;
  readonly companyName: string;
  readonly workEmailDomain: string;
  readonly isFreeMail: boolean;
  readonly domainMatchesSignUp: boolean;
  readonly sameDomainSignUps: number;
};
