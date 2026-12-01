import { requireLevel } from '../utils/interactionRoles';
import { isModerator } from '../utils/roles';
import {
  InteractionHandler,
  InteractionHandlerTypes,
  container,
} from '@sapphire/framework';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  GuildVerificationLevel,
  MessageFlags,
  PermissionFlagsBits,
  type ButtonInteraction,
  type Guild,
  type GuildMember,
} from 'discord.js';
import { config, joinRaidConfig } from '../utils/config';
import { logModerationAction } from '../utils/automod/console';
import {
  buildRaidAlertPayload,
  isYoungAccount,
  joinRaidTracker,
  raidCustomId,
  type RaidButton,
  type RaidWave,
} from '../utils/automod/joinRaid';
import { plural } from '../utils/plural';

const REQUIRED_PERMISSION: Record<RaidButton, { flag: bigint; name: string }> = {
  raise: { flag: PermissionFlagsBits.ManageGuild, name: 'Manage Server' },
  restore: { flag: PermissionFlagsBits.ManageGuild, name: 'Manage Server' },
  kick: { flag: PermissionFlagsBits.KickMembers, name: 'Kick Members' },
  kickconfirm: { flag: PermissionFlagsBits.KickMembers, name: 'Kick Members' },
  dismiss: { flag: PermissionFlagsBits.ManageMessages, name: 'Manage Messages' },
  cancel: { flag: PermissionFlagsBits.ManageMessages, name: 'Manage Messages' },
};

const LEVEL_NAME: Record<number, string> = {
  [GuildVerificationLevel.None]: 'None',
  [GuildVerificationLevel.Low]: 'Low',
  [GuildVerificationLevel.Medium]: 'Medium',
  [GuildVerificationLevel.High]: 'High',
  [GuildVerificationLevel.VeryHigh]: 'Highest',
};

interface ParsedButton {
  action: RaidButton;
  waveId: string;
}

/** Staff or an automod-immune role: never kicked in bulk. */
const isImmune = (member: GuildMember): boolean => isModerator(member);

export class JoinRaidHandler extends InteractionHandler {
  public constructor(context: InteractionHandler.LoaderContext, options: InteractionHandler.Options) {
    super(context, { ...options, interactionHandlerType: InteractionHandlerTypes.Button });
  }

  public override parse(interaction: ButtonInteraction) {
    if (!interaction.customId.startsWith('joinraid:')) return this.none();
    const [, action, waveId] = interaction.customId.split(':');
    if (!(action in REQUIRED_PERMISSION) || !waveId) return this.none();
    return this.some({ action: action as RaidButton, waveId });
  }

  public async run(interaction: ButtonInteraction, parsed: ParsedButton) {
    const ephemeral = (content: string) =>
      interaction.deferred || interaction.replied
        ? interaction.editReply({ content })
        : interaction.reply({ content, flags: MessageFlags.Ephemeral });

    if (!interaction.guild || interaction.guildId !== config.serverId || interaction.channelId !== config.modLogChannelId)
      return ephemeral('These buttons only work in the mod log channel.');

    if (parsed.action === 'cancel')
      return interaction.update({ content: 'Cancelled. Nothing was done.', components: [] });

    // Raid actions (verification level, kicks) are moderator work (role based).
    const refusal = requireLevel(interaction, 'moderator');
    if (refusal) return ephemeral(refusal);

    const wave = joinRaidTracker.getWave(parsed.waveId);
    if (parsed.action === 'restore') return this.restore(interaction, wave, ephemeral);
    if (!wave)
      return ephemeral(
        'This raid alert expired (older than 24 hours, or the bot restarted). Act by hand in Server Settings if needed.'
      );

    try {
      switch (parsed.action) {
        case 'raise':
          return await this.raise(interaction, wave, ephemeral);
        case 'kick':
          return await this.askKick(interaction, wave);
        case 'kickconfirm':
          return await this.kick(interaction, wave, ephemeral);
        case 'dismiss': {
          if (wave.dismissed) return ephemeral('This alert was already dismissed.');
          joinRaidTracker.dismiss(wave.id, Date.now());
          wave.actions.push(`Dismissed by <@${interaction.user.id}>`);
          await logModerationAction(interaction.user.id, interaction.guild.id, 'raid-dismiss', `Join raid wave ${wave.id}`);
          await refreshAlert(wave);
          return ephemeral('Dismissed. A new burst of joins will post a new alert.');
        }
      }
    } catch (error) {
      container.logger.error(`Join raid: action "${parsed.action}" on wave ${wave.id} failed:`, error);
      return ephemeral('Something went wrong, and the action may have stopped partway. Click the button again or act by hand.').catch(() => null);
    }
  }

  private async raise(
    interaction: ButtonInteraction,
    wave: RaidWave,
    reply: (content: string) => Promise<unknown>
  ) {
    const guild = interaction.guild as Guild;
    const current = guild.verificationLevel;
    if (joinRaidTracker.raisedFromLevel !== null)
      return reply('The verification level is already raised. Use "Restore verification level" to undo it.');
    if (current >= GuildVerificationLevel.High)
      return reply(`The verification level is already ${LEVEL_NAME[current]}. Nothing to raise.`);

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    // Claim before the API call so a second click can't record "High" as the previous level.
    joinRaidTracker.raisedFromLevel = current;
    const ok = await guild
      .setVerificationLevel(GuildVerificationLevel.High, `Join raid response by ${interaction.user.tag}`)
      .then(() => true)
      .catch((error) => {
        container.logger.warn('Join raid: raising the verification level failed:', error);
        return false;
      });
    if (!ok) {
      joinRaidTracker.raisedFromLevel = null;
      return reply("Couldn't change the verification level. The bot needs the Manage Server permission.");
    }
    wave.actions.push(`Verification raised to High (was ${LEVEL_NAME[current]}) by <@${interaction.user.id}>`);
    await logModerationAction(
      interaction.user.id,
      guild.id,
      'raid-raise-verification',
      `Join raid wave ${wave.id}: ${LEVEL_NAME[current]} -> High`
    );
    await refreshAlert(wave);
    return reply(`Raised the verification level to High (was ${LEVEL_NAME[current]}). Click Restore verification level once the raid is over.`);
  }

