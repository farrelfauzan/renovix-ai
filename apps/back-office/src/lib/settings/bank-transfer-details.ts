/** The five plain-text fields of the `enterpriseBankTransfer` setting (RNX-471), as the API stores and returns them. */
export type BankTransferDetails = {
  readonly bankName: string;
  readonly accountNumber: string;
  readonly accountHolder: string;
  readonly paymentInstructions: string;
  readonly invoiceContactLine: string;
};
