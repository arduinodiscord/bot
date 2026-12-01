import type { StoredAttachment } from './types';

/**
 * Choosing which files modmail re-uploads. Pure, for testing; service.ts
 * does the sending.
 */

const MiB = 1024 * 1024;

/** Most files Discord takes in one message. */
export const MAX_UPLOAD_FILES = 10;

/**
 * The upload size limit for a message the bot sends. In a server it grows
 * with the boost tier (tier 2: 50 MiB, tier 3: 100 MiB); otherwise, and in
 * DMs (`premiumTier` null), 8 MiB, a little under Discord's base limit to
 * leave room for the rest of the request.
 */
export function uploadLimitBytes(premiumTier: number | null): number {
  if (premiumTier === 3) return 100 * MiB;
  if (premiumTier === 2) return 50 * MiB;
  return 8 * MiB;
}

export interface DroppedFile {
  name: string;
  reason: 'too large' | 'too many files' | 'upload failed';
}

/** Split files into those to upload and those that can't be, in order. */
export function planUpload(
  attachments: readonly StoredAttachment[],
  limitBytes: number,
  maxFiles = MAX_UPLOAD_FILES
): { upload: StoredAttachment[]; dropped: DroppedFile[] } {
  const upload: StoredAttachment[] = [];
  const dropped: DroppedFile[] = [];
  for (const a of attachments) {
    if (a.size > limitBytes) dropped.push({ name: a.name, reason: 'too large' });
    else if (upload.length >= maxFiles) dropped.push({ name: a.name, reason: 'too many files' });
    else upload.push(a);
  }
  return { upload, dropped };
}

/**
 * The attachments to store once `uploaded` were re-uploaded: each one that
 * was uploaded takes the URL of its copy (Discord keeps the files in upload
 * order), the rest keep their original link.
 */
export function withUploadedUrls(
  attachments: readonly StoredAttachment[],
  uploaded: readonly StoredAttachment[],
  copies: readonly { url: string }[]
): StoredAttachment[] {
  if (copies.length !== uploaded.length) return [...attachments];
  const urlOf = new Map(uploaded.map((a, i) => [a, copies[i].url] as const));
  return attachments.map((a) => (urlOf.has(a) ? { ...a, url: urlOf.get(a)! } : a));
}

/** "a.png (too large), b.zip (upload failed)". */
export const describeDropped = (dropped: readonly DroppedFile[]): string =>
  dropped.map((d) => `${d.name} (${d.reason})`).join(', ');
