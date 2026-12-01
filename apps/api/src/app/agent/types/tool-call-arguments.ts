/**
 * RNX-384: the arguments a model sends with a built-in tool call (parsed JSON, so unchecked), as the fields the tools
 * read together: `calculator` (expression), `web_search` (query, maxResults), `knowledge_retrieval` (query),
 * `memory_store` (fact, type), `create_reminder` (prompt, cronExpression, description, timezone) and `create_document`
 * (content, format, filename). Each tool takes the fields it needs and checks them as it did before this type.
 */
export type ToolCallArguments = {
  readonly expression: string;
  readonly query: string;
  readonly maxResults?: number;
  readonly fact: string;
  readonly type: string;
  readonly prompt: string;
  readonly cronExpression: string;
  readonly description?: string;
  readonly timezone?: string;
  readonly content: string;
  readonly format: string;
  readonly filename?: string;
};
