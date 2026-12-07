import { z } from "zod";
import { findOutboundUrlFormatProblem } from "../../../common/utils/find-outbound-url-format-problem";
import { readOutboundUrlSettings } from "../../../common/utils/read-outbound-url-settings";

/** Longest base URL accepted. */
const MAX_BASE_URL_LENGTH = 500;

/** A provider's OpenAI-compatible base URL (RX-177), e.g. "https://openrouter.ai/api/v1": no trailing slash. RNX-445: the format checks of the outbound URL guard (https in production, no query string or fragment, no IP literal); the DNS check is `AdminProvidersService.assertBaseUrlIsPublic`. */
export const ProviderBaseUrlDto = z
  .url({ protocol: /^https?$/ })
  .max(MAX_BASE_URL_LENGTH)
  .refine((value) => !value.endsWith("/"), { message: "baseUrl must not end with a slash" })
  .superRefine((value, ctx) => {
    const problem = findOutboundUrlFormatProblem(value, readOutboundUrlSettings());
    if (problem) ctx.addIssue({ code: "custom", message: `baseUrl ${problem}` });
  });
