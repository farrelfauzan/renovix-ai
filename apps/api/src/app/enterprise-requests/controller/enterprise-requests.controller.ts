import { Body, Controller, Post, Req } from "@nestjs/common";
import { Access } from "../../../common/decorators/access.decorator";
import type { AuthenticatedRequest } from "../../../common/types/authenticated-request";
import { createInvalidBodyException } from "../../../common/utils/create-invalid-body-exception";
import { SubmitEnterpriseRequestDto } from "../dto/submit-enterprise-request.dto";
import { EnterpriseRequestsService } from "../service/enterprise-requests.service";
import type { SubmittedEnterpriseRequest } from "../types/submitted-enterprise-request";

/** POST /api/v1/enterprise-requests (RNX-32): a signed-in user asks for the Enterprise plan with their company profile. */
@Controller("enterprise-requests")
export class EnterpriseRequestsController {
  constructor(private readonly enterpriseRequests: EnterpriseRequestsService) {}

  /** Stores the profile and one request (201); 409 with nothing stored when the requester's company has a contract. */
  @Post()
  @Access({ auth: ["session"] })
  async submit(@Req() req: AuthenticatedRequest, @Body() body: unknown): Promise<SubmittedEnterpriseRequest> {
    const parsed = SubmitEnterpriseRequestDto.safeParse(body);
    if (!parsed.success) throw createInvalidBodyException(parsed.error);
    return this.enterpriseRequests.submit({ userId: req.user.userId, body: parsed.data });
  }
}
