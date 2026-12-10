/** RNX-32: one page of the back-office Enterprise request list: the optional status filter, the page size and the offset. */
export type EnterpriseRequestListQuery = {
  readonly status?: string;
  readonly limit: number;
  readonly offset: number;
};
