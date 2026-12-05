import { Injectable } from "@nestjs/common";
import { Prisma } from "@generated/prisma/client.js";
import type { PurgePage } from "../../../common/types/purge-page";
import type { DbTransaction } from "../../prisma/db-transaction";
import { PrismaService } from "../../prisma/prisma.service";
import { refuseDeleted } from "../../../common/utils/refuse-deleted";
import { LIVE_AGENT } from "../../agent/config/live-agent";
import { LIVE_CHANNEL } from "../config/live-channel";
import type { ChannelIconOwner } from "../types/channel-icon-owner";

/** The live agents (RNX-124) a channel is returned with after a create and an update, and in the list. */
const CHANNEL_AGENTS = {
  agents: {
    where: { agent: LIVE_AGENT },
    include: {
      agent: {
        select: {
          id: true,
          name: true,
          avatar: true,
          avatarColor: true,
          status: true,
        },
      },
    },
  },
} satisfies Prisma.ChannelInclude;

/**
 * The queries on `channels` (RX-136). Every method takes the transaction as its optional last argument.
 * The writes by id (`updateChannel`, `softDeleteChannel`) take no user: the service checks the owner with
 * `findUserChannel` or `findUserChannelWorkspace` first. RNX-145: PrismaService hides deleted channels from top-level
 * reads (VISIBLE_ONLY); the writes by id name `deletedAt: null` themselves.
 */
