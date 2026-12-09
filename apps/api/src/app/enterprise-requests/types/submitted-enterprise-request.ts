/** RNX-32: the answer to a submitted Enterprise request: its id, status (`submitted`) and when it was stored. */
export type SubmittedEnterpriseRequest = {
  readonly id: string;
  readonly status: string;
  readonly createdAt: Date;
};
