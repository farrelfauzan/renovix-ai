/**
 * Why a stored provider key cannot be used (RX-177, RNX-433): it does not open under the current LLM_KEY_ENCRYPTION_KEY.
 * The manual test's 409 message and the result the health check stores, so both name it the same way.
 */
export const PROVIDER_KEY_UNREADABLE = "the stored key can't be decrypted with the current LLM_KEY_ENCRYPTION_KEY; re-enter the key";