@Injectable()
export class ChannelRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Creates a channel of this user and returns it with its agents. */
  createChannel(
    userId: string,
    data: Pick<Prisma.ChannelUncheckedCreateInput, "name" | "icon" | "color">,
    tx?: DbTransaction,
  ) {
    return (tx ?? this.prisma).channel.create({
      data: {
        userId,
        name: data.name,
        icon: data.icon,
        color: data.color,
      },
      include: CHANNEL_AGENTS,
    });
  }

  /**
   * This user's live channels (RNX-145: not the channel of a deleted workspace), newest first, each with its live agents
   * and their count (RNX-124).
   */
  listUserChannels(userId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).channel.findMany({
      where: { userId, ...LIVE_CHANNEL },
      orderBy: { createdAt: "desc" },
      include: {
        ...CHANNEL_AGENTS,
        _count: { select: { agents: { where: { agent: LIVE_AGENT } } } },
      },
    });
  }

  /** The channel with this id if it belongs to this user (RNX-297: not the channel of a deleted workspace). */
  findUserChannel(channelId: string, userId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).channel.findFirst({
      where: { id: channelId, userId, ...LIVE_CHANNEL },
    });
  }

  /** This user's channel with its live agents (RNX-124), with their model and description (RNX-297: not the channel of a deleted workspace). */
  findUserChannelWithAgents(
    channelId: string,
    userId: string,
    tx?: DbTransaction,
  ) {
    return (tx ?? this.prisma).channel.findFirst({
      where: { id: channelId, userId, ...LIVE_CHANNEL },
      include: {
        agents: {
          where: { agent: LIVE_AGENT },
          include: {
            agent: {
              select: {
                id: true,
                name: true,
                avatar: true,
                avatarColor: true,
                status: true,
                model: true,
                description: true,
              },
            },
          },
        },
      },
    });
  }

  /** The id of the workspace of this user's channel, if the channel is theirs (RX-144; RNX-297: not the channel of a deleted workspace). */
  findUserChannelWorkspace(
    channelId: string,
    userId: string,
    tx?: DbTransaction,
  ) {
    return (tx ?? this.prisma).channel.findFirst({
      where: { id: channelId, userId, ...LIVE_CHANNEL },
      select: { workspace: { select: { id: true } } },
    });
  }

  /** This user's channel with its workspace (RNX-297: not the channel of a deleted workspace). */
  findUserChannelWithWorkspace(
    channelId: string,
    userId: string,
    tx?: DbTransaction,
  ) {
    return (tx ?? this.prisma).channel.findFirst({
      where: { id: channelId, userId, ...LIVE_CHANNEL },
      include: { workspace: true },
    });
  }

  /** The channel with this id and its workspace (a relation read: a deleted workspace is returned too). */
  findChannelWithWorkspace(channelId: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).channel.findUnique({
      where: { id: channelId },
      include: { workspace: true },
    });
  }

  /**
   * RNX-295: locks the live channel with this id until the transaction ends, so its workspace create and its delete run
   * one at a time: the second waits, and its next read sees what the first committed. Locks nothing when the channel is
   * missing or deleted. Returns true when it locked a live row, false when it locked nothing (RNX-299: the caller
   * answers 404 at once and reads nothing else). Raw SQL: Prisma has no SELECT ... FOR UPDATE.
   */
  async lockLiveChannel(channelId: string, tx: DbTransaction): Promise<boolean> {
    const lockedRows = await tx.$queryRaw<{ id: string }[]>`SELECT "id" FROM "channels" WHERE "id" = ${channelId} AND "deleted_at" IS NULL FOR UPDATE`;
    return lockedRows.length > 0;
  }

  /** Updates the live channel with this id and returns it with its agents; 404 when it is deleted (RNX-145). */
  updateChannel(
    channelId: string,
    data: Prisma.ChannelUncheckedUpdateInput,
    tx?: DbTransaction,
  ) {
    return refuseDeleted(() =>
      (tx ?? this.prisma).channel.update({
        where: { id: channelId, deletedAt: null },
        data,
        include: CHANNEL_AGENTS,
      }),
      "Channel not found",
    );
  }

  /**
   * Soft-deletes the live channel with this id, by this user (RNX-145): the row, its rooms, messages, agent links and
   * reminders stay. A channel that has a workspace is never deleted (RX-144; the condition stands in for the foreign
   * key that refused a hard delete, RNX-202). Returns the channel; 404 when it is already deleted or has a workspace.
   */
  softDeleteChannel(channelId: string, deletedById: string, tx?: DbTransaction) {
    return refuseDeleted(() =>
      (tx ?? this.prisma).channel.update({
        where: { id: channelId, deletedAt: null, workspace: null },
        data: { deletedAt: new Date(), deletedById },
      }),
      "Channel not found",
    );
  }

  /** RNX-126: this user's deleted channels not past their purge date (RNX-393), newest-deleted first, `take` at most. */
  listDeletedUserChannels(userId: string, take: number, cutoff: Date, tx?: DbTransaction) {
    return (tx ?? this.prisma).channel.findMany({
      where: { userId, deletedAt: { gt: cutoff } },
      select: { id: true, name: true, deletedAt: true },
      orderBy: { deletedAt: "desc" },
      take,
    });
  }

  /** RNX-126: restores this user's deleted channel with this id and not past its purge date (RNX-393); one conditional write, 404 when there is none. */
  restoreUserChannel(channelId: string, userId: string, cutoff: Date, tx?: DbTransaction) {
    return refuseDeleted(() =>
      (tx ?? this.prisma).channel.update({
        where: { id: channelId, userId, deletedAt: { gt: cutoff } },
        data: { deletedAt: null, deletedById: null },
        select: { id: true, name: true },
      }),
      "Channel not found",
    );
  }

  /** RNX-127: the ids of one page of the channels deleted at or before the cutoff (raw SQL: no default filter). */
  listPurgeDueChannelIds(page: PurgePage, tx?: DbTransaction) {
    return (tx ?? this.prisma).$queryRaw<{ id: string }[]>`
      SELECT id FROM channels WHERE deleted_at <= ${page.cutoff} AND id > ${page.afterId} ORDER BY id LIMIT ${page.limit}`;
  }

  /**
   * RNX-127: locks the channel with this id until the end of `tx` if it is still deleted at or before the cutoff, skipping
   * it when another transaction holds it (FOR UPDATE SKIP LOCKED). True when this transaction holds it.
   */
  async lockPurgeDueChannel(id: string, cutoff: Date, tx: DbTransaction): Promise<boolean> {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM channels WHERE id = ${id} AND deleted_at <= ${cutoff} FOR UPDATE SKIP LOCKED`;
    return rows.length > 0;
  }

  /** RNX-395 (D490): the id, owner and icon of the channel with this id if it is deleted at or before the cutoff (a plain read, no lock). */
  async findPurgeDueChannelIcon(id: string, cutoff: Date, tx?: DbTransaction): Promise<ChannelIconOwner | undefined> {
    const rows = await (tx ?? this.prisma).$queryRaw<ChannelIconOwner[]>`
      SELECT id, "userId", icon FROM channels WHERE id = ${id} AND deleted_at <= ${cutoff}`;
    return rows[0];
  }

  /** RNX-395 (D504 86a): the id, owner and icon of the channel the workspace with this id has, deleted or not (undefined: none). */
  async findWorkspaceChannelIcon(workspaceId: string, tx?: DbTransaction): Promise<ChannelIconOwner | undefined> {
    const rows = await (tx ?? this.prisma).$queryRaw<ChannelIconOwner[]>`
      SELECT c.id, c."userId", c.icon FROM workspaces w JOIN channels c ON c.id = w.channel_id WHERE w.id = ${workspaceId}`;
    return rows[0];
  }

  /**
   * RNX-395: whether another channel of this owner, deleted or not, has the same icon (an owner may reuse an uploaded
   * key, RNX-396), so the file is still in use and the purge must keep it.
   */
  async isChannelIconUsedElsewhere(channel: ChannelIconOwner, tx?: DbTransaction): Promise<boolean> {
    const rows = await (tx ?? this.prisma).$queryRaw<{ id: string }[]>`
      SELECT id FROM channels WHERE "userId" = ${channel.userId} AND icon = ${channel.icon} AND id <> ${channel.id} LIMIT 1`;
    return rows.length > 0;
  }

  /** RNX-127: hard-deletes the channel with this id; its rooms (with their messages and reminders) and agent links go with it (ON DELETE CASCADE). */
  purgeChannel(id: string, tx?: DbTransaction) {
    return (tx ?? this.prisma).$executeRaw`DELETE FROM channels WHERE id = ${id}`;
  }
}
