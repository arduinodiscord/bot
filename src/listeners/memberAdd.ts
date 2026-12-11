import { Events, Listener, container } from '@sapphire/framework';
import {
  EmbedBuilder,
  TimestampStyles,
  time,
  type GuildMember,
} from 'discord.js';
import { config, joinRaidConfig } from '../utils/config';
import {
  accountAgeGate,
  buildRaidAlertPayload,
  joinRaidTracker,
  type AgeGateResult,
  type RaidWave,
} from '../utils/automod/joinRaid';
import { logModerationAction } from '../utils/automod/console';
import { withAlertPing } from '../utils/automod/alertPing';
import { createInviteResolver } from '../utils/inviteCache';
import { getPrisma } from '../utils/db';
import universalEmbed from '../utils/embed';
import { isHomeGuild } from '../utils/homeGuild';

export class MemberAddListener extends Listener {
  public constructor(context: Listener.Context, options: Listener.Options) {
    super(context, { ...options, event: Events.GuildMemberAdd });
  }

  public async run(member: GuildMember) {
    if (!isHomeGuild(member.guild.id)) return;
    await this.recordAnalytics(member.id);
    this.trackRaid(member);
    const gate = await this.applyAgeGate(member);
    await this.logJoin(member, gate);
  }

  /** Feed the join into the raid tracker and post or refresh the alert. */
  private trackRaid(member: GuildMember): void {
    if (!joinRaidConfig.enabled || !config.modLogChannelId || member.user.bot) return;
    const decision = joinRaidTracker.record({
      userId: member.id,
      tag: member.user.tag,
      accountCreatedAt: member.user.createdTimestamp,
      joinedAt: member.joinedTimestamp ?? Date.now(),
    });
    // A wave that just ended: refresh its alert once (title, no "updates" note).
    if (decision.action !== 'update' && decision.closed) scheduleRaidAlertUpdate(decision.closed);
    if (decision.action === 'alert') void sendRaidAlert(decision.wave);
    else if (decision.action === 'update') scheduleRaidAlertUpdate(decision.wave);
  }

  /**
   * Optional new-account gate (raid.minAccountAgeDays). Flags, and with
   * raid.minAccountAgeAction=kick also kicks, accounts under the minimum age.
   */
  private async applyAgeGate(member: GuildMember): Promise<GateOutcome> {
    const result = accountAgeGate(
      Date.now() - member.user.createdTimestamp,
      joinRaidConfig.minAccountAgeMs,
      joinRaidConfig.minAccountAgeAction
    );
    if (result !== 'kick' || member.user.bot) return { result, kicked: false };

    const reason = `New-account gate: account younger than ${minAgeDays()} days`;
    if (!member.kickable) {
      container.logger.warn(`Age gate: cannot kick ${member.id}: missing Kick Members or role hierarchy.`);
      return { result, kicked: false };
    }
    // Best effort: tell them why, before the kick removes the shared server.
    await member
      .send(
        `You were removed from the Arduino Discord server because your Discord account is less than ${minAgeDays()} days old. ` +
          `You can join again once it is older.`
      )
      .catch(() => null);
    const kicked = await member
      .kick(reason)
      .then(() => true)
      .catch((error) => {
        container.logger.warn(`Age gate: kicking ${member.id} failed:`, error);
        return false;
      });
    if (kicked) await logModerationAction(container.client.user?.id ?? 'bot', member.id, 'kick', reason);
    return { result, kicked };
  }

  private async recordAnalytics(memberId: string): Promise<void> {
    const prisma = getPrisma();
    if (!prisma) return;
    try {
      await prisma.memberAnalytics.create({
        data: { event: 'join', memberId },
      });
    } catch (error) {
      container.logger.error('Recording join analytics failed:', error);
    }
  }

