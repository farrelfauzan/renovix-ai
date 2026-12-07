/** A row of the raw price queries of ModelPriceDiffRepository and AiModelRepository (RNX-431): prices cast to text, so no digit is lost. */
export interface RawModelPriceRow {
  readonly modelId: string;
  readonly slug: string;
  readonly inputPrice: string;
  readonly outputPrice: string;
  readonly cachedInputPrice: string | null;
}
