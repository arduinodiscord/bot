import { Events, Listener, container } from '@sapphire/framework';
import type { AutoModerationActionExecution } from 'discord.js';
import { config, automodRulesConfig } from '../utils/config';
import { isAutomodImmune } from '../utils/automod/console';
import { enforceHit } from '../utils/automod/rules/enforce';
import { rulesActive } from '../utils/automod/rules/run';

/**
 * Spam trigger "Discord's AutoMod fired": any native AutoMod rule hit counts
 * as Spam (violation, 3h timeout, DM, alert), as in the YAGPDB setup.
 *
 * Needs the AutoModerationExecution gateway intent, and Discord only sends
 * these events to bots with Manage Server in the guild.
 *
 * One execution emits one event PER configured action (block + alert +
 * timeout), so repeats for the same user within a few seconds are folded
 * into one hit.
 */
const DEDUPE_MS = 10_000;
const recent = new Map<string, number>();

export class AutomodDiscordActionListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.AutoModerationActionExecution });
  }

  public async run(execution: AutoModerationActionExecution) {
    if (!rulesActive() || !automodRulesConfig.spamTriggers.native) return;
    if (!automodRulesConfig.rules.spam.enabled) return;
    if (execution.guild.id !== config.serverId) return;

    const now = Date.now();
    for (const [key, at] of recent) if (now - at > DEDUPE_MS) recent.delete(key);
    if (recent.has(execution.userId)) return;
    recent.set(execution.userId, now);

    try {
      const member = await execution.guild.members.fetch(execution.userId).catch(() => null);
      if (member && (member.user.bot || isAutomodImmune(member))) return;
      await enforceHit(
        {
          guild: execution.guild,
          userId: execution.userId,
          member,
          channelId: execution.channelId ?? undefined,
          // Set when the rule only alerted and the message was posted.
          messageId: execution.messageId ?? undefined,
          excerpt: execution.content || undefined,
        },
        {
          rule: 'spam',
          trigger: 'native',
          detail: `Discord AutoMod rule \`${execution.ruleId}\`${execution.matchedKeyword ? ` (keyword \`${execution.matchedKeyword}\`)` : ''}`,
        }
      );
    } catch (error) {
      container.logger.error('Automod rules: handling a Discord AutoMod action failed:', error);
    }
  }
}
