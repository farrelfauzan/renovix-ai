"use client";

import { Button } from "@performa-ai/ui/components/button";
import { useClearSecondAdmin, useMyCompany } from "@/hooks/use-my-company";
import { CompanyPersonRow } from "./company-person-row";
import { SecondAdminForm } from "./second-admin-form";
import { TransferOwnershipForm } from "./transfer-ownership-form";

/**
 * RNX-56: the company card of an Enterprise owner and second admin, after the product canvas's "Who can buy" card
 * (EnterprisePool): the owner, the second admin (the owner adds or removes one), and the transfer of ownership. Hidden
 * for everyone else; visibility only, the API decides every write.
 */
export function CompanyControls() {
  const { data } = useMyCompany();
  const clearSecondAdmin = useClearSecondAdmin();
  const company = data?.company;
  if (!company) return null;
  const { rights, owner, secondAdmin } = company;
  return (
    <section aria-labelledby="company-controls-title" className="space-y-4 rounded-lg border p-4">
      <div className="space-y-1">
        <h2 id="company-controls-title" className="text-base font-semibold">Company</h2>
        <p className="text-sm text-muted-foreground">The owner and one second admin keep billing going. Only the owner sees company usage.</p>
      </div>
      <ul className="space-y-3">
        <CompanyPersonRow person={owner} role="Owner" />
        {secondAdmin ? (
          <CompanyPersonRow
            person={secondAdmin}
            role="Second admin"
            action={
              rights.manageSecondAdmin ? (
                <Button type="button" variant="ghost" size="sm" disabled={clearSecondAdmin.isPending} onClick={() => clearSecondAdmin.mutate(undefined)}>
                  Remove
                </Button>
              ) : null
            }
          />
        ) : null}
      </ul>
      {rights.manageSecondAdmin && !secondAdmin ? <SecondAdminForm members={company.members} /> : null}
      {rights.transfer ? <TransferOwnershipForm members={company.members} /> : null}
    </section>
  );
}
