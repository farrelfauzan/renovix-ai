import { TestingModule } from "@nestjs/testing";
import { PrismaService } from "../../prisma/prisma.service";
import { ModelRegistryService } from "../model-registry.service";
import { createTestModule } from "../../../../test/test-module";
import { resetDatabase } from "../../../../test/test-database";
import { createResolvableModel } from "../../../../test/provider-model";

// RNX-142: the registry's tier rate and markup reads (tier_rates, app_configs) on the test database, written before
// those reads moved into the repositories and unchanged after it. The model reads are covered by
// model-registry-list.db.spec.ts and model-registry-cheapest.db.spec.ts.
describe("ModelRegistryService tier rates and markup (test database, RNX-142)", () => {
  let moduleRef: TestingModule;
  let prisma: PrismaService;
  let registry: ModelRegistryService;

  beforeAll(async () => {
    ({ moduleRef, prisma } = await createTestModule({ providers: [ModelRegistryService] }));
    registry = moduleRef.get(ModelRegistryService);
  });

  beforeEach(() => resetDatabase(prisma));

  afterAll(() => moduleRef?.close());

  it("loads each tier's rates from tier_rates; a tier without a row has none", async () => {
    await prisma.tierRate.create({
      data: { tier: "standard", inputCreditsPerToken: "1.5", cachedCreditsPerToken: "0.25", outputCreditsPerToken: "4" },
    });
    await prisma.tierRate.create({
      data: { tier: "advanced", inputCreditsPerToken: "5", cachedCreditsPerToken: "6", outputCreditsPerToken: "4" },
    });

    await registry.refresh();

    const actualStandard = await registry.getTierRates("standard");
    const actualAdvanced = await registry.getTierRates("advanced");
    expect([actualStandard?.inputCreditsPerToken, actualStandard?.cachedCreditsPerToken, actualStandard?.outputCreditsPerToken].map(String)).toEqual(["1.5", "0.25", "4"]);
    expect([actualAdvanced?.inputCreditsPerToken, actualAdvanced?.cachedCreditsPerToken, actualAdvanced?.outputCreditsPerToken].map(String)).toEqual(["5", "6", "4"]);
    expect(await registry.getTierRates("frontier")).toBeUndefined();
  });

  it("without a markup_multiplier row the markup stays 2, and display prices are doubled", async () => {
    await createResolvableModel(prisma, { slug: "rates/model", inputPrice: "0.000001", outputPrice: "0.000003" });

    await registry.refresh();

    expect((await registry.getMarkup()).toString()).toBe("2");
    const actualPrice = await registry.getUserPrice("rates/model");
    expect([actualPrice?.inputPrice.toString(), actualPrice?.outputPrice.toString()]).toEqual(["0.000002", "0.000006"]);
  });

  it("reads the markup from the app_configs row markup_multiplier, and display prices use it", async () => {
    await createResolvableModel(prisma, { slug: "rates/model", inputPrice: "0.000001", outputPrice: "0.000003" });
    await prisma.appConfig.create({ data: { key: "markup_multiplier", value: "3.5" } });
    await prisma.appConfig.create({ data: { key: "markup_multiplier_other", value: "9" } });

    await registry.refresh();

    expect((await registry.getMarkup()).toString()).toBe("3.5");
    const actualPrice = await registry.getUserPrice("rates/model");
    expect([actualPrice?.inputPrice.toString(), actualPrice?.outputPrice.toString()]).toEqual(["0.0000035", "0.0000105"]);
  });
});
