/** A model of any provider, named for the fallback order editor (RNX-179): fallbacks may be on another provider. */
export type CatalogModel = {
  readonly id: string;
  readonly modelName: string;
  readonly tier: string;
  readonly providerName: string;
};
