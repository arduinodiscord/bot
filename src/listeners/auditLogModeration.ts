import { Events, Listener } from '@sapphire/framework';
import type { Guild, GuildAuditLogsEntry } from 'discord.js';
import { isHomeGuild } from '../utils/homeGuild';
import { recordModAction } from '../utils/moderation/actions';
import { nativeModAction } from '../utils/moderation/nativeActions';
import { cancelTempBans } from '../utils/moderation/tempBans';
import { getPrisma } from '../utils/db';

/**
 * Record bans, unbans, kicks and timeouts done with Discord's own UI (right
 * click > Ban, etc.), so they show in /warnings and the mod-action log like
 * the slash commands' actions. The bot's own actions are skipped: the command
 * that did them recorded them already. Needs the Guild Moderation intent and
 * the View Audit Log permission.
 */
export class AuditLogModerationListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.GuildAuditLogEntryCreate });
  }

  public async run(entry: GuildAuditLogsEntry, guild: Guild) {
    if (!isHomeGuild(guild.id)) return;
    const record = nativeModAction(
      {
        action: entry.action,
        executorId: entry.executorId,
        targetId: entry.targetId,
        reason: entry.reason,
        changes: entry.changes,
      },
      this.container.client.user?.id ?? '',
      Date.now()
    );
    if (!record) return;
    // A ban lifted by hand (or by another bot) ends any temporary-ban schedule for it.
    const prisma = getPrisma();
    if (record.action === 'unban' && prisma)
      await cancelTempBans(prisma, record.targetId, guild.id).catch((error) =>
        this.container.logger.error(`Audit log: cancelling the temp ban of ${record.targetId} failed:`, error)
      );
    // Only record what people did by hand: another bot's actions are its own
    // business and would flood the mod-action log under a wrong label.
    const executor =
      entry.executor ??
      (await this.container.client.users.fetch(record.moderatorId).catch(() => null));
    if (executor?.bot) return;
    const outcome = await recordModAction(this.container.client, record);
    if (outcome.saveFailed || outcome.logFailed)
      this.container.logger.warn(
        `Audit log: recording a native ${record.action} of ${record.targetId} by ${record.moderatorId} partly failed (saved=${!outcome.saveFailed}, logged=${!outcome.logFailed}).`
      );
  }
}
