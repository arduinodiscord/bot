import { container } from '@sapphire/framework';
import {
  AttachmentBuilder,
  ChannelType,
  DiscordAPIError,
  RESTJSONErrorCodes,
  ThreadAutoArchiveDuration,
  type APIEmbed,
  type Client,
  type ForumChannel,
  type Guild,
  type TextChannel,
  type ThreadChannel,
} from 'discord.js';
import type { PrismaClient } from '@prisma/client';
import { config, modmailConfig } from '../config';
import { getPrisma } from '../db';
import { clip } from '../moderation/embeds';
import { postModActionLog } from '../moderation/actions';
import { logModerationAction } from '../automod/console';
import { fetchHistory } from '../moderation/store';
import { isBlockActive, type BlockRecord } from './blocks';
import {
  COLORS,
  closeSummaryEmbed,
  closedDmEmbed,
  noteEmbed,
  scheduledCloseDmEmbed,
  staffReplyDmEmbed,
  staffReplyThreadEmbed,
  systemEmbed,
  ticketButtons,
  userEditThreadEmbed,
  userInfoCardEmbed,
  userMessageThreadEmbed,
  type UserInfo,
} from './embeds';
import { modmailHooks } from './hooks';
import { KeyedLock } from './keyedLock';
import { PendingOpens } from './pending';
import { SlidingWindow, ticketRateLimit } from './rateLimit';
import { describeDropped, planUpload, uploadLimitBytes, withUploadedUrls, type DroppedFile } from './attachments';
import type { RenderedTagSnippet } from './snippets';
import { closeIsDue, scheduleClose, userMessageCancelsClose } from './state';
import * as store from './store';
import { countByDirection, editRecordText, formatTranscript, transcriptFileName } from './transcript';
import type {
  IncomingUserMessage,
  MessageRecord,
  StaffIdentity,
  StoredAttachment,
  TicketRecord,
} from './types';

/**
 * The modmail core: open, relay, reply, note, close, block. Every function
 * takes plain ids/identities (never an interaction), so the slash commands,
 * buttons and a future dashboard API can all drive the same code. Discord is
 * only touched to mirror the conversation into the staff thread and the
 * member's DMs; the database is the source of truth.
 */

/** Held "Send this to the staff?" prompts (see pending.ts). */
export const pendingOpens = new PendingOpens();

/** Serialises opening per member, so racing DMs can't open two tickets. */
const userLocks = new KeyedLock();

/**
 * Ticket waves (a raid DMing the bot): at most this many member-opened
 * tickets across everyone per window; past it, members are told modmail is
 * busy. /contact is not limited. In memory, so a restart resets it.
 */
export const GLOBAL_OPEN_LIMIT = 10;
export const GLOBAL_OPEN_WINDOW_MS = 10 * 60_000;
const globalOpens = new SlidingWindow(GLOBAL_OPEN_LIMIT, GLOBAL_OPEN_WINDOW_MS);
let waveWarnedAt = -Infinity;

/** The staff role is pinged at most this often; later tickets open without a ping. */
export const ROLE_PING_INTERVAL_MS = 5 * 60_000;
let lastRolePingAt = -Infinity;

const log = () => container.logger;

/** Whether modmail.channelId is set (the database is checked separately). */
export const modmailConfigured = (): boolean => !!modmailConfig.channelId;

/** The database when modmail can run, else null. Modmail is off without both. */
export function modmailDb(): PrismaClient | null {
  return modmailConfigured() ? getPrisma() : null;
}

export class ModmailError extends Error {}

function requireDb(): PrismaClient {
  const prisma = modmailDb();
  if (!prisma) throw new ModmailError('Modmail is not available (no database connection or modmail.channelId unset).');
  return prisma;
}

// --- Discord helpers ---

async function homeGuild(client: Client): Promise<Guild | null> {
  return client.guilds.cache.get(config.serverId) ?? (await client.guilds.fetch(config.serverId).catch(() => null));
}

const isUnknownChannel = (error: unknown) =>
  error instanceof DiscordAPIError &&
  (error.code === RESTJSONErrorCodes.UnknownChannel || error.status === 404);

/**
 * The ticket's staff thread, unarchived so it can take new messages.
 * Returns 'missing' when the thread was deleted.
 */
export async function fetchTicketThread(
  client: Client,
  ticket: Pick<TicketRecord, 'threadId' | 'status'>
): Promise<ThreadChannel | 'missing' | null> {
  let channel;
  try {
    channel = await client.channels.fetch(ticket.threadId);
  } catch (error) {
    if (isUnknownChannel(error)) return 'missing';
    log().warn(`Modmail: fetching thread ${ticket.threadId} failed:`, error);
    return null;
  }
  if (!channel?.isThread()) return 'missing';
  // Discord archives idle threads after a week; an open ticket must accept messages.
  if (ticket.status === 'open' && channel.archived)
    await channel.setArchived(false, 'Modmail: new activity').catch((error) =>
      log().warn(`Modmail: unarchiving thread ${channel.id} failed:`, error)
    );
  return channel;
}

