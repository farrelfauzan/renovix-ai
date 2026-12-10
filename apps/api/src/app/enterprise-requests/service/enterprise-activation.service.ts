import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import type { PackageVersion } from "@generated/prisma/client.js";
import { AdminAuditLogRepository } from "../../admin-auth/repository/admin-audit-log.repository";
import { CompanyRepository } from "../../billing/repository/company.repository";
import { CreditLedgerService } from "../../billing/service/credit-ledger.service";
import { MODEL_TIERS } from "../../offers/config/model-tiers";
import { CompanyContractRepository } from "../../offers/repository/company-contract.repository";
import { EnterpriseBundleRepository } from "../../offers/repository/enterprise-bundle.repository";
import { PackageRepository } from "../../offers/repository/package.repository";
import { CompanyContractService } from "../../offers/service/company-contract.service";
import { PurchaseSnapshotService } from "../../offers/service/purchase-snapshot.service";
import type { DbTransaction } from "../../prisma/db-transaction";
import { TransactionService } from "../../prisma/transaction.service";
import { ENTERPRISE_PACKAGE_NAME } from "../config/enterprise-package-name";
import { WHATSAPP_CHANNEL } from "../config/whatsapp-channel";
import { EnterpriseInvoiceRepository } from "../repository/enterprise-invoice.repository";
import { EnterpriseRequestRepository } from "../repository/enterprise-request.repository";
import type { EnterpriseActivation } from "../types/enterprise-activation";
import type { MarkEnterpriseInvoicePaidInput } from "../types/mark-enterprise-invoice-paid-input";
import type { PayableEnterpriseInvoice } from "../types/payable-enterprise-invoice";
import { buildEnterpriseInvoiceKey } from "../utils/build-enterprise-invoice-key";

const NOT_FOUND = "Enterprise request not found";
const NO_INVOICE = "Enterprise request has no invoice to mark paid";
const ALREADY_PAID = "Enterprise invoice is already paid";
const HAS_CONTRACT = "The requester's company already has a contract";
const SECOND_ADMIN_ELSEWHERE = "The requester is already the second admin of another company";
const NO_POOL_CREDITS = "The invoice's Enterprise bundle version has no pool credits above zero";
const AUDIT_RESOURCE = "enterprise_request";

/**
 * "Mark as paid" (RNX-465, D596, D617): staff record the first invoice paid by bank transfer, with its proof, and that
 * activates the Enterprise company, all in ONE transaction: the invoice moves from unpaid to paid (a conditional
 * update, so a second or racing call answers 409), the requester's company is created or linked (they own it), its
 * contract is written (the seat limit staff entered, every model tier, WhatsApp from the Enterprise package version's
 * channels), the bundle version's pool credits are granted to the company's pool, the owner gets a purchase snapshot of
 * the Enterprise package version priced from the invoice, and one audit row is written. A failure anywhere leaves
 * nothing written. Logs ids only.
 */
@Injectable()
export class EnterpriseActivationService {
  private readonly logger = new Logger(EnterpriseActivationService.name);

  constructor(
    private readonly requests: EnterpriseRequestRepository,
    private readonly invoices: EnterpriseInvoiceRepository,
    private readonly bundles: EnterpriseBundleRepository,
    private readonly packages: PackageRepository,
    private readonly companies: CompanyRepository,
    private readonly contractRows: CompanyContractRepository,
    private readonly contracts: CompanyContractService,
    private readonly ledger: CreditLedgerService,
    private readonly snapshots: PurchaseSnapshotService,
    private readonly auditLog: AdminAuditLogRepository,
    private readonly transactions: TransactionService,
  ) {}

  /**
   * Marks the request's invoice paid and activates the company with its audit row, in one transaction. 404 unknown
   * request; 409 no invoice, invoice already paid, the requester is the second admin of another company (D625), or the
   * company already has a contract; 400 a bundle version without
   * pool credits, a seat limit above the seatCeiling setting or no such setting. Nothing is written on any of them.
   */
  async markPaid(input: MarkEnterpriseInvoicePaidInput): Promise<void> {
    const { adminId } = input.admin;
    const paidAt = new Date();
    const activation = await this.transactions.run(async (tx) => {
      const payable = await this.findPayableInvoice(input.id, tx);
      const invoiceId = payable.invoice.id;
      if (!(await this.invoices.markPaidIfUnpaid(invoiceId, { paidAt, paidByAdminId: adminId, proofReference: input.proofReference }, tx))) throw new ConflictException(ALREADY_PAID);
      const activated = await this.activate(payable, input, tx);
      const before = { requestId: input.id, invoiceId, paidAt: null };
      const after = { requestId: input.id, invoiceId, paidAt: paidAt.toISOString(), proofReference: input.proofReference, seatLimit: input.seatLimit, ...activated };
      await this.auditLog.create({ adminId, resource: AUDIT_RESOURCE, action: "mark_paid", before, after, reason: input.reason, requestId: input.auditRequestId, effectiveAt: paidAt }, tx);
      return activated;
    });
    this.logger.log(`Enterprise request ${input.id} marked paid by admin ${adminId}: company ${activation.companyId}, contract ${activation.contractId}`);
  }

