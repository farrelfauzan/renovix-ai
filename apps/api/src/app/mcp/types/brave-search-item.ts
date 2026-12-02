/** RNX-386: one result of Brave's web search reply, the fields WebSearchService reads. The reply is not checked, so every field may be absent. */
export type BraveSearchItem = {
  readonly title?: string;
  readonly url?: string;
  readonly link?: string;
  readonly description?: string;
  readonly snippet?: string;
};
