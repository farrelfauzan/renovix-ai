"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@performa-ai/ui/components/button";
import type { BankTransferDetails } from "@/lib/settings/bank-transfer-details";
import { BANK_TRANSFER_FIELDS } from "@/lib/settings/bank-transfer-fields";
import { isPlainText } from "@/lib/settings/is-plain-text";
import type { SettingDescription } from "@/lib/settings/setting-description";
import { LabeledInput } from "../form/labeled-input";
import { LabeledTextarea } from "../form/labeled-textarea";

type BankTransferFormProps = {
  /** The stored details, or null while they are not set. */
  readonly details: BankTransferDetails | null;
  readonly description: SettingDescription;
  /** Saves the details; answers the API's refusal text, or null when they were saved. */
  readonly onSave: (details: BankTransferDetails, reason: string) => Promise<string | null>;
  readonly onClose: () => void;
};

/** The five fields of one bank-transfer detail set the API validates and limits (RNX-471), as the form starts: empty. */
const EMPTY_DETAILS: BankTransferDetails = { bankName: "", accountNumber: "", accountHolder: "", paymentInstructions: "", invoiceContactLine: "" };

/** Shown under a field holding markup or a link, before anything is sent (the Designer's D42 note on RNX-471). */
const PLAIN_TEXT_ONLY = "Use plain text only: no <, > or links.";

/** Edits the Enterprise bank-transfer details with a reason; the API's schema is the authority and its refusal is shown. */
export function BankTransferForm({ details, description, onSave, onClose }: BankTransferFormProps) {
  const [fields, setFields] = useState<BankTransferDetails>(details ?? EMPTY_DETAILS);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [showsPlainTextErrors, setShowsPlainTextErrors] = useState(false);
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmed = Object.fromEntries(BANK_TRANSFER_FIELDS.map(({ key }) => [key, fields[key].trim()])) as BankTransferDetails;
    setShowsPlainTextErrors(true);
    if (!BANK_TRANSFER_FIELDS.every(({ key }) => isPlainText(trimmed[key]))) return;
    const message = await onSave(trimmed, reason.trim());
    if (message === null) return onClose();
    setError(message);
  };
  return (
    <form aria-label={`Edit ${description.label}`} onSubmit={submit} className="flex max-w-md flex-col gap-3 rounded-rx border border-rx-line p-4">
      {BANK_TRANSFER_FIELDS.map(({ key, label, maxLength, isMultiline }) => {
        const change = (value: string) => setFields((current) => ({ ...current, [key]: value }));
        const fieldError = showsPlainTextErrors && !isPlainText(fields[key]) ? PLAIN_TEXT_ONLY : null;
        return isMultiline
          ? <LabeledTextarea key={key} label={label} name={key} isRequired maxLength={maxLength} value={fields[key]} onChange={change} error={fieldError} />
          : <LabeledInput key={key} label={label} name={key} isRequired maxLength={maxLength} value={fields[key]} onChange={change} error={fieldError} />;
      })}
      <LabeledInput label="Reason (required, audited)" name="reason" isRequired maxLength={500} value={reason} onChange={setReason} />
      {error && <p role="alert" className="text-sm text-rx-red-bar">{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" className="rounded-rx bg-rx-accent px-3 py-1 text-sm text-rx-on-accent h-auto font-normal whitespace-normal">Save setting</Button>
        <Button variant="outline" type="button" onClick={onClose} className="rounded-rx border border-rx-line px-3 py-1 text-sm h-auto bg-transparent font-normal whitespace-normal">Cancel</Button>
      </div>
    </form>
  );
}
