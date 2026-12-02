/**
 * RNX-385: the fields of a whatsapp (GOWA) channel's `config` JSON that the GOWA webhook controller and GowaService
 * read. Each is optional because the column is free-form JSON (`Json?`); only `webhookSecret` is checked on write
 * (agent-chat.dto.ts). No index signature, so reading a field that is not listed here fails the typecheck.
 */
export interface GowaChannelConfig {
  readonly gowaUrl?: string;
  readonly apiToken?: string;
  readonly webhookSecret?: string;
}
