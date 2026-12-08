/** The model form open on the provider page: the edit form or the fallback order editor, and which model. */
export type OpenModelForm = {
  readonly mode: "edit" | "fallbacks";
  readonly modelId: string;
};
