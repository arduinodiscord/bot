import type { Prisma, PrismaClient } from '@prisma/client';
import type { BlockRecord } from './blocks';
import type {
  MessageDirection,
  MessageRecord,
  StoredAttachment,
  TicketRecord,
} from './types';

/**
 * Database access for modmail. Every function takes the Prisma client so
 * callers (the bot today, a dashboard API later) decide where it comes from.
 */

type MessageRow = Prisma.ModmailMessageGetPayload<object>;

/** Coerce the attachments JSON column into typed entries, dropping junk. */
export function parseAttachments(value: unknown): StoredAttachment[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const e = entry as Record<string, unknown>;
    if (typeof e.url !== 'string') return [];
    return [
      {
        name: typeof e.name === 'string' ? e.name : 'file',
        url: e.url,
        size: typeof e.size === 'number' ? e.size : 0,
        contentType: typeof e.contentType === 'string' ? e.contentType : null,
      },
    ];
  });
}

const toMessage = (row: MessageRow): MessageRecord => ({
  ...row,
  attachments: parseAttachments(row.attachments),
});

export function findOpenTicketByUser(prisma: PrismaClient, userId: string): Promise<TicketRecord | null> {
  return prisma.modmailTicket.findFirst({
    where: { userId, status: 'open' },
    orderBy: { openedAt: 'desc' },
  });
}

export function findTicketByThread(prisma: PrismaClient, threadId: string): Promise<TicketRecord | null> {
  return prisma.modmailTicket.findUnique({ where: { threadId } });
}

export function findTicket(prisma: PrismaClient, id: string): Promise<TicketRecord | null> {
  return prisma.modmailTicket.findUnique({ where: { id } });
}

/** Whether a write failed on a unique constraint (Prisma P2002). */
export function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';
}

/**
 * Insert a ticket. A second open ticket for the same user fails with a
 * unique violation (partial index ModmailTicket_userId_open_key).
 */
export function createTicket(
  prisma: PrismaClient,
  data: { userId: string; threadId: string; openedBy: string }
): Promise<TicketRecord> {
  return prisma.modmailTicket.create({ data });
}

/** When the member's own (DM-opened) tickets started, newest first, since `since`. */
export async function recentUserOpenedTimes(
  prisma: PrismaClient,
  userId: string,
  since: Date
): Promise<Date[]> {
  const rows = await prisma.modmailTicket.findMany({
    where: { userId, openedBy: userId, openedAt: { gte: since } },
    select: { openedAt: true },
    orderBy: { openedAt: 'desc' },
    take: 50,
  });
  return rows.map((r) => r.openedAt);
}

/** Tickets the member had before (closed ones), for the info card. */
export function countPriorTickets(prisma: PrismaClient, userId: string): Promise<number> {
  return prisma.modmailTicket.count({ where: { userId, status: 'closed' } });
}

export async function addMessage(
  prisma: PrismaClient,
  data: {
    ticketId: string;
    direction: MessageDirection;
    authorId: string;
    authorName?: string | null;
    content: string;
    anonymous?: boolean;
    attachments?: StoredAttachment[];
    discordMessageId?: string | null;
    threadMessageId?: string | null;
    /** When it was written; defaults to now. A held DM keeps its send time. */
    createdAt?: Date;
  }
): Promise<MessageRecord> {
  const row = await prisma.modmailMessage.create({
    data: {
      ...data,
      attachments: (data.attachments ?? []) as unknown as Prisma.InputJsonValue,
    },
  });
  return toMessage(row);
}

export async function listMessages(prisma: PrismaClient, ticketId: string): Promise<MessageRecord[]> {
  const rows = await prisma.modmailMessage.findMany({
    where: { ticketId },
    orderBy: { createdAt: 'asc' },
  });
  return rows.map(toMessage);
}

/** The relayed entry for one of the member's DMs, on a still-open ticket. */
export async function findUserMessageByDiscordId(
  prisma: PrismaClient,
  discordMessageId: string
): Promise<(MessageRecord & { ticket: TicketRecord }) | null> {
  const row = await prisma.modmailMessage.findFirst({
    where: { discordMessageId, direction: 'user' },
    include: { ticket: true },
  });
  return row ? { ...toMessage(row), ticket: row.ticket } : null;
}

export async function updateMessageContent(
  prisma: PrismaClient,
  id: string,
  content: string,
  editedAt: Date
): Promise<void> {
  await prisma.modmailMessage.update({ where: { id }, data: { content, editedAt } });
}

