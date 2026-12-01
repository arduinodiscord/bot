import { Events, Listener } from '@sapphire/framework';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ThreadAutoArchiveDuration,
  type AnyThreadChannel,
} from 'discord.js';
import { config, helpAssistConfig } from '../utils/config';
import universalEmbed from '../utils/embed';
import { isHomeGuild } from '../utils/homeGuild';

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
  'When your question is answered, click **Mark Solved** below.',
].join('\n');

const SOLVED_ONLY_TEXT =
  'When your question is answered, the person who opened this post (or a moderator) can click **Mark Solved** to close it. To credit whoever helped, use `/solved helper:@user` instead.';

const solvedRow = new ActionRowBuilder<ButtonBuilder>().addComponents(
  new ButtonBuilder()
    .setCustomId('solved')
    .setLabel('Mark Solved')
    .setStyle(ButtonStyle.Success)
);

/**
 * On a new help thread — a forum post, or a thread opened inside a text help
 * channel — sends a single message with the Mark Solved button and, when the
 * opening post is thin, an inline needinfo checklist in the same embed.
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

    const thin =
      helpAssistConfig.autoNeedinfo && (await this.isThinPost(thread));

    const embed = new EmbedBuilder(universalEmbed).setDescription(
      thin ? AUTO_NEEDINFO_TEXT : SOLVED_ONLY_TEXT
    );

    const payload = { embeds: [embed], components: [solvedRow] };
    try {
      await thread.send(payload);
    } catch (error) {
      // 40058: a forum post's thread can't take messages until the starter
      // message exists; it usually does a moment later.
      if (!isStarterNotReady(error)) {
        this.container.logger.warn(`[threadCreate] Could not post Mark Solved in ${thread.id}:`, error);
        return;
      }
      await delay(1500);
      await thread
        .send(payload)
        .catch((retryError) =>
          this.container.logger.warn(
            `[threadCreate] Could not post Mark Solved in ${thread.id} after retrying:`,
            retryError
          )
        );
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
  private async isThinPost(thread: AnyThreadChannel): Promise<boolean> {
    // Forum starter messages can lag a moment behind ThreadCreate.
    let starter = await thread.fetchStarterMessage().catch(() => null);
    if (!starter) {
      await delay(1500);
      starter = await thread.fetchStarterMessage().catch(() => null);
    }
    if (!starter) return false; // can't judge — leave it alone

    const body = starter.content.trim();

    if (starter.attachments.size > 0) return false;
    if (body.includes('```')) return false;
    if (/`[^`\n]+`/.test(body)) return false; // inline code
    if (/https?:\/\/\S+/.test(body)) return false; // any URL

    const titleLen = thread.name.trim().length;
    const combined = titleLen + body.length;
    return combined < helpAssistConfig.needinfoMinChars;
  }
}
