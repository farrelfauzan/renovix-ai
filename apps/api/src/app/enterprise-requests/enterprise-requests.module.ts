import { Module } from "@nestjs/common";
import { PiiRevealService } from "../admin-auth/service/pii-reveal.service";
import { CreditLedgerService } from "../billing/service/credit-ledger.service";
import { ExchangeRatesModule } from "../exchange-rates/exchange-rates.module";
import { OffersModule } from "../offers/offers.module";
import { AdminEnterpriseRequestsController } from "./controller/admin-enterprise-requests.controller";
import { EnterpriseRequestsController } from "./controller/enterprise-requests.controller";
import { AdminEnterpriseRequestsService } from "./service/admin-enterprise-requests.service";
import { EnterpriseActivationService } from "./service/enterprise-activation.service";
import { EnterpriseRequestsService } from "./service/enterprise-requests.service";

/**
 * Enterprise requests (RNX-32, slice 32a), API only: a signed-in user submits a request with their company profile
 * (POST /enterprise-requests); staff list, read, approve with a proposal and the first invoice, or reject it
 * (/admin/enterprise-requests), and mark its invoice paid, which activates the company (RNX-465). The repositories come
 * from RepositoriesModule; the purchase rate from ExchangeRatesModule; the contract and the purchase snapshot from
 * OffersModule; PiiRevealService (D56 masking) and CreditLedgerService (the pool grant) need only global providers, so
 * they are provided here (as AdminCreditsModule does) instead of importing BillingModule and its controller.
 */
@Module({
  imports: [ExchangeRatesModule, OffersModule],
  controllers: [EnterpriseRequestsController, AdminEnterpriseRequestsController],
  providers: [EnterpriseRequestsService, AdminEnterpriseRequestsService, EnterpriseActivationService, PiiRevealService, CreditLedgerService],
})
export class EnterpriseRequestsModule {}
