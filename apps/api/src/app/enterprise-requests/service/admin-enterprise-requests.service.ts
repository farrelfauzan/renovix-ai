import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { AdminAuditLogRepository } from "../../admin-auth/repository/admin-audit-log.repository";
import type { Audited } from "../../admin-usage/types/audited";
import { ExchangeRateService } from "../../exchange-rates/service/exchange-rate.service";
import { EnterpriseBundleRepository } from "../../offers/repository/enterprise-bundle.repository";
import type { DbTransaction } from "../../prisma/db-transaction";
import { TransactionService } from "../../prisma/transaction.service";
import { ENTERPRISE_REQUEST_LIST_PAGE_SIZE } from "../config/enterprise-request-list-page-size";
import type { ListEnterpriseRequestsQueryDto } from "../dto/list-enterprise-requests-query.dto";
import { EnterpriseInvoiceRepository } from "../repository/enterprise-invoice.repository";
import { EnterpriseRequestRepository } from "../repository/enterprise-request.repository";
import type { ApproveEnterpriseRequestInput } from "../types/approve-enterprise-request-input";
import type { EnterpriseRequestDecision } from "../types/enterprise-request-decision";
import type { EnterpriseRequestDetail } from "../types/enterprise-request-detail";
import type { EnterpriseRequestPage } from "../types/enterprise-request-page";
import type { PricedBundleVersion } from "../types/priced-bundle-version";
import type { RejectEnterpriseRequestInput } from "../types/reject-enterprise-request-input";
import { buildEnterpriseInvoiceTerms } from "../utils/build-enterprise-invoice-terms";
import { toEnterpriseRequestDetail } from "../utils/to-enterprise-request-detail";
import { toEnterpriseRequestListItem } from "../utils/to-enterprise-request-list-item";

const NOT_FOUND = "Enterprise request not found";
const ALREADY_DECIDED = "Enterprise request is already decided";
const NO_PRICED_VERSION = "Unknown Enterprise bundle version, or it has no monthly price";
const AUDIT_RESOURCE = "enterprise_request";

/**
 * Enterprise requests for staff (RNX-32): the list with its review flags, the detail, approval with a proposal and the
 * first invoice (D617), and rejection. A decision is one conditional update from `submitted`, so a second decision, or
 * one racing the first, answers 409 and writes nothing. Approval activates nothing (D596): no company, contract, pool or
 * snapshot. Logs ids only.
 */
@Injectable()
export class AdminEnterpriseRequestsService {
  private readonly logger = new Logger(AdminEnterpriseRequestsService.name);

  constructor(
    private readonly requests: EnterpriseRequestRepository,
    private readonly invoices: EnterpriseInvoiceRepository,
    private readonly bundles: EnterpriseBundleRepository,
    private readonly exchangeRates: ExchangeRateService,
    private readonly transactions: TransactionService,
    private readonly auditLog: AdminAuditLogRepository,
  ) {}

  /** One page (ENTERPRISE_REQUEST_LIST_PAGE_SIZE), newest first, flags from one grouped query; a page past the end is empty. */
  async list({ page, status }: ListEnterpriseRequestsQueryDto): Promise<EnterpriseRequestPage> {
    const offset = (page - 1) * ENTERPRISE_REQUEST_LIST_PAGE_SIZE;
    const rows = await this.requests.findListRows({ status, limit: ENTERPRISE_REQUEST_LIST_PAGE_SIZE + 1, offset });
    const items = rows.slice(0, ENTERPRISE_REQUEST_LIST_PAGE_SIZE).map(toEnterpriseRequestListItem);
    return { page, pageSize: ENTERPRISE_REQUEST_LIST_PAGE_SIZE, hasMore: rows.length > ENTERPRISE_REQUEST_LIST_PAGE_SIZE, items };
  }

