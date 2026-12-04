import { Module } from "@nestjs/common";
import { McpController } from "./controller/mcp.controller";
import { McpUserController } from "./controller/mcp-user.controller";
import { WebSearchController } from "./controller/web-search.controller";
import { WebSearchUsageExpiryScheduler } from "./scheduler/web-search-usage-expiry.scheduler";
import { McpService } from "./service/mcp.service";
import { McpClientService } from "./service/mcp-client.service";
import { McpRegistryService } from "./service/mcp-registry.service";
import { McpUserService } from "./service/mcp-user.service";
import { WebSearchService } from "./service/web-search.service";
import { WebSearchUsageExpiryService } from "./service/web-search-usage-expiry.service";
import { WorkspaceModule } from "../workspace/workspace.module";

@Module({
  imports: [WorkspaceModule],
  controllers: [McpController, McpUserController, WebSearchController],
  providers: [
    McpService,
    McpClientService,
    McpRegistryService,
    McpUserService,
    WebSearchService,
    WebSearchUsageExpiryService,
    WebSearchUsageExpiryScheduler,
  ],
  exports: [
    McpService,
    McpClientService,
    McpRegistryService,
    McpUserService,
    WebSearchService,
  ],
})
export class McpModule {}
