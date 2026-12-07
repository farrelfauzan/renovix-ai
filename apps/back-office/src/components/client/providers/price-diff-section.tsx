"use client";

import { useCallback, useEffect, useState } from "react";
import type { ReasonRequest } from "@/lib/admins/reason-request";
import type { ReauthCredentials } from "@/lib/admins/reauth-credentials";
import { useReauthGate } from "@/lib/admins/use-reauth-gate";
import type { ListedPriceDiff } from "@/lib/providers/listed-price-diff";
import type { PriceDiff } from "@/lib/providers/price-diff";
import type { PriceDiffAction } from "@/lib/providers/price-diff-action";
import { PRICE_DIFF_CHANGED_MESSAGE } from "@/lib/providers/price-diff-changed-message";
import type { ProvidersApi } from "@/lib/providers/providers-api";
import type { SectionNotice } from "@/lib/providers/section-notice";
import { toListedPriceDiffs } from "@/lib/providers/to-listed-price-diffs";
import { describeFailure } from "@/lib/sign-in/describe-failure";
import { ReasonDialog } from "../admins/reason-dialog";
import { ReauthPrompt } from "../admins/reauth-prompt";
import { SectionMessage } from "../usage/section-message";
import { PriceDiffTable } from "./price-diff-table";
import { SectionActionButton } from "./section-action-button";

const CONFLICT = 409;
const VERB: Record<PriceDiffAction, string> = { apply: "Apply", dismiss: "Dismiss" };
const DONE: Record<PriceDiffAction, string> = { apply: "Applied", dismiss: "Dismissed" };

type PriceDiffSectionProps = {
  readonly api: ProvidersApi;
  readonly reauth: (credentials: ReauthCredentials) => Promise<void>;
  /** models:write: Apply and Dismiss (visibility only: the API enforces it). */
  readonly canWrite: boolean;
};

/**
 * The price changes the daily price refresh recorded instead of applying (RNX-431, RNX-433): each model's old and new
 * price and the alert it raised. With models:write, Apply and Dismiss decide exactly the rows shown: each asks for its
 * reason, then sends those rows' { id, updatedAt } as listed (D587), never a newer list. The API asks for a
 * re-authentication first. A 409 (a row changed since it was listed) decides nothing and says to reload; after a
 * decision the API accepted, the list is read again, so a row the job added meanwhile stays pending. After a 409 only
 * Reload is offered, so the stale rows cannot be sent again.
 */
export function PriceDiffSection({ api, reauth, canWrite }: PriceDiffSectionProps) {
  const [diffs, setDiffs] = useState<readonly PriceDiff[] | null>(null);
  const [notice, setNotice] = useState<SectionNotice | null>(null);
  const [isStale, setIsStale] = useState(false);
  const [request, setRequest] = useState<ReasonRequest | null>(null);
  const { perform, prompt } = useReauthGate(reauth);
  const load = useCallback(async () => {
    try {
      setDiffs(await api.listPriceDiffs());
      setIsStale(false);
    } catch (err) {
      setNotice({ text: describeFailure(err), isError: true });
    }
  }, [api]);
  useEffect(() => {
    load();
  }, [load]);
  const decide = async (action: PriceDiffAction, listed: readonly ListedPriceDiff[], reason: string) => {
    setNotice(null);
    const outcome = await perform(() => api.decidePriceDiffs(action, listed, reason), `${action} ${listed.length} price changes`);
    if (!outcome.ok) {
      setIsStale(outcome.status === CONFLICT);
      return setNotice({ text: outcome.status === CONFLICT ? PRICE_DIFF_CHANGED_MESSAGE : outcome.message, isError: true });
    }
    setNotice({ text: `${DONE[action]} ${listed.length} price changes.`, isError: false });
    await load();
  };
  const ask = (action: PriceDiffAction, shown: readonly PriceDiff[]) => {
    const listed = toListedPriceDiffs(shown);
    setRequest({ title: `${VERB[action]} ${listed.length} price changes`, confirm: (reason) => void decide(action, listed, reason) });
  };
  const flagged = diffs?.filter((diff) => diff.flagged).length ?? 0;
  return (
    <section aria-label="Pending price changes" className="flex flex-col gap-3 rounded-rx border border-rx-line p-[18px] narrow:p-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold">Pending price changes</h2>
        {flagged > 0 && <span className="whitespace-nowrap rounded-rx-pill bg-rx-amber-tint px-2 py-0.5 font-mono text-[11px] tracking-[0.05em] text-rx-amber-text uppercase">{flagged} with an alert</span>}
      </div>
      <p className="text-xs text-rx-muted">From each provider&apos;s price list. Nothing changes until you apply.</p>
      {prompt && <ReauthPrompt prompt={prompt} />}
      {notice && <SectionMessage text={notice.text} isError={notice.isError} />}
      {isStale && <div><SectionActionButton label="Reload the list" onClick={() => { setNotice(null); load(); }} /></div>}
      {diffs?.length === 0 && <p className="text-sm text-rx-muted">No pending price changes.</p>}
      {diffs && diffs.length > 0 && <PriceDiffTable diffs={diffs} />}
      {diffs && diffs.length > 0 && canWrite && !isStale && (
        <div className="flex flex-wrap justify-end gap-2">
          <SectionActionButton label="Dismiss…" onClick={() => ask("dismiss", diffs)} />
          <SectionActionButton label="Apply…" isPrimary onClick={() => ask("apply", diffs)} />
        </div>
      )}
      {request && <ReasonDialog request={request} onClose={() => setRequest(null)} />}
    </section>
  );
}
