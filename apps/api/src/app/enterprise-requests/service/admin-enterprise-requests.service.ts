import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { AdminAuditLogRepository } from "../../admin-auth/repository/admin-audit-log.repository";
import { PiiRevealService } from "../../admin-auth/service/pii-reveal.service";
import type { AdminIdentity } from "../../admin-auth/types/admin-identity";
import type { Audited } from "../../admin-usage/types/audited";
import { ExchangeRateService } from "../../exchange-rates/service/exchange-rate.service";
import { EnterpriseBundleRepository } from "../../offers/repository/enterprise-bundle.repository";
import { PlatformSettingsService } from "../../offers/service/platform-settings.service";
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
const NO_PRICED_VERSION = "Unknown Enterprise bundle version, or it has no monthly price or no pool credits above zero";
const NO_BANK_DETAILS = "Set the bank-transfer details in Settings before approving";
const AUDIT_RESOURCE = "enterprise_request";

/**
 * Enterprise requests for staff (RNX-32): the list with its review flags, the detail, approval with a proposal and the
 * first invoice (D617), and rejection. A decision is one conditional update from `submitted`, so a second decision, or
 * one racing the first, answers 409 and writes nothing. Approval activates nothing (D596): no company, contract, pool or
 * snapshot. The contact's name, work email and phone are masked for a role without `users:read_pii` (D56). Logs ids only.
 */
@Injectable()
export class AdminEnterpriseRequestsService {
  private readonly logger = new Logger(AdminEnterpriseRequestsService.name);

  constructor(
    private readonly requests: EnterpriseRequestRepository,
    private readonly invoices: EnterpriseInvoiceRepository,
    private readonly bundles: EnterpriseBundleRepository,
    private readonly exchangeRates: ExchangeRateService,
    private readonly settings: PlatformSettingsService,
    private readonly transactions: TransactionService,
    private readonly auditLog: AdminAuditLogRepository,
    private readonly pii: PiiRevealService,
  ) {}

  /** One page (ENTERPRISE_REQUEST_LIST_PAGE_SIZE), newest first, flags from one grouped query; a page past the end is empty. */
  async list({ page, status }: ListEnterpriseRequestsQueryDto): Promise<EnterpriseRequestPage> {
    const offset = (page - 1) * ENTERPRISE_REQUEST_LIST_PAGE_SIZE;
    const rows = await this.requests.findListRows({ status, limit: ENTERPRISE_REQUEST_LIST_PAGE_SIZE + 1, offset });
    const items = rows.slice(0, ENTERPRISE_REQUEST_LIST_PAGE_SIZE).map(toEnterpriseRequestListItem);
    return { page, pageSize: ENTERPRISE_REQUEST_LIST_PAGE_SIZE, hasMore: rows.length > ENTERPRISE_REQUEST_LIST_PAGE_SIZE, items };
  }

  /** One request with its profile (contact masked without `users:read_pii`), proposal and invoice as stored; 404 when it does not exist. */
  async detail(id: string, admin: AdminIdentity, tx?: DbTransaction): Promise<EnterpriseRequestDetail> {
    const request = await this.requests.findWithRelations(id, tx);
    if (!request) throw new NotFoundException(NOT_FOUND);
    return toEnterpriseRequestDetail(request, await this.pii.holdsReadPii(admin));
  }

  /**
   * Approves a submitted request with a proposal naming this bundle version and creates its first invoice (one month at
   * the version's USD price x the purchase rate, frozen, due in 7 days), with the audit row, in one short transaction.
   * The rate is read first, outside any transaction (it may refresh from the source). 404 unknown request, 409 already
   * decided, 400 unknown, unpriced or 0-USD version, or one without pool credits above zero (D624), 503 without a
   * usable rate, 409 while the bank-transfer details are not set in Settings (RNX-471); nothing is written on any of
   * them. The invoice keeps a copy of the details read in the same transaction.
   */
  async approve(input: ApproveEnterpriseRequestInput): Promise<EnterpriseRequestDetail> {
    const { adminId } = input.admin;
    const version = await this.findApprovableVersion(input);
    const approvedAt = new Date();
    const terms = buildEnterpriseInvoiceTerms({
      monthlyPriceUsdCents: version.monthlyPriceUsdCents,
      purchaseRate: await this.exchangeRates.getPurchaseRate(),
      approvedAt,
    });
    const invoiceId = await this.transactions.run(async (tx) => {
      const bankTransfer = await this.settings.getSetting("enterpriseBankTransfer", tx);
      if (bankTransfer === null) throw new ConflictException(NO_BANK_DETAILS);
      await this.decideOrConflict(input.id, { status: "approved", decidedByAdminId: adminId, decidedAt: approvedAt, proposedBundleVersionId: version.id }, tx);
      const invoice = await this.invoices.create({ requestId: input.id, bundleVersionId: version.id, ...terms, bankTransfer }, tx);
      const after = { requestId: input.id, status: "approved", bundleVersionId: version.id, invoiceId: invoice.id };
      await this.auditLog.create({ adminId, resource: AUDIT_RESOURCE, action: "approve", before: { requestId: input.id, status: "submitted" }, after, reason: "", requestId: input.auditRequestId, effectiveAt: approvedAt }, tx);
      return invoice.id;
    });
    this.logger.log(`Enterprise request ${input.id} approved by admin ${adminId} with bundle version ${version.id}, invoice ${invoiceId}`);
    return this.detail(input.id, input.admin);
  }

  /** Rejects a submitted request with the reason, in the route's audit transaction. 404 unknown, 409 already decided. */
  async reject({ id, admin, reason }: RejectEnterpriseRequestInput, tx: DbTransaction): Promise<Audited<EnterpriseRequestDetail>> {
    if (!(await this.requests.findById(id, tx))) throw new NotFoundException(NOT_FOUND);
    await this.decideOrConflict(id, { status: "rejected", decidedByAdminId: admin.adminId, decidedAt: new Date(), rejectReason: reason }, tx);
    this.logger.log(`Enterprise request ${id} rejected by admin ${admin.adminId}`);
    const change = { before: { requestId: id, status: "submitted" }, after: { requestId: id, status: "rejected" }, reason };
    return { result: await this.detail(id, admin, tx), change };
  }

  /**
   * The version to propose for a request that is still submitted: 404 unknown request, 409 decided, 400 unknown,
   * unpriced or 0-USD version (no Rp 0 invoice, D622), or one whose pool credits are not set or 0 (nothing to grant at
   * activation, D624).
   */
  private async findApprovableVersion({ id, bundleVersionId }: ApproveEnterpriseRequestInput): Promise<PricedBundleVersion> {
    const request = await this.requests.findById(id);
    if (!request) throw new NotFoundException(NOT_FOUND);
    if (request.status !== "submitted") throw new ConflictException(ALREADY_DECIDED);
    const version = await this.bundles.findVersionById(bundleVersionId);
    if (!version || version.monthlyPriceUsdCents === null || version.monthlyPriceUsdCents <= 0) throw new BadRequestException(NO_PRICED_VERSION);
    if (version.poolCreditsPerPeriod === null || version.poolCreditsPerPeriod.lte(0)) throw new BadRequestException(NO_PRICED_VERSION);
    return { id: version.id, monthlyPriceUsdCents: version.monthlyPriceUsdCents };
  }

  /** The conditional update from `submitted`; 409 when the request was decided in the meantime. */
  private async decideOrConflict(id: string, decision: EnterpriseRequestDecision, tx: DbTransaction): Promise<void> {
    if (!(await this.requests.decideIfSubmitted(id, decision, tx))) throw new ConflictException(ALREADY_DECIDED);
  }
}
