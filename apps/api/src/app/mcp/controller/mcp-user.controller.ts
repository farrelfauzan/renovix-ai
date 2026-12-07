import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Query,
  Param,
  Body,
  Req,
  Res,
  BadRequestException,
  ParseUUIDPipe,
} from "@nestjs/common";
import { Access } from "../../../common/decorators/access.decorator";
import { readErrorMessage } from "../../../common/utils/read-error-message";
import type { AuthenticatedRequest } from "../../../common/types/authenticated-request";
import { ConfigService } from "@nestjs/config";
import type { FastifyReply, FastifyRequest } from "fastify";
import { WorkspaceService } from "../../workspace/service/workspace.service";
import { ConnectMcpTokenSchema } from "../dto/connect-mcp-token.dto";
import { createConnectMcpTokenEnvSchema } from "../dto/connect-mcp-token-env.dto";
import { McpRegistryService } from "../service/mcp-registry.service";
import { McpUserService } from "../service/mcp-user.service";
import { mcpOAuthCookieName } from "../utils/mcp-oauth-cookie-name";
import { mcpOAuthSetCookie } from "../utils/mcp-oauth-set-cookie";
import { parseCookieHeader } from "../utils/parse-cookie-header";
import { readStateProvider } from "../utils/read-state-provider";
import { createInvalidBodyException } from "../../../common/utils/create-invalid-body-exception";

/**
 * Per-user MCP OAuth and credential management.
 * Users connect their own accounts (Google, GitHub, Slack) via platform-level OAuth apps.
 * Credentials are stored per-user and used at runtime when agents execute MCP tools.
 * RNX-292 (D312): a credential belongs to the account (connect once) and is used in a workspace only where its
 * owner switched it on; a `workspaceId` on these routes names that workspace (membership checked, RNX-206).
 */
@Controller("mcp/user")
export class McpUserController {
  constructor(
    private readonly mcpUserService: McpUserService,
    private readonly configService: ConfigService,
    private readonly workspaceService: WorkspaceService,
    private readonly registry: McpRegistryService,
  ) {}

  /**
   * Start OAuth flow for the authenticated user.
   * Returns an auth URL to redirect the user to, and sets the flow's one-time value as a cookie
   * for the provider (RX-152), so only this browser can complete the flow. RNX-292: `workspaceId` is
   * optional; given, the callback also switches the connection on in that workspace. RNX-444: 400 for a provider the
   * registry cannot start (GitHub, Slack: D584), so no flow begins and no credential is stored.
   */
  @Get("oauth/start")
  @Access({ auth: ["session"] })
  async startOAuth(
    @Req() req: AuthenticatedRequest,
    @Query("provider") provider: string,
    @Query("workspaceId") workspaceId: string | undefined,
    @Res({ passthrough: true }) res: FastifyReply,
  ) {
    res.header("cache-control", "no-store");
    if (!provider) {
      throw new BadRequestException("provider query param is required");
    }

    const isProduction = process.env.NODE_ENV === "production";
    const cookieName = mcpOAuthCookieName(provider, isProduction);
    if (!cookieName) {
      throw new BadRequestException("Unsupported OAuth provider");
    }
    const entry = this.registry.getPackageInfo(provider);
    if (entry && !entry.package) throw new BadRequestException(`${entry.displayName} is not available`);
    const { authUrl, oneTimeValue, maxAgeSeconds } = await this.mcpUserService.startOAuthFlow(
      req.user.userId,
      workspaceId || undefined,
      provider,
    );
    res.header("set-cookie", mcpOAuthSetCookie({ name: cookieName, value: oneTimeValue, maxAgeSeconds, isProduction }));
    return { authUrl };
  }

