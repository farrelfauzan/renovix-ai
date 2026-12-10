"use client";

import { Input } from "@performa-ai/ui/components/input";

type LabeledInputProps = {
  readonly label: string;
  readonly name: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly type?: "text" | "number" | "datetime-local" | "password";
  readonly step?: string;
  readonly min?: number;
  readonly maxLength?: number;
  readonly isRequired?: boolean;
  /** A message shown under the field, which is then marked invalid and described by it. */
  readonly error?: string | null;
};

/** A labelled text, number, date or password input in the back-office form style. */
export function LabeledInput({ label, name, value, onChange, type = "text", step, min, maxLength, isRequired = false, error = null }: LabeledInputProps) {
  return (
    <>
      <label className="flex flex-col gap-1 text-sm">
        {label}
        <Input name={name} aria-invalid={error ? true : undefined} aria-describedby={error ? `${name}-error` : undefined} type={type} step={step} min={min} maxLength={maxLength} required={isRequired} value={value} onChange={(event) => onChange(event.target.value)} className="rounded-rx border border-rx-line px-2 py-1 h-auto text-sm" />
      </label>
      {error && <span id={`${name}-error`} className="-mt-2 text-sm text-rx-red-bar">{error}</span>}
    </>
  );
}
