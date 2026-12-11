import type { Embed, Message } from 'discord.js';

/**
 * The fields the image checks read from an image. An Attachment has them all;
 * an image link Discord unfurled into an embed is adapted to the same shape
 * (see embedImage), so a raider can't dodge the checks by linking the image
 * instead of uploading it.
 */
export interface ImageRef {
  /** Attachment id, or `embed:<url>` for a linked image. */
  id: string;
  url: string;
  proxyURL: string;
  contentType: string | null;
  size: number;
  width: number | null;
  height: number | null;
  name: string;
}

/**
 * A cheap, download-free fingerprint of an image attachment built from
 * metadata Discord already gives us (content type, byte size, dimensions).
 *
 * Re-uploads of the *same* image file produce an identical signature, which is
 * enough to spot the "same advert fanned across several channels" pattern
 * without ever fetching image bytes. It is intentionally conservative: it can
 * miss re-encoded/resized variants (a future perceptual-hash upgrade would
 * catch those), but it never decodes untrusted media and costs nothing on the
 * hot path.
 */
export function attachmentSignature(attachment: ImageRef): string {
  const type = attachment.contentType ?? 'image/unknown';
  const dimensions =
    attachment.width && attachment.height
      ? `${attachment.width}x${attachment.height}`
      : 'na';
  return `${type}|${attachment.size}|${dimensions}`;
}

const IMAGE_EXTENSION = /\.(png|jpe?g|gif|webp|bmp|tiff?|heic|avif)$/i;

/** Whether an attachment is an image we should inspect. */
export function isImageAttachment(attachment: ImageRef): boolean {
  if (attachment.contentType)
    return attachment.contentType.startsWith('image/');
  // Fall back to the file extension when Discord omits the content type.
  return IMAGE_EXTENSION.test(attachment.name ?? '');
}

/**
 * An image link Discord unfurled (embed type "image": the link points straight
 * at an image file), as an ImageRef. Rich and article previews are not images
 * the member posted and are left alone. Null when the embed is anything else.
 */
export function embedImage(embed: Embed): ImageRef | null {
  if (embed.data.type !== 'image') return null;
  const media = embed.thumbnail ?? embed.image;
  const url = embed.url ?? media?.url;
  // Only ever fetched through Discord's media proxy: fetching the linked site
  // itself would let a poster make the bot request any URL.
  if (!media?.proxyURL || !url) return null;
  let name = '';
  try {
    name = new URL(url).pathname.split('/').pop() ?? '';
  } catch {
    // Not a URL we can parse: the name is only used as a type hint.
  }
  return {
    id: `embed:${url}`,
    url: media.proxyURL,
    proxyURL: media.proxyURL,
    contentType: null,
    size: 0,
    width: media.width ?? null,
    height: media.height ?? null,
    name,
  };
}

const embedImages = (embeds: readonly Embed[] | undefined): ImageRef[] =>
  (embeds ?? []).flatMap((e) => embedImage(e) ?? []);

/**
 * Every image the message carries: its own attachments and unfurled image
 * links, plus those of any forwarded messages (a forward has no attachments of
 * its own, so without this a raider could forward the scam instead of posting
 * it). Capped per message.
 */
export function imageAttachments(message: Message): ImageRef[] {
  const snapshots = [...(message.messageSnapshots?.values() ?? [])];
  const uploads = [
    ...message.attachments.values(),
    ...snapshots.flatMap((snapshot) => [...(snapshot.attachments?.values() ?? [])]),
  ].filter(isImageAttachment);
  const linked = [
    ...embedImages(message.embeds),
    ...snapshots.flatMap((snapshot) => embedImages(snapshot.embeds)),
  ];
  // Uploads first: they are what the raids post, and a cap must not drop them.
  return [...uploads, ...linked].slice(0, 10);
}

/**
 * Ids of the message's images (see ImageRef.id), to tell which images an
 * edit added.
 */
export function imageIds(message: Message): Set<string> {
  return new Set(imageAttachments(message).map((i) => i.id));
}

/**
 * The message text a reader sees next to its images: messageText without the
 * links Discord turned into images (a bare image link shows as just the
 * image, so it must not make the post look like it has a caption or a link).
 */
export function imageCaption(message: Message): string {
  let text = messageText(message);
  for (const image of imageAttachments(message))
    if (image.id.startsWith('embed:')) text = text.split(image.id.slice('embed:'.length)).join(' ');
  return text.replace(/\s+/g, ' ').trim();
}

/** Visible text of the message, including forwarded text. */
export function messageText(message: Message): string {
  const forwarded = [...(message.messageSnapshots?.values() ?? [])]
    .map((snapshot) => snapshot.content ?? '')
    .join(' ');
  return `${message.content} ${forwarded}`.trim();
}

/**
 * Proxy URL for an image rendered as PNG at a bounded size. Every image type
 * (including WebP, AVIF, HEIC, SVG) goes through Discord's media proxy this
 * way, so our decoders only ever see PNG produced by Discord.
 */
export function proxyPngUrl(attachment: ImageRef, size: number): string {
  const base = attachment.proxyURL || attachment.url;
  const sep = base.includes('?') ? '&' : '?';
  return `${base}${sep}width=${size}&height=${size}&format=png`;
}

/** Signatures for every image attachment on a message (empty if none). */
export function imageSignatures(message: Message): string[] {
  return imageAttachments(message).map(attachmentSignature);
}

/**
 * Whether a post has the raid shape: images with no text, or only a short
 * caption that isn't a question ("hi", "look", "wow"). A member asking about
 * the image writes more than that.
 */
export function isRaidShaped(text: string): boolean {
  const t = text.trim();
  return t.length <= 20 && !t.includes('?') && !t.includes('\n');
}
