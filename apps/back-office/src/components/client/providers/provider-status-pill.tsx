"use client";

/** The tag colours of each status, from the shared tokens (the design canvas's pills); an unknown status takes the neutral tag. */
const TONE: Readonly<Record<string, string>> = {
  active: "bg-rx-green-tint text-rx-green",
  inactive: "bg-rx-tag text-rx-tag-text",
};

/** A provider's status as a pill: active, or inactive (new, paused, or its key or base URL changed). */
export function ProviderStatusPill({ status }: { readonly status: string }) {
  return <span className={`whitespace-nowrap rounded-rx-pill px-2 py-0.5 font-mono text-[11px] tracking-[0.05em] uppercase ${TONE[status] ?? TONE.inactive}`}>{status}</span>;
}
