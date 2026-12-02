/** RNX-386: one related topic of DuckDuckGo's instant answer (or a topic nested under a group), the fields WebSearchService reads. Not checked, so every field may be absent. */
export type DuckDuckGoTopic = {
  readonly FirstURL?: string;
  readonly Text?: string;
  readonly Topics?: (DuckDuckGoTopic | null | undefined)[];
};
