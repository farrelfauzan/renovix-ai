-- RNX-127: the daily purge job reads, per soft-deletable table, the rows deleted at or before its cutoff
-- (WHERE deleted_at <= $cutoff AND id > $after ORDER BY id LIMIT 100), a page at a time. No index had deleted_at as a
-- key (only the partial unique indexes of agents and providers name it in their predicate), so each page scanned the
-- whole table. These partial indexes hold the deleted rows only, so they stay small and live rows never touch them.
-- The purge also deletes the reminders of an agent and of a channel, and the agent links of a knowledge base, by those
-- parent columns; no index led with reminders.agent_id, reminders.channel_id or agent_knowledge_bases.knowledge_base_id
-- (the unique key leads with agentId), so each delete, and the ON DELETE RESTRICT check, scanned the table.
-- Hard-deleting an agent sets guardrail_violations.agent_id to NULL (ON DELETE SET NULL); no index led with that column
-- either, so each purged agent scanned that table.
-- Changes no data: twelve new indexes.
-- The SQL is from `prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script`, run against a
-- test database migrated to main; the predicate is written as Postgres prints it, as in the schema.
-- One explicit transaction (D247): `prisma migrate deploy` (Prisma 7) does not wrap a migration in one; with
-- BEGIN/COMMIT a failure anywhere leaves the database as it was before the migration. Not CONCURRENTLY, which cannot
-- run in a transaction (nothing is deployed, D190).
-- Rollback (manual):
-- BEGIN;
-- DROP INDEX "agents_deleted_at_idx";
-- DROP INDEX "channels_deleted_at_idx";
-- DROP INDEX "conversations_deleted_at_idx";
-- DROP INDEX "knowledge_bases_deleted_at_idx";
-- DROP INDEX "reminders_deleted_at_idx";
-- DROP INDEX "user_memories_deleted_at_idx";
-- DROP INDEX "workspace_memories_deleted_at_idx";
-- DROP INDEX "workspaces_deleted_at_idx";
-- DROP INDEX "agent_knowledge_bases_knowledge_base_id_idx";
-- DROP INDEX "guardrail_violations_agent_id_idx";
-- DROP INDEX "reminders_agent_id_idx";
-- DROP INDEX "reminders_channel_id_idx";
-- COMMIT;
BEGIN;

-- CreateIndex
CREATE INDEX "agents_deleted_at_idx" ON "agents"("deleted_at") WHERE (deleted_at IS NOT NULL);

-- CreateIndex
CREATE INDEX "channels_deleted_at_idx" ON "channels"("deleted_at") WHERE (deleted_at IS NOT NULL);

-- CreateIndex
CREATE INDEX "conversations_deleted_at_idx" ON "conversations"("deleted_at") WHERE (deleted_at IS NOT NULL);

-- CreateIndex
CREATE INDEX "knowledge_bases_deleted_at_idx" ON "knowledge_bases"("deleted_at") WHERE (deleted_at IS NOT NULL);

-- CreateIndex
CREATE INDEX "reminders_deleted_at_idx" ON "reminders"("deleted_at") WHERE (deleted_at IS NOT NULL);

-- CreateIndex
CREATE INDEX "user_memories_deleted_at_idx" ON "user_memories"("deleted_at") WHERE (deleted_at IS NOT NULL);

-- CreateIndex
CREATE INDEX "workspace_memories_deleted_at_idx" ON "workspace_memories"("deleted_at") WHERE (deleted_at IS NOT NULL);

-- CreateIndex
CREATE INDEX "workspaces_deleted_at_idx" ON "workspaces"("deleted_at") WHERE (deleted_at IS NOT NULL);

-- CreateIndex
CREATE INDEX "agent_knowledge_bases_knowledge_base_id_idx" ON "agent_knowledge_bases"("knowledge_base_id");

-- CreateIndex
CREATE INDEX "guardrail_violations_agent_id_idx" ON "guardrail_violations"("agent_id");

-- CreateIndex
CREATE INDEX "reminders_agent_id_idx" ON "reminders"("agent_id");

-- CreateIndex
CREATE INDEX "reminders_channel_id_idx" ON "reminders"("channel_id");

COMMIT;
