import { Injectable } from "@nestjs/common";
import { Prisma } from "@generated/prisma/client.js";
import type { PurgePage } from "../../../common/types/purge-page";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import { LIVE_AGENT } from "../../agent/config/live-agent";
import { LIVE_CHANNEL } from "../../channel/config/live-channel";
import { RemindersTableMissingException } from "../errors/reminders-table-missing.exception";
import type { DriverAdapterErrorMeta } from "../types/driver-adapter-error-meta";

/** The agent and channel a reminder is returned with in the list and the read. */
const REMINDER_RELATIONS = {
  agent: {
    select: { id: true, name: true, avatar: true, avatarColor: true },
  },
  channel: { select: { id: true, name: true } },
} satisfies Prisma.ReminderInclude;

/**
 * RNX-30-A: these users' reminders the scheduler would fire (as `findDueReminders` filters them) with nextRunAt in
 * [from, to). `userId` is one user's id or, RNX-329, a filter on several.
 */
const activeUserRemindersBetween = (userId: Prisma.ReminderWhereInput["userId"], from: Date, to: Date): Prisma.ReminderWhereInput => ({
  userId,
  status: "ACTIVE",
  deletedAt: null,
  agent: LIVE_AGENT,
  channel: LIVE_CHANNEL,
  nextRunAt: { gte: from, lt: to },
});

/**
 * The queries on `reminders` (RX-133, RNX-139). Every method takes the transaction as its optional last argument.
 * `updateReminder` takes no user: the service checks the owner with `findUserReminder` first, as before.
 */
