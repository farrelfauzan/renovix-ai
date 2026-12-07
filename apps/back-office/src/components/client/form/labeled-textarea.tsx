"use client";

import { Textarea } from "@performa-ai/ui/components/textarea";

/** Rows shown before the field grows: a reason of a sentence or two stays in view (RNX-380, D570). */
const VISIBLE_ROWS = 3;

type LabeledTextareaProps = {
  readonly label: string;
  readonly name: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly maxLength?: number;
  readonly isRequired?: boolean;
};

/** A labelled multi-line text field in the back-office form style, e.g. the reason of an audited write. */
export function LabeledTextarea({ label, name, value, onChange, maxLength, isRequired = false }: LabeledTextareaProps) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      <Textarea name={name} rows={VISIBLE_ROWS} maxLength={maxLength} required={isRequired} value={value} onChange={(event) => onChange(event.target.value)} className="min-h-0 rounded-rx border border-rx-line px-2 py-1 text-sm md:text-sm" />
    </label>
  );
}