/** discord.js file inputs for re-uploading stored attachments. */
const asFiles = (attachments: readonly StoredAttachment[]) =>
  attachments.map((a) => ({ attachment: a.url, name: a.name }));

/**
 * Send to the thread, re-uploading the files that fit the server's upload
 * limit (the embed links all of them), and retrying without files if the
 * upload fails. Returns the thread message id and the attachments to store:
 * re-uploaded files point at their copy in the thread, which lives as long
 * as the thread, rather than at the member's DM, which they can delete.
 */
async function postToThread(
  thread: ThreadChannel,
  embed: APIEmbed,
  attachments: readonly StoredAttachment[] = []
): Promise<{ id: string; attachments: StoredAttachment[] } | null> {
  const { upload } = planUpload(attachments, uploadLimitBytes(thread.guild.premiumTier));
  try {
    const sent = await thread.send({ embeds: [embed], files: asFiles(upload), allowedMentions: { parse: [] } });
    return { id: sent.id, attachments: withUploadedUrls(attachments, upload, [...sent.attachments.values()]) };
  } catch (error) {
    if (upload.length === 0) {
      log().warn(`Modmail: posting to thread ${thread.id} failed:`, error);
      return null;
    }
    log().info(`Modmail: re-uploading files to thread ${thread.id} failed, sending links only:`, error);
    const sent = await thread
      .send({ embeds: [embed], allowedMentions: { parse: [] } })
      .catch((retryError) => {
        log().warn(`Modmail: posting to thread ${thread.id} failed:`, retryError);
        return null;
      });
    return sent ? { id: sent.id, attachments: [...attachments] } : null;
  }
}

/** postToThread when only the message id matters. */
async function sendToThread(
  thread: ThreadChannel,
  embed: APIEmbed,
  attachments: readonly StoredAttachment[] = []
): Promise<string | null> {
  return (await postToThread(thread, embed, attachments))?.id ?? null;
}

/** Record and post a bookkeeping line; never throws. */
async function systemLine(
  client: Client,
  ticket: TicketRecord,
  text: string,
  options: { thread?: ThreadChannel | null; color?: number } = {}
): Promise<void> {
  const prisma = getPrisma();
  try {
    const thread = options.thread ?? (await fetchTicketThread(client, ticket));
    const threadMessageId =
      thread && thread !== 'missing' ? await sendToThread(thread, systemEmbed(text, options.color)) : null;
    if (prisma) {
      const message = await store.addMessage(prisma, {
        ticketId: ticket.id,
        direction: 'system',
        authorId: client.user?.id ?? 'system',
        authorName: 'system',
        content: text,
        threadMessageId,
      });
      void modmailHooks.emit('message', { ticket, message });
    }
  } catch (error) {
    log().warn(`Modmail: recording a system line on ticket ${ticket.id} failed:`, error);
  }
}

// --- Blocks & limits ---

/** The member's active block, if any. An expired block is removed on sight. */
export async function activeBlock(userId: string, now = Date.now()): Promise<BlockRecord | null> {
  const prisma = requireDb();
  const block = await store.findBlock(prisma, userId);
  if (!block) return null;
  if (isBlockActive(block, now)) return block;
  await store.deleteBlock(prisma, userId).catch(() => undefined);
  return null;
}

/** Whether the member may open another ticket right now. */
export async function checkTicketLimit(
  userId: string,
  now = Date.now()
): Promise<{ ok: true } | { ok: false; retryAt: Date }> {
  const prisma = requireDb();
  const { ticketLimit, ticketLimitWindowMs } = modmailConfig;
  if (ticketLimit <= 0) return { ok: true };
  const times = await store.recentUserOpenedTimes(prisma, userId, new Date(now - ticketLimitWindowMs));
  return ticketRateLimit(times, now, { max: ticketLimit, windowMs: ticketLimitWindowMs });
}

/** Shown to a member while the global open limit is hit. */
export const BUSY_MESSAGE = 'Modmail is busy right now. Please try again in a few minutes.';

/**
 * Whether members may open new tickets right now (the global wave limit).
 * Only a hint, used before showing the confirm prompt: the slot is taken
 * atomically by openTicketAsMember. A refusal is reported (see warnWave).
 */
export function globalOpenAllowed(client: Client, now = Date.now()): boolean {
  if (globalOpens.allows('all', now)) return true;
  warnWave(client, now);
  return false;
}

/**
 * Open (or reuse) the member's own ticket, holding a slot of the global
 * wave limit. The slot is reserved synchronously before anything is
 * awaited, so a burst of concurrent confirms can't all slip past the
 * check; it is given back if no new ticket was created. Returns null when
 * the limit is reached and the member has no open ticket.
 */
