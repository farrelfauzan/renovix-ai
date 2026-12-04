import { Module } from "@nestjs/common";
import { KnowledgeModule } from "../knowledge/knowledge.module";
import { SoftDeletePurgeScheduler } from "./scheduler/soft-delete-purge.scheduler";
import { PurgeTargetsService } from "./service/purge-targets.service";
import { SoftDeletePurgeService } from "./service/soft-delete-purge.service";

/**
 * RNX-127: the daily purge of soft-deleted rows past the retention window (decision 23). The repositories come from
 * RepositoriesModule, TransactionService from PrismaModule, S3Service (knowledge files, D490) from KnowledgeModule.
 */
@Module({
  imports: [KnowledgeModule],
  providers: [SoftDeletePurgeScheduler, SoftDeletePurgeService, PurgeTargetsService],
})
export class PurgeModule {}
