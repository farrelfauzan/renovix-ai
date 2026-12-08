import type { ModelChanges } from "./model-changes";
import type { ModelFormFields } from "./model-form-fields";
import type { ProviderModel } from "./provider-model";

/**
 * Only the fields the admin changed from the model as the form loaded it (the PATCH is partial). Sending an unchanged
 * price back would undo a price diff applied, or another admin's edit, since the form opened.
 */
export function pickChangedModelFields(model: ProviderModel, fields: ModelFormFields): ModelChanges {
  return {
    ...(fields.tier !== model.tier && { tier: fields.tier }),
    ...(fields.inputPrice !== model.inputPrice && { inputPrice: fields.inputPrice }),
    ...(fields.outputPrice !== model.outputPrice && { outputPrice: fields.outputPrice }),
    ...(fields.active !== model.active && { active: fields.active }),
  };
}
