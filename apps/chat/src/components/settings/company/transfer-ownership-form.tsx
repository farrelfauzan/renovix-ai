"use client";

import { useState } from "react";
import { Button } from "@performa-ai/ui/components/button";
import { ProfileStepSelect } from "@/components/profile-step/profile-step-select";
import { useTransferCompany } from "@/hooks/use-my-company";
import type { CompanyPerson } from "@/lib/company-types";
import { toPersonOptions } from "@/lib/to-person-options";
import { TransferOwnershipDialog } from "./transfer-ownership-dialog";

interface TransferOwnershipFormProps {
  members: CompanyPerson[];
}

/** RNX-56: the owner or second admin chooses the new owner among the members, then confirms. */
export function TransferOwnershipForm({ members }: TransferOwnershipFormProps) {
  const [userId, setUserId] = useState("");
  const [isConfirming, setIsConfirming] = useState(false);
  const transfer = useTransferCompany();
  const target = members.find((member) => member.id === userId);
  const targetLabel = target?.name ?? target?.email ?? "";
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        setIsConfirming(true);
      }}
    >
      <ProfileStepSelect
        id="company-new-owner"
        label="New owner"
        hint="An active member of one of the company's workspaces."
        value={userId}
        placeholder="Choose a member"
        options={toPersonOptions(members)}
        onChange={setUserId}
      />
      <Button type="submit" variant="outline" className="self-start" disabled={!userId || transfer.isPending}>
        Transfer ownership
      </Button>
      <TransferOwnershipDialog
        targetLabel={targetLabel}
        open={isConfirming}
        onOpenChangeAction={setIsConfirming}
        onConfirmAction={() => transfer.mutate(userId, { onSuccess: () => setUserId("") })}
      />
    </form>
  );
}