  /**
   * OAuth callback handler. Exchanges code for tokens, stores in UserMcpCredential,
   * then redirects to frontend. RX-152: only for the browser holding the flow's one-time value in
   * its cookie for the state's provider; every reply clears that cookie, success or failure.
   */
  @Get("oauth/callback")
  @Access({ public: true, reason: "the OAuth provider redirects the browser here; the state parameter names the user" })
  async oauthCallback(
    @Query("code") code: string,
    @Query("state") state: string,
    @Req() req: FastifyRequest,
    @Res() res: FastifyReply,
  ) {
    const frontendUrl =
      this.configService.get<string>("CHAT_APP_URL") || "http://localhost:4201";
    const isProduction = process.env.NODE_ENV === "production";
    // The provider is read from the state unverified, only to name the cookie; the service verifies the state.
    const provider = readStateProvider(state);
    const cookieName = provider ? mcpOAuthCookieName(provider, isProduction) : null;
    if (cookieName) {
      res.header("set-cookie", mcpOAuthSetCookie({ name: cookieName, value: "", maxAgeSeconds: 0, isProduction }));
    }

    if (!code || !state) {
      return res
        .code(302)
        .redirect(
          `${frontendUrl}/agents?view=settings&oauth=error&message=Missing+code+or+state`,
        );
    }

    try {
      const browserValue = cookieName ? parseCookieHeader(req.headers.cookie).get(cookieName) : undefined;
      await this.mcpUserService.handleOAuthCallback(code, state, browserValue);
      return res
        .code(302)
        .redirect(`${frontendUrl}/agents?view=settings&oauth=success`);
    } catch (err: unknown) {
      const message = encodeURIComponent(String(readErrorMessage(err) || "Authorization failed"));
      return res
        .code(302)
        .redirect(
          `${frontendUrl}/agents?view=settings&oauth=error&message=${message}`,
        );
    }
  }

  /**
   * Connect a token-based MCP provider (e.g., Notion with API key) for the caller's account; with `workspaceId`
   * also switched on in that workspace (RNX-292). RNX-444: 400 and nothing stored for a provider the registry does
   * not know or cannot start, and for an env key outside the provider's envKeys.
   */
  @Post("connect")
  @Access({ auth: ["session"] })
  async connectWithToken(
    @Req() req: AuthenticatedRequest,
    @Body() body: unknown,
  ) {
    const parsed = ConnectMcpTokenSchema.safeParse(body);
    if (!parsed.success) throw createInvalidBodyException(parsed.error);
    if (parsed.data.workspaceId) await this.workspaceService.requireMembership(parsed.data.workspaceId, req.user.userId);
    const entry = this.registry.getPackageInfo(parsed.data.provider);
    if (!entry) throw new BadRequestException(`Unknown provider: ${parsed.data.provider}`);
    if (!entry.package) throw new BadRequestException(`${entry.displayName} is not available`);
    const envParsed = createConnectMcpTokenEnvSchema(entry.envKeys).safeParse(body);
    if (!envParsed.success) throw createInvalidBodyException(envParsed.error);
    return this.mcpUserService.connectWithToken(
      req.user.userId,
      parsed.data.workspaceId,
      parsed.data.provider,
      envParsed.data.env,
    );
  }

  /**
   * List current user's connected credentials switched on in a workspace; without `workspaceId`, every account
   * connection with the workspaces it is switched on in (RNX-292).
   */
  @Get("credentials")
  @Access({ auth: ["session"] })
  async listCredentials(
    @Req() req: AuthenticatedRequest,
    @Query("workspaceId") workspaceId: string | undefined,
  ) {
    if (!workspaceId) {
      return this.mcpUserService.getAccountCredentials(req.user.userId);
    }
    await this.workspaceService.requireMembership(workspaceId, req.user.userId);
    return this.mcpUserService.getUserCredentials(req.user.userId, workspaceId);
  }

  /** RNX-292: switches the caller's account connection of a provider on in a workspace they are an active member of. */
  @Put("credentials/:provider/workspaces/:workspaceId")
  @Access({ auth: ["session"] })
  async enableInWorkspace(
    @Req() req: AuthenticatedRequest,
    @Param("provider") provider: string,
    @Param("workspaceId", ParseUUIDPipe) workspaceId: string,
  ) {
    await this.workspaceService.requireMembership(workspaceId, req.user.userId);
    return this.mcpUserService.enableInWorkspace(req.user.userId, workspaceId, provider);
  }

  /**
   * Disconnect (revoke) a provider for the current user. RNX-292: with `workspaceId` it is switched off in that
   * workspace and the account keeps it; without, the account credential and every switch of it go.
   */
  @Delete("credentials/:provider")
  @Access({ auth: ["session"] })
  async disconnect(
    @Req() req: AuthenticatedRequest,
    @Param("provider") provider: string,
    @Query("workspaceId") workspaceId: string | undefined,
  ) {
    // An empty workspaceId is refused, never read as "disconnect the account".
    if (workspaceId === "") {
      throw new BadRequestException("workspaceId query param must not be empty");
    }
    if (workspaceId) await this.workspaceService.requireMembership(workspaceId, req.user.userId);
    return this.mcpUserService.revokeCredential(
      req.user.userId,
      workspaceId,
      provider,
    );
  }
}
