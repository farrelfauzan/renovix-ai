import { ConflictException, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { CompanyContractRepository } from "../../offers/repository/company-contract.repository";
import { TransactionService } from "../../prisma/transaction.service";
import { CompanyProfileRepository } from "../repository/company-profile.repository";
import { EnterpriseRequestRepository } from "../repository/enterprise-request.repository";
import type { SubmitEnterpriseRequestInput } from "../types/submit-enterprise-request-input";
import type { RequesterEnterpriseRequest } from "../types/requester-enterprise-request";
import type { SubmittedEnterpriseRequest } from "../types/submitted-enterprise-request";
import { toRequesterEnterpriseRequest } from "../utils/to-requester-enterprise-request";

/** The 409 of a requester whose company already has a contract (renewals are RNX-60). */
const ALREADY_UNDER_CONTRACT = "Your company already has an Enterprise contract";
/** The 404 of an unknown request and of another user's request alike: it does not reveal that it exists. */
const NOT_FOUND = "Enterprise request not found";

/**
 * A signed-in user's Enterprise request (RNX-32): the company profile (a new row per request) and one request, in one transaction. Logs ids only, never a profile field.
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
      const profile = await this.profiles.createForUser(userId, { ...body, startTiming: body.startTiming ?? null }, tx);
      return this.requests.create({ userId, companyProfileId: profile.id }, tx);
    });
    this.logger.log(`Enterprise request ${request.id} submitted by user ${userId}`);
    return { id: request.id, status: request.status, createdAt: request.createdAt };
  }

  /** RNX-471: the user's own request with its proposal and invoice (bank details, paid status); 404 for an unknown id or another user's request. */
  async findOwn(userId: string, id: string): Promise<RequesterEnterpriseRequest> {
    const request = await this.requests.findWithRelations(id);
    if (!request || request.userId !== userId) throw new NotFoundException(NOT_FOUND);
    return toRequesterEnterpriseRequest(request);
  }
}
