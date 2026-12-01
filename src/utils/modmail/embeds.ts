import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  TimestampStyles,
  time,
  type APIEmbed,
} from 'discord.js';
import universalEmbed from '../embed';
import { EMBED_LIMITS } from '../embedLimits';
import { clip } from '../moderation/embeds';
import { formatDuration } from '../moderation/duration';
import type { StaffIdentity, StoredAttachment, TicketRecord } from './types';

/** Shown as the author of anonymous replies. */
export const ANONYMOUS_NAME = 'Arduino Staff Team';

export const COLORS = {
  user: 0x1c7ed6, // blue: the member
  staff: 0x2f9e44, // green: delivered staff reply
  anonymous: 0x0ca678, // teal: delivered anonymous reply
  note: 0xf59f00, // amber: internal note
  system: 0x868e96, // grey: bookkeeping
  failed: 0xe03131, // red: something didn't go through
  brand: universalEmbed.color ?? 0xdc5b05,
} as const;

/** Custom ids for every modmail component. Handlers match on these. */
export const MODMAIL_IDS = {
  confirmOpen: 'modmail:open:confirm',
  cancelOpen: 'modmail:open:cancel',
  reply: 'modmail:btn:reply',
  anonReply: 'modmail:btn:areply',
  close: 'modmail:btn:close',
  block: 'modmail:btn:block',
  replyModal: 'modmail:modal:reply',
  anonReplyModal: 'modmail:modal:areply',
  closeModal: 'modmail:modal:close',
  blockModal: 'modmail:modal:block',
  /** Followed by the snippet name. */
  snippetModalPrefix: 'modmail:modal:snippet:',
} as const;

const DESCRIPTION_MAX = EMBED_LIMITS.description;

/** Attachment list as markdown links, clipped to fit a field. */
export function attachmentLinks(attachments: readonly StoredAttachment[]): string {
  const lines = attachments.map((a) => `[${a.name.replace(/[[\]]/g, '')}](${a.url})`);
  let out = '';
  for (const line of lines) {
    if (out.length + line.length + 1 > EMBED_LIMITS.fieldValue - 20) {
      out += '\n…';
      break;
    }
    out += (out ? '\n' : '') + line;
  }
  return out;
}

const withAttachments = (embed: APIEmbed, attachments: readonly StoredAttachment[]): APIEmbed =>
  attachments.length > 0
    ? { ...embed, fields: [...(embed.fields ?? []), { name: 'Attachments', value: attachmentLinks(attachments) }] }
    : embed;

const body = (content: string) =>
  content.trim() ? clip2(content, DESCRIPTION_MAX) : '*(no text)*';

/** Cap length but keep newlines (clip() flattens them). */
function clip2(text: string, max: number): string {
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

// --- Opening ---

export interface UserInfo {
  userId: string;
  tag: string;
  avatarUrl: string | null;
  accountCreatedAt: Date;
  /** null when the user isn't in the server. */
  joinedAt: Date | null;
  roleIds: string[];
  priorTickets: number;
  /** null when the history couldn't be read. */
  moderation: { total: number; activeWarnings: number } | null;
  /** Staff member who opened the ticket via /contact, if any. */
  openedByStaffId: string | null;
}

/** Roles as mentions, highest first by the caller's order, clipped to one field. */
export function formatRoles(roleIds: readonly string[]): string {
  if (roleIds.length === 0) return 'None';
  let out = '';
  let shown = 0;
  for (const id of roleIds) {
    const mention = `<@&${id}>`;
    if (out.length + mention.length + 30 > EMBED_LIMITS.fieldValue) break;
    out += (out ? ' ' : '') + mention;
    shown++;
  }
  const hidden = roleIds.length - shown;
  return hidden > 0 ? `${out} …and ${hidden} more` : out;
}

/** The ticket's first message: who the member is, at a glance. */
export function userInfoCardEmbed(info: UserInfo): APIEmbed {
  const fields: NonNullable<APIEmbed['fields']> = [
    { name: 'User', value: `<@${info.userId}> \`${info.userId}\``, inline: true },
    {
      name: 'Account created',
      value: `${time(info.accountCreatedAt, TimestampStyles.ShortDate)} (${time(info.accountCreatedAt, TimestampStyles.RelativeTime)})`,
      inline: true,
    },
    {
      name: 'Joined server',
      value: info.joinedAt
        ? `${time(info.joinedAt, TimestampStyles.ShortDate)} (${time(info.joinedAt, TimestampStyles.RelativeTime)})`
        : 'Not in the server',
      inline: true,
    },
    { name: 'Roles', value: info.joinedAt ? formatRoles(info.roleIds) : 'n/a' },
    { name: 'Prior tickets', value: String(info.priorTickets), inline: true },
    {
      name: 'Moderation history',
      value: info.moderation
        ? `${info.moderation.total} record${info.moderation.total === 1 ? '' : 's'}, ${info.moderation.activeWarnings} active warning${info.moderation.activeWarnings === 1 ? '' : 's'} (see /warnings)`
        : 'Unavailable',
      inline: true,
    },
  ];
  return {
    color: COLORS.brand,
    author: { name: clip(info.tag, EMBED_LIMITS.authorName), ...(info.avatarUrl ? { icon_url: info.avatarUrl } : {}) },
    title: info.openedByStaffId ? 'Ticket opened by staff' : 'New modmail ticket',
    description: info.openedByStaffId
      ? `<@${info.openedByStaffId}> opened this ticket with /contact.`
      : 'Messages from the user appear below. Plain messages typed here are internal and are **not** sent to them; use the buttons, /reply, /areply or /snippet to answer.',
    fields,
    footer: { text: `User ID ${info.userId}` },
    timestamp: new Date().toISOString(),
  };
}

/** Reply / Anonymous reply / Close / Block buttons under the info card. */
export function ticketButtons(disabled = false): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(MODMAIL_IDS.reply).setLabel('Reply').setStyle(ButtonStyle.Primary).setDisabled(disabled),
    new ButtonBuilder().setCustomId(MODMAIL_IDS.anonReply).setLabel('Anonymous reply').setStyle(ButtonStyle.Secondary).setDisabled(disabled),
    new ButtonBuilder().setCustomId(MODMAIL_IDS.close).setLabel('Close').setStyle(ButtonStyle.Danger).setDisabled(disabled),
    new ButtonBuilder().setCustomId(MODMAIL_IDS.block).setLabel('Block').setStyle(ButtonStyle.Secondary).setDisabled(disabled)
  );
}

