import { z } from "zod";
import { ISO_COUNTRY_CODES } from "../../auth/config/iso-country-codes";
import { isIanaTimeZone } from "../../auth/utils/is-iana-time-zone";

/** Longest company or contact name. */
const MAX_NAME_LENGTH = 200;
/** Longest short answer: industry, size band, a tool's name, start timing. */
const MAX_SHORT_TEXT_LENGTH = 100;
/** Longest use-cases text. */
const MAX_USE_CASES_LENGTH = 2000;
/** Most tools listed. */
const MAX_TOOLS = 30;
/** Most seats a request may expect. */
const MAX_EXPECTED_SEATS = 100_000;
/** Longest email address (RFC 5321 path limit). */
const MAX_EMAIL_LENGTH = 254;
/** Shortest and longest WhatsApp or phone number, as typed (digits, spaces, `+`, `-`, parentheses). */
const MIN_PHONE_LENGTH = 6;
const MAX_PHONE_LENGTH = 32;
const PHONE_PATTERN = /^\+?[0-9][0-9 ()-]*$/;
/** Longest IANA time zone name accepted. */
const MAX_TIMEZONE_LENGTH = 64;

/**
 * POST /enterprise-requests (RNX-32): the requester's company profile. Strict: an unknown key (a user id or a status
 * among them) is refused. The work email is trimmed and lowercased; startTiming is optional. The legal name, tax ID and
 * billing address are not asked here (RNX-469).
 */
export const SubmitEnterpriseRequestDto = z.strictObject({
  companyName: z.string().trim().min(1).max(MAX_NAME_LENGTH),
  industry: z.string().trim().min(1).max(MAX_SHORT_TEXT_LENGTH),
  sizeBand: z.string().trim().min(1).max(MAX_SHORT_TEXT_LENGTH),
  country: z.enum(ISO_COUNTRY_CODES),
  timezone: z.string().max(MAX_TIMEZONE_LENGTH).refine(isIanaTimeZone, { message: "Must be an IANA time zone" }),
  toolsUsed: z.array(z.string().trim().min(1).max(MAX_SHORT_TEXT_LENGTH)).max(MAX_TOOLS),
  expectedSeats: z.int32().positive().max(MAX_EXPECTED_SEATS),
  useCases: z.string().trim().min(1).max(MAX_USE_CASES_LENGTH),
  contactName: z.string().trim().min(1).max(MAX_NAME_LENGTH),
  workEmail: z.string().trim().toLowerCase().max(MAX_EMAIL_LENGTH).email(),
  phone: z.string().trim().min(MIN_PHONE_LENGTH).max(MAX_PHONE_LENGTH).regex(PHONE_PATTERN),
  startTiming: z.string().trim().min(1).max(MAX_SHORT_TEXT_LENGTH).optional(),
});
export type SubmitEnterpriseRequestDto = z.infer<typeof SubmitEnterpriseRequestDto>;