export async function openTicketAsMember(
  client: Client,
  userId: string
): Promise<{ ticket: TicketRecord; thread: ThreadChannel; created: boolean } | null> {
  let result: { ticket: TicketRecord; thread: ThreadChannel; created: boolean } | null = null;
  const outcome = await globalOpens.withSlot('all', async () => {
    result = await openTicket(client, { userId, openedBy: userId });
    return result.created;
  });
  if (outcome === 'full') {
    // An already-open ticket doesn't need a slot.
    const existing = await getOpenTicket(userId);
    if (existing) return openTicket(client, { userId, openedBy: userId });
    warnWave(client);
    return null;
  }
  return result;
}

/** Log and post the first wave-limit refusal in each window. */
function warnWave(client: Client, now = Date.now()): void {
  if (now - waveWarnedAt >= GLOBAL_OPEN_WINDOW_MS) {
    waveWarnedAt = now;
    const text = `Modmail: more than ${GLOBAL_OPEN_LIMIT} tickets opened in ${GLOBAL_OPEN_WINDOW_MS / 60_000} minutes. New tickets are refused until it slows down (members are told to try again later).`;
    log().warn(text);
    void postModmailLog(client, text);
  }
}

/**
 * Post a line to the modmail log channel (modmail.logChannelId). Returns
 * the message id, or null when unset or unreachable. Never throws.
 */
export async function postModmailLog(client: Client, text: string): Promise<string | null> {
  const id = modmailConfig.logChannelId;
  if (!id) return null;
  try {
    const channel = await client.channels.fetch(id);
    if (!channel?.isSendable()) return null;
    const sent = await channel.send({ embeds: [systemEmbed(text)], allowedMentions: { parse: [] } });
    return sent.id;
  } catch (error) {
    log().warn(`Modmail: posting to the log channel ${id} failed:`, error);
    return null;
  }
}

// --- Opening ---

export function getOpenTicket(userId: string): Promise<TicketRecord | null> {
  return store.findOpenTicketByUser(requireDb(), userId);
}

export function getTicketByThread(threadId: string): Promise<TicketRecord | null> {
  return store.findTicketByThread(requireDb(), threadId);
}

/** Gather what the info card shows about the member. */
async function gatherUserInfo(
  client: Client,
  guild: Guild,
  userId: string,
  openedByStaffId: string | null
): Promise<UserInfo> {
  const prisma = requireDb();
  const user = await client.users.fetch(userId);
  const member = await guild.members.fetch(userId).catch(() => null);
  const roleIds = member
    ? [...member.roles.cache.values()]
        .filter((role) => role.id !== guild.id)
        .sort((a, b) => b.position - a.position)
        .map((role) => role.id)
    : [];
  const [priorTickets, moderation] = await Promise.all([
    store.countPriorTickets(prisma, userId).catch(() => 0),
    fetchHistory(prisma, userId)
      .then((h) => ({ total: h.total, activeWarnings: h.activeWarnings }))
      .catch(() => null),
  ]);
  return {
    userId,
    tag: user.tag,
    avatarUrl: user.displayAvatarURL(),
    accountCreatedAt: user.createdAt,
    joinedAt: member?.joinedAt ?? null,
    roleIds,
    priorTickets,
    moderation,
    openedByStaffId,
  };
}

/** Create the staff thread (private thread or forum post) with the info card. */
async function createTicketThread(
  client: Client,
  info: UserInfo,
  username: string
): Promise<ThreadChannel> {
  const parent = await client.channels.fetch(modmailConfig.channelId).catch(() => null);
  const name = `${clip(username, 80)}-${info.userId.slice(-4)}`;
  // Ping only for tickets the member opened (staff opening one already
  // know), and at most once per ROLE_PING_INTERVAL_MS so a wave of tickets
  // doesn't ping the staff role over and over.
  let content: string | undefined;
  if (modmailConfig.pingRoleId && !info.openedByStaffId) {
    const now = Date.now();
    if (now - lastRolePingAt >= ROLE_PING_INTERVAL_MS) {
      lastRolePingAt = now;
      content = `<@&${modmailConfig.pingRoleId}>`;
    } else {
      content = `No role ping: the role was pinged for a ticket less than ${ROLE_PING_INTERVAL_MS / 60_000} minutes ago.`;
    }
  }
  const firstMessage = {
    ...(content ? { content } : {}),
    embeds: [userInfoCardEmbed(info)],
    components: [ticketButtons()],
    allowedMentions: { roles: modmailConfig.pingRoleId ? [modmailConfig.pingRoleId] : [] },
  };
  const reason = `Modmail ticket for ${info.userId}`;

  if (parent?.type === ChannelType.GuildForum) {
    const forum = parent as ForumChannel;
    const openTag = forum.availableTags.find((t) => t.name.toLowerCase() === 'open');
    return forum.threads.create({
      name,
      autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
      message: firstMessage,
      ...(openTag ? { appliedTags: [openTag.id] } : {}),
      reason,
    });
  }
  if (parent?.type !== ChannelType.GuildText)
    throw new ModmailError(`modmail.channelId ${modmailConfig.channelId} is not a text or forum channel I can see.`);
  const thread = await (parent as TextChannel).threads.create({
    name,
    type: ChannelType.PrivateThread,
    invitable: false,
    autoArchiveDuration: ThreadAutoArchiveDuration.OneWeek,
    reason,
  });
  try {
    await thread.send(firstMessage);
  } catch (error) {
    await thread.delete('Modmail: setting up the ticket failed').catch(() => undefined);
    throw error;
  }
  return thread;
}

