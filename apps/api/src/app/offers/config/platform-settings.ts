import { z } from "zod";
import { CREDIT_AMOUNT } from "./credit-amount";
import { ENTERPRISE_BANK_TRANSFER } from "./enterprise-bank-transfer";

/** A count that may be 0. */
const COUNT = z.int32().nonnegative();
/** A count, a number of days or a duration that must be at least 1. */
const AT_LEAST_ONE = z.int32().positive();
/** A credit amount above 0. */
const POSITIVE_CREDITS = CREDIT_AMOUNT.positive();
/** RNX-432: the shortest provider health interval, in minutes; each check is one paid completion per active provider. */
const PROVIDER_HEALTH_MIN_INTERVAL_MINUTES = 5;

/**
 * The registry of typed platform settings (RX-86, docs/credits.md section 9): each setting's name and the Zod
 * schema every write is validated against. The values live in the `platform_settings` table (seeded from
 * prisma/offers.seed.json), never here. A setting without a row is not set.
 */
export const PLATFORM_SETTINGS = {
  /** Free weekly allowance in credits (D5). */
  weeklyFreeAllowanceCredits: CREDIT_AMOUNT,
  /** Demo agent runs per account per week (D43). */
  demoRunsPerAccountPerWeek: COUNT,
  /** Demo agent runs per IP per day (D43). */
  demoRunsPerIpPerDay: COUNT,
  /** Credits a started demo run may go over the weekly wallet (D43, RX-22). */
  demoOverageCapCredits: CREDIT_AMOUNT,
  /** Amber banner when the projected run-out is within this many days (D47). */
  runOutAmberDays: AT_LEAST_ONE,
  /** Red banner when the projected run-out is within this many days (D47). */
  runOutRedDays: AT_LEAST_ONE,
  /** Always warn below this available balance, in credits (D47). */
  runOutFloorCredits: POSITIVE_CREDITS,
  /** Peer-agent runs: maximum call depth (D77 Q5). */
  peerRunMaxDepth: AT_LEAST_ONE,
  /** Peer-agent runs: agent calls per run (D77 Q5). */
  peerRunMaxAgentCalls: AT_LEAST_ONE,
  /** Peer-agent runs: model calls per run (D77 Q5). */
  peerRunMaxModelCalls: AT_LEAST_ONE,
  /** Peer-agent runs: seconds per model call (D77 Q5). */
  peerRunCallTimeoutSeconds: AT_LEAST_ONE,
  /** Peer-agent runs: minutes per run (D77 Q5). */
  peerRunMaxMinutes: AT_LEAST_ONE,
  /** Per-run credit cap (docs/credits.md section 13.2). */
  perRunCreditCap: POSITIVE_CREDITS,
  /** The lowest per-run cap a workspace owner may set, in credits (section 13.2). */
  perRunCreditCapFloor: POSITIVE_CREDITS,
  /** Seats per company across its workspaces; a contract's seat limit may not exceed it (D7). */
  seatCeiling: AT_LEAST_ONE,
  /** Projection: below this spend in the last 7 days, in credits, show "not enough use yet" (RX-30). */
  projectionMinSpendCredits: CREDIT_AMOUNT,
  /** Projection: a run-out further away than this many days shows "more than a year" (RX-30). */
  projectionMaxDays: AT_LEAST_ONE,
  /** Anonymous free-tier chat requests per IP per Jakarta day (RNX-226). No value; the portal still reads ANON_DAILY_IP_CAP. */
  anonymousRequestsPerIpPerDay: AT_LEAST_ONE,
  /** Anonymous free-tier chat requests across all IPs per Jakarta day (RNX-226). No value; the portal still reads ANON_DAILY_GLOBAL_CAP. */
  anonymousRequestsGlobalPerDay: AT_LEAST_ONE,
  /** Anonymous free requests per portal session per day (RNX-172). */
  anonymousRequestsPerSession: AT_LEAST_ONE,
  /** Anonymous portal sessions allowed per hashed IP in the rolling window (RNX-172). */
  anonymousSessionsPerIp: AT_LEAST_ONE,
  /** Default credits granted by a credit-bearing invitation code (RNX-172). */
  invitationGrantCredits: POSITIVE_CREDITS,
  /** Enterprise grace period before freezing, in days, may be 0; the contract field has the same name (D27, open: no value). */
  graceDays: COUNT,
  /** High-severity guardrail violations within a fixed 7-day window that make a repeat offender (D59, PRD 09 F9; no value). */
  repeatOffenderThreshold: AT_LEAST_ONE,
  // RNX-228: the profit report and the provider reconciliation. No values (D46, D250): until set, the net margin and the
  // reconciliation flag are not computed.
  /** The payment gateway's fee, as a percentage (0 to 100) of the gross amount charged; the net margin deducts it (RNX-228). */
  paymentGatewayFeePercent: z.number().min(0).max(100),
  /** A provider's day is flagged when its portal drop is above our high estimate by more than this percentage of it (RNX-228). */
  reconciliationDriftThresholdPercent: z.number().nonnegative().max(1000),
  /** Payments kill switch (RNX-35, docs/payments.md section 6): checkout is open only while this is true; not set is off. PAYMENTS_FORCE_OFF=true wins. */
  paymentsEnabled: z.boolean(),
  /** The largest single payment, in rupiah (RNX-35). Not set: checkout is refused. */
  paymentsMaxPerPaymentRupiah: AT_LEAST_ONE,
  /** One account's pending and paid checkouts per Jakarta day, in rupiah (RNX-35). Not set: checkout is refused. */
  paymentsMaxPerAccountPerDayRupiah: AT_LEAST_ONE,
  /** All pending and paid checkouts per Jakarta day, in rupiah (RNX-35). Not set: checkout is refused. */
  paymentsMaxPlatformPerDayRupiah: AT_LEAST_ONE,
  /** How long an order stays payable, in minutes (RNX-35). Not set: checkout is refused. */
  paymentsOrderExpiryMinutes: AT_LEAST_ONE,
  /** How often the reconciliation job runs, in minutes (RNX-35). Not set: the job does not run. */
  paymentsReconcileEveryMinutes: AT_LEAST_ONE,
  /** The pilot allow-list: the user ids that may check out (RNX-35, AC23). Not set or empty: everyone. */
  paymentsAllowedUserIds: z.array(z.string().trim().min(1)),
  /** Requests per minute per API key, counted in memory on each API instance (D47: 60; RNX-232). */
  apiKeyRequestsPerMinute: AT_LEAST_ONE,
  /** Seconds the automatic memory extraction's one model call may take, never retried (RNX-284: 15). Not set: no extraction. */
  memoryExtractionTimeoutSeconds: AT_LEAST_ONE,
  /**
   * Seconds one user-facing model call may take across its tries, back-off waits and fallback models; a stream until its
   * first token (RNX-44: 120). Not set: no limit.
   */
  modelCallBudgetSeconds: AT_LEAST_ONE,
  /** Credits the pre-send chat estimate adds for each knowledge search that can run (RNX-331, D390: 0.5). Not set: no estimate is shown. */
  knowledgeSearchAllowanceCredits: CREDIT_AMOUNT,
  /**
   * Minutes after a provider's last test before the health job tests it again (RNX-432): one paid completion per active
   * provider each time, at least 5. Not set: 60 (PROVIDER_HEALTH_DEFAULT_INTERVAL_MINUTES).
   */
  providerHealthIntervalMinutes: z.int32().min(PROVIDER_HEALTH_MIN_INTERVAL_MINUTES),
  /** Where an Enterprise customer pays the first invoice by bank transfer (RNX-471, D617). Not set: an Enterprise request cannot be approved. */
  enterpriseBankTransfer: ENTERPRISE_BANK_TRANSFER,
} as const;
