import { Body, Controller, Get, Param, Post, Req } from "@nestjs/common";
import { Access } from "../../../common/decorators/access.decorator";
import type { AuthenticatedRequest } from "../../../common/types/authenticated-request";
import { createInvalidBodyException } from "../../../common/utils/create-invalid-body-exception";
import { SubmitEnterpriseRequestDto } from "../dto/submit-enterprise-request.dto";
import { EnterpriseRequestsService } from "../service/enterprise-requests.service";
import type { RequesterEnterpriseRequest } from "../types/requester-enterprise-request";
import type { SubmittedEnterpriseRequest } from "../types/submitted-enterprise-request";

/**
 * /api/v1/enterprise-requests: a signed-in user asks for the Enterprise plan with their company profile (RNX-32) and reads
 * their own request with the invoice's bank-transfer details (RNX-471).
 */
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

  /** The signed-in user's own request, with its proposal and invoice; 404 for another user's request, 401 without a session. */
  @Get(":id")
  @Access({ auth: ["session"] })
  findOwn(@Req() req: AuthenticatedRequest, @Param("id") id: string): Promise<RequesterEnterpriseRequest> {
    return this.enterpriseRequests.findOwn(req.user.userId, id);
  }
}
