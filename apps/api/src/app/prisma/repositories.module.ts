import { Global, Module } from "@nestjs/common";
import { AdminAuditLogRepository } from "../admin-auth/repository/admin-audit-log.repository";
import { AdminInvitationRepository } from "../admin-auth/repository/admin-invitation.repository";
import { AdminNotificationRepository } from "../admin-auth/repository/admin-notification.repository";
import { AdminPiiGrantRepository } from "../admin-auth/repository/admin-pii-grant.repository";
import { AdminRecoveryCodeRepository } from "../admin-auth/repository/admin-recovery-code.repository";
import { AdminRoleRepository } from "../admin-auth/repository/admin-role.repository";
import { AdminSessionRepository } from "../admin-auth/repository/admin-session.repository";
import { AdminUserRepository } from "../admin-auth/repository/admin-user.repository";
import { ProviderRepository } from "../admin-providers/repository/provider.repository";
import { ProviderKeyCryptoService } from "../admin-providers/service/provider-key-crypto.service";
import { ProviderReconciliationRepository } from "../admin-usage/repository/provider-reconciliation.repository";
import { UsageRollupRepository } from "../admin-usage/repository/usage-rollup.repository";
import { AgentChannelRepository } from "../agent/repository/agent-channel.repository";
import { AgentIntegrationRepository } from "../agent/repository/agent-integration.repository";
import { AgentKnowledgeBaseRepository } from "../agent/repository/agent-knowledge-base.repository";
import { AgentLinkRepository } from "../agent/repository/agent-link.repository";
import { AgentRunRepository } from "../agent/repository/agent-run.repository";
import { AgentToolRepository } from "../agent/repository/agent-tool.repository";
import { AgentRepository } from "../agent/repository/agent.repository";
import { AiModelRepository } from "../config/repository/ai-model.repository";
import { AppConfigRepository } from "../config/repository/app-config.repository";
import { ModelPriceDiffRepository } from "../config/repository/model-price-diff.repository";
import { ApiKeyRepository } from "../auth/repository/api-key.repository";
import { SessionRepository } from "../auth/repository/session.repository";
import { UserRepository } from "../auth/repository/user.repository";
import { CompanyRepository } from "../billing/repository/company.repository";
import { CreditAccountRepository } from "../billing/repository/credit-account.repository";
import { CreditLedgerEntryRepository } from "../billing/repository/credit-ledger-entry.repository";
import { CreditReservationRepository } from "../billing/repository/credit-reservation.repository";
import { ChannelAgentRepository } from "../channel/repository/channel-agent.repository";
import { ChannelChatRoomRepository } from "../channel/repository/channel-chat-room.repository";
import { ChannelMessageRepository } from "../channel/repository/channel-message.repository";
import { ChannelRepository } from "../channel/repository/channel.repository";
import { ConversationRepository } from "../chat/repository/conversation.repository";
import { MessageRepository } from "../chat/repository/message.repository";
import { PromptTemplateRepository } from "../chat/repository/prompt-template.repository";
import { SystemPromptRepository } from "../chat/repository/system-prompt.repository";
import { CodeRedemptionRepository } from "../codes/repository/code-redemption.repository";
import { InvitationCodeRepository } from "../codes/repository/invitation-code.repository";
import { EmailJobRepository } from "../email/repository/email-job.repository";
import { CompanyProfileRepository } from "../enterprise-requests/repository/company-profile.repository";
import { EnterpriseInvoiceRepository } from "../enterprise-requests/repository/enterprise-invoice.repository";
import { EnterpriseRequestRepository } from "../enterprise-requests/repository/enterprise-request.repository";
import { ExchangeRateRepository } from "../exchange-rates/repository/exchange-rate.repository";
import { GuardrailViolationRepository } from "../guardrail/repository/guardrail-violation.repository";
import { DatabaseHealthRepository } from "../health/repository/database-health.repository";
import { KnowledgeBaseRepository } from "../knowledge/repository/knowledge-base.repository";
import { KnowledgeChunkRepository } from "../knowledge/repository/knowledge-chunk.repository";
import { McpOAuthStateRepository } from "../mcp/repository/mcp-oauth-state.repository";
import { UserMcpCredentialRepository } from "../mcp/repository/user-mcp-credential.repository";
import { WorkspaceMcpConnectionRepository } from "../mcp/repository/workspace-mcp-connection.repository";
import { ModelCallCostRepository } from "../model-call-costs/repository/model-call-cost.repository";
import { UserMemoryRepository } from "../memory/repository/user-memory.repository";
import { CatalogChangeRepository } from "../offers/repository/catalog-change.repository";
import { CompanyContractRepository } from "../offers/repository/company-contract.repository";
import { EnterpriseBundleRepository } from "../offers/repository/enterprise-bundle.repository";
import { PackageRepository } from "../offers/repository/package.repository";
import { PlatformSettingRepository } from "../offers/repository/platform-setting.repository";
import { PurchaseSnapshotRepository } from "../offers/repository/purchase-snapshot.repository";
import { PurchaseSnapshotTransferRepository } from "../offers/repository/purchase-snapshot-transfer.repository";
import { TopUpPackRepository } from "../offers/repository/top-up-pack.repository";
import { TierRateRepository } from "../offers/repository/tier-rate.repository";
import { PaymentOrderChangeRepository } from "../payments/repository/payment-order-change.repository";
import { PaymentOrderRepository } from "../payments/repository/payment-order.repository";
import { PaymentUnmatchedPaymentRepository } from "../payments/repository/payment-unmatched-payment.repository";
import { PaymentWebhookEventRepository } from "../payments/repository/payment-webhook-event.repository";
import { AnonymousUsageCounterRepository } from "../portal/repository/anonymous-usage-counter.repository";
import { CreditWarningRepository } from "../portal/repository/credit-warning.repository";
import { PortalSessionRepository } from "../portal/repository/portal-session.repository";
import { PurgeLockRepository } from "../purge/repository/purge-lock.repository";
import { ReminderRepository } from "../reminder/repository/reminder.repository";
import { UsageLogRepository } from "../usage/repository/usage-log.repository";
import { WorkspaceInviteRepository } from "../workspace/repository/workspace-invite.repository";
import { WorkspaceMemberRepository } from "../workspace/repository/workspace-member.repository";
import { WorkspaceMemoryRepository } from "../workspace/repository/workspace-memory.repository";
import { WorkspaceRepository } from "../workspace/repository/workspace.repository";

