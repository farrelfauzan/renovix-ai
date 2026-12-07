/** An admin write waiting for its reason (RNX-370): the reason dialog's title, and the write to run with the reason. */
export type ReasonRequest = {
  readonly title: string;
  /** A destructive write (suspend): Confirm takes the danger style (RNX-380, D570). */
  readonly isDestructive?: boolean;
  readonly confirm: (reason: string) => void;
};
