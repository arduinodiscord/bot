import { Events, Listener } from '@sapphire/framework';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ThreadAutoArchiveDuration,
  ChannelType,
  type AnyThreadChannel,
  type Message,
} from 'discord.js';
import { automodConfig, config, helpAssistConfig } from '../utils/config';
import universalEmbed from '../utils/embed';
import { isHomeGuild } from '../utils/homeGuild';
import { messageText } from '../utils/automod/signature';
import { autoDecodable, type DecodedError } from '../utils/helpAssist/errorDecoder';
import { buildImageTips } from '../utils/helpAssist/imageCheck';
import { formatSimilar } from '../utils/helpAssist/similarPosts';
import { similarIndex } from '../utils/helpAssist/similarIndex';
import {
  decoderEmbed,
  inspectImages,
  memberIsTrusted,
  memo,
  pendingDecoded,
  recordDecoded, unrecordDecoded,
  tagButtons,
} from '../utils/helpAssist/assist';

/** The opening post's image check may hold the first message back this long at most. */
const IMAGE_CHECK_BUDGET_MS = 10_000;

export const SIMILAR_LEAD = 'These solved posts look similar. One of them may already have your fix:';

interface Extras {
  similar: string | null;
  tips: string | null;
  decoded: DecodedError[];
  /** Undo the once-per-thread claims when the message couldn't be posted. */
  release: () => void;
}

const NO_EXTRAS: Extras = { similar: null, tips: null, decoded: [], release: () => {} };

/** Within the automod's new-member window (image checks are skipped for them). */
const isNewMember = (member: { joinedTimestamp: number | null }): boolean =>
  member.joinedTimestamp !== null && Date.now() - member.joinedTimestamp < automodConfig.newMemberWindowMs;

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Discord error 40058: "Cannot send messages in this thread until the starter message is created". */
const isStarterNotReady = (error: unknown): boolean =>
  (error as { code?: unknown } | null)?.code === 40058;

// Concise auto-needinfo text. Kept inline (not in tags.ts) so the full
// /tag needinfo content — used by helpers explicitly — stays unchanged.
const AUTO_NEEDINFO_TEXT = [
  '**To get an answer sooner, please add:**',
  '• What you expect to happen, and what actually happens',
  '• A photo of your project and a wiring diagram',
  '• Your code in a **code block** (\\`\\`\\`)',
  '• The full text of any error messages',
  '',
  'When your question is answered, click **Mark solved** below.',
].join('\n');

const SOLVED_ONLY_TEXT =
  'When your question is answered, the person who opened this post (or a moderator) can click **Mark solved** to close it. To thank whoever helped, use `/solved helper:@user` instead.';

const solvedButton = () =>
  new ButtonBuilder().setCustomId('solved').setLabel('Mark solved').setStyle(ButtonStyle.Success);

/**
 * On a new help thread — a forum post, or a thread opened inside a text help
 * channel — sends a single message with the Mark Solved button and, when the
 * opening post is thin, an inline needinfo checklist in the same embed. The
 * help assistants fold into the same message: similar solved posts, image
 * tips, and an explanation of any recognised error (see assist()).
 * Disabled unless a help channel is configured (help.channelIds).
 */
