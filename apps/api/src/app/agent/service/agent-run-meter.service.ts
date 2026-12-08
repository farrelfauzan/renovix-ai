import { BadRequestException, Injectable, Logger } from "@nestjs/common";
import { randomUUID } from "node:crypto";
import { Decimal } from "@prisma/client/runtime/client";
import { CreditService } from "../../billing/service/credit.service";
import { CreditPayerService } from "../../billing/service/credit-payer.service";
import { callRatesOf } from "../../billing/utils/call-rates-of";
import { countPromptTokens } from "../../billing/utils/count-prompt-tokens";
import { estimateCallCredits } from "../../billing/utils/estimate-call-credits";
import { tokensFromUsage } from "../../billing/utils/tokens-from-usage";
import { failedAttemptRecord } from "../../billing/utils/failed-attempt-record";
import type { ServedBy } from "../../providers/types/served-by";
import { ModelRegistryService } from "../../config/model-registry.service";
import { PlatformSettingsService } from "../../offers/service/platform-settings.service";
import type { CallRates } from "../../billing/types/call-rates";
import type { ChatRequest, ChatResponse } from "../../providers/provider.interface";
import { ProviderRouter } from "../../providers/provider-router";
import { toTimeBudgetMs } from "../../providers/utils/to-time-budget-ms";
import { UsageService } from "../../usage/service/usage.service";
import { RunBudgetStoppedError } from "../errors/run-budget-stopped.error";
import { RunCapExceededException } from "../errors/run-cap-exceeded.exception";
import type { AgentRunBudget } from "../types/agent-run-budget";
import type { CallCharge } from "../types/call-charge";
import type { LinkedAgent } from "../types/linked-agent";
import type { MeteredCall } from "../types/metered-call";
import type { MeteredResponse } from "../types/metered-response";
import type { MeteredRun } from "../types/metered-run";
import type { RunEnding } from "../types/run-ending";
import type { RunStart } from "../types/run-start";
import type { RunPreCheck } from "../types/run-pre-check";
import type { TierCallRates } from "../types/tier-call-rates";
import type { LinkedCallLimits } from "../types/linked-call-limits";
import type { PlatformSettingName } from "../../offers/types/platform-setting-name";
import { AGENT_RUN_MAX_TOOL_ITERATIONS } from "../config/agent-run-max-tool-iterations";
import { estimateRunCredits } from "../utils/estimate-run-credits";

/** The per-run credit cap without a platform setting row (docs/credits.md section 13.2, D115 item 7, D202 item 4). */
const DEFAULT_RUN_CAP_CREDITS = 10;
/** The lowest per-run cap without a platform setting row (docs/credits.md section 13.2, D115 item 7). */
const DEFAULT_RUN_CAP_FLOOR_CREDITS = 1;
/** The max_tokens a sub-agent call sends when its agent sets none (executeSubAgent). */
const SUB_AGENT_DEFAULT_MAX_TOKENS = 4096;
const NO_CREDITS = new Decimal(0);

/**
 * Agent runs on the credit ledger (RX-22b, docs/credits.md section 13): one reservation per agent message, one usage
 * entry and one usage row per model call (root or hop) with the runner, the run, the agent and the parent call, a
 * budget stop before every call, and settle or release at the end. All balance math stays in CreditService.
 */
@Injectable()
export class AgentRunMeterService {
  private readonly logger = new Logger(AgentRunMeterService.name);

  constructor(
    private readonly credits: CreditService,
    private readonly settings: PlatformSettingsService,
    private readonly registry: ModelRegistryService,
    private readonly providerRouter: ProviderRouter,
    private readonly usage: UsageService,
    private readonly payers: CreditPayerService,
  ) {}

