/**
 * A pending price diff as GET /admin/models/price-diff returns it (RNX-431): the model, its prices when the diff was
 * recorded (old) and the provider's (new), in USD per token as decimal strings, and whether it raised an alert.
 */
export type ModelPriceDiffView = {
  readonly id: string;
  readonly modelId: string;
  readonly slug: string;
  readonly modelName: string;
  /** The provider's id of the model (ai_models.provider_id), e.g. "vendor/model". */
  readonly providerId: string;
  readonly oldInputPrice: string;
  readonly oldOutputPrice: string;
  readonly oldCachedInputPrice: string | null;
  readonly newInputPrice: string;
  readonly newOutputPrice: string;
  readonly newCachedInputPrice: string | null;
  /** True when the change moved more than the alert ratio or is above the tier's planning cost (RNX-185). */
  readonly flagged: boolean;
  /** The alert texts behind `flagged`. */
  readonly flagReasons: readonly string[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
};