/** Set (or with `at` null, clear) a ticket's scheduled close. Only touches open tickets. */
export async function setScheduledClose(
  prisma: PrismaClient,
  ticketId: string,
  schedule: { at: Date; by: string; reason: string | null; silent: boolean } | null
): Promise<boolean> {
  const result = await prisma.modmailTicket.updateMany({
    where: { id: ticketId, status: 'open' },
    data: schedule
      ? {
          scheduledCloseAt: schedule.at,
          scheduledCloseBy: schedule.by,
          scheduledCloseReason: schedule.reason,
          scheduledCloseSilent: schedule.silent,
        }
      : {
          scheduledCloseAt: null,
          scheduledCloseBy: null,
          scheduledCloseReason: null,
          scheduledCloseSilent: false,
        },
  });
  return result.count > 0;
}

/**
 * Mark a ticket closed, only if it is still open, so two closers (a staff
 * click and the sweep) can't both win. Returns the closed row, or null.
 */
export async function markClosed(
  prisma: PrismaClient,
  ticketId: string,
  data: { closedBy: string; reason: string | null; at: Date }
): Promise<TicketRecord | null> {
  const result = await prisma.modmailTicket.updateMany({
    where: { id: ticketId, status: 'open' },
    data: {
      status: 'closed',
      closedAt: data.at,
      closedBy: data.closedBy,
      closeReason: data.reason,
      scheduledCloseAt: null,
      scheduledCloseBy: null,
      scheduledCloseReason: null,
      scheduledCloseSilent: false,
    },
  });
  if (result.count === 0) return null;
  return prisma.modmailTicket.findUnique({ where: { id: ticketId } });
}

/** Remember where the close transcript was posted (deleted at retention). */
export async function setTranscriptMessage(
  prisma: PrismaClient,
  ticketId: string,
  logChannelId: string,
  logMessageId: string
): Promise<void> {
  await prisma.modmailTicket.update({ where: { id: ticketId }, data: { logChannelId, logMessageId } });
}

/** Closed tickets past retention, oldest first. */
export function expiredTickets(
  prisma: PrismaClient,
  cutoff: Date,
  take: number
): Promise<Array<{ id: string; threadId: string; logChannelId: string | null; logMessageId: string | null }>> {
  return prisma.modmailTicket.findMany({
    where: { status: 'closed', closedAt: { lt: cutoff } },
    select: { id: true, threadId: true, logChannelId: true, logMessageId: true },
    orderBy: { closedAt: 'asc' },
    take,
  });
}

/** Delete a ticket; its messages go with it (ON DELETE CASCADE). */
export async function deleteTicket(prisma: PrismaClient, id: string): Promise<void> {
  await prisma.modmailTicket.deleteMany({ where: { id } });
}

/** Open tickets whose scheduled close has come due. */
export function dueScheduledCloses(prisma: PrismaClient, now: Date): Promise<TicketRecord[]> {
  return prisma.modmailTicket.findMany({
    where: { status: 'open', scheduledCloseAt: { lte: now } },
    take: 25,
  });
}

// --- Blocks ---

export function findBlock(prisma: PrismaClient, userId: string): Promise<BlockRecord | null> {
  return prisma.modmailBlock.findUnique({ where: { userId } });
}

export function upsertBlock(
  prisma: PrismaClient,
  data: { userId: string; blockedBy: string; reason: string | null; expiresAt: Date | null }
): Promise<BlockRecord> {
  return prisma.modmailBlock.upsert({
    where: { userId: data.userId },
    create: data,
    update: { ...data, createdAt: new Date() },
  });
}

export async function deleteBlock(prisma: PrismaClient, userId: string): Promise<boolean> {
  const result = await prisma.modmailBlock.deleteMany({ where: { userId } });
  return result.count > 0;
}

// --- Snippets ---

export function findSnippet(prisma: PrismaClient, name: string) {
  return prisma.modmailSnippet.findUnique({ where: { name } });
}

export async function listSnippetNames(prisma: PrismaClient): Promise<string[]> {
  const rows = await prisma.modmailSnippet.findMany({ select: { name: true }, orderBy: { name: 'asc' } });
  return rows.map((r) => r.name);
}

export function listSnippets(prisma: PrismaClient) {
  return prisma.modmailSnippet.findMany({ orderBy: { name: 'asc' } });
}

export function upsertSnippet(
  prisma: PrismaClient,
  data: { name: string; content: string; createdBy: string }
) {
  return prisma.modmailSnippet.upsert({
    where: { name: data.name },
    create: data,
    update: { content: data.content, createdBy: data.createdBy },
  });
}

export async function deleteSnippet(prisma: PrismaClient, name: string): Promise<boolean> {
  const result = await prisma.modmailSnippet.deleteMany({ where: { name } });
  return result.count > 0;
}
