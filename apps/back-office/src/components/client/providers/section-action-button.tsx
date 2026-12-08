"use client";

import { Button } from "@performa-ai/ui/components/button";

type SectionActionButtonProps = {
  readonly label: string;
  readonly onClick: () => void;
  /** The primary action of its section (the canvas's teal button); outline otherwise. */
  readonly isPrimary?: boolean;
};

/** An action of a provider section or of the provider page (not a table row, so D406 does not apply): a text button. */
export function SectionActionButton({ label, onClick, isPrimary = false }: SectionActionButtonProps) {
  if (isPrimary) {
    return <Button type="button" onClick={onClick} className="min-h-9 rounded-rx bg-rx-accent px-3.5 text-[13px] font-medium text-rx-on-accent hover:bg-rx-accent-hover">{label}</Button>;
  }
  return <Button variant="outline" type="button" onClick={onClick} className="min-h-9 rounded-rx border-rx-line bg-rx-white px-3.5 text-[13px] font-medium text-rx-ink hover:border-rx-ink hover:bg-rx-white">{label}</Button>;
}
