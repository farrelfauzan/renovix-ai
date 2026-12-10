import type { PlatformSetting } from "./platform-setting";
import type { SettingDescription } from "./setting-description";

/**
 * True for a number setting and for the bank-transfer object (RNX-471), the only kinds the screen edits; boolean and
 * list settings are read-only (RNX-315).
 */
export function isEditableSetting(description: SettingDescription, value: PlatformSetting["value"]): boolean {
  if (description.unit === "object") return value === null || (typeof value === "object" && !Array.isArray(value));
  const isNumberUnit = description.unit !== "boolean" && description.unit !== "list";
  return isNumberUnit && (value === null || typeof value === "number");
}