/**
 * Close a ticket whose thread was deleted, so the member can open a new one.
 * Recorded as closed by the bot.
 */
async function retireOrphan(client: Client, ticket: TicketRecord): Promise<void> {
  const prisma = requireDb();
  const closed = await store.markClosed(prisma, ticket.id, {
    closedBy: client.user?.id ?? 'system',
    reason: 'Ticket thread was deleted',
    at: new Date(),
  });
  if (closed) void modmailHooks.emit('ticketClosed', { ticket: closed, scheduled: false });
}

/**
 * Open a ticket for `userId`, or return their existing open one. `openedBy`
 * is the member themself (DM) or a staff id (/contact). Serialised per user.
 */
export function openTicket(
  client: Client,
  input: { userId: string; openedBy: string }
): Promise<{ ticket: TicketRecord; thread: ThreadChannel; created: boolean }> {
  return userLocks.run(input.userId, async () => {
    const prisma = requireDb();
    const existing = await store.findOpenTicketByUser(prisma, input.userId);
    if (existing) {
      const thread = await fetchTicketThread(client, existing);
      if (thread && thread !== 'missing') return { ticket: existing, thread, created: false };
      if (thread === 'missing') await retireOrphan(client, existing);
      else throw new ModmailError("The existing ticket's thread couldn't be reached. Try again shortly.");
    }

    const guild = await homeGuild(client);
    if (!guild) throw new ModmailError('The bot is not in the configured server.');
    const origin = input.openedBy === input.userId ? 'user' : 'staff';
    const info = await gatherUserInfo(client, guild, input.userId, origin === 'staff' ? input.openedBy : null);
    const user = await client.users.fetch(input.userId);
    let thread: ThreadChannel;
    try {
      thread = await createTicketThread(client, info, user.username);
    } catch (error) {
      if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.MaximumActiveThreads) {
        const text =
          "Modmail: can't open a ticket: the server has reached Discord's limit of active threads (error 160006). Archive or close some threads.";
        log().error(text);
        void postModmailLog(client, text);
        throw new ModmailError(
          "Can't open a ticket: the server has reached Discord's limit of active threads. Archive some threads and try again."
        );
      }
      throw error;
    }

    let ticket: TicketRecord;
    try {
      ticket = await store.createTicket(prisma, {
        userId: input.userId,
        threadId: thread.id,
        openedBy: input.openedBy,
      });
    } catch (error) {
      await thread.delete('Modmail: saving the ticket failed').catch(() => undefined);
      // The one-open-ticket-per-user index caught a duplicate (another
      // process opened one first): use that ticket instead.
      if (store.isUniqueViolation(error)) {
        const winner = await store.findOpenTicketByUser(prisma, input.userId);
        const winnerThread = winner ? await fetchTicketThread(client, winner) : null;
        if (winner && winnerThread && winnerThread !== 'missing')
          return { ticket: winner, thread: winnerThread, created: false };
      }
      throw error;
    }
    await store
      .addMessage(prisma, {
        ticketId: ticket.id,
        direction: 'system',
        authorId: input.openedBy,
        authorName: 'system',
        content: origin === 'user' ? 'Ticket opened by the user (DM).' : `Ticket opened by staff ${input.openedBy} (/contact).`,
      })
      .catch((error) => log().warn('Modmail: recording the open failed:', error));
    void modmailHooks.emit('ticketOpened', { ticket, origin });
    return { ticket, thread, created: true };
  });
}

// --- Relay: member -> staff ---

/**
 * Post a member's DM into their ticket thread and store it. A pending
 * scheduled close is cancelled, since the member is still talking.
 * Returns false when the thread is gone (the caller should reopen).
 */
export async function relayUserMessage(
  client: Client,
  ticket: TicketRecord,
  author: { id: string; displayName: string; avatarUrl: string | null },
  message: IncomingUserMessage
): Promise<{ ok: true; record: MessageRecord } | { ok: false; threadMissing: boolean }> {
  const prisma = requireDb();
  const thread = await fetchTicketThread(client, ticket);
  if (thread === 'missing') {
    await retireOrphan(client, ticket);
    return { ok: false, threadMissing: true };
  }
  if (!thread) return { ok: false, threadMissing: false };

  if (userMessageCancelsClose(ticket)) {
    await store.setScheduledClose(prisma, ticket.id, null);
    await systemLine(client, ticket, 'Scheduled close cancelled: the user replied.', { thread });
  }

  const posted = await postToThread(
    thread,
    userMessageThreadEmbed({
      authorName: author.displayName,
      avatarUrl: author.avatarUrl,
      content: message.content,
      attachments: message.attachments,
      stickers: message.stickers,
      sentAt: message.createdAt,
    }),
    message.attachments
  );
  if (!posted) return { ok: false, threadMissing: false };

  const record = await store.addMessage(prisma, {
    ticketId: ticket.id,
    direction: 'user',
    authorId: author.id,
    authorName: author.displayName,
    content: message.content,
    attachments: posted.attachments,
    discordMessageId: message.id,
    threadMessageId: posted.id,
    createdAt: message.createdAt,
  });
  void modmailHooks.emit('message', { ticket, message: record });
  return { ok: true, record };
}

