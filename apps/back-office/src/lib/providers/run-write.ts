import type { ActionOutcome } from "@/lib/admins/action-outcome";

/**
 * Runs a write of the provider page through its re-authentication gate (the prompt names `actionLabel`), then reloads
 * the page when it succeeded; answers the write's value, or the API's refusal text with its status.
 */
export type RunWrite = <T>(write: () => Promise<T>, actionLabel: string) => Promise<ActionOutcome<T>>;