  /**
   * Runs `work` as one agent run: reserves H = min(cap, available) once (402 when available < min(E_run, cap); a
   * RunCapExceededException when the first call alone is over the cap), then settles the run when the work ends or
   * stops at its budget (status budget_stopped). Any other error is rethrown after closing the reservation: settled
   * when calls were charged (docs/credits.md section 2, I6: released means nothing charged), else released.
   */
  async meterRun<T>(start: RunStart, work: (run: AgentRunBudget) => Promise<T>): Promise<MeteredRun<T>> {
    const run = await this.openRun(start);
    try {
      const value = await work(run);
      await this.closeRun(run, "completed");
      return { status: "completed", value };
    } catch (err) {
      const isBudgetStop = err instanceof RunBudgetStoppedError;
      await this.closeRun(run, isBudgetStop ? "budget_stopped" : "failed");
      if (!isBudgetStop) throw err;
      return { status: "budget_stopped", held: run.held };
    }
  }

  /**
   * RNX-282: closes a run's reservation by how its work ended (the policy of `meterRun`): settled when it completed or
   * stopped at its budget (RNX-326: or at a run limit); when it failed (an error, an abort or a disconnect), settled when calls were charged
   * (docs/credits.md section 2, I6: released means nothing charged), else released. A reservation already closed
   * (by an earlier close or the expiry sweep) is left as it is, so a repeated close changes nothing.
   */
  async closeRun(run: AgentRunBudget, ending: RunEnding): Promise<void> {
    const isUncharged = ending === "failed" && run.spent.isZero();
    await (isUncharged ? this.credits.release(run.reservationId) : this.credits.settle(run.reservationId));
  }

  /**
   * RNX-200: the refusals of a run answered before its stream opens and before any model call (docs/credits.md
   * sections 13.2 and 13.3), on `firstCall`, a lower bound of the root agent's first request (the real one only adds
   * prompt): the 400 for a model without credit rates, RunCapExceededException when that call alone is over the cap,
   * and 402 CREDITS_EXHAUSTED when the payer's paid wallet (RNX-31: the runner's or a company pool) cannot cover it. A
   * run that `meterRun` would reserve passes it. Reads only.
   */
  async assertRunCanStart(check: RunPreCheck): Promise<void> {
    const cap = await this.readRunCap();
    const rootCall = this.estimateCall(check.firstCall, (await this.ratesOf(check.firstCall.connection.slug)).rates);
    if (rootCall.greaterThan(cap)) throw new RunCapExceededException(cap);
    await this.credits.assertAvailable(check.payer, rootCall);
  }

  /**
   * One model call of a run (docs/credits.md sections 3.1 and 13.4): RunBudgetStoppedError, without calling, when
   * spent + E_call would exceed the hold; otherwise calls the provider and writes the call's usage entry (and its
   * usage row). A provider error is charged 0 (outcome provider_error) and rethrown, a time budget that ran out too
   * (RNX-44: the run's `timeBudgetMs` goes with the request).
   */
  async callModel(run: AgentRunBudget, call: MeteredCall): Promise<MeteredResponse> {
    const { tier, rates } = await this.ratesOf(call.request.connection.slug);
    if (run.spent.plus(this.estimateCall(call.request, rates)).greaterThan(run.held)) throw new RunBudgetStoppedError(run.held);
    const usage = {
      reservationId: run.reservationId,
      memberUserId: run.runnerUserId,
      requestId: run.runId,
      runId: run.runId,
      callId: randomUUID(),
      agentId: call.agentId,
      parentCallId: call.parentCallId,
      modelId: call.request.connection.slug,
      tier,
      rates,
      cost: { servedBy: call.request.connection, workspaceId: run.workspaceId },
    };
    const startedAt = Date.now();
    // RNX-179: each attempt that falls over to a fallback model is its own provider_error entry under the run's
    // reservation (docs/credits.md section 3.1 rule 6); the call's entry names the last model tried.
    let tried: ServedBy = call.request.connection;
    const hooks = {
      onAttempt: (attempt: ServedBy) => void (tried = attempt),
      onAttemptFailed: async (failed: ServedBy) => void (await this.credits.recordUsage(failedAttemptRecord(usage, failed))),
    };
    const request = run.timeBudgetMs === undefined ? call.request : { ...call.request, timeBudgetMs: run.timeBudgetMs };
    const response = await this.providerRouter.chat(request, hooks).catch(async (err: unknown) => {
      const cost = { servedBy: tried, workspaceId: run.workspaceId };
      await this.credits.recordUsage({ ...usage, modelId: tried.slug, tokens: tokensFromUsage(0, 0, 0), outcome: "provider_error", cost });
      throw err;
    });
    const tokens = tokensFromUsage(response.usage.prompt_tokens, response.usage.cachedTokens ?? 0, response.usage.completion_tokens);
    const cost = { servedBy: tried, usage: response.usage, workspaceId: run.workspaceId };
    const entry = await this.credits.recordUsage({ ...usage, modelId: tried.slug, tokens, outcome: "completed", cost });
    run.spent = run.spent.plus(entry.amount.negated());
    await this.logCallUsage(run, call.request, response, { cost: entry.amount.negated(), latencyMs: Date.now() - startedAt });
    return { response, callId: usage.callId };
  }