/** Relayed edits per member per minute; more are dropped (an edit loop could flood the thread). */
const EDIT_LIMIT = 5;
const EDIT_WINDOW_MS = 60_000;
const editLimiter = new SlidingWindow(EDIT_LIMIT, EDIT_WINDOW_MS);
/** Members whose dropped edits were already logged this window (one log line each). */
const editDropLogged = new Set<string>();

/**
 * A member edited a relayed DM. The entry shows the latest text and a
 * system entry keeps the text before the edit, so the transcript has the
 * original and every edit. Edits from blocked members aren't relayed.
 */
export async function relayUserEdit(
  client: Client,
  authorId: string,
  discordMessageId: string,
  newContent: string,
  editedAt = new Date()
): Promise<boolean> {
  const prisma = requireDb();
  const entry = await store.findUserMessageByDiscordId(prisma, discordMessageId);
  if (!entry || entry.authorId !== authorId || entry.ticket.status !== 'open' || entry.content === newContent)
    return false;
  if (await activeBlock(authorId)) return false;
  if (!editLimiter.take(authorId)) {
    if (!editDropLogged.has(authorId)) {
      editDropLogged.add(authorId);
      log().warn(`Modmail: dropping DM edits from ${authorId} (more than ${EDIT_LIMIT} a minute).`);
    }
    return false;
  }
  editDropLogged.delete(authorId);

  await store.updateMessageContent(prisma, entry.id, newContent, editedAt);
  const thread = await fetchTicketThread(client, entry.ticket);
  const threadMessageId =
    thread && thread !== 'missing'
      ? await sendToThread(
          thread,
          userEditThreadEmbed({ authorName: entry.authorName ?? entry.authorId, before: entry.content, after: newContent })
        )
      : null;
  const record = await store.addMessage(prisma, {
    ticketId: entry.ticketId,
    direction: 'system',
    authorId,
    authorName: 'system',
    content: editRecordText(entry.createdAt, entry.content, newContent),
    threadMessageId,
    createdAt: editedAt,
  });
  void modmailHooks.emit('message', { ticket: entry.ticket, message: record });
  return true;
}

// --- Relay: staff -> member ---

export interface StaffReplyInput {
  staff: StaffIdentity;
  content: string;
  anonymous: boolean;
  /** Files to send along (e.g. /reply's attachment), by URL. */
  attachments?: StoredAttachment[];
  /** Send a tag instead of a text reply (from /snippet). */
  tagSnippet?: RenderedTagSnippet;
  /** Label for the thread record, e.g. "Snippet `rules`". */
  label?: string;
}

/**
 * Deliver a staff reply to the member's DMs, mirror it into the thread and
 * store it. A failed DM is still recorded (and shown in red) so staff see it.
 */
export async function sendStaffReply(
  client: Client,
  ticket: TicketRecord,
  input: StaffReplyInput
): Promise<{ delivered: boolean; record: MessageRecord; droppedFiles: DroppedFile[] }> {
  const prisma = requireDb();
  if (ticket.status !== 'open') throw new ModmailError('This ticket is closed.');
  const guild = await homeGuild(client);
  const attachments = input.tagSnippet ? [] : (input.attachments ?? []);
  // DMs get the base upload limit; server boosts don't apply there.
  const plan = planUpload(attachments, uploadLimitBytes(null));
  const droppedFiles = [...plan.dropped];

  const dmPayload = input.tagSnippet
    ? {
        ...(input.tagSnippet.content ? { content: input.tagSnippet.content } : {}),
        embeds: input.tagSnippet.embeds,
      }
    : {
        embeds: [
          staffReplyDmEmbed({
            staff: input.staff,
            anonymous: input.anonymous,
            content: input.content,
            guildIconUrl: guild?.iconURL() ?? null,
          }),
        ],
      };

  let dmMessageId: string | null = null;
  let sentAttachments: StoredAttachment[] = attachments;
  const user = await client.users.fetch(ticket.userId).catch(() => null);
  if (user) {
    try {
      const sent = await user.send({ ...dmPayload, files: asFiles(plan.upload), allowedMentions: { parse: [] } });
      dmMessageId = sent.id;
      sentAttachments = withUploadedUrls(attachments, plan.upload, [...sent.attachments.values()]);
    } catch (error) {
      log().info(`Modmail: DM to ${ticket.userId} failed${plan.upload.length ? ' (with files)' : ''}:`, error);
      // Maybe only the files were the problem: send the text alone.
      if (plan.upload.length > 0) {
        const sent = await user.send({ ...dmPayload, allowedMentions: { parse: [] } }).catch(() => null);
        if (sent) {
          dmMessageId = sent.id;
          droppedFiles.push(...plan.upload.map((a) => ({ name: a.name, reason: 'upload failed' as const })));
        }
      }
    }
  }
  const delivered = dmMessageId !== null;

  const text = input.tagSnippet ? input.tagSnippet.text : input.content;
  const undeliveredNote =
    delivered && droppedFiles.length > 0 ? `\n[Files not delivered: ${describeDropped(droppedFiles)}]` : '';
  const thread = await fetchTicketThread(client, ticket);
  const threadMessageId =
    thread && thread !== 'missing'
      ? await sendToThread(
          thread,
          staffReplyThreadEmbed({
            staff: input.staff,
            anonymous: input.anonymous,
            content: text,
            attachments: sentAttachments,
            delivered,
            label: input.label,
            droppedFiles: delivered ? describeDropped(droppedFiles) : undefined,
          })
        )
      : null;

  const record = await store.addMessage(prisma, {
    ticketId: ticket.id,
    direction: 'staff',
    authorId: input.staff.id,
    authorName: input.staff.displayName,
    anonymous: input.anonymous,
    content: delivered ? text + undeliveredNote : `[NOT DELIVERED] ${text}`,
    attachments: sentAttachments,
    discordMessageId: dmMessageId,
    threadMessageId,
  });
  void modmailHooks.emit('message', { ticket, message: record });
  return { delivered, record, droppedFiles: delivered ? droppedFiles : [] };
}

