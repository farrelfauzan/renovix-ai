import { ProviderHttpError } from "../../providers/errors/provider-http-error";
import { toProviderErrorText } from "../../../common/utils/to-provider-error-text";
import { readErrorMessage } from "../../../common/utils/read-error-message";

/** The `response.status` of a caught value, `undefined` when it has none or it is not a number. */
function readResponseStatus(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null || !("response" in error)) return undefined;
  const { response } = error;
  if (typeof response !== "object" || response === null || !("status" in response)) return undefined;
  return typeof response.status === "number" ? response.status : undefined;
}

/**
 * The status, log message and client message of a failed provider call. RNX-208 (D197, D208): a provider error is
 * reported by the fixed texts of toProviderErrorText; no response body is read, so the provider's text (which can
 * echo part of the key, RX-174) never reaches a log or a client. A 400 keeps "Provider rejected request (HTTP 400)".
 */
export function extractProviderError(error: unknown): {
  status?: number;
  message: string;
  clientMessage: string;
} {
  const status = error instanceof ProviderHttpError ? error.status : readResponseStatus(error);
  if (!status) {
    const message = readErrorMessage(error);
    return { status, message: (typeof message === "string" && message) || "Unknown stream error", clientMessage: "Stream error" };
  }
  const { clientMessage, logText } = toProviderErrorText(status);
  return {
    status,
    message: logText,
    clientMessage: status === 400 ? "Provider rejected request (HTTP 400)" : clientMessage,
  };
}
