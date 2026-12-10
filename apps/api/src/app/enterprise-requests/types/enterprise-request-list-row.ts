/**
 * RNX-32: one row of the back-office Enterprise request list as the grouped query returns it. Domains are the part after
 * the `@`, lower-cased; sameDomainSignUps counts the users whose sign-up email has the work email's domain.
 */
export type EnterpriseRequestListRow = {
  readonly id: string;
  readonly status: string;
  readonly createdAt: Date;
  readonly companyName: string;
  readonly workEmailDomain: string;
  readonly domainMatchesSignUp: boolean;
  readonly sameDomainSignUps: number;
};
