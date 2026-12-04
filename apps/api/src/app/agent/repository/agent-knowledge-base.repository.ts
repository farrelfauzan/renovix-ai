import { Injectable } from "@nestjs/common";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import { LIVE_KNOWLEDGE_BASE } from "../../knowledge/config/live-knowledge-base";

/** The queries on `agent_knowledge_bases` (RX-133). Every method takes the transaction as its optional last argument. */
@Injectable()
export class AgentKnowledgeBaseRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** The link of this live (RNX-145) knowledge base to this agent, if there is one. */
  findAgentKnowledgeBase(
    agentId: string,
    knowledgeBaseId: string,
    tx?: DbTransaction,
  ) {
    return (tx ?? this.prisma).agentKnowledgeBase.findFirst({
      where: { agentId, knowledgeBaseId, knowledgeBase: LIVE_KNOWLEDGE_BASE },
    });
  }

  /** Links this knowledge base to this agent. */
  createAgentKnowledgeBase(
    agentId: string,
    knowledgeBaseId: string,
    tx?: DbTransaction,
  ) {
    return (tx ?? this.prisma).agentKnowledgeBase.create({
      data: { agentId, knowledgeBaseId },
    });
  }

  /** Deletes the link with this id. */
  deleteAgentKnowledgeBase(id: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).agentKnowledgeBase.delete({ where: { id } });
  }

  /**
   * RNX-127: deletes every agent link of this knowledge base (the purge, before the base: the link's foreign key to the
   * base is ON DELETE RESTRICT). Returns the rows deleted.
   */
  async deleteKnowledgeBaseLinks(knowledgeBaseId: string, tx?: DbTransaction): Promise<number> {
    const { count } = await (tx ?? this.prisma).agentKnowledgeBase.deleteMany({ where: { knowledgeBaseId } });
    return count;
  }

  /**
   * RNX-127 (D492): deletes every agent link of the knowledge bases of this workspace, deleted or not (the purge of the
   * workspace, before its bases cascade: the link's foreign key to the base is ON DELETE RESTRICT). Returns the rows deleted.
   */
  deleteWorkspaceKnowledgeBaseLinks(workspaceId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).$executeRaw`
      DELETE FROM agent_knowledge_bases WHERE knowledge_base_id IN (SELECT id FROM knowledge_bases WHERE workspace_id = ${workspaceId})`;
  }
}
