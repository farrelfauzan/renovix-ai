import { Module } from "@nestjs/common";
import { ConfigRegistryModule } from "../config/config-registry.module";
import { ProvidersModule } from "../providers/providers.module";
import { AdminModelPriceDiffController } from "./controller/admin-model-price-diff.controller";
import { AdminProviderModelsController } from "./controller/admin-provider-models.controller";
import { AdminProvidersController } from "./controller/admin-providers.controller";
import { AdminModelPriceDiffService } from "./service/admin-model-price-diff.service";
import { AdminProviderModelsService } from "./service/admin-provider-models.service";
import { AdminProvidersService } from "./service/admin-providers.service";

/**
 * Provider records and their models through the admin API (RX-177, D148, D149): /admin/providers and
 * /admin/providers/:providerId/models, and the price refresh's pending price diffs at /admin/models/price-diff
 * (RNX-431). No screen yet (RX-102); providers and models are never seeded.
 * ProvidersModule gives ProviderRouter for the test request. ConfigRegistryModule gives ModelRegistryService,
 * whose cache a provider write clears (RX-178); the registry depends on no part of this module (it opens keys
 * through ProviderRepository, from RepositoriesModule), so the direction is one way. The repositories (and the
 * key crypto they use) come from RepositoriesModule.
 */
@Module({
  imports: [ProvidersModule, ConfigRegistryModule],
  controllers: [AdminProvidersController, AdminProviderModelsController, AdminModelPriceDiffController],
  providers: [AdminProvidersService, AdminProviderModelsService, AdminModelPriceDiffService],
})
export class AdminProvidersModule {}
