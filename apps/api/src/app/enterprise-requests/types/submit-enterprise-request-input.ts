import type { SubmitEnterpriseRequestDto } from "../dto/submit-enterprise-request.dto";

/** A signed-in user's Enterprise request (RNX-32): who sends it and the company profile they typed. */
export type SubmitEnterpriseRequestInput = {
  readonly userId: string;
  readonly body: SubmitEnterpriseRequestDto;
};
