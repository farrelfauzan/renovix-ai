import type { EnterpriseRequestListItem } from "../types/enterprise-request-list-item";
import type { EnterpriseRequestListRow } from "../types/enterprise-request-list-row";
import { isFreeMailDomain } from "./is-free-mail-domain";

/** RNX-32: a list row with its free-mail flag added. */
export function toEnterpriseRequestListItem(row: EnterpriseRequestListRow): EnterpriseRequestListItem {
  return { ...row, isFreeMail: isFreeMailDomain(row.workEmailDomain) };
}