  /** One request with its profile, proposal and invoice as stored; 404 when it does not exist. */
  async detail(id: string, tx?: DbTransaction): Promise<EnterpriseRequestDetail> {
    const request = await this.requests.findWithRelations(id, tx);
    if (!request) throw new NotFoundException(NOT_FOUND);
    return toEnterpriseRequestDetail(request);
  }

  /**
   * Approves a submitted request with a proposal naming this bundle version and creates its first invoice (one month at
   * the version's USD price x the purchase rate, frozen, due in 7 days), with the audit row, in one short transaction.
   * The rate is read first, outside any transaction (it may refresh from the source). 404 unknown request, 409 already
   * decided, 400 unknown or unpriced version, 503 without a usable rate; nothing is written on any of them.
   */
  async approve(input: ApproveEnterpriseRequestInput): Promise<EnterpriseRequestDetail> {
    const version = await this.findApprovableVersion(input);
    const approvedAt = new Date();
    const terms = buildEnterpriseInvoiceTerms({
      monthlyPriceUsdCents: version.monthlyPriceUsdCents,
      purchaseRate: await this.exchangeRates.getPurchaseRate(),
      approvedAt,
    });
    const invoiceId = await this.transactions.run(async (tx) => {
      await this.decideOrConflict(input.id, { status: "approved", decidedByAdminId: input.adminId, decidedAt: approvedAt, proposedBundleVersionId: version.id }, tx);
      const invoice = await this.invoices.create({ requestId: input.id, bundleVersionId: version.id, ...terms }, tx);
      const after = { requestId: input.id, status: "approved", bundleVersionId: version.id, invoiceId: invoice.id };
      await this.auditLog.create({ adminId: input.adminId, resource: AUDIT_RESOURCE, action: "approve", before: { requestId: input.id, status: "submitted" }, after, reason: "", requestId: input.auditRequestId, effectiveAt: approvedAt }, tx);
      return invoice.id;
    });
    this.logger.log(`Enterprise request ${input.id} approved by admin ${input.adminId} with bundle version ${version.id}, invoice ${invoiceId}`);
    return this.detail(input.id);
  }

  /** Rejects a submitted request with the reason, in the route's audit transaction. 404 unknown, 409 already decided. */
  async reject({ id, adminId, reason }: RejectEnterpriseRequestInput, tx: DbTransaction): Promise<Audited<EnterpriseRequestDetail>> {
    if (!(await this.requests.findById(id, tx))) throw new NotFoundException(NOT_FOUND);
    await this.decideOrConflict(id, { status: "rejected", decidedByAdminId: adminId, decidedAt: new Date(), rejectReason: reason }, tx);
    this.logger.log(`Enterprise request ${id} rejected by admin ${adminId}`);
    const change = { before: { requestId: id, status: "submitted" }, after: { requestId: id, status: "rejected" }, reason };
    return { result: await this.detail(id, tx), change };
  }

  /** The version to propose for a request that is still submitted: 404 unknown request, 409 decided, 400 unknown or unpriced version. */
  private async findApprovableVersion({ id, bundleVersionId }: ApproveEnterpriseRequestInput): Promise<PricedBundleVersion> {
    const request = await this.requests.findById(id);
    if (!request) throw new NotFoundException(NOT_FOUND);
    if (request.status !== "submitted") throw new ConflictException(ALREADY_DECIDED);
    const version = await this.bundles.findVersionById(bundleVersionId);
    if (!version || version.monthlyPriceUsdCents === null) throw new BadRequestException(NO_PRICED_VERSION);
    return { id: version.id, monthlyPriceUsdCents: version.monthlyPriceUsdCents };
  }

  /** The conditional update from `submitted`; 409 when the request was decided in the meantime. */
  private async decideOrConflict(id: string, decision: EnterpriseRequestDecision, tx: DbTransaction): Promise<void> {
    if (!(await this.requests.decideIfSubmitted(id, decision, tx))) throw new ConflictException(ALREADY_DECIDED);
  }
}
