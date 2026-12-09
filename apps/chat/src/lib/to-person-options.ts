import type { CompanyPerson } from "@/lib/company-types";

/** RNX-56: the members as choices of a select, by name and email. */
export function toPersonOptions(people: readonly CompanyPerson[]): { value: string; label: string }[] {
  return people.map((person) => ({ value: person.id, label: person.name ? `${person.name} (${person.email})` : person.email }));
}
