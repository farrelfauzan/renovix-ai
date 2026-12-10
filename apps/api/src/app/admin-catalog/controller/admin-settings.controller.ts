import { Body, Controller, Get, Param, Put, Req } from "@nestjs/common";
import { Access } from "../../../common/decorators/access.decorator";
import { AdminAudit } from "../../admin-auth/decorator/admin-audit.decorator";
import { AdminSessionService } from "../../admin-auth/service/admin-session.service";
import type { AuditedAdminRequest } from "../../admin-auth/types/audited-admin-request";
import { SaveSettingBodyDto } from "../dto/save-setting-body.dto";
import { AdminSettingsService } from "../service/admin-settings.service";
import type { SettingView } from "../types/setting-view";
import { createInvalidBodyException } from "../../../common/utils/create-invalid-body-exception";

/** The setting that moves customers' money to a bank account: its write needs a recent re-authentication (RNX-471). */
const BANK_TRANSFER_SETTING = "enterpriseBankTransfer";

/**
 * Typed platform settings (RNX-226), API only (the screens are RNX-98). Under /api/v1/admin/settings. Reads need
 * `settings:read`, writes `settings:write`; the bank-transfer details also need a recent re-authentication (RNX-471). Every write is audited through the hook (`req.audit.tx`).
 */
@Controller("admin/settings")
export class AdminSettingsController {
  constructor(
    private readonly settings: AdminSettingsService,
    private readonly sessions: AdminSessionService,
  ) {}

  /** Every setting of the registry with its value, null when not set. */
  @Get()
  @Access({ auth: ["staff"], permissions: ["settings:read"] })
  list(): Promise<SettingView[]> {
    return this.settings.list();
  }

  /**
   * Writes one setting (`{ value, reason }`); 403 "Re-authentication required" for the bank-transfer details without a
   * recent one (`reauth: true` cannot say "only for this name"); 400 for an unknown name or a value its schema refuses, and nothing changes.
   */
  @Put(":name")
  @Access({ auth: ["staff"], permissions: ["settings:write"] })
  @AdminAudit({ resource: "platform_setting", action: "update" })
  async save(@Param("name") name: string, @Body() body: unknown, @Req() req: AuditedAdminRequest): Promise<SettingView> {
    const parsed = SaveSettingBodyDto.safeParse(body);
    if (!parsed.success) throw createInvalidBodyException(parsed.error);
    if (name === BANK_TRANSFER_SETTING) await this.sessions.assertRecentReauth(req.admin.sessionId, req.audit.tx);
    const { result, change } = await this.settings.save({ id: name, body: parsed.data, adminId: req.admin.adminId }, req.audit.tx);
    req.audit.record(change);
    return result;
  }
}
