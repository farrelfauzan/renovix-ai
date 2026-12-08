import type { CompanyPerson } from "@/lib/company-types";

interface CompanyPersonRowProps {
  person: CompanyPerson;
  role: string;
  /** An action shown at the end of the row (the owner's Remove on the second admin). */
  action?: React.ReactNode;
}

/** RNX-56: one person of the company with their role. */
export function CompanyPersonRow({ person, role, action }: CompanyPersonRowProps) {
  return (
    <li className="flex min-w-0 items-center justify-between gap-3 text-sm">
      <span className="flex min-w-0 flex-col">
        <span className="truncate font-medium">{person.name ?? person.email}</span>
        {person.name ? <span className="truncate text-xs text-muted-foreground">{person.email}</span> : null}
      </span>
      <span className="flex shrink-0 items-center gap-2">
        <span className="text-muted-foreground">{role}</span>
        {action}
      </span>
    </li>
  );
}
