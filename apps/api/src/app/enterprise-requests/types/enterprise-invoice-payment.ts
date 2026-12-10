/** RNX-465: what marking an Enterprise invoice paid writes on it: when, by which admin, and the bank transfer reference. */
export type EnterpriseInvoicePayment = {
  readonly paidAt: Date;
  readonly paidByAdminId: string;
  readonly proofReference: string;
};
