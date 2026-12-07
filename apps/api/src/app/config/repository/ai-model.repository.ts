import { ConflictException, Injectable } from "@nestjs/common";
import { Prisma } from "@generated/prisma/client.js";
import type { NewProviderModel } from "../../admin-providers/types/new-provider-model";
import type { ProviderModelFields } from "../../admin-providers/types/provider-model-fields";
import type { ProviderModelRecord } from "../../admin-providers/types/provider-model-record";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import type { ModelPriceSnapshot } from "../types/model-price-snapshot";
import type { RawModelPriceRow } from "../types/raw-model-price-row";
import { toModelPriceSnapshot } from "../utils/to-model-price-snapshot";

/** RX-177: the columns the admin model routes read (never provider or provider_id, D149 option B). */
const PROVIDER_MODEL_FIELDS = {
  id: true,
  slug: true,
  modelName: true,
  tier: true,
  inputPrice: true,
  outputPrice: true,
  cachedInputPrice: true,
  maxTokens: true,
  maxOutputTokens: true,
  active: true,
  createdAt: true,
  updatedAt: true,
  fallbacks: { select: { fallbackModelId: true }, orderBy: { position: "asc" } },
} as const;
const SLUG_TAKEN = "A model with this slug already exists";
/**
 * RX-178, RNX-179: what the model registry loads with each active model: its provider record (the soft-delete filter does
 * not apply to this nested read, so deletedAt and status are read for the registry to check) and its fallback slugs in order.
 */
const REGISTRY_MODEL_INCLUDE = {
  providerRecord: {
    select: {
      id: true,
      name: true,
      baseUrl: true,
      status: true,
      deletedAt: true,
      apiKeyCiphertext: true,
      costMultiplier: true,
      perCallFloorUsd: true,
      highCaseFactor: true,
      highCaseTokenThreshold: true,
    },
  },
  fallbacks: { orderBy: { position: "asc" }, select: { fallbackModel: { select: { slug: true } } } },
} as const;

/** The queries on `ai_models` (RX-21 price refresh; RX-177 models of a provider record; RNX-142 the model registry's load; RNX-431 the price-diff apply). */
@Injectable()
export class AiModelRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** RNX-142: every active model, with its provider record and its fallback slugs in order (ModelRegistryService.refresh). */
  findActiveForRegistry(tx?: DbTransaction) {
    return (tx ?? this.prisma).aiModel.findMany({ where: { active: true }, include: REGISTRY_MODEL_INCLUDE });
  }

  /** Every model of `provider`, active or not, with its provider id and prices. */
  findByProvider(provider: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).aiModel.findMany({ where: { provider } });
  }

  /** Updates one model's provider prices and stamps price_updated_at; the transaction is required because it writes. */
  updatePrices(
    modelId: string,
    prices: {
      inputPrice: Prisma.Decimal;
      outputPrice: Prisma.Decimal;
      cachedInputPrice: Prisma.Decimal | null;
    },
    tx: DbTransaction,
  ) {
    return tx.aiModel.update({
      where: { id: modelId },
      data: { ...prices, priceUpdatedAt: new Date() },
    });
  }

  /**
   * RNX-431: the current prices of these models, read with a row lock (FOR NO KEY UPDATE, in id order) held until the
   * transaction ends, so the prices an admin's price-diff apply records as "before" are the ones it replaces. The lock
   * does not block a foreign-key check (a model_price_diffs insert). Only inside a transaction.
   */
  async lockPrices(ids: readonly string[], tx: DbTransaction): Promise<ModelPriceSnapshot[]> {
    const rows = await tx.$queryRaw<RawModelPriceRow[]>`
      SELECT "id" AS "modelId", "slug", "input_price"::text AS "inputPrice", "output_price"::text AS "outputPrice",
             "cached_input_price"::text AS "cachedInputPrice"
      FROM "ai_models" WHERE "id" = ANY(${[...ids]}::text[]) ORDER BY "id" FOR NO KEY UPDATE`;
    return rows.map(toModelPriceSnapshot);
  }

  /** RX-177: every model of a provider record, active or not, oldest first. */
  findByProviderRecord(providerRecordId: string, tx?: DbTransaction): Promise<ProviderModelRecord[]> {
    return (tx ?? this.prisma).aiModel.findMany({
      where: { providerRecordId },
      select: PROVIDER_MODEL_FIELDS,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
  }

  /** RX-177: one model of a provider record; null when it does not exist or belongs to another provider. */
  findOnProviderRecord(id: string, providerRecordId: string, tx?: DbTransaction): Promise<ProviderModelRecord | null> {
    return (tx ?? this.prisma).aiModel.findFirst({ where: { id, providerRecordId }, select: PROVIDER_MODEL_FIELDS });
  }

  /** RX-177: how many active models a provider record has. */
  countActiveOnProviderRecord(providerRecordId: string, tx?: DbTransaction): Promise<number> {
    return (tx ?? this.prisma).aiModel.count({ where: { providerRecordId, active: true } });
  }

  /** RX-177: creates a model on a provider record; a slug taken on any provider is a 409. provider_id keeps its default (''). */
  createOnProviderRecord(providerRecordId: string, model: NewProviderModel, tx?: DbTransaction): Promise<ProviderModelRecord> {
    const data = { ...model, providerRecordId };
    return this.refuseTakenSlug(() => (tx ?? this.prisma).aiModel.create({ data, select: PROVIDER_MODEL_FIELDS }));
  }

  /** RX-177: changes a model of a provider record (never its slug). */
  updateOnProviderRecord(id: string, providerRecordId: string, fields: ProviderModelFields, tx?: DbTransaction): Promise<ProviderModelRecord> {
    return (tx ?? this.prisma).aiModel.update({ where: { id, providerRecordId }, data: fields, select: PROVIDER_MODEL_FIELDS });
  }

  /** RNX-179: the id and tier of each of these models that exists, on any provider, active or not. */
  findTiers(ids: readonly string[], tx?: DbTransaction): Promise<{ id: string; tier: string }[]> {
    return (tx ?? this.prisma).aiModel.findMany({ where: { id: { in: [...ids] } }, select: { id: true, tier: true } });
  }

  /** RNX-179: replaces a model's fallback models with these, in this order (position 0 first). */
  async replaceFallbacks(modelId: string, fallbackModelIds: readonly string[], tx: DbTransaction): Promise<void> {
    await tx.aiModelFallback.deleteMany({ where: { modelId } });
    await tx.aiModelFallback.createMany({
      data: fallbackModelIds.map((fallbackModelId, position) => ({ modelId, fallbackModelId, position })),
    });
  }

  /** Runs a write; the unique slug (P2002) becomes a 409. */
  private async refuseTakenSlug<T>(write: () => Promise<T>): Promise<T> {
    try {
      return await write();
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw new ConflictException(SLUG_TAKEN);
      throw err;
    }
  }
}
