import type { DuckDuckGoTopic } from "./duckduckgo-topic";

/** RNX-386: DuckDuckGo's instant answer reply, the fields WebSearchService reads. Not checked, so every field may be absent. */
export type DuckDuckGoReply = {
  readonly Heading?: string;
  readonly AbstractURL?: string;
  readonly AbstractText?: string;
  readonly RelatedTopics?: (DuckDuckGoTopic | null | undefined)[];
};
