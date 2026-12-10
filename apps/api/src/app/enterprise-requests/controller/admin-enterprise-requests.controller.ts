import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Query, Req } from "@nestjs/common";
import { Access } from "../../../common/decorators/access.decorator";
import { createInvalidBodyException } from "../../../common/utils/create-invalid-body-exception";
import { AdminAudit } from "../../admin-auth/decorator/admin-audit.decorator";
import type { AdminRequest } from "../../admin-auth/types/admin-request";
import type { AuditedAdminRequest } from "../../admin-auth/types/audited-admin-request";
import { ApproveEnterpriseRequestDto } from "../dto/approve-enterprise-request.dto";
import { ListEnterpriseRequestsQueryDto } from "../dto/list-enterprise-requests-query.dto";
import { MarkEnterpriseInvoicePaidDto } from "../dto/mark-enterprise-invoice-paid.dto";
import { RejectEnterpriseRequestDto } from "../dto/reject-enterprise-request.dto";
import { AdminEnterpriseRequestsService } from "../service/admin-enterprise-requests.service";
import { EnterpriseActivationService } from "../service/enterprise-activation.service";
import type { EnterpriseRequestDetail } from "../types/enterprise-request-detail";
import type { EnterpriseRequestPage } from "../types/enterprise-request-page";

/**
 * Enterprise requests in the back office (RNX-32), API only (the screens are RNX-467). Under
 * /api/v1/admin/enterprise-requests: the list and the detail need `enterprise_requests:read`; approve and reject need
 * `enterprise_requests:write` (D597). Both decisions are audited: reject through the hook, approve with its own audit row
 * written in its short transaction, because its exchange rate may be fetched from the source first (no transaction is
 * open during that call). Mark as paid (RNX-465) needs `credits:adjust` (D597) and a re-authentication; it activates
 * the company and writes its own audit row in the one transaction of the activation.
 */
@Controller("admin/enterprise-requests")
export class AdminEnterpriseRequestsController {
  constructor(
    private readonly enterpriseRequests: AdminEnterpriseRequestsService,
    private readonly activation: EnterpriseActivationService,
  ) {}

  /** One page of requests, newest first, with the free-mail, domain-match and same-domain sign-up flags; `status` filters, `page` from 1. */
  @Get()
  @Access({ auth: ["staff"], permissions: ["enterprise_requests:read"] })
  list(@Query() query: unknown): Promise<EnterpriseRequestPage> {
    const parsed = ListEnterpriseRequestsQueryDto.safeParse(query);
    if (!parsed.success) throw new BadRequestException(parsed.error.flatten());
    return this.enterpriseRequests.list(parsed.data);
  }

  /** One request with its company profile (contact masked without `users:read_pii`), proposal and invoice; 404 when it does not exist. */
  @Get(":id")
  @Access({ auth: ["staff"], permissions: ["enterprise_requests:read"] })
  detail(@Param("id") id: string, @Req() req: AdminRequest): Promise<EnterpriseRequestDetail> {
    return this.enterpriseRequests.detail(id, req.admin);
  }

  /** "Approve and send proposal" (`{ bundleVersionId }`): the proposal and the first invoice; activates nothing. */
  @Post(":id/approve")
  @HttpCode(200)
  @Access({ auth: ["staff"], permissions: ["enterprise_requests:write"] })
  @AdminAudit({ exempt: true, reason: "the exchange rate may be fetched from its source, outside a transaction; the handler writes its own audit row" })
  async approve(@Param("id") id: string, @Body() body: unknown, @Req() req: AdminRequest): Promise<EnterpriseRequestDetail> {
    const parsed = ApproveEnterpriseRequestDto.safeParse(body);
    if (!parsed.success) throw createInvalidBodyException(parsed.error);
    return this.enterpriseRequests.approve({ id, admin: req.admin, bundleVersionId: parsed.data.bundleVersionId, auditRequestId: req.id });
  }

  /** Rejects a submitted request (`{ reason }`, stored on the request and on the audit row). */
  @Post(":id/reject")
  @HttpCode(200)
  @Access({ auth: ["staff"], permissions: ["enterprise_requests:write"] })
  @AdminAudit({ resource: "enterprise_request", action: "reject" })
  async reject(@Param("id") id: string, @Body() body: unknown, @Req() req: AuditedAdminRequest): Promise<EnterpriseRequestDetail> {
    const parsed = RejectEnterpriseRequestDto.safeParse(body);
    if (!parsed.success) throw createInvalidBodyException(parsed.error);
    const { result, change } = await this.enterpriseRequests.reject({ id, admin: req.admin, reason: parsed.data.reason }, req.audit.tx);
    req.audit.record(change);
    return result;
  }

  /**
   * "Mark as paid" (`{ proofReference, reason, seatLimit }`, D596, D617): the first invoice paid by bank transfer, and
   * the activation (company, contract with the entered seat limit, pool grant, the owner's Enterprise snapshot) in one
   * transaction; returns the request with the invoice's payment.
   */
  @Post(":id/mark-paid")
  @HttpCode(200)
  @Access({ auth: ["staff"], permissions: ["credits:adjust"], reauth: true })
  @AdminAudit({ exempt: true, reason: "the activation runs in its own transaction; the handler writes its own audit row in it" })
  async markPaid(@Param("id") id: string, @Body() body: unknown, @Req() req: AdminRequest): Promise<EnterpriseRequestDetail> {
    const parsed = MarkEnterpriseInvoicePaidDto.safeParse(body);
    if (!parsed.success) throw createInvalidBodyException(parsed.error);
    await this.activation.markPaid({ id, admin: req.admin, ...parsed.data, auditRequestId: req.id });
    return this.enterpriseRequests.detail(id, req.admin);
  }
}
