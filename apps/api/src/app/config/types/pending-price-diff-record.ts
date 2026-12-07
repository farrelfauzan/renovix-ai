import type { Decimal } from "@prisma/client/runtime/client";

/** A pending price diff with its model, as ModelPriceDiffRepository lists it for the admin route (RNX-431). */
export interface PendingPriceDiffRecord {
  readonly id: string;
  readonly modelId: string;
  readonly oldInputPrice: Decimal;
  readonly oldOutputPrice: Decimal;
  readonly oldCachedInputPrice: Decimal | null;
  readonly newInputPrice: Decimal;
  readonly newOutputPrice: Decimal;
  readonly newCachedInputPrice: Decimal | null;
  readonly flagged: boolean;
  readonly flagReasons: readonly string[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly model: { readonly slug: string; readonly modelName: string; readonly providerId: string };
}