/** An internal note: posted to the thread and stored, never sent to the member. */
export async function addNote(
  client: Client,
  ticket: TicketRecord,
  staff: StaffIdentity,
  content: string
): Promise<MessageRecord> {
  const prisma = requireDb();
  const thread = await fetchTicketThread(client, ticket);
  const threadMessageId =
    thread && thread !== 'missing' ? await sendToThread(thread, noteEmbed(staff, content)) : null;
  const record = await store.addMessage(prisma, {
    ticketId: ticket.id,
    direction: 'note',
    authorId: staff.id,
    authorName: staff.displayName,
    content,
    threadMessageId,
  });
  void modmailHooks.emit('message', { ticket, message: record });
  return record;
}

// --- Closing ---

export interface CloseInput {
  closedBy: StaffIdentity;
  reason: string | null;
  /** Don't DM the member about the close. */
  silent: boolean;
  /** Set by the scheduled-close sweep. */
  scheduled?: boolean;
}

/**
 * Schedule a close `delayMs` from now. The member is told (unless silent)
 * and any message from them cancels it. Survives restarts (stored in the DB).
 */
export async function scheduleTicketClose(
  client: Client,
  ticket: TicketRecord,
  input: CloseInput & { delayMs: number },
  now = Date.now()
): Promise<{ ok: true; at: Date } | { ok: false; reason: string }> {
  const prisma = requireDb();
  const decision = scheduleClose(ticket, now, input.delayMs);
  if (!decision.ok) return decision;
  const at = decision.value;
  const saved = await store.setScheduledClose(prisma, ticket.id, {
    at,
    by: input.closedBy.id,
    reason: input.reason,
    silent: input.silent,
  });
  if (!saved) return { ok: false, reason: 'This ticket is already closed.' };
  await systemLine(
    client,
    ticket,
    `<@${input.closedBy.id}> scheduled this ticket to close <t:${Math.floor(at.getTime() / 1000)}:R>${input.silent ? ' (silently)' : ''}.` +
      (input.reason ? ` Reason: ${clip(input.reason, 500)}` : '') +
      ' A reply from the user cancels it.'
  );
  if (!input.silent)
    await client.users
      .fetch(ticket.userId)
      .then((user) => user.send({ embeds: [scheduledCloseDmEmbed(at, now)] }))
      .catch(() => undefined);
  return { ok: true, at };
}

/** Cancel a pending scheduled close (staff request). */
export async function cancelTicketClose(
  client: Client,
  ticket: TicketRecord,
  by: StaffIdentity
): Promise<boolean> {
  const prisma = requireDb();
  if (!ticket.scheduledCloseAt) return false;
  const cleared = await store.setScheduledClose(prisma, ticket.id, null);
  if (cleared) await systemLine(client, ticket, `<@${by.id}> cancelled the scheduled close.`);
  return cleared;
}

