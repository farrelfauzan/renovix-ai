import { Body, Controller, Get, HttpCode, Post, Req } from "@nestjs/common";
import { Access } from "../../../common/decorators/access.decorator";
import { createInvalidBodyException } from "../../../common/utils/create-invalid-body-exception";
import { AdminAudit } from "../../admin-auth/decorator/admin-audit.decorator";
import type { AuditedAdminRequest } from "../../admin-auth/types/audited-admin-request";
import { PriceDiffDecisionDto } from "../dto/price-diff-decision.dto";
import { AdminModelPriceDiffService } from "../service/admin-model-price-diff.service";
import type { ModelPriceDiffView } from "../types/model-price-diff-view";
import type { PriceDiffApplyResult } from "../types/price-diff-apply-result";
import type { PriceDiffDismissResult } from "../types/price-diff-dismiss-result";

/**
 * The price changes the daily price refresh recorded instead of applying (RNX-431). The list needs `models:read`;
 * apply and dismiss need `models:write`, a re-authentication within REAUTH_WINDOW_MINUTES and a required `reason`
 * (checked before anything changes, stored on the audit row and on each decided diff), and the diffs the admin was
 * shown (`diffs`: each `id` and `updatedAt` from the list). Both decide exactly those diffs and answer 409, deciding
 * nothing, when any is no longer pending or changed since it was listed (a job run, or another admin decided first).
 */
@Controller("admin/models/price-diff")
export class AdminModelPriceDiffController {
  constructor(private readonly diffs: AdminModelPriceDiffService) {}

  /** Every pending diff: the model, its old and new prices, and whether it raised an alert. */
  @Get()
  @Access({ auth: ["staff"], permissions: ["models:read"] })
  list(): Promise<ModelPriceDiffView[]> {
    return this.diffs.listPending();
  }

  /** Applies the listed pending diffs (body: `reason`, `diffs`): the models get the new prices; the audit row names the models and the changed price fields (D197); the diff rows keep the prices. */
  @Post("apply")
  @HttpCode(200)
  @Access({ auth: ["staff"], permissions: ["models:write"], reauth: true })
  @AdminAudit({ resource: "ai_model", action: "price_diff_apply" })
  async apply(@Body() body: unknown, @Req() req: AuditedAdminRequest): Promise<PriceDiffApplyResult> {
    const parsed = PriceDiffDecisionDto.safeParse(body);
    if (!parsed.success) throw createInvalidBodyException(parsed.error);
    const { reason, diffs } = parsed.data;
    const { result, change } = await this.diffs.apply({ adminId: req.admin.adminId, reason, diffs }, req.audit.tx);
    req.audit.record({ ...change, reason });
    return result;
  }

  /** Dismisses the listed pending diffs (body: `reason`, `diffs`); no price changes. */
  @Post("dismiss")
  @HttpCode(200)
  @Access({ auth: ["staff"], permissions: ["models:write"], reauth: true })
  @AdminAudit({ resource: "ai_model", action: "price_diff_dismiss" })
  async dismiss(@Body() body: unknown, @Req() req: AuditedAdminRequest): Promise<PriceDiffDismissResult> {
    const parsed = PriceDiffDecisionDto.safeParse(body);
    if (!parsed.success) throw createInvalidBodyException(parsed.error);
    const { reason, diffs } = parsed.data;
    const { result, change } = await this.diffs.dismiss({ adminId: req.admin.adminId, reason, diffs }, req.audit.tx);
    req.audit.record({ ...change, reason });
    return result;
  }
}
