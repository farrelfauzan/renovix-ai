import { Controller, Get, VERSION_NEUTRAL } from "@nestjs/common";
import { Access } from "../../../common/decorators/access.decorator";
import { DatabaseHealthRepository } from "../repository/database-health.repository";

@Controller({ path: "health", version: VERSION_NEUTRAL })
export class HealthController {
  constructor(private readonly databaseHealth: DatabaseHealthRepository) {}

  @Get()
  @Access({ public: true, reason: "health check for uptime probes" })
  async check() {
    try {
      await this.databaseHealth.pingDatabase();
      return { status: "ok", database: "connected" };
    } catch {
      return { status: "degraded", database: "disconnected" };
    }
  }
}
