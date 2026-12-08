/** The model fields this screen changes (PATCH /api/v1/admin/providers/:id/models/:modelId, RX-177, RNX-179); unset ones are not sent. */
export type ModelChanges = {
  readonly tier?: string;
  readonly inputPrice?: string;
  readonly outputPrice?: string;
  readonly active?: boolean;
  /** Replaces the model's fallback models, in order. */
  readonly fallbackModelIds?: readonly string[];
};