  /** The usage row of one metered call (usage_logs; cost = the credits its usage entry charged). A failed write is only logged. */
  private async logCallUsage(run: AgentRunBudget, request: ChatRequest, response: ChatResponse, charge: CallCharge): Promise<void> {
    await this.usage
      .logUsage({
        userId: run.runnerUserId,
        model: (response.servedBy ?? request.connection).slug,
        inputTokens: response.usage.prompt_tokens,
        outputTokens: response.usage.completion_tokens,
        cost: charge.cost,
        latencyMs: charge.latencyMs,
        provider: (response.servedBy ?? request.connection).providerName,
      })
      .catch((err) => this.logger.error("Failed to log agent usage", err));
  }

  /**
   * Reserves the run's hold after the pre-run checks (docs/credits.md sections 13.2 and 13.3): the 400 for a model
   * without credit rates, RunCapExceededException and 402 CREDITS_EXHAUSTED, each before anything is reserved.
   * RNX-282: public for a caller that cannot wrap its work in `meterRun` (a stream); it closes the run with `closeRun`.
   * RNX-284: a single-call run (`isSingleCall`) holds only its first call's estimate (at most the cap, checked above),
   * and needs that much available. RNX-44: reads the model call time budget once for the whole run. RNX-31: the payer
   * (CreditPayerService: the runner, or the company pool of the run's workspace) is read just before the reservation,
   * whose own transaction locks the payer's wallet row; the run's calls and hops all spend that one reservation.
   */
  async openRun(start: RunStart): Promise<AgentRunBudget> {
    const [cap, budgetSeconds] = await Promise.all([this.readRunCap(), this.settings.getSetting("modelCallBudgetSeconds")]);
    const rootCall = this.estimateCall(start.firstCall, (await this.ratesOf(start.firstCall.connection.slug)).rates);
    if (rootCall.greaterThan(cap)) throw new RunCapExceededException(cap);
    const estimate = await this.estimateRun(start, rootCall);
    const holdCap = start.isSingleCall ? rootCall : cap;
    const runId = randomUUID();
    const payer = await this.payers.resolvePayer(start.runnerUserId, start.workspaceId);
    const reservation = await this.credits.reserveRun({ owner: payer, runId, cap: holdCap, minimum: Decimal.min(estimate, holdCap) });
    return {
      runId,
      reservationId: reservation.id,
      runnerUserId: start.runnerUserId,
      workspaceId: start.workspaceId,
      held: reservation.amountHeld,
      timeBudgetMs: toTimeBudgetMs(budgetSeconds),
      spent: NO_CREDITS,
    };
  }