  private async logJoin(member: GuildMember, gate: GateOutcome): Promise<void> {
    if (!config.joinLeaveLogChannelId) return;
    const channel = await container.client.channels
      .fetch(config.joinLeaveLogChannelId)
      .catch(() => null);
    if (!channel?.isSendable()) return;

    const source = await this.resolveInviteSource();
    const embed = new EmbedBuilder(universalEmbed)
      .setTitle('Member joined')
      .setAuthor({
        name: member.user.tag,
        iconURL: member.displayAvatarURL(),
      })
      .setThumbnail(member.displayAvatarURL())
      .setDescription(`<@${member.id}>, member #${member.guild.memberCount}`)
      .addFields(
        {
          name: 'Account created',
          value: time(member.user.createdAt, TimestampStyles.RelativeTime),
          inline: true,
        },
        {
          name: 'Invite',
          value: source ?? 'Unknown (Server Discovery or vanity URL)',
          inline: true,
        }
      )
      .setFooter({ text: `User ID: ${member.id}` })
      .setTimestamp();

    if (gate.result !== 'ok')
      embed.setColor(0xe03131).addFields({
        name: '⚠ New account',
        value:
          `Account is younger than ${minAgeDays()} days.` +
          (gate.result === 'kick'
            ? gate.kicked
              ? ' Kicked automatically.'
              : " **Couldn't** kick automatically. Check the bot's Kick Members permission and role position."
            : ''),
      });

    await channel.send({ embeds: [embed] }).catch(() => null);
  }

  /**
   * Work out which invite was used by finding the one whose use count grew
   * since the cached snapshot. Lookups are coalesced (see inviteCache.ts), so
   * during a burst of joins some are reported as busy instead of each one
   * fetching the whole invite list.
   */
  private async resolveInviteSource(): Promise<string | null> {
    try {
      const result = await resolveInvite();
      return 'busy' in result ? 'Unknown (busy: many joins at once)' : result.source;
    } catch (error) {
      container.logger.warn('Could not resolve invite source on join:', error);
      return null;
    }
  }
}

/** At most one invite-list fetch per this many ms, however fast members join. */
const INVITE_FETCH_INTERVAL_MS = 5_000;

const resolveInvite = createInviteResolver(async () => {
  const guild = await container.client.guilds.fetch(config.serverId);
  return (await guild.invites.fetch()).values();
}, INVITE_FETCH_INTERVAL_MS);

interface GateOutcome {
  result: AgeGateResult;
  kicked: boolean;
}

const minAgeDays = (): string => {
  const days = (joinRaidConfig.minAccountAgeMs ?? 0) / (24 * 60 * 60 * 1000);
  return Number.isInteger(days) ? `${days}` : days.toFixed(1);
};

/** Minimum gap between edits of one raid alert, to stay clear of rate limits. */
const ALERT_EDIT_INTERVAL_MS = 3_000;
/** In-flight alert sends, so updates wait for the message to exist. */
const alertSends = new Map<string, Promise<void>>();
const pendingEdits = new Set<string>();

const raidAlertState = () => ({ raised: joinRaidTracker.raisedFromLevel !== null });

async function sendRaidAlert(wave: RaidWave): Promise<void> {
  const send = (async () => {
    const channel = await container.client.channels.fetch(config.modLogChannelId).catch(() => null);
    if (!channel?.isSendable()) return;
    const message = await channel
      .send(withAlertPing(buildRaidAlertPayload(wave, joinRaidConfig, raidAlertState(), Date.now())))
      .catch((error) => {
        container.logger.error('Join raid: sending the alert failed:', error);
        return null;
      });
    if (message) wave.alertMessageId = message.id;
  })();
  alertSends.set(wave.id, send);
  setTimeout(() => alertSends.delete(wave.id), 24 * 60 * 60 * 1000).unref();
  await send;
}

/**
 * Refresh a wave's alert with the latest joins, at most once every few
 * seconds however fast accounts arrive.
 */
function scheduleRaidAlertUpdate(wave: RaidWave): void {
  if (pendingEdits.has(wave.id)) return;
  pendingEdits.add(wave.id);
  setTimeout(() => {
    void (async () => {
      pendingEdits.delete(wave.id);
      await alertSends.get(wave.id);
      if (!wave.alertMessageId || wave.dismissed) return;
      const channel = await container.client.channels.fetch(config.modLogChannelId).catch(() => null);
      if (!channel?.isTextBased()) return;
      await channel.messages
        .edit(wave.alertMessageId, buildRaidAlertPayload(wave, joinRaidConfig, raidAlertState(), Date.now()))
        .catch((error) => container.logger.warn('Join raid: updating the alert failed:', error));
    })();
  }, ALERT_EDIT_INTERVAL_MS).unref();
}
