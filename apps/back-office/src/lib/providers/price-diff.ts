/**
 * A pending price diff as GET /api/v1/admin/models/price-diff returns it (RNX-431, apps/api ModelPriceDiffView): the
 * model's prices when the diff was recorded (old) and the provider's (new), in USD per token as decimal strings. Only
 * the fields this screen reads (D486).
 */
export type PriceDiff = {
  readonly id: string;
  readonly slug: string;
  readonly modelName: string;
  readonly oldInputPrice: string;
  readonly newInputPrice: string;
  readonly oldOutputPrice: string;
  readonly newOutputPrice: string;
  /** True when the change moved more than the alert ratio or is above the tier's planning cost (RNX-185). */
  readonly flagged: boolean;
  readonly flagReasons: readonly string[];
  /** The version the decision names back to the API, exactly as listed (ISO 8601). */
  readonly updatedAt: string;
};
