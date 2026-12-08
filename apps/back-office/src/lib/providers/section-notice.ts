/** A line a provider section shows after an action or a failed read: the text, and whether it is an error. */
export type SectionNotice = {
  readonly text: string;
  readonly isError: boolean;
};