export class ThreadCreateListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.ThreadCreate });
  }

  public async run(thread: AnyThreadChannel, newlyCreated: boolean) {
    if (!newlyCreated) return;
    if (!isHomeGuild(thread.guildId)) return;
    if (config.helpChannelIds.length === 0) return;
    if (!thread.parentId || !config.helpChannelIds.includes(thread.parentId)) return;

    await this.extendAutoArchive(thread);

    const starter = await this.fetchStarter(thread);
    const thin = helpAssistConfig.autoNeedinfo && starter !== null && this.isThinPost(thread, starter);
    const extras = starter ? await this.assist(thread, starter) : NO_EXTRAS;

    const embed = new EmbedBuilder(universalEmbed).setDescription(
      thin ? AUTO_NEEDINFO_TEXT : SOLVED_ONLY_TEXT
    );
    if (extras.similar) embed.addFields({ name: 'Similar solved posts', value: extras.similar });
    if (extras.tips) embed.addFields({ name: 'Image tips', value: extras.tips.slice(0, 1024) });

    const payload = {
      embeds: [embed, ...extras.decoded.map((d) => decoderEmbed(d, true))],
      components: [
        new ActionRowBuilder<ButtonBuilder>().addComponents(solvedButton(), ...tagButtons(extras.decoded)),
      ],
    };
    try {
      await thread.send(payload);
    } catch (error) {
      // 40058: a forum post's thread can't take messages until the starter
      // message exists; it usually does a moment later.
      if (!isStarterNotReady(error)) {
        this.container.logger.warn(`[threadCreate] Could not post Mark Solved in ${thread.id}:`, error);
        extras.release();
        return;
      }
      await delay(1500);
      await thread.send(payload).catch((retryError) => {
        extras.release();
        this.container.logger.warn(
          `[threadCreate] Could not post Mark Solved in ${thread.id} after retrying:`,
          retryError
        );
      });
    }
  }

  /**
   * Discord auto-archives idle threads (text-channel threads default to 24h,
   * forums often 1–3 days), which hides them from the stale-post sweep before
   * its 72h nudge. Raise new help threads to the one-week maximum when the bot
   * has Manage Threads; otherwise leave the channel's default alone.
   */
  private async extendAutoArchive(thread: AnyThreadChannel): Promise<void> {
    if (!helpAssistConfig.staleSweepEnabled) return;
    if ((thread.autoArchiveDuration ?? 0) >= ThreadAutoArchiveDuration.OneWeek)
      return;
    // `manageable` throws when the bot's own member isn't cached.
    if (!thread.guild.members.me)
      await thread.guild.members.fetchMe().catch(() => null);
    let manageable = false;
    try {
      manageable = thread.manageable;
    } catch {
      manageable = false;
    }
    if (!manageable) return;
    await thread
      .setAutoArchiveDuration(
        ThreadAutoArchiveDuration.OneWeek,
        'Keep help posts visible to the stale-post sweep'
      )
      .catch((error) =>
        this.container.logger.warn(
          `[threadCreate] Could not extend auto-archive for ${thread.id}:`,
          error
        )
      );
  }

  /**
   * Returns true when the opening post lacks enough substance to get meaningful
   * help without prompting. Errs strongly on the side of NOT firing:
   *
   * - Combines the thread title (forum post title) with the body length, so a
   *   descriptive title alone can clear the threshold.
   * - A code block, inline code, an image attachment, or any URL counts as
   *   substantive content regardless of character count.
   * - The threshold (help.needinfoMinChars, default 120) applies to
   *   title + body combined, not body alone.
   */
  private isThinPost(thread: AnyThreadChannel, starter: Message): boolean {
    const body = starter.content.trim();

    if (starter.attachments.size > 0) return false;
    if (body.includes('```')) return false;
    if (/`[^`\n]+`/.test(body)) return false; // inline code
    if (/https?:\/\/\S+/.test(body)) return false; // any URL

    const titleLen = thread.name.trim().length;
    const combined = titleLen + body.length;
    return combined < helpAssistConfig.needinfoMinChars;
  }

  /** The opening message. Forum starter messages can lag a moment behind ThreadCreate. */
  private async fetchStarter(thread: AnyThreadChannel): Promise<Message | null> {
    let starter = await thread.fetchStarterMessage().catch(() => null);
    if (!starter) {
      await delay(1500);
      starter = await thread.fetchStarterMessage().catch(() => null);
    }
    return starter;
  }

  /**
   * What the help assistants add to the first message, for an asker below the
   * Trusted level: similar solved posts (from the in-memory index; no extra
   * API calls), an explanation of any error in the opening post, and image
   * tips for a tiny error screenshot or an unreadable photo.
   */
  private async assist(thread: AnyThreadChannel, starter: Message): Promise<Extras> {
    const none = NO_EXTRAS;
    if (starter.author.bot || thread.type === ChannelType.PrivateThread) return none;
    // The asker is the thread's owner (as for later messages, see
    // listeners/helpAssist.ts): a thread someone opened on another member's
    // message gets no assists.
    if (thread.ownerId && starter.author.id !== thread.ownerId) return none;
    const member = starter.member ?? (await thread.guild.members.fetch(starter.author.id).catch(() => null));
    if (!member || memberIsTrusted(member)) return none;
    memo.bump(thread.id, 'askerMessages');

    const text = messageText(starter);
    let similar: string | null = null;
    if (helpAssistConfig.similarPostsEnabled) {
      const matches =
        similarIndex(thread.client)?.find(thread.name, text, {
          minScore: helpAssistConfig.similarMinScore,
          excludeId: thread.id,
        }) ?? [];
      if (matches.length > 0) similar = `${SIMILAR_LEAD}\n${formatSimilar(matches)}`.slice(0, 1024);
    }

    // Claim before the slow image checks, so a follow-up message from the
    // asker (listeners/helpAssist.ts) can't post the same thing meanwhile.
    const decoded = helpAssistConfig.decoderAutoEnabled ? pendingDecoded(thread.id, autoDecodable(text)) : [];
    recordDecoded(thread.id, decoded);
    let fromImages: typeof decoded = [];
    let tips: string | null = null;
    // Brand-new accounts are skipped: a spam raid of image posts must not
    // tie up the OCR/fingerprint queue the image automod depends on.
    const imageClaim =
      helpAssistConfig.imageTipsEnabled && starter.attachments.size > 0 && !isNewMember(member);
    if (imageClaim) {
      memo.bump(thread.id, 'imageTips');
      const inspection = await Promise.race([
        inspectImages([...starter.attachments.values()]),
        delay(IMAGE_CHECK_BUDGET_MS).then(() => null),
      ]);
      if (inspection) {
        tips = buildImageTips(inspection);
        if (inspection.ocrText && helpAssistConfig.decoderAutoEnabled) {
          const seen = new Set(decoded.map((d) => d.id));
          fromImages = pendingDecoded(thread.id, autoDecodable(inspection.ocrText).filter((d) => !seen.has(d.id)));
          recordDecoded(thread.id, fromImages);
        }
      }
      if (!tips) memo.drop(thread.id, 'imageTips');
    }
    const release = () => {
      unrecordDecoded(thread.id, decoded);
      unrecordDecoded(thread.id, fromImages);
      if (tips) memo.drop(thread.id, 'imageTips');
    };
    return { similar, tips, decoded: [...decoded, ...fromImages], release };
  }
}
