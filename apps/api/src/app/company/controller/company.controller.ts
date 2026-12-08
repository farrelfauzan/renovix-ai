import { Body, Controller, Delete, Get, HttpCode, Post, Put, Req } from "@nestjs/common";
import { Access } from "../../../common/decorators/access.decorator";
import type { AuthenticatedRequest } from "../../../common/types/authenticated-request";
import { createInvalidBodyException } from "../../../common/utils/create-invalid-body-exception";
import { SetSecondAdminSchema } from "../dto/set-second-admin.dto";
import { TransferCompanySchema } from "../dto/transfer-company.dto";
import { CompanyAdminService } from "../service/company-admin.service";
import { CompanyTransferService } from "../service/company-transfer.service";
import type { MyCompany } from "../types/my-company";

/**
 * RNX-56: the chat company controls of an Enterprise owner and second admin: GET /api/v1/companies/me, the transfer
 * and the second admin. Every permission is decided on the server (CompanyRoleService); chat only hides the controls.
 */
@Controller("companies")
@Access({ auth: ["session"] })
export class CompanyController {
  constructor(
    private readonly admin: CompanyAdminService,
    private readonly transfers: CompanyTransferService,
  ) {}

  /** The caller's company (their rights, owner, second admin, members), or `{ company: null }`. */
  @Get("me")
  getMine(@Req() req: AuthenticatedRequest): Promise<MyCompany> {
    return this.admin.getMine(req.user.userId);
  }

  /** Hands the company to an active member of its workspaces (the owner or the second admin). */
  @Post("me/transfer")
  @HttpCode(204)
  async transfer(@Body() body: unknown, @Req() req: AuthenticatedRequest): Promise<void> {
    const parsed = TransferCompanySchema.safeParse(body);
    if (!parsed.success) throw createInvalidBodyException(parsed.error);
    await this.transfers.transfer({ actorUserId: req.user.userId, toUserId: parsed.data.toUserId });
  }

  /** Makes an active member the company's second admin (the owner only; one at most). */
  @Put("me/second-admin")
  @HttpCode(204)
  async setSecondAdmin(@Body() body: unknown, @Req() req: AuthenticatedRequest): Promise<void> {
    const parsed = SetSecondAdminSchema.safeParse(body);
    if (!parsed.success) throw createInvalidBodyException(parsed.error);
    await this.admin.setSecondAdmin(req.user.userId, parsed.data.userId);
  }

  /** Removes the company's second admin (the owner only). */
  @Delete("me/second-admin")
  @HttpCode(204)
  async clearSecondAdmin(@Req() req: AuthenticatedRequest): Promise<void> {
    await this.admin.clearSecondAdmin(req.user.userId);
  }
}
