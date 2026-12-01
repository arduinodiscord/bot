import type { IncomingUserMessage, StoredAttachment } from './types';

/**
 * Turning a member's DM into what the relay needs. Structural types instead
 * of discord.js classes, so this is unit-testable with plain objects.
 */

interface AttachmentLike {
  name: string;
  url: string;
  size: number;
  contentType?: string | null;
}

interface Listing<T> {
  values(): Iterable<T>;
}

/** The parts of a message (or a forwarded message's snapshot) the relay reads. */
export interface MessageParts {
  content: string | null;
  attachments: Listing<AttachmentLike>;
  stickers: Listing<{ name: string }>;
}

export interface DmLike extends MessageParts {
  id: string;
  createdAt: Date;
  /** Forwarded messages (Discord's "Forward"): their content lives here, not in `content`. */
  messageSnapshots?: Listing<MessageParts>;
}

/** Marks forwarded text in the thread and the transcript. */
export const FORWARDED_LABEL = '[Forwarded message]';

const toStored = (a: AttachmentLike): StoredAttachment => ({
  name: a.name,
  url: a.url,
  size: a.size,
  contentType: a.contentType ?? null,
});

/**
 * A DM reduced to text, files and sticker names. A forwarded message has no
 * content of its own, so its snapshot's text and files are merged in under
 * a label: forwarding a scam DM is how most members report one.
 */
export function toIncoming(message: DmLike): IncomingUserMessage {
  const parts: string[] = [];
  if (message.content?.trim()) parts.push(message.content);
  const attachments = [...message.attachments.values()].map(toStored);
  const stickers = [...message.stickers.values()].map((s) => s.name);

  for (const snapshot of message.messageSnapshots?.values() ?? []) {
    const text = snapshot.content?.trim() ? snapshot.content : '(no text)';
    parts.push(`${FORWARDED_LABEL}\n${text}`);
    attachments.push(...[...snapshot.attachments.values()].map(toStored));
    stickers.push(...[...snapshot.stickers.values()].map((s) => s.name));
  }

  return {
    id: message.id,
    content: parts.join('\n\n'),
    attachments,
    stickers,
    createdAt: message.createdAt,
  };
}
