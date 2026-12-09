"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@performa-ai/ui/components/alert-dialog";

interface TransferOwnershipDialogProps {
  targetLabel: string;
  open: boolean;
  onOpenChangeAction: (open: boolean) => void;
  onConfirmAction: () => void;
}

/** RNX-56: confirms handing the company to another member. */
export function TransferOwnershipDialog({ targetLabel, open, onOpenChangeAction, onConfirmAction }: TransferOwnershipDialogProps) {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChangeAction}>
      <AlertDialogContent>
        <AlertDialogHeader className="min-w-0">
          <AlertDialogTitle className="[overflow-wrap:anywhere]">Transfer ownership to {targetLabel}?</AlertDialogTitle>
          <AlertDialogDescription>
            The company, its credit pool, the Enterprise plan and every company workspace move to them. The current owner
            stays a member of those workspaces and loses the owner rights, including company usage. The current owner's own
            account goes back to their personal plan, or Free.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={onConfirmAction}>Transfer ownership</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