/** Post the transcript and summary to the log channel. Returns whether it posted. */
async function postTranscript(client: Client, ticket: TicketRecord, scheduled: boolean): Promise<boolean> {
  if (!modmailConfig.logChannelId) return false;
  const prisma = requireDb();
  try {
    const [messages, user, channel] = await Promise.all([
      store.listMessages(prisma, ticket.id),
      client.users.fetch(ticket.userId).catch(() => null),
      client.channels.fetch(modmailConfig.logChannelId).catch(() => null),
    ]);
    if (!channel?.isSendable()) {
      log().warn(`Modmail: log channel ${modmailConfig.logChannelId} is not a sendable channel.`);
      return false;
    }
    const userTag = user?.tag ?? ticket.userId;
    const text = formatTranscript(ticket, messages, userTag);
    const sent = await channel.send({
      embeds: [closeSummaryEmbed({ ticket, userTag, counts: countByDirection(messages), scheduled })],
      files: [new AttachmentBuilder(Buffer.from(text, 'utf8'), { name: transcriptFileName(ticket) })],
      allowedMentions: { parse: [] },
    });
    // So the retention sweep can delete it along with the ticket.
    await store
      .setTranscriptMessage(prisma, ticket.id, sent.channelId, sent.id)
      .catch((error) => log().warn(`Modmail: saving the transcript message id of ticket ${ticket.id} failed:`, error));
    return true;
  } catch (error) {
    log().error(`Modmail: posting the transcript of ticket ${ticket.id} failed:`, error);
    return false;
  }
}

// --- Retention ---

const DAY_MS = 24 * 60 * 60 * 1000;
/** Most expired tickets deleted per pass (each costs a few Discord calls). */
const RETENTION_BATCH = 50;

const isGone = (error: unknown) =>
  error instanceof DiscordAPIError &&
  (error.status === 404 ||
    error.code === RESTJSONErrorCodes.UnknownChannel ||
    error.code === RESTJSONErrorCodes.UnknownMessage);

/**
 * Delete closed tickets past modmail.retentionDays: first their Discord
 * copies (the staff thread and the transcript in the log channel), then the
 * database rows. The rows go even if a Discord copy couldn't be deleted (the
 * database promise comes first); what's left is logged for staff to remove.
 * Returns how many tickets were deleted.
 */
export async function pruneExpiredTickets(client: Client, now = Date.now()): Promise<number> {
  const prisma = getPrisma();
  if (!prisma) return 0;
  const cutoff = new Date(now - modmailConfig.retentionDays * DAY_MS);
  const expired = await store.expiredTickets(prisma, cutoff, RETENTION_BATCH);
  for (const ticket of expired) {
    const leftovers: string[] = [];
    try {
      const thread = await client.channels.fetch(ticket.threadId);
      if (thread?.isThread()) await thread.delete('Modmail: ticket past retention');
    } catch (error) {
      if (!isGone(error)) {
        leftovers.push(`thread ${ticket.threadId}`);
        log().warn(`Modmail: deleting thread ${ticket.threadId} (retention) failed:`, error);
      }
    }
    if (ticket.logChannelId && ticket.logMessageId) {
      try {
        const channel = await client.channels.fetch(ticket.logChannelId);
        if (channel?.isTextBased()) await channel.messages.delete(ticket.logMessageId);
      } catch (error) {
        if (!isGone(error)) {
          leftovers.push(`transcript message ${ticket.logMessageId} in channel ${ticket.logChannelId}`);
          log().warn(`Modmail: deleting transcript message ${ticket.logMessageId} (retention) failed:`, error);
        }
      }
    }
    await store.deleteTicket(prisma, ticket.id);
    if (leftovers.length > 0)
      log().warn(
        `Modmail: ticket ${ticket.id} was deleted past retention, but these Discord copies are left and should be deleted by hand: ${leftovers.join('; ')}.`
      );
  }
  return expired.length;
}

/**
 * Close a ticket now: mark it closed (only once, even if two closers race),
 * tell the member (unless silent), lock and archive the thread, and post the
 * transcript to the log channel.
 */
export async function closeTicket(
  client: Client,
  ticketId: string,
  input: CloseInput
): Promise<
  | { ok: true; ticket: TicketRecord; dmDelivered: boolean | null; logged: boolean }
  | { ok: false; reason: string }
> {
  const prisma = requireDb();
  const closed = await store.markClosed(prisma, ticketId, {
    closedBy: input.closedBy.id,
    reason: input.reason,
    at: new Date(),
  });
  if (!closed) return { ok: false, reason: 'This ticket is already closed.' };

  let dmDelivered: boolean | null = null;
  if (!input.silent)
    dmDelivered = await client.users
      .fetch(closed.userId)
      .then((user) => user.send({ embeds: [closedDmEmbed(input.reason)] }))
      .then(() => true)
      .catch(() => false);

  // Treat it as open for the fetch so an idle-archived thread is reopened to take the final note.
  const thread = await fetchTicketThread(client, { threadId: closed.threadId, status: 'open' });
  const summary =
    `Ticket closed by <@${input.closedBy.id}>${input.scheduled ? ' (scheduled)' : ''}.` +
    (input.reason ? ` Reason: ${clip(input.reason, 500)}` : '') +
    (input.silent ? ' The user was not notified.' : dmDelivered ? ' The user was notified.' : " The user couldn't be notified (DMs closed).");
  await systemLine(client, closed, summary, { thread: thread === 'missing' ? null : thread });

  if (thread && thread !== 'missing') {
    if (thread.parent?.type === ChannelType.GuildForum) {
      const forum = thread.parent as ForumChannel;
      const openTag = forum.availableTags.find((t) => t.name.toLowerCase() === 'open');
      const closedTag = forum.availableTags.find((t) => t.name.toLowerCase() === 'closed');
      if (openTag || closedTag) {
        const tags = thread.appliedTags.filter((id) => id !== openTag?.id);
        if (closedTag && !tags.includes(closedTag.id)) tags.push(closedTag.id);
        await thread.setAppliedTags(tags.slice(0, 5)).catch(() => undefined);
      }
    }
    await thread.setLocked(true, 'Modmail ticket closed').catch((error) =>
      log().warn(`Modmail: locking thread ${thread.id} failed:`, error)
    );
    await thread.setArchived(true, 'Modmail ticket closed').catch((error) =>
      log().warn(`Modmail: archiving thread ${thread.id} failed:`, error)
    );
  }

  const logged = await postTranscript(client, closed, input.scheduled ?? false);
  void modmailHooks.emit('ticketClosed', { ticket: closed, scheduled: input.scheduled ?? false });
  return { ok: true, ticket: closed, dmDelivered, logged };
}

