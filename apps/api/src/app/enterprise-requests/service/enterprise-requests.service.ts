import { ConflictException, Injectable, Logger } from "@nestjs/common";
import { CompanyContractRepository } from "../../offers/repository/company-contract.repository";
import { TransactionService } from "../../prisma/transaction.service";
import { CompanyProfileRepository } from "../repository/company-profile.repository";
import { EnterpriseRequestRepository } from "../repository/enterprise-request.repository";
import type { SubmitEnterpriseRequestInput } from "../types/submit-enterprise-request-input";
import type { SubmittedEnterpriseRequest } from "../types/submitted-enterprise-request";

/** The 409 of a requester whose company already has a contract (renewals are RNX-60). */
const ALREADY_UNDER_CONTRACT = "Your company already has an Enterprise contract";

/**
 * A signed-in user's Enterprise request (RNX-32): the company profile (created, or updated on the user's one row) and
 * one request, in one transaction. Logs ids only, never a profile field.
 */
@Injectable()
export class EnterpriseRequestsService {
  private readonly logger = new Logger(EnterpriseRequestsService.name);

  constructor(
    private readonly transactions: TransactionService,
    private readonly contracts: CompanyContractRepository,
    private readonly profiles: CompanyProfileRepository,
    private readonly requests: EnterpriseRequestRepository,
  ) {}

  /** Stores the profile and a `submitted` request; 409 with nothing stored when the requester's company has a contract. */
  async submit({ userId, body }: SubmitEnterpriseRequestInput): Promise<SubmittedEnterpriseRequest> {
    const request = await this.transactions.run(async (tx) => {
      if (await this.contracts.hasContractForCompanyAdmin(userId, tx)) throw new ConflictException(ALREADY_UNDER_CONTRACT);
      const profile = await this.profiles.upsertForUser(userId, { ...body, startTiming: body.startTiming ?? null }, tx);
      return this.requests.create({ userId, companyProfileId: profile.id }, tx);
    });
    this.logger.log(`Enterprise request ${request.id} submitted by user ${userId}`);
    return { id: request.id, status: request.status, createdAt: request.createdAt };
  }
}
