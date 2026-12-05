/**
 * RNX-387: the fields a `catch` block reads from whatever was thrown (an Error, a provider or SMTP error, or any other
 * value). Every field is optional because nothing guarantees the thrown value has it; the catch block reads them
 * exactly as it did before, so a value without them reads as undefined.
 */
export interface ThrownError {
  readonly name?: string;
  readonly message?: string;
  readonly stack?: string;
  readonly status?: number;
  readonly code?: string;
  readonly responseCode?: number;
}
