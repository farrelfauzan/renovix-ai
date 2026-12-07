"use client";

import { Button } from "@performa-ai/ui/components/button";

type FormButtonsProps = {
  readonly submitLabel: string;
  readonly isSubmitting: boolean;
  readonly onCancel: () => void;
};

/** The submit and Cancel buttons of a provider form, in the back-office form style. */
export function FormButtons({ submitLabel, isSubmitting, onCancel }: FormButtonsProps) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={isSubmitting} className="h-auto whitespace-normal rounded-rx bg-rx-accent px-3 py-1 text-sm font-normal text-rx-on-accent hover:bg-rx-accent-hover">{submitLabel}</Button>
      <Button variant="outline" type="button" onClick={onCancel} className="h-auto whitespace-normal rounded-rx border border-rx-line bg-transparent px-3 py-1 text-sm font-normal">Cancel</Button>
    </div>
  );
}