  private async restore(
    interaction: ButtonInteraction,
    wave: RaidWave | undefined,
    reply: (content: string) => Promise<unknown>
  ) {
    const guild = interaction.guild as Guild;
    const previous = joinRaidTracker.raisedFromLevel;
    if (previous === null)
      return reply(
        'The bot has no record of raising the verification level (it may have restarted). Set it manually in Server Settings > Safety Setup.'
      );

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    joinRaidTracker.raisedFromLevel = null;
    const ok = await guild
      .setVerificationLevel(previous, `Join raid over, restored by ${interaction.user.tag}`)
      .then(() => true)
      .catch((error) => {
        container.logger.warn('Join raid: restoring the verification level failed:', error);
        return false;
      });
    if (!ok) {
      joinRaidTracker.raisedFromLevel = previous;
      return reply("Couldn't change the verification level. The bot needs the Manage Server permission.");
    }
    await logModerationAction(
      interaction.user.id,
      guild.id,
      'raid-restore-verification',
      `Restored verification level to ${LEVEL_NAME[previous]}`
    );
    if (wave) {
      wave.actions.push(`Verification restored to ${LEVEL_NAME[previous]} by <@${interaction.user.id}>`);
      await refreshAlert(wave);
    } else {
      // Expired wave: drop its stale buttons; the level is already restored.
      await interaction.message.edit({ components: [] }).catch(() => null);
    }
    return reply(`Restored the verification level to ${LEVEL_NAME[previous]}.`);
  }

  private async askKick(interaction: ButtonInteraction, wave: RaidWave) {
    if (wave.kickStarted)
      return interaction.reply({ content: 'A kick for this wave was already started.', flags: MessageFlags.Ephemeral });
    const count = wave.joins.length;
    const young = wave.joins.filter((j) => isYoungAccount(j, joinRaidConfig.youngAccountMs)).length;
    const youngDays = Math.round(joinRaidConfig.youngAccountMs / 86_400_000);
    const confirm = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(raidCustomId('kickconfirm', wave.id))
        .setLabel(`Kick ${plural(count, 'account')}`)
        .setStyle(ButtonStyle.Danger),
      new ButtonBuilder()
        .setCustomId(raidCustomId('cancel', wave.id))
        .setLabel('Cancel')
        .setStyle(ButtonStyle.Secondary)
    );
    return interaction.reply({
      content:
        `Kick the **${plural(count, 'account')}** that joined during this wave? ` +
        `**${young}** of them ${young === 1 ? 'is' : 'are'} younger than ${youngDays} days.\n` +
        'Accounts that already left, staff, and members at or above your role are skipped. Kicked members can rejoin.',
      components: [confirm],
      flags: MessageFlags.Ephemeral,
    });
  }

  private async kick(
    interaction: ButtonInteraction,
    wave: RaidWave,
    reply: (content: string) => Promise<unknown>
  ) {
    // Claim before any await so two moderators can't both run it.
    if (wave.kickStarted) return reply('A kick for this wave was already started.');
    wave.kickStarted = true;
    await interaction.update({ content: 'Kicking…', components: [] });

    const guild = interaction.guild as Guild;
    const reason = `Join raid (wave ${wave.id}) kick by ${interaction.user.tag}`;
    let kicked = 0;
    let skipped = 0;
    let gone = 0;
    // Same rank rule as /kick: the bot never removes anyone the moderator
    // couldn't remove themselves (members at or above their highest role).
    const moderator = await guild.members.fetch(interaction.user.id).catch(() => null);
    const isOwner = interaction.user.id === guild.ownerId;
    for (const join of [...wave.joins]) {
      const member = await guild.members.fetch(join.userId).catch(() => null);
      if (!member) {
        gone++;
        continue;
      }
      const outranksModerator =
        !isOwner &&
        (!moderator || member.roles.highest.comparePositionTo(moderator.roles.highest) >= 0);
      if (isImmune(member) || !member.kickable || outranksModerator) {
        skipped++;
        continue;
      }
      const ok = await member
        .kick(reason)
        .then(() => true)
        .catch((error) => {
          container.logger.warn(`Join raid: kicking ${join.userId} failed:`, error);
          return false;
        });
      if (ok) {
        kicked++;
        await logModerationAction(interaction.user.id, join.userId, 'raid-kick', reason);
      } else skipped++;
    }

    const summary = `Kicked ${plural(kicked, 'account')}. Skipped ${skipped} (staff, or ranked too high to kick). ${gone} had already left.`;
    wave.actions.push(`${summary} By <@${interaction.user.id}>`);
    await refreshAlert(wave);
    return interaction.editReply({ content: summary });
  }
}

/** Re-render the wave's alert message with its current state. */
async function refreshAlert(wave: RaidWave): Promise<void> {
  if (!wave.alertMessageId) return;
  const channel = await container.client.channels.fetch(config.modLogChannelId).catch(() => null);
  if (!channel?.isTextBased()) return;
  await channel.messages
    .edit(
      wave.alertMessageId,
      buildRaidAlertPayload(wave, joinRaidConfig, { raised: joinRaidTracker.raisedFromLevel !== null }, Date.now())
    )
    .catch((error) => container.logger.warn('Join raid: refreshing the alert failed:', error));
}
