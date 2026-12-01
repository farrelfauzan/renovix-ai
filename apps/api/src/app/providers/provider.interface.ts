import type { Decimal } from "@prisma/client/runtime/client";
import type { ProviderTestResult } from "./types/provider-test-result";
import type { ProviderTestTarget } from "./types/provider-test-target";
import type { ModelConnection } from "./types/model-connection";
import type { ServedBy } from "./types/served-by";
import type { CallBudget } from "./types/call-budget";
import type { ToolSchema } from "../agent/types/tool-schema";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface JsonSchemaResponseFormat {
  type: "json_schema";
  json_schema: {
    name: string;
    schema: Record<string, unknown>;
  };
}

export interface RegexResponseFormat {
  type: "regex";
  pattern: string;
}

export interface JsonObjectResponseFormat {
  type: "json_object";
}

export type ResponseFormat =
  | JsonSchemaResponseFormat
  | RegexResponseFormat
  | JsonObjectResponseFormat;

export interface ChatRequest {
  model: string;
  /** RX-178: the model's provider record (base URL, key, slug sent as `model`), from ModelRegistryService.resolveConnection. */
  connection: ModelConnection;
  messages: ChatMessage[];
  temperature?: number;
  max_tokens?: number;
  response_format?: ResponseFormat;
  reasoning_effort?: "low" | "medium" | "high";
  tools?: ToolSchema[];
  tool_choice?: string;
  /** chatStream only (RX-161): aborts the upstream request, e.g. when the client disconnects. Never sent. */
  signal?: AbortSignal;
  /**
   * RNX-179: set by ProviderRouter when a fallback model remains after this connection. A 502 or 503 then ends the
   * call at once (no back-off, no Retry-After wait) so the router can move on. Never sent.
   */
  hasFallback?: boolean;
  /**
   * RNX-284: `chat` makes one attempt that gives up after this many milliseconds (a ProviderAttemptDeadlineError, which
   * the circuit breaker does not count), in place of the adapter's own timeout and retries: no back-off retry and no
   * Retry-After wait. Never sent.
   */
  singleAttemptTimeoutMs?: number;
  /**
   * RNX-44: the caller's time budget for this whole call (the platform setting `modelCallBudgetSeconds`), enforced by
   * ProviderRouter across every try, back-off wait and fallback model; a stream until its first token. Running out
   * ends the call in ProviderTimeBudgetExceededError. Ignored with `singleAttemptTimeoutMs`. Never sent.
   */
  timeBudgetMs?: number;
  /** RNX-44: set by ProviderRouter from `timeBudgetMs` for the adapter: the budget's own signal and deadline. Never sent. */
  budget?: CallBudget;
}

export interface ChatUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  /** Input tokens served from the provider's prompt cache (`prompt_tokens_details.cached_tokens`), part of prompt_tokens (RX-22). */
  cachedTokens?: number;
  /** RNX-162: the cost the provider reported for the call in USD (OpenRouter `usage.cost`); absent when none. */
  costUsd?: Decimal;
  /** RNX-162: the reasoning tokens (`completion_tokens_details.reasoning_tokens`), part of completion_tokens; absent when none. */
  reasoningTokens?: number;
}

export interface ChatChoice {
  index: number;
  message: ChatMessage;
  finish_reason: string;
}

export interface ChatResponse {
  id: string;
  model: string;
  choices: ChatChoice[];
  usage: ChatUsage;
  /** RNX-179: set by ProviderRouter: the model and provider that answered (a fallback after a 502 or 503). */
  servedBy?: ServedBy;
}

/** One model of the provider's GET /models list (RX-21). Prices are USD per token. */
export interface ProviderModelPrice {
  /** The provider's model id (OpenRouter: "vendor/model"). */
  providerId: string;
  /** USD per token as a decimal string, e.g. "0.000003"; null when the provider reports no price. */
  inputPrice: string | null;
  outputPrice: string | null;
  /** The provider's cached-input price; null when the provider reports none (no cached price yet). */
  cachedInputPrice: string | null;
}

export interface ProviderAdapter {
  chat(params: ChatRequest): Promise<ChatResponse>;
  chatStream?(params: ChatRequest): AsyncGenerator<string, void, unknown>;
  /** The max_tokens this adapter sends for these params (RX-22: the estimate uses the same value). */
  resolveMaxTokens(params: Pick<ChatRequest, "connection" | "max_tokens">): number;
  /** Lists the provider's models with their current prices (GET /models on the env endpoint, not a provider record); optional (RX-21). */
  listModels?(): Promise<ProviderModelPrice[] | undefined>;

  /**
   * RX-177: one minimal chat request to a provider record's own base URL and key (not the env endpoints),
   * a single attempt with a short timeout; resolves with the outcome and never rejects. Optional.
   */
  testConnection?(target: ProviderTestTarget): Promise<ProviderTestResult>;
}
