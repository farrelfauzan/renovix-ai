import { Controller, Get, Logger, ServiceUnavailableException, VERSION_NEUTRAL } from "@nestjs/common";
import { Access } from "../../../common/decorators/access.decorator";
import { errorName } from "../../../common/utils/error-name";
import { DatabaseHealthRepository } from "../repository/database-health.repository";

@Controller({ path: "health", version: VERSION_NEUTRAL })
export class HealthController {
  private readonly logger = new Logger(HealthController.name);

  constructor(private readonly databaseHealth: DatabaseHealthRepository) {}

  /** RNX-73 alive check: the process answers. It never touches the database, so a database outage cannot fail it. */
  @Get()
  @Access({ public: true, reason: "alive probe for the container health check" })
  check(): { status: "ok" } {
    return { status: "ok" };
  }

  /** RNX-73 ready check: 200 when the database answers `SELECT 1`, 503 `{"database":"disconnected"}` when it does not. */
  @Get("ready")
  @Access({ public: true, reason: "ready probe for the load balancer target group" })
  async checkReady(): Promise<{ database: "connected" }> {
    try {
      await this.databaseHealth.pingDatabase();
      return { database: "connected" };
    } catch (err) {
      // The error name only: the driver's message can carry the connection string.
      this.logger.warn(`Ready check failed: database unreachable (${errorName(err)})`);
      throw new ServiceUnavailableException({ database: "disconnected" });
    }
  }
}
