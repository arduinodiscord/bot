/**
 * Shared plumbing for the help-post assistants (error decoder, image tips):
 * who gets them, once-per-thread memory, and the Discord payloads.
 */
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type Attachment,
  type GuildMember,
} from 'discord.js';
import { config, helpAssistConfig } from '../config';
import { isTrusted } from '../roles';
import universalEmbed from '../embed';
import { autoDecodable, formatFixes, type DecodedError } from './errorDecoder';
import { ocrAttachmentText } from '../automod/ocr';
import { withProxyPng } from '../automod/phash';
import {
  BLUR_SIZE,
  MIN_BLUR_SIDE,
  blurMetricFromBuffer,
  isBlurry,
  isSmallOrStrip,
  looksLikeErrorText,
  type ImageFindings,
} from './imageCheck';

/** Automatic decoder replies per thread, whatever the number of errors. */
export const MAX_DECODER_REPLIES_PER_THREAD = 2;
/** Decoder embeds in one reply. */
export const MAX_DECODER_EMBEDS = 2;
/** The asker's first this-many messages in a thread are checked for images. */
export const IMAGE_TIP_MESSAGES = 3;
/** Images inspected per message. */
const MAX_IMAGES = 3;

export interface AskerFacts {
  /** The thread's parent channel. */
  parentId: string | null;
  ownerId: string | null;
  authorId: string;
  authorIsBot: boolean;
  /** Trusted members and up know the ropes and never get proactive tips. */
  authorTrusted: boolean;
  privateThread: boolean;
}

/**
 * Whether a message is from the asker of a help post: in a public thread of
 * a configured help channel, by the thread owner, who is not a bot and below
 * the Trusted level.
 */
export function isAskerInHelpThread(f: AskerFacts, helpChannelIds: readonly string[] = config.helpChannelIds): boolean {
  if (f.authorIsBot || f.authorTrusted || f.privateThread) return false;
  if (!f.parentId || !helpChannelIds.includes(f.parentId)) return false;
  return f.ownerId !== null && f.ownerId === f.authorId;
}

export const memberIsTrusted = (member: GuildMember | null | undefined): boolean =>
  member ? isTrusted(member) : false;

/**
 * Per-thread memory of what was already posted, so each assistant speaks at
 * most once per thread (per error type for the decoder). In memory and
 * bounded: the oldest threads are forgotten first.
 */
export class ThreadMemo {
  private readonly threads = new Map<string, Map<string, number>>();

  public constructor(private readonly maxThreads = 5000) {}

  private entry(threadId: string): Map<string, number> {
    let e = this.threads.get(threadId);
    if (!e) {
      if (this.threads.size >= this.maxThreads) {
        const oldest = this.threads.keys().next().value;
        if (oldest !== undefined) this.threads.delete(oldest);
      }
      e = new Map();
      this.threads.set(threadId, e);
    }
    return e;
  }

  public has(threadId: string, key: string): boolean {
    return (this.threads.get(threadId)?.get(key) ?? 0) > 0;
  }

  public count(threadId: string, key: string): number {
    return this.threads.get(threadId)?.get(key) ?? 0;
  }

  /** Increments and returns the new count. */
  public bump(threadId: string, key: string): number {
    const e = this.entry(threadId);
    const n = (e.get(key) ?? 0) + 1;
    e.set(key, n);
    return n;
  }

  /** Undo one bump (a claim whose reply was never sent). */
  public drop(threadId: string, key: string): void {
    const e = this.threads.get(threadId);
    const n = e?.get(key) ?? 0;
    if (!e || n <= 0) return;
    if (n === 1) e.delete(key);
    else e.set(key, n - 1);
  }
}

export const memo = new ThreadMemo();

/**
 * The decoded errors still worth an automatic reply in this thread: not
 * posted there before, within the per-thread reply budget. Does not record
 * anything; call {@link recordDecoded} once the reply is sent.
 */
export function pendingDecoded(threadId: string, decoded: readonly DecodedError[], m: ThreadMemo = memo): DecodedError[] {
  if (m.count(threadId, 'decoder:replies') >= MAX_DECODER_REPLIES_PER_THREAD) return [];
  return decoded.filter((d) => d.auto && !m.has(threadId, `decoder:${d.id}`)).slice(0, MAX_DECODER_EMBEDS);
}

/**
 * Claim these errors for this thread. Call it BEFORE any await (OCR, the
 * reply), so a second message arriving meanwhile can't post them again; undo
 * with {@link unrecordDecoded} if the reply isn't sent.
 */