  /** The request's invoice with its bundle version's pool credits and the Enterprise package version: 404 unknown request, 409 no invoice, 400 no pool credits above zero. */
  private async findPayableInvoice(id: string, tx: DbTransaction): Promise<PayableEnterpriseInvoice> {
    const request = await this.requests.findWithRelations(id, tx);
    if (!request) throw new NotFoundException(NOT_FOUND);
    if (!request.invoice) throw new ConflictException(NO_INVOICE);
    const bundleVersion = await this.bundles.findVersionById(request.invoice.bundleVersionId, tx);
    const poolCredits = bundleVersion?.poolCreditsPerPeriod;
    if (!poolCredits || poolCredits.lte(0)) throw new BadRequestException(NO_POOL_CREDITS);
    return { ownerUserId: request.userId, invoice: request.invoice, poolCredits, packageVersion: await this.findEnterprisePackageVersion(tx) };
  }

  /** The latest version of the seeded Enterprise package (D615); without one the seed was not run, which is a server fault. */
  private async findEnterprisePackageVersion(tx: DbTransaction): Promise<PackageVersion> {
    const enterprise = await this.packages.findByName(ENTERPRISE_PACKAGE_NAME, tx);
    const version = enterprise && (await this.packages.findLatestVersion(enterprise.id, tx));
    if (!version) throw new Error(`The ${ENTERPRISE_PACKAGE_NAME} package has no version; run \`bun run seed\``);
    return version;
  }

  /** D625: 409 when the requester is the second admin of a company they don't own; activating would make them manage two. */
  private async refuseSecondAdminElsewhere(userId: string, tx: DbTransaction): Promise<void> {
    const managed = await this.companies.findManagedCompany(userId, tx);
    if (managed && managed.ownerUserId !== userId) throw new ConflictException(SECOND_ADMIN_ELSEWHERE);
  }

  /**
   * The company (created or linked; 409 when it has a contract already), its contract, the pool grant on the company's
   * paid wallet (replay key enterprise_invoice:<invoiceId>) and the owner's Enterprise snapshot priced from the invoice
   * (its credits are the version's, 0: the pool grant carries the credits).
   */
  private async activate({ ownerUserId, invoice, poolCredits, packageVersion }: PayableEnterpriseInvoice, input: MarkEnterpriseInvoicePaidInput, tx: DbTransaction): Promise<EnterpriseActivation> {
    await this.refuseSecondAdminElsewhere(ownerUserId, tx);
    const company = await this.companies.upsertOwnerCompany(ownerUserId, tx);
    if (await this.contractRows.hasContractForCompany(company.id, tx)) throw new ConflictException(HAS_CONTRACT);
    const contract = await this.contracts.createContract(
      {
        contract: { companyId: company.id, bundleVersionId: invoice.bundleVersionId, seatLimit: input.seatLimit, defaultMemberShareCredits: null, allowedTiers: [...MODEL_TIERS], graceDays: null, whatsappEnabled: packageVersion.allowedChannels.includes(WHATSAPP_CHANNEL), capPolicy: null, topUpRoles: null },
        author: { changedBy: input.admin.adminId, reason: input.reason },
      },
      tx,
    );
    const key = buildEnterpriseInvoiceKey(invoice.id);
    const entry = await this.ledger.appendEntry({ owner: { companyId: company.id }, wallet: "paid", type: "plan_grant", amount: poolCredits, memberUserId: ownerUserId, reference: key, idempotencyKey: key }, tx);
    const price = { priceUsdCents: invoice.amountUsdCents, exchangeRate: invoice.exchangeRate, exchangeRateDate: invoice.exchangeRateDate, exchangeRateSource: invoice.exchangeRateSource, priceRupiah: invoice.amountRupiah };
    const snapshot = await this.snapshots.recordPaidPurchase({ buyerUserId: ownerUserId, packageVersionId: packageVersion.id, topUpPackVersionId: null, price, paymentId: key }, tx);
    return { companyId: company.id, contractId: contract.id, ledgerEntryId: entry.id, snapshotId: snapshot.id };
  }
}
