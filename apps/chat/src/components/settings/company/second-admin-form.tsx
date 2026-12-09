"use client";

import { useState } from "react";
import { Button } from "@performa-ai/ui/components/button";
import { ProfileStepSelect } from "@/components/profile-step/profile-step-select";
import { useSetSecondAdmin } from "@/hooks/use-my-company";
import type { CompanyPerson } from "@/lib/company-types";
import { toPersonOptions } from "@/lib/to-person-options";

interface SecondAdminFormProps {
  members: CompanyPerson[];
}

/** RNX-56 (D591): the owner names one second admin among the company workspaces' active members. */
export function SecondAdminForm({ members }: SecondAdminFormProps) {
  const [userId, setUserId] = useState("");
  const setSecondAdmin = useSetSecondAdmin();
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        setSecondAdmin.mutate(userId, { onSuccess: () => setUserId("") });
      }}
    >
      <ProfileStepSelect
        id="company-second-admin"
        label="Second admin"
        hint="Can transfer ownership. Never sees company usage."
        value={userId}
        placeholder="Choose a member"
        options={toPersonOptions(members)}
        onChange={setUserId}
      />
      <Button type="submit" variant="outline" className="self-start" disabled={!userId || setSecondAdmin.isPending}>
        Add second admin
      </Button>
    </form>
  );
}
