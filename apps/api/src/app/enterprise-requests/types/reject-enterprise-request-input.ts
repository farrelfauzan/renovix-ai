/** RNX-32: an admin's rejection of an Enterprise request, with the reason stored on it. */
export type RejectEnterpriseRequestInput = {
  readonly id: string;
  readonly adminId: string;
  readonly reason: string;
};