export function recordDecoded(threadId: string, decoded: readonly DecodedError[], m: ThreadMemo = memo): void {
  if (decoded.length === 0) return;
  for (const d of decoded) m.bump(threadId, `decoder:${d.id}`);
  m.bump(threadId, 'decoder:replies');
}

/** Undo {@link recordDecoded}. */
export function unrecordDecoded(threadId: string, decoded: readonly DecodedError[], m: ThreadMemo = memo): void {
  if (decoded.length === 0) return;
  for (const d of decoded) m.drop(threadId, `decoder:${d.id}`);
  m.drop(threadId, 'decoder:replies');
}

/**
 * Whether the asker's message contains an error the decoder handles. The tag
 * suggester then stays quiet (whether or not the decoder already explained
 * it earlier in the thread), so one message never gets two bot answers.
 */
export function decoderCovers(text: string, asker: boolean): boolean {
  return asker && helpAssistConfig.decoderAutoEnabled && autoDecodable(text).length > 0;
}

const TAG_LABELS: Record<string, string> = {
  avrdude: 'Upload troubleshooting',
  espcomm: 'ESP upload troubleshooting',
  libmissing: 'Installing libraries',
  power: 'Powering your project',
};

export const AUTO_FOOTER = 'Detected automatically. Helpers can still jump in.';

/** One compact embed per decoded error. */
export function decoderEmbed(d: DecodedError, auto: boolean): EmbedBuilder {
  const embed = new EmbedBuilder()
    .setColor(universalEmbed.color ?? null)
    .setTitle(d.title.slice(0, 256))
    .setDescription(d.meaning)
    .addFields({ name: 'Try', value: formatFixes(d.fixes).slice(0, 1024) });
  if (auto) embed.setFooter({ text: AUTO_FOOTER });
  return embed;
}

/** Buttons opening the tags linked from the decoded errors (deduplicated). */
export function tagButtons(decoded: readonly DecodedError[]): ButtonBuilder[] {
  const tags = [...new Set(decoded.flatMap((d) => (d.tag ? [d.tag] : [])))];
  return tags.slice(0, 3).map((tag) =>
    new ButtonBuilder()
      .setCustomId(`tag:${tag}`)
      .setLabel(TAG_LABELS[tag] ?? `Guide: ${tag}`)
      .setStyle(ButtonStyle.Secondary)
  );
}

export function tagRow(decoded: readonly DecodedError[]): ActionRowBuilder<ButtonBuilder>[] {
  const buttons = tagButtons(decoded);
  return buttons.length ? [new ActionRowBuilder<ButtonBuilder>().addComponents(buttons)] : [];
}

const isImage = (a: Attachment) => (a.contentType ?? '').startsWith('image/') || /\.(png|jpe?g|webp|gif|bmp|heic)$/i.test(a.name);

export interface ImageInspection extends ImageFindings {
  /** Errors read from screenshots. */
  ocrText: string;
}

/**
 * Inspect up to three image attachments: OCR small or cropped ones for error
 * text, measure blur on the rest. Uses the automod OCR worker and the pHash
 * fetch queue, so it shares their concurrency limits and timeouts. Never throws.
 */
export async function inspectImages(attachments: readonly Attachment[]): Promise<ImageInspection> {
  const images = attachments.filter(isImage).slice(0, MAX_IMAGES);
  const result: ImageInspection = { errorScreenshot: false, blurry: false, ocrText: '' };
  const threshold = helpAssistConfig.imageBlurThreshold;
  await Promise.all(
    images.map(async (a) => {
      try {
        if (isSmallOrStrip(a.width, a.height)) {
          const text = await ocrAttachmentText(a);
          if (text && looksLikeErrorText(text)) {
            result.errorScreenshot = true;
            result.ocrText += `${text}\n`;
          }
          return;
        }
        if (threshold <= 0 || Math.max(a.width ?? 0, a.height ?? 0) < MIN_BLUR_SIDE) return;
        const metric = await withProxyPng(a, BLUR_SIZE, blurMetricFromBuffer);
        if (isBlurry(metric, threshold)) result.blurry = true;
      } catch {
        /* best effort */
      }
    })
  );
  return result;
}

/** Whether a message is still early enough in the thread for image tips. */
export function imageTipsOpen(threadId: string, m: ThreadMemo = memo): boolean {
  return !m.has(threadId, 'imageTips') && m.count(threadId, 'askerMessages') <= IMAGE_TIP_MESSAGES;
}
