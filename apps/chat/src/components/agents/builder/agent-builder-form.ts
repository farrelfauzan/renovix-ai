import type {
  FormAsyncValidateOrFn,
  FormValidateOrFn,
  ReactFormExtendedApi,
} from "@tanstack/react-form";
import type { AgentFormValues } from "./identity-step";

type SyncValidator = FormValidateOrFn<AgentFormValues> | undefined;
type AsyncValidator = FormAsyncValidateOrFn<AgentFormValues> | undefined;

/**
 * The agent builder's form, typed as `useForm` infers it in NewAgentPageClient
 * (no form-level validators are passed, and no submit meta).
 */
export type AgentBuilderForm = ReactFormExtendedApi<
  AgentFormValues,
  SyncValidator,
  SyncValidator,
  AsyncValidator,
  SyncValidator,
  AsyncValidator,
  SyncValidator,
  AsyncValidator,
  SyncValidator,
  AsyncValidator,
  AsyncValidator,
  unknown
>;