/** "Send this to the staff?" prompt in the member's DMs. */
export function confirmPromptEmbed(expiresAt: Date): APIEmbed {
  return {
    color: COLORS.brand,
    title: 'Send this to the Arduino server staff?',
    description:
      "You're about to open a private conversation with the moderators of the Arduino Discord server. " +
      'Use this for reports, appeals or questions for the staff, **not** for help with your project (ask in the help channels for that).\n\n' +
      `Click **Send to staff** to deliver your message. This expires ${time(expiresAt, TimestampStyles.RelativeTime)}.`,
  };
}

export function confirmButtons(disabled = false): ActionRowBuilder<ButtonBuilder> {
  return new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(MODMAIL_IDS.confirmOpen).setLabel('Send to staff').setStyle(ButtonStyle.Success).setDisabled(disabled),
    new ButtonBuilder().setCustomId(MODMAIL_IDS.cancelOpen).setLabel('Cancel').setStyle(ButtonStyle.Secondary).setDisabled(disabled)
  );
}

/** Sent to the member once their ticket is open. */
export function ticketOpenedDmEmbed(): APIEmbed {
  return {
    color: COLORS.staff,
    title: 'Message sent to the staff',
    description:
      'Thanks, the staff team has your message and will reply here. Anything else you send in this DM will be added to the conversation.',
  };
}

// --- Relay ---

/** A member's DM, as posted into the staff thread. */
export function userMessageThreadEmbed(input: {
  authorName: string;
  avatarUrl: string | null;
  content: string;
  attachments: readonly StoredAttachment[];
  stickers?: readonly string[];
  /** When the member sent it (DMs held during the confirm prompt are relayed later). */
  sentAt?: Date;
}): APIEmbed {
  const embed: APIEmbed = {
    color: COLORS.user,
    author: { name: clip(input.authorName, EMBED_LIMITS.authorName), ...(input.avatarUrl ? { icon_url: input.avatarUrl } : {}) },
    description: body(input.content),
    footer: { text: 'User' },
    timestamp: (input.sentAt ?? new Date()).toISOString(),
  };
  const withFiles = withAttachments(embed, input.attachments);
  return input.stickers?.length
    ? { ...withFiles, fields: [...(withFiles.fields ?? []), { name: 'Stickers', value: clip(input.stickers.join(', '), 1000) }] }
    : withFiles;
}

/** The member edited a relayed DM. */
export function userEditThreadEmbed(input: { authorName: string; before: string; after: string }): APIEmbed {
  const half = 1800;
  return {
    color: COLORS.system,
    author: { name: clip(input.authorName, EMBED_LIMITS.authorName) },
    title: 'Message edited',
    description: `**Before**\n${clip2(input.before || '*(no text)*', half)}\n\n**After**\n${clip2(input.after || '*(no text)*', half)}`,
    timestamp: new Date().toISOString(),
  };
}