  /**
   * E_run (docs/credits.md section 13.3), RNX-327: each linked agent counts its model calls (LinkedCallLimits) at its
   * own E_call. A run without linked agents, or one whose limits are not set, counts only its root call.
   */
  private async estimateRun(start: RunStart, rootCall: Decimal): Promise<Decimal> {
    const limits = start.linkedAgents.length > 0 ? await this.readLinkedCallLimits() : null;
    if (!limits) return rootCall;
    const linkedCalls = await Promise.all(start.linkedAgents.map((agent) => this.estimateLinkedCall(agent)));
    return estimateRunCredits(rootCall, linkedCalls.map((call) => call.times(limits.callsPerLinkedAgent)), limits.agentCalls);
  }

  /**
   * RNX-327: L's limit (`peerRunMaxAgentCalls`) and the model calls counted per linked agent: its tool loop's rounds
   * capped by `peerRunMaxModelCalls` (RNX-351: in a channel chat too). Null when a setting it needs is not set (no
   * value in code): the estimate then counts no called agent, as no agent call can run (AgentPeerRunService refuses
   * it), and a log line names the setting.
   */
  private async readLinkedCallLimits(): Promise<LinkedCallLimits | null> {
    const agentCalls = await this.settings.getSetting("peerRunMaxAgentCalls");
    if (agentCalls === null) return this.skipLinkedCalls("peerRunMaxAgentCalls");
    const modelCalls = await this.settings.getSetting("peerRunMaxModelCalls");
    if (modelCalls === null) return this.skipLinkedCalls("peerRunMaxModelCalls");
    return { agentCalls, callsPerLinkedAgent: Math.min(modelCalls, AGENT_RUN_MAX_TOOL_ITERATIONS) };
  }

  /** RNX-327: no linked agent counts in the estimate; the log line names the setting that is not set. */
  private skipLinkedCalls(setting: PlatformSettingName): null {
    this.logger.warn(`Pre-run estimate counts no called agent: the platform setting ${setting} is not set`);
    return null;
  }

  /** The per-run cap (docs/credits.md section 13.2): the platform setting, never below its floor. */
  private async readRunCap(): Promise<Decimal> {
    const [capSetting, floorSetting] = await Promise.all([
      this.settings.getSetting("perRunCreditCap"),
      this.settings.getSetting("perRunCreditCapFloor"),
    ]);
    return Decimal.max(capSetting ?? DEFAULT_RUN_CAP_CREDITS, floorSetting ?? DEFAULT_RUN_CAP_FLOOR_CREDITS);
  }

  /** E_call of one request (docs/credits.md section 3.1 rule 1): its counted prompt and tools, and the max_tokens the adapter sends. */
  private estimateCall(request: ChatRequest, rates: CallRates): Decimal {
    return estimateCallCredits(countPromptTokens(request.messages, request.tools ?? []), this.providerRouter.resolveMaxTokens(request), rates);
  }

  /**
   * E_call of one model call of a linked agent (docs/credits.md section 13.3): its system prompt (RNX-327: its tool
   * definitions are not counted) and its max_tokens; no task allowance (no such setting exists). An agent whose model
   * cannot be resolved adds nothing: its hop fails before any model call.
   */
  private async estimateLinkedCall(agent: LinkedAgent): Promise<Decimal> {
    const model = await this.registry.resolveModel(agent.model);
    if (!model) return NO_CREDITS;
    const { rates } = await this.ratesOf(model.slug);
    const prompt = countPromptTokens([{ role: "system", content: agent.systemPrompt }]);
    return estimateCallCredits(prompt, agent.maxTokens ?? SUB_AGENT_DEFAULT_MAX_TOKENS, rates);
  }

  /** The tier rates (RX-21) of the model with this slug; 400 when the model or its tier has none. */
  private async ratesOf(slug: string): Promise<TierCallRates> {
    const model = await this.registry.getModel(slug);
    const tierRates = model && (await this.registry.getTierRates(model.tier));
    if (!model || !tierRates) throw new BadRequestException(`No credit rates found for model "${slug}"`);
    return { tier: model.tier, rates: callRatesOf(tierRates) };
  }
}
