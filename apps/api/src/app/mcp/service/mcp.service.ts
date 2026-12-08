import { Injectable, Logger, NotFoundException } from "@nestjs/common";
import { McpClientService, McpServerConfig, McpToolSchema } from "./mcp-client.service";
import { McpRegistryService, type McpPackageInfo } from "./mcp-registry.service";
import { UserMcpCredentialRepository } from "../repository/user-mcp-credential.repository";
import * as crypto from "crypto";
import { readEncryptionKey } from "../../../common/utils/read-encryption-key";
import { readErrorMessage } from "../../../common/utils/read-error-message";
import { findMcpToolRefusal } from "../utils/find-mcp-tool-refusal";

@Injectable()
export class McpService {
  private readonly logger = new Logger(McpService.name);
  private readonly encryptionKey: Buffer;

  constructor(
    private readonly credentials: UserMcpCredentialRepository,
    private readonly mcpClient: McpClientService,
    private readonly registry: McpRegistryService,
  ) {
    this.encryptionKey = readEncryptionKey(process.env, "MCP_ENCRYPTION_KEY");
  }

  /** The chat catalog: the registry entries that can be started (RNX-444: those without a package are left out). */
  getRegistry(): Record<string, McpPackageInfo> {
    return Object.fromEntries(Object.entries(this.registry.getAllPackages()).filter(([, info]) => info.package !== null));
  }

  /**
   * List user's connected MCP integrations (from user_mcp_credentials).
   */
  async listServers(userId: string) {
    const credentials = await this.credentials.listUserCredentialSummaries(userId);

    const allPackages = this.registry.getAllPackages();

    return credentials
      .filter((cred) => !!allPackages[cred.provider])
      .map((cred) => {
      const pkg = allPackages[cred.provider];
      return {
        id: cred.id,
        name: cred.provider,
        displayName: pkg?.displayName || cred.provider,
        transport: "stdio",
        status: cred.status,
        isGlobal: false,
        createdAt: cred.connectedAt,
      };
      });
  }

  /**
   * Test connection to an MCP provider using user's stored credentials.
   */
  async testConnection(userId: string, credentialId: string) {
    const cred = await this.credentials.findUserCredential(credentialId, userId);

    if (!cred) {
      throw new NotFoundException("MCP credential not found");
    }

    const pkg = this.registry.getPackageInfo(cred.provider);
    if (!pkg) {
      return { status: "error", error: `Unknown provider: ${cred.provider}` };
    }

    const env = this.decryptJson(cred.envEncrypted);
    const config = this.buildServerConfig(`test-${cred.id}`, cred.provider, env);
    if (!config) {
      // RNX-444: a provider without a published package is never started.
      return { status: "error", error: `${pkg.displayName} is not available` };
    }

    try {
      // RNX-217: its own connection, closed here; nothing is shared with a run.
      const connection = await this.mcpClient.connect(config);
      let tools: McpToolSchema[];
      try {
        ({ tools } = (await connection.client.listTools()) as { tools: McpToolSchema[] });
      } finally {
        await this.mcpClient.close(connection);
      }

      await this.credentials.updateCredentialStatus(cred.id, "connected");
      // RNX-452: only the tools the provider's policy lets an agent use are reported.
      const usable = tools.filter((tool) => !findMcpToolRefusal({ provider: cred.provider, toolName: tool.name }));

      return {
        status: "connected",
        toolCount: usable.length,
        tools: usable.map((t) => t.name),
      };
    } catch (err: unknown) {
      await this.credentials.updateCredentialStatus(cred.id, "expired");
      return { status: "error", error: readErrorMessage(err) };
    }
  }

  /**
   * Disconnect (delete) a user's MCP credential by ID.
   */
  async deleteServer(userId: string, credentialId: string) {
    const cred = await this.credentials.findUserCredential(credentialId, userId);

    if (!cred) {
      throw new NotFoundException("MCP credential not found");
    }

    await this.credentials.deleteCredential(cred.id);
    return { deleted: true };
  }

  /**
   * Build an MCP server config from a provider name + user credentials.
   * Used by AgentToolService at runtime.
   */
  buildConfigFromProvider(
    provider: string,
    env: Record<string, string>,
    userId: string,
  ): McpServerConfig | null {
    return this.buildServerConfig(`${provider}-${userId}`, provider, env);
  }

  // ─── Helpers ───

  /**
   * RNX-444: the config that starts a provider's server: the registry's command (its pinned package) and its envKeys
   * as the only env keys passed. null for an unknown provider and for one without a package (never started).
   */
  private buildServerConfig(id: string, provider: string, env: Record<string, string>): McpServerConfig | null {
    const pkg = this.registry.getPackageInfo(provider);
    const command = this.registry.getCommand(provider);
    if (!pkg || !command) return null;
    return { id, name: provider, transport: "stdio", ...command, env, allowedEnvKeys: pkg.envKeys };
  }

  private decryptJson(encrypted: string): Record<string, string> {
    try {
      const parts = encrypted.split(":");
      if (parts.length !== 3) throw new Error("not in iv:tag:data form");
      const [ivHex, tagHex, data] = parts;
      const iv = Buffer.from(ivHex, "hex");
      const tag = Buffer.from(tagHex, "hex");
      const decipher = crypto.createDecipheriv(
        "aes-256-gcm",
        this.encryptionKey,
        iv,
      );
      decipher.setAuthTag(tag);
      let decrypted = decipher.update(data, "hex", "utf8");
      decrypted += decipher.final("utf8");
      return JSON.parse(decrypted);
    } catch (err) {
      // RX-110: a wrong MCP_ENCRYPTION_KEY or damaged data is an error, never an empty credential.
      this.logger.error(`MCP credential could not be decrypted: ${(err as Error).message}`);
      throw new Error("MCP credential could not be decrypted");
    }
  }
}