/** What the member sees for a staff reply. */
export function staffReplyDmEmbed(input: {
  staff: StaffIdentity;
  anonymous: boolean;
  content: string;
  guildIconUrl?: string | null;
}): APIEmbed {
  const author = input.anonymous
    ? { name: ANONYMOUS_NAME, ...(input.guildIconUrl ? { icon_url: input.guildIconUrl } : {}) }
    : { name: clip(input.staff.displayName, EMBED_LIMITS.authorName), ...(input.staff.avatarUrl ? { icon_url: input.staff.avatarUrl } : {}) };
  return {
    color: COLORS.brand,
    author,
    title: 'Message from the Arduino server staff',
    description: body(input.content),
    footer: { text: 'Reply in this DM to answer the staff team.' },
    timestamp: new Date().toISOString(),
  };
}

/** The staff thread's record of a reply (always shows who really sent it). */
export function staffReplyThreadEmbed(input: {
  staff: StaffIdentity;
  anonymous: boolean;
  content: string;
  attachments: readonly StoredAttachment[];
  delivered: boolean;
  label?: string;
  /** Files that did not reach the user, e.g. "a.zip (too large)". */
  droppedFiles?: string;
}): APIEmbed {
  const kind = input.label ?? (input.anonymous ? 'Anonymous reply' : 'Reply');
  const embed: APIEmbed = {
    color: !input.delivered ? COLORS.failed : input.anonymous ? COLORS.anonymous : COLORS.staff,
    author: { name: clip(input.staff.displayName, EMBED_LIMITS.authorName), ...(input.staff.avatarUrl ? { icon_url: input.staff.avatarUrl } : {}) },
    description: body(input.content),
    footer: {
      text: input.delivered
        ? `${kind} sent${input.anonymous ? ` as "${ANONYMOUS_NAME}"` : ''}`
        : `${kind} NOT delivered: the user's DMs are closed or they blocked the bot`,
    },
    timestamp: new Date().toISOString(),
  };
  const withFiles = withAttachments(embed, input.attachments);
  return input.droppedFiles
    ? {
        ...withFiles,
        color: COLORS.failed,
        fields: [...(withFiles.fields ?? []), { name: 'Not delivered to the user', value: clip(input.droppedFiles, EMBED_LIMITS.fieldValue) }],
      }
    : withFiles;
}

/** An internal note in the staff thread. */
export function noteEmbed(staff: StaffIdentity, content: string): APIEmbed {
  return {
    color: COLORS.note,
    author: { name: clip(staff.displayName, EMBED_LIMITS.authorName), ...(staff.avatarUrl ? { icon_url: staff.avatarUrl } : {}) },
    description: body(content),
    footer: { text: 'Internal note (not sent to the user)' },
    timestamp: new Date().toISOString(),
  };
}

/** A bookkeeping line in the staff thread. */
export function systemEmbed(text: string, color: number = COLORS.system): APIEmbed {
  return { color, description: clip2(text, DESCRIPTION_MAX), timestamp: new Date().toISOString() };
}

// --- Closing ---

export function scheduledCloseDmEmbed(at: Date, now: number): APIEmbed {
  return {
    color: COLORS.system,
    description: `This conversation will be closed in ${formatDuration(at.getTime() - now)} (${time(at, TimestampStyles.RelativeTime)}) if there's nothing more. Reply here to keep it open.`,
  };
}

export function closedDmEmbed(reason: string | null): APIEmbed {
  return {
    color: COLORS.system,
    title: 'Conversation closed',
    description:
      'The staff team has closed this conversation.' +
      (reason ? `\nReason: ${clip(reason, 1000)}` : '') +
      '\n\nIf you need the staff again, send a new message here.',
  };
}

/** Summary posted to the log channel alongside the transcript file. */
export function closeSummaryEmbed(input: {
  ticket: TicketRecord;
  userTag: string;
  counts: { user: number; staff: number; note: number };
  scheduled: boolean;
}): APIEmbed {
  const t = input.ticket;
  const closedAt = t.closedAt ?? new Date();
  const fields: NonNullable<APIEmbed['fields']> = [
    { name: 'User', value: `<@${t.userId}> \`${t.userId}\``, inline: true },
    { name: 'Opened', value: `${time(t.openedAt, TimestampStyles.ShortDateTime)}${t.openedBy !== t.userId ? ` by <@${t.openedBy}>` : ''}`, inline: true },
    { name: 'Closed by', value: t.closedBy ? `<@${t.closedBy}>${input.scheduled ? ' (scheduled)' : ''}` : 'unknown', inline: true },
    { name: 'Duration', value: formatDuration(closedAt.getTime() - t.openedAt.getTime()), inline: true },
    { name: 'Messages', value: `${input.counts.user} from user, ${input.counts.staff} staff replies, ${input.counts.note} notes`, inline: true },
    { name: 'Thread', value: `<#${t.threadId}>`, inline: true },
    { name: 'Reason', value: clip(t.closeReason || 'No reason given', EMBED_LIMITS.fieldValue) },
  ];
  return {
    color: COLORS.system,
    title: clip(`Modmail closed: ${input.userTag}`, EMBED_LIMITS.title),
    fields,
    footer: { text: `Ticket ${t.id}` },
    timestamp: closedAt.toISOString(),
  };
}
