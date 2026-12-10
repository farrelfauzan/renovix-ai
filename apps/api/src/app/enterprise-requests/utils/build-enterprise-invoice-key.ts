/**
 * RNX-465: the key of an Enterprise invoice's activation: the pool grant's replay key and reference, and the payment id
 * of the owner's purchase snapshot (unique, so one invoice activates at most one snapshot; never null, which is a code
 * grant's mark, RNX-251).
 */
export function buildEnterpriseInvoiceKey(invoiceId: string): string {
  return `enterprise_invoice:${invoiceId}`;
}