@Injectable()
export class ReminderRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Creates a reminder of this user. */
  createReminder(
    userId: string,
    data: Omit<Prisma.ReminderUncheckedCreateInput, "userId">,
    tx?: DbTransaction,
  ) {
    return (tx ?? this.prisma).reminder.create({
      data: { userId, ...data },
    });
  }

  /**
   * This user's reminders that are not deleted, of a live agent (RNX-124) and a live channel (RNX-145), newest first,
   * each with its agent and channel.
   */
  listUserReminders(userId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).reminder.findMany({
      where: { userId, deletedAt: null, agent: LIVE_AGENT, channel: LIVE_CHANNEL },
      orderBy: { createdAt: "desc" },
      include: REMINDER_RELATIONS,
    });
  }

  /**
   * The reminder with this id if it is this user's, not deleted and of a live agent (RNX-124) and a live channel
   * (RNX-145), with its agent and channel.
   */
  findUserReminderWithRelations(userId: string, reminderId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).reminder.findFirst({
      where: { id: reminderId, userId, deletedAt: null, agent: LIVE_AGENT, channel: LIVE_CHANNEL },
      include: REMINDER_RELATIONS,
    });
  }

  /** The reminder with this id if it is this user's, not deleted and of a live agent (RNX-124) and a live channel (RNX-145). */
  findUserReminder(userId: string, reminderId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).reminder.findFirst({
      where: { id: reminderId, userId, deletedAt: null, agent: LIVE_AGENT, channel: LIVE_CHANNEL },
    });
  }

  /** Updates the reminder with this id. */
  updateReminder(reminderId: string, data: Prisma.ReminderUncheckedUpdateInput, tx?: DbTransaction) {
    return (tx ?? this.prisma).reminder.update({
      where: { id: reminderId },
      data,
    });
  }

  /**
   * RNX-30-A: how many of this user's reminders the scheduler would fire with a next fire time in [from, to): active,
   * not deleted, of a live agent and a live channel. One count; each reminder counts once (it has one nextRunAt).
   */
  countActiveUserRemindersBetween(userId: string, from: Date, to: Date, tx?: DbTransaction): Promise<number> {
    return (tx ?? this.prisma).reminder.count({ where: activeUserRemindersBetween(userId, from, to) });
  }

  /**
   * RNX-329: `countActiveUserRemindersBetween` for several users in one grouped query, as a map from user id to count. A
   * user without such reminders is not in the map.
   */
  async countActiveRemindersBetweenByUser(userIds: readonly string[], from: Date, to: Date, tx?: DbTransaction): Promise<Map<string, number>> {
    if (userIds.length === 0) return new Map();
    const rows = await (tx ?? this.prisma).reminder.groupBy({
      by: ["userId"],
      where: activeUserRemindersBetween({ in: [...userIds] }, from, to),
      _count: { _all: true },
    });
    return new Map(rows.map((row) => [row.userId, row._count._all] as const));
  }

  /**
   * RNX-30-A: the same reminders as `countActiveUserRemindersBetween`, earliest first, with their id, label and next
   * fire time only; D360 (RNX-329): at most `limit` of them, the soonest.
   */
  listActiveUserRemindersBetween(userId: string, from: Date, to: Date, limit: number, tx?: DbTransaction) {
    return (tx ?? this.prisma).reminder.findMany({
      where: activeUserRemindersBetween(userId, from, to),
      orderBy: { nextRunAt: "asc" },
      take: limit,
      select: { id: true, description: true, nextRunAt: true },
    });
  }

  /**
   * The active, not deleted reminders of a live agent (RNX-124) and a live channel (RNX-145) whose next fire time has
   * come, earliest first, at most `limit`, each with its agent (and the agent's enabled tools) and its channel. The
   * missing table (Prisma P2021) becomes `RemindersTableMissingException`.
   */
  async findDueReminders(limit: number, tx?: DbTransaction) {
    try {
      return await (tx ?? this.prisma).reminder.findMany({
        where: {
          status: "ACTIVE",
          deletedAt: null,
          agent: LIVE_AGENT,
          channel: LIVE_CHANNEL,
          nextRunAt: { lte: new Date() },
        },
        orderBy: { nextRunAt: "asc" },
        take: limit,
        include: {
          agent: {
            include: {
              tools: { where: { enabled: true } },
            },
          },
          channel: true,
        },
      });
    } catch (err) {
      if (this.isMissingRemindersTable(err)) throw new RemindersTableMissingException();
      throw err;
    }
  }

  /** RNX-127: the ids of one page of the reminders deleted at or before the cutoff (raw SQL: no default filter). */
  listPurgeDueReminderIds(page: PurgePage, tx?: DbTransaction) {
    return (tx ?? this.prisma).$queryRaw<{ id: string }[]>`
      SELECT id FROM reminders WHERE deleted_at <= ${page.cutoff} AND id > ${page.afterId} ORDER BY id LIMIT ${page.limit}`;
  }

  /**
   * RNX-127: deletes the reminder with this id if it is still deleted at or before the cutoff and no other transaction
   * holds it (FOR UPDATE SKIP LOCKED). Returns the rows deleted, 0 or 1.
   */
  deletePurgeDueReminder(id: string, cutoff: Date, tx?: DbTransaction) {
    return (tx ?? this.prisma).$executeRaw`
      DELETE FROM reminders WHERE id IN (
        SELECT id FROM reminders WHERE id = ${id} AND deleted_at <= ${cutoff} FOR UPDATE SKIP LOCKED)`;
  }

  /**
   * RNX-127: deletes every reminder of this agent, deleted or not (reminders.agent_id is ON DELETE RESTRICT, so they go
   * before the agent is purged). Rows are locked in id order, so two such deletes never wait on each other in a cycle.
   */
  deleteAgentReminders(agentId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).$executeRaw`
      DELETE FROM reminders WHERE id IN (SELECT id FROM reminders WHERE agent_id = ${agentId} ORDER BY id FOR UPDATE)`;
  }

  /** RNX-127: deletes every reminder of this channel, deleted or not (reminders.channel_id is ON DELETE RESTRICT), in id order. */
  deleteChannelReminders(channelId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).$executeRaw`
      DELETE FROM reminders WHERE id IN (SELECT id FROM reminders WHERE channel_id = ${channelId} ORDER BY id FOR UPDATE)`;
  }

  private isMissingRemindersTable(err: unknown): boolean {
    if (!(err instanceof Prisma.PrismaClientKnownRequestError)) return false;
    if (err.code !== "P2021") return false;
    const meta = err.meta as DriverAdapterErrorMeta | undefined;
    return String(meta?.driverAdapterError?.cause?.table ?? "").toLowerCase().includes("reminders");
  }
}
