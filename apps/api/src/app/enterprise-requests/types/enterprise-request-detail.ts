import type { EnterpriseBankTransfer } from "../../offers/types/enterprise-bank-transfer";

/**
 * RNX-32: one Enterprise request for staff: its status and decision, the requester's company profile, the proposal (the
 * chosen bundle version; capPolicy, topUpRoles and graceDays are null, "not set", D617 Q2) and the first invoice with
 * the rate and amounts frozen at approval (D617 Q4). proposal and invoice are null until the request is approved. The
 * invoice's paidAt, paidByAdminId and proofReference stay null until staff mark it paid (RNX-465). Its bankTransfer is the
 * copy of the bank-transfer setting taken at approval (RNX-471); null only for an invoice approved before it existed.
 */
export type EnterpriseRequestDetail = {
  readonly id: string;
  readonly userId: string;
  readonly status: string;
  readonly createdAt: Date;
  readonly rejectReason: string | null;
  readonly decidedByAdminId: string | null;
  readonly decidedAt: Date | null;
  readonly profile: {
    readonly companyName: string;
    readonly industry: string;
    readonly sizeBand: string;
    readonly country: string;
    readonly timezone: string;
    readonly toolsUsed: readonly string[];
    readonly expectedSeats: number;
    readonly useCases: string;
    readonly contactName: string;
    readonly workEmail: string;
    readonly phone: string;
    readonly startTiming: string | null;
    readonly legalName: string | null;
    readonly taxId: string | null;
    readonly billingAddress: string | null;
  };
  readonly proposal: {
    readonly bundleVersionId: string;
    readonly bundleName: string;
    readonly versionNumber: number;
    readonly monthlyPriceUsdCents: number | null;
    readonly capPolicy: string | null;
    readonly topUpRoles: unknown;
    readonly graceDays: number | null;
  } | null;
  readonly invoice: {
    readonly id: string;
    readonly amountUsdCents: number;
    readonly exchangeRate: string;
    readonly exchangeRateDate: string;
    readonly exchangeRateSource: string;
    readonly amountRupiah: number;
    readonly dueAt: Date;
    readonly createdAt: Date;
    readonly paidAt: Date | null;
    readonly paidByAdminId: string | null;
    readonly proofReference: string | null;
    readonly bankTransfer: EnterpriseBankTransfer | null;
  } | null;
};
