import { Events, Listener } from '@sapphire/framework';
import { ChannelType, type Message } from 'discord.js';
import { helpAssistConfig } from '../utils/config';
import { isHomeGuild } from '../utils/homeGuild';
import { messageText } from '../utils/automod/signature';
import { autoDecodable } from '../utils/helpAssist/errorDecoder';
import { buildImageTips } from '../utils/helpAssist/imageCheck';
import {
  decoderEmbed,
  imageTipsOpen,
  inspectImages,
  isAskerInHelpThread,
  memberIsTrusted,
  memo,
  pendingDecoded,
  recordDecoded,
  tagRow,
} from '../utils/helpAssist/assist';

/** Image tips only for posts younger than this (the memo is lost on restart). */
const IMAGE_TIPS_MAX_THREAD_AGE_MS = 24 * 60 * 60_000;

/**
 * Help-post assistants for the asker's messages after the opening post (the
 * opening post is handled by threadCreate, folded into the Mark Solved
 * message):
 * - error decoder: a recognised error gets one compact explanation, once per
 *   error type per thread, at most two replies per thread;
 * - image tips: a tiny error screenshot or an unreadable photo in one of the
 *   asker's first few messages gets one short tip, once per thread.
 * Both go into a single reply. Never for Trusted members and up.
 */
export class HelpAssistListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.MessageCreate });
  }

  public async run(message: Message) {
    if (!helpAssistConfig.decoderAutoEnabled && !helpAssistConfig.imageTipsEnabled) return;
    if (!message.inGuild() || message.author.bot || message.system) return;
    if (!isHomeGuild(message.guildId)) return;
    const thread = message.channel;
    if (!thread.isThread()) return;
    // A forum post's opening message shares the thread's id; threadCreate covers it.
    if (message.id === thread.id) return;

    const member = message.member ?? (await message.guild.members.fetch(message.author.id).catch(() => null));
    if (!member) return;
    const asker = isAskerInHelpThread({
      parentId: thread.parentId,
      ownerId: thread.ownerId,
      authorId: message.author.id,
      authorIsBot: message.author.bot,
      authorTrusted: memberIsTrusted(member),
      privateThread: thread.type === ChannelType.PrivateThread,
    });
    if (!asker) return;

    memo.bump(thread.id, 'askerMessages');

    const text = messageText(message);
    let decoded = helpAssistConfig.decoderAutoEnabled ? pendingDecoded(thread.id, autoDecodable(text)) : [];

    let tips: string | null = null;
    const young = Date.now() - (thread.createdTimestamp ?? 0) < IMAGE_TIPS_MAX_THREAD_AGE_MS;
    if (
      helpAssistConfig.imageTipsEnabled &&
      message.attachments.size > 0 &&
      young &&
      imageTipsOpen(thread.id)
    ) {
      const found = await inspectImages([...message.attachments.values()]);
      tips = buildImageTips(found);
      if (found.ocrText && helpAssistConfig.decoderAutoEnabled) {
        const seen = new Set(decoded.map((d) => d.id));
        decoded = pendingDecoded(thread.id, [
          ...decoded,
          ...autoDecodable(found.ocrText).filter((d) => !seen.has(d.id)),
        ]);
      }
    }

    if (!tips && decoded.length === 0) return;
    const sent = await message
      .reply({
        content: tips ?? undefined,
        embeds: decoded.map((d) => decoderEmbed(d, true)),
        components: tagRow(decoded),
        allowedMentions: { repliedUser: false },
      })
      .catch((error) => {
        this.container.logger.warn(`[helpAssist] Could not reply in ${thread.id}:`, error);
        return null;
      });
    if (!sent) return;
    recordDecoded(thread.id, decoded);
    if (tips) memo.bump(thread.id, 'imageTips');
  }
}