/** One pass of the scheduled-close sweep. */
export async function runScheduledCloses(client: Client, now = Date.now()): Promise<number> {
  const prisma = modmailDb();
  if (!prisma) return 0;
  const due = await store.dueScheduledCloses(prisma, new Date(now));
  let closed = 0;
  for (const ticket of due) {
    if (!closeIsDue(ticket, now)) continue;
    const by = ticket.scheduledCloseBy ?? client.user?.id ?? 'system';
    const staffName = await client.users
      .fetch(by)
      .then((u) => u.displayName)
      .catch(() => by);
    const result = await closeTicket(client, ticket.id, {
      closedBy: { id: by, displayName: staffName },
      reason: ticket.scheduledCloseReason,
      silent: ticket.scheduledCloseSilent,
      scheduled: true,
    }).catch((error) => {
      log().error(`Modmail: scheduled close of ticket ${ticket.id} failed:`, error);
      return null;
    });
    if (result?.ok) closed++;
  }
  return closed;
}

// --- Blocks ---

/** Block a member from modmail. Their open ticket (if any) gets a note. */
export async function blockUser(
  client: Client,
  input: { userId: string; by: StaffIdentity; reason: string | null; expiresAt: Date | null }
): Promise<BlockRecord> {
  const prisma = requireDb();
  const block = await store.upsertBlock(prisma, {
    userId: input.userId,
    blockedBy: input.by.id,
    reason: input.reason,
    expiresAt: input.expiresAt,
  });
  pendingOpens.take(input.userId);
  await recordBlockAction(client, 'modmail-block', input.userId, input.by.id, input.reason, input.expiresAt);
  void postModmailLog(
    client,
    `<@${input.by.id}> blocked <@${input.userId}> (\`${input.userId}\`) from modmail ${input.expiresAt ? `until <t:${Math.floor(input.expiresAt.getTime() / 1000)}:f>` : 'permanently'}.` +
      (input.reason ? ` Reason: ${clip(input.reason, 500)}` : '')
  );
  const open = await store.findOpenTicketByUser(prisma, input.userId);
  if (open)
    await systemLine(
      client,
      open,
      `<@${input.by.id}> blocked this user from modmail ${input.expiresAt ? `until <t:${Math.floor(input.expiresAt.getTime() / 1000)}:f>` : 'permanently'}.` +
        (input.reason ? ` Reason: ${clip(input.reason, 500)}` : '') +
        ' Their new messages will not be relayed.',
      { color: COLORS.failed }
    );
  return block;
}

/** Put a modmail block/unblock in the member's moderation history and the mod-action log. */
async function recordBlockAction(
  client: Client,
  action: 'modmail-block' | 'modmail-unblock',
  userId: string,
  moderatorId: string,
  reason: string | null,
  expiresAt: Date | null
): Promise<void> {
  const until = expiresAt ? `until ${expiresAt.toISOString()}` : action === 'modmail-block' ? 'permanent' : '';
  const stored = [reason, until].filter(Boolean).join(' — ');
  const recordId = await logModerationAction(moderatorId, userId, action, stored);
  await postModActionLog(client, { action, moderatorId, targetId: userId, reason, recordId });
}

/** Lift a block. Returns false when the member wasn't blocked. */
export async function unblockUser(
  client: Client,
  input: { userId: string; by: StaffIdentity }
): Promise<boolean> {
  const prisma = requireDb();
  const removed = await store.deleteBlock(prisma, input.userId);
  if (!removed) return false;
  await recordBlockAction(client, 'modmail-unblock', input.userId, input.by.id, null, null);
  void postModmailLog(client, `<@${input.by.id}> unblocked <@${input.userId}> (\`${input.userId}\`) from modmail.`);
  const open = await store.findOpenTicketByUser(prisma, input.userId);
  if (open) await systemLine(client, open, `<@${input.by.id}> unblocked this user.`);
  return true;
}