const REPOSITORIES = [
  AdminAuditLogRepository,
  AdminInvitationRepository,
  AdminNotificationRepository,
  AdminPiiGrantRepository,
  AdminRecoveryCodeRepository,
  AdminRoleRepository,
  AdminSessionRepository,
  AdminUserRepository,
  ProviderRepository,
  ProviderReconciliationRepository,
  UsageRollupRepository,
  AgentChannelRepository,
  AgentIntegrationRepository,
  AgentKnowledgeBaseRepository,
  AgentLinkRepository,
  AgentRunRepository,
  AgentToolRepository,
  AgentRepository,
  AiModelRepository,
  AppConfigRepository,
  ModelPriceDiffRepository,
  ApiKeyRepository,
  UserRepository,
  SessionRepository,
  CompanyRepository,
  CreditAccountRepository,
  CreditLedgerEntryRepository,
  CreditReservationRepository,
  ChannelAgentRepository,
  ChannelChatRoomRepository,
  ChannelMessageRepository,
  ChannelRepository,
  ConversationRepository,
  MessageRepository,
  PromptTemplateRepository,
  SystemPromptRepository,
  CodeRedemptionRepository,
  InvitationCodeRepository,
  EmailJobRepository,
  CompanyProfileRepository,
  EnterpriseInvoiceRepository,
  EnterpriseRequestRepository,
  ExchangeRateRepository,
  GuardrailViolationRepository,
  DatabaseHealthRepository, // RNX-142: reads no table (the health check's SELECT 1)
  KnowledgeBaseRepository,
  KnowledgeChunkRepository,
  McpOAuthStateRepository,
  UserMcpCredentialRepository,
  WorkspaceMcpConnectionRepository,
  ModelCallCostRepository,
  UserMemoryRepository,
  CatalogChangeRepository,
  CompanyContractRepository,
  EnterpriseBundleRepository,
  PackageRepository,
  PlatformSettingRepository,
  PurchaseSnapshotRepository,
  PurchaseSnapshotTransferRepository,
  TopUpPackRepository,
  TierRateRepository,
  PaymentOrderChangeRepository,
  PaymentOrderRepository,
  PaymentUnmatchedPaymentRepository,
  PaymentWebhookEventRepository,
  AnonymousUsageCounterRepository,
  CreditWarningRepository,
  PortalSessionRepository,
  PurgeLockRepository,
  ReminderRepository,
  UsageLogRepository,
  WorkspaceInviteRepository,
  WorkspaceMemberRepository,
  WorkspaceMemoryRepository,
  WorkspaceRepository,
];

/**
 * Every repository of the API, one per table (D100), provided and exported once (D103). A repository file
 * sits in the module that owns its table; a feature module never imports another module to get one.
 * A new repository is added here.
 */
@Global()
@Module({
  // RX-177: ProviderRepository seals and opens provider keys; the crypto service is provided for it only (not exported).
  providers: [...REPOSITORIES, ProviderKeyCryptoService],
  exports: REPOSITORIES,
})
export class RepositoriesModule {}
