import type { EnterpriseRequestListItem } from "./enterprise-request-list-item";

/** One page of the back-office Enterprise request list (RNX-32): `hasMore` is true when a next page has requests. */
export type EnterpriseRequestPage = {
  readonly page: number;
  readonly pageSize: number;
  readonly hasMore: boolean;
  readonly items: readonly EnterpriseRequestListItem[];
};
