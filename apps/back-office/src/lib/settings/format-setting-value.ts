import { BANK_TRANSFER_FIELDS } from "./bank-transfer-fields";
import type { BankTransferDetails } from "./bank-transfer-details";
import type { PlatformSetting } from "./platform-setting";

/** The bank-transfer details, one "Label: text" line per field. */
const formatBankTransfer = (details: BankTransferDetails): string => BANK_TRANSFER_FIELDS.map(({ key, label }) => `${label}: ${details[key]}`).join("\n");

/** How a setting's value reads on the screen: "not set" without a value, "on" or "off", a list comma separated, an object a line per field. */
export function formatSettingValue(value: PlatformSetting["value"]): string {
  if (value === null) return "not set";
  if (typeof value === "boolean") return value ? "on" : "off";
  if (typeof value === "number") return String(value);
  if (!Array.isArray(value)) return formatBankTransfer(value as BankTransferDetails);
  return value.length === 0 ? "empty" : value.join(", ");
}
