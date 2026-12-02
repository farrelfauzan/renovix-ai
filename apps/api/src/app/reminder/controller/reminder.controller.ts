import {
  Controller,
  Post,
  Get,
  Patch,
  Delete,
  Body,
  Param,
  Req,
  HttpCode,
  ParseUUIDPipe,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import { Access } from "../../../common/decorators/access.decorator";
import type { AuthenticatedRequest } from "../../../common/types/authenticated-request";
import { ReminderService } from "../service/reminder.service";
import { CreateReminderSchema, UpdateReminderSchema, type UpdateReminderDto } from "../dto/reminder.dto";
import { createInvalidBodyException } from "../../../common/utils/create-invalid-body-exception";

@Controller("reminders")
@Access({ auth: ["session"] })
export class ReminderController {
  constructor(private readonly reminderService: ReminderService) {}

  @Post()
  @HttpCode(201)
  @Throttle({ default: { ttl: 60000, limit: 10 } })
  async create(@Body() body: unknown, @Req() req: AuthenticatedRequest) {
    const parsed = CreateReminderSchema.safeParse(body);
    if (!parsed.success) {
      throw createInvalidBodyException(parsed.error);
    }
    return this.reminderService.create(req.user.userId, parsed.data);
  }

  @Get()
  async list(@Req() req: AuthenticatedRequest) {
    return this.reminderService.list(req.user.userId);
  }

  @Get(":id")
  async findById(@Param("id", ParseUUIDPipe) id: string, @Req() req: AuthenticatedRequest) {
    return this.reminderService.findById(req.user.userId, id);
  }

  @Patch(":id")
  async update(
    @Param("id", ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Req() req: AuthenticatedRequest,
  ) {
    const parsed = UpdateReminderSchema.safeParse(body);
    if (!parsed.success) {
      throw createInvalidBodyException(parsed.error);
    }

    const data: UpdateReminderDto = { ...parsed.data };
    if (data.status) {
      data.status = data.status === "ACTIVE" ? "ACTIVE" : "PAUSED";
    }

    return this.reminderService.update(req.user.userId, id, data);
  }

  @Delete(":id")
  @HttpCode(204)
  async delete(@Param("id", ParseUUIDPipe) id: string, @Req() req: AuthenticatedRequest) {
    await this.reminderService.softDelete(req.user.userId, id);
  }
}
