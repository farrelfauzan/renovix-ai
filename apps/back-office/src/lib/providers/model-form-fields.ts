/** What the model edit form holds: the tier, the trimmed prices (USD per token) and the active flag. */
export type ModelFormFields = {
  readonly tier: string;
  readonly inputPrice: string;
  readonly outputPrice: string;
  readonly active: boolean;
};
