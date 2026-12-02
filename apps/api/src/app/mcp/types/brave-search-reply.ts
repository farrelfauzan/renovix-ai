import type { BraveSearchItem } from "./brave-search-item";

/** RNX-386: Brave's web search reply, the fields WebSearchService reads (the results are under `web.results`, else `results`). Not checked, so every field may be absent. */
export type BraveSearchReply = {
  readonly web?: { readonly results?: (BraveSearchItem | null | undefined)[] };
  readonly results?: (BraveSearchItem | null | undefined)[];
};
