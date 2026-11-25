/**
 * Plain data shapes shared by the modmail core. Nothing here depends on
 * discord.js, so a future dashboard/API can build these from its own inputs
 * and call the same service functions the slash commands use.
 */

export type TicketStatus = 'open' | 'closed';
export type MessageDirection = 'user' | 'staff' | 'note' | 'system';

/** An attachment as stored in ModmailMessage.attachments (links, not bytes). */
export interface StoredAttachment {
  name: string;
  url: string;
  size: number;
  contentType: string | null;
}

/** A ticket row as the core reads it (mirrors the ModmailTicket model). */
export interface TicketRecord {
  id: string;
  userId: string;
  threadId: string;
  status: TicketStatus;
  openedAt: Date;
  openedBy: string;
  closedAt: Date | null;
  closedBy: string | null;
  closeReason: string | null;
  scheduledCloseAt: Date | null;
  scheduledCloseBy: string | null;
  scheduledCloseReason: string | null;
  scheduledCloseSilent: boolean;
}

/** A transcript entry as the core reads it (mirrors ModmailMessage). */
export interface MessageRecord {
  id: string;
  ticketId: string;
  discordMessageId: string | null;
  threadMessageId: string | null;
  authorId: string;
  authorName: string | null;
  direction: MessageDirection;
  anonymous: boolean;
  content: string;
  attachments: StoredAttachment[];
  createdAt: Date;
  editedAt: Date | null;
}

/** Who a staff action is attributed to. */
export interface StaffIdentity {
  id: string;
  /** Shown to the member on non-anonymous replies and in the thread. */
  displayName: string;
  avatarUrl?: string | null;
}

/** A member's DM, reduced to what the relay needs. */
export interface IncomingUserMessage {
  /** The DM's message id (used to match later edits). */
  id: string;
  content: string;
  attachments: StoredAttachment[];
  /** Number of stickers, noted in the thread since they can't be forwarded. */
  stickers?: string[];
  createdAt: Date;
}
