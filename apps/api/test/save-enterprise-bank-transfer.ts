import type { TestingModule } from "@nestjs/testing";
import { PlatformSettingsService } from "../src/app/offers/service/platform-settings.service";
import type { EnterpriseBankTransfer } from "../src/app/offers/types/enterprise-bank-transfer";
import { BANK_TRANSFER_DETAILS } from "./enterprise-bank-transfer-details";

/** RNX-471: sets the `enterpriseBankTransfer` setting (the details by default), as an approval needs it. */
export function saveEnterpriseBankTransfer(moduleRef: TestingModule, details: EnterpriseBankTransfer = BANK_TRANSFER_DETAILS): Promise<void> {
  return moduleRef.get(PlatformSettingsService, { strict: false }).saveSetting({ name: "enterpriseBankTransfer", value: details, author: { changedBy: "seed:test", reason: "RNX-471 test fixture" } });
}
