import { Module } from "@nestjs/common";
import { PiiRevealService } from "../admin-auth/service/pii-reveal.service";
import { ExchangeRatesModule } from "../exchange-rates/exchange-rates.module";
import { AdminEnterpriseRequestsController } from "./controller/admin-enterprise-requests.controller";
import { EnterpriseRequestsController } from "./controller/enterprise-requests.controller";
import { AdminEnterpriseRequestsService } from "./service/admin-enterprise-requests.service";
import { EnterpriseRequestsService } from "./service/enterprise-requests.service";

/**
 * Enterprise requests (RNX-32, slice 32a), API only: a signed-in user submits a request with their company profile
 * (POST /enterprise-requests); staff list, read, approve with a proposal and the first invoice, or reject it
 * (/admin/enterprise-requests). Marking the invoice paid and activation are RNX-465. The repositories come from
 * RepositoriesModule; the purchase rate from ExchangeRatesModule; PiiRevealService (D56 masking) needs only repositories.
 */
@Module({
  imports: [ExchangeRatesModule],
  controllers: [EnterpriseRequestsController, AdminEnterpriseRequestsController],
  providers: [EnterpriseRequestsService, AdminEnterpriseRequestsService, PiiRevealService],
})
export class EnterpriseRequestsModule {}
