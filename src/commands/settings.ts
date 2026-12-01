import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import {
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { config } from '../utils/config';
import { isHomeGuild } from '../utils/homeGuild';
import { sendToLogChannel } from '../utils/modlog/discord';
import type { MemberFacts } from '../utils/roles';
import { settingsWritable, withSettingsRepo } from '../utils/settings/botRepo';
import { SETTING_KEYS, getDef, isSettingKey, keyMatches, type SettingKey } from '../utils/settings/registry';
import { relationProblems } from '../utils/settings/relations';
import type { AppliedChange, PendingChange } from '../utils/settings/repo';
import { getSetting, settingsStore } from '../utils/settings/store';
import {
  CATEGORIES,
  NOT_A_MANAGER,
  buildGetEmbed,
  buildHistoryEmbed,
  canUseSettings,
  changeRefusal,
  changeText,
  interactionFacts,
  keyChoices,
  parseSettingInput,
  valueChoices,
  viewReply,
} from '../utils/settingsCommand';

const NO_DATABASE = "Settings can't be changed: the bot has no database configured.";
const RESTART_NOTE = 'This only takes effect after the bot restarts.';

/**
 * /settings: lets community managers view and change the bot's settings
 * while it runs. Every change goes through the same validated, transactional
 * path as the CLI (history row, NOTIFY, live reload) and is posted to the
 * mod-action log.
 *
 * Visible to everyone (no default member permission) so holders of a role in
 * roles.managerRoleIds see it without extra Integrations setup; the runtime
 * check (manager level, src/utils/roles.ts) is what gates it.
 */
export class SettingsCommand extends Command {
  public constructor(context: Command.LoaderContext, options: Command.Options) {
    super(context, {
      ...options,
      name: 'settings',
      description: 'View or change bot settings (community managers).',
    });
  }

  public override registerApplicationCommands(registry: ApplicationCommandRegistry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setContexts(InteractionContextType.Guild)
          // Shown to staff (Manage Messages); the manager level is checked at run time.
          .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .addSubcommand((sub) =>
          sub
            .setName('view')
            .setDescription('List settings with their current values')
            .addStringOption((o) =>
              o
                .setName('category')
                .setDescription('Only this category')
                .addChoices(...CATEGORIES.map((c) => ({ name: c, value: c })))
            )
        )
        .addSubcommand((sub) =>
          sub
            .setName('get')
            .setDescription('Show one setting in detail')
            .addStringOption((o) =>
              o.setName('key').setDescription('Setting').setAutocomplete(true).setRequired(true)
            )
        )
        .addSubcommand((sub) =>
          sub
            .setName('set')
            .setDescription('Change a setting')
            .addStringOption((o) =>
              o.setName('key').setDescription('Setting').setAutocomplete(true).setRequired(true)
            )
            .addStringOption((o) =>
              o
                .setName('value')
                .setDescription('New value. Lists: comma-separated (replaces the list). "none" clears.')
                .setAutocomplete(true)
                .setRequired(true)
            )
        )
        .addSubcommand((sub) =>
          sub
            .setName('reset')
            .setDescription('Put a setting back to its default')
            .addStringOption((o) =>
              o.setName('key').setDescription('Setting').setAutocomplete(true).setRequired(true)
            )
        )
        .addSubcommand((sub) =>
          sub
            .setName('history')
            .setDescription('Recent setting changes')
            .addStringOption((o) =>
              o.setName('key').setDescription('Only this setting or group').setAutocomplete(true)
            )
        )
    );
  }

  public override async autocompleteRun(interaction: AutocompleteInteraction) {
    const facts = interactionFacts(interaction);
    if (!isHomeGuild(interaction.guildId) || !facts || !canUseSettings(facts))
      return interaction.respond([]).catch(() => undefined);
    const focused = interaction.options.getFocused(true);
    const sub = interaction.options.getSubcommand(false);
    const choices =
      focused.name === 'value'
        ? valueChoices(
            interaction.options.getString('key') ?? '',
            String(focused.value),
            isSettingKey(interaction.options.getString('key') ?? '')
              ? getSetting(interaction.options.getString('key') as SettingKey)
              : undefined
          )
        : keyChoices(String(focused.value), { writableOnly: sub === 'set' || sub === 'reset' });
    return interaction.respond(choices).catch(() => undefined);
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    const facts = interactionFacts(interaction);
    if (!interaction.guildId || !facts) return this.reply(interaction, 'This only works in the server.');
    if (!canUseSettings(facts)) return this.reply(interaction, NOT_A_MANAGER);

    switch (interaction.options.getSubcommand(true)) {
      case 'view': {
        const category = interaction.options.getString('category') ?? undefined;
        return interaction.reply({ ...viewReply(category, 0), flags: MessageFlags.Ephemeral });
      }
      case 'get':
        return this.get(interaction);
      case 'set':
        return this.change(interaction, facts, false);
      case 'reset':
        return this.change(interaction, facts, true);
      case 'history':
        return this.history(interaction);
      default:
        return this.reply(interaction, 'Unknown subcommand.');
    }
  }

  private reply(interaction: ChatInputCommandInteraction, content: string) {
    const payload = { content, allowedMentions: { parse: [] } };
    return interaction.deferred || interaction.replied
      ? interaction.editReply(payload)
      : interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });
  }

  private requireKey(interaction: ChatInputCommandInteraction): SettingKey | null {
    const key = interaction.options.getString('key', true).trim();
    return isSettingKey(key) ? key : null;
  }

  private async get(interaction: ChatInputCommandInteraction) {
    const key = this.requireKey(interaction);
    if (!key) return this.reply(interaction, 'Unknown setting. Pick one from the list.');
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const last = settingsWritable()
      ? await withSettingsRepo((repo) => repo.history(key, 5))
          .then((rows) => rows.find((r) => r.key === key))
          .catch(() => undefined)
      : undefined;
    return interaction.editReply({ embeds: [buildGetEmbed(key, settingsStore, last)], allowedMentions: { parse: [] } });
  }

  private async change(interaction: ChatInputCommandInteraction, facts: MemberFacts, reset: boolean) {
    const key = this.requireKey(interaction);
    if (!key) return this.reply(interaction, 'Unknown setting. Pick one from the list.');
    const refusal = changeRefusal(key, facts);
    if (refusal) return this.reply(interaction, refusal);
    if (!settingsWritable()) return this.reply(interaction, NO_DATABASE);

    let change: PendingChange = { key, value: undefined };
    if (!reset) {
      const parsed = parseSettingInput(key, interaction.options.getString('value', true), interaction.guildId!);
      if (!parsed.ok) return this.reply(interaction, `Not saved: ${parsed.error}.`);
      change = { key, value: parsed.value };
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    let applied: AppliedChange[];
    try {
      const result = await withSettingsRepo(async (repo): Promise<{ problems: string[] } | { applied: AppliedChange[] }> => {
        const stored = new Map((await repo.load()).map((r) => [r.key, r.value]));
        const problems = relationProblems(stored, [change]);
        if (problems.length > 0) return { problems };
        return { applied: await repo.apply([change], interaction.user.id, 'discord') };
      });
      if ('problems' in result) return this.reply(interaction, `Not saved: ${result.problems.join('; ')}.`);
      applied = result.applied;
    } catch (error) {
      this.container.logger.error(`/settings: saving ${key} failed:`, error);
      return this.reply(interaction, 'Not saved: the database write failed. Check the bot logs.');
    }

    if (applied.length === 0)
      return this.reply(interaction, `\`${key}\` is already ${reset ? 'the default' : 'set to that'}. Nothing changed.`);

    const { from, to } = changeText(applied[0]);
    const restart = getDef(key).restart ? `\n${RESTART_NOTE}` : '';
    await this.reply(interaction, `\`${key}\`: ${from} → ${to}${restart}`);
    const { from: logFrom, to: logTo } = changeText(applied[0], 400);
    return sendToLogChannel(config.modActionLogChannelId, {
      content: `Settings: <@${interaction.user.id}> changed \`${key}\`: ${logFrom} → ${logTo}${
        getDef(key).restart ? ' (needs a restart)' : ''
      }`,
      allowedMentions: { parse: [] },
    });
  }

  private async history(interaction: ChatInputCommandInteraction) {
    const key = interaction.options.getString('key')?.trim() || undefined;
    if (key && !SETTING_KEYS.some((k) => keyMatches(k, key)))
      return this.reply(interaction, 'Unknown setting or group.');
    if (!settingsWritable()) return this.reply(interaction, 'No history: the bot has no database configured.');
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    try {
      const rows = await withSettingsRepo((repo) => repo.history(key, 20));
      return interaction.editReply({ embeds: [buildHistoryEmbed(rows, key)], allowedMentions: { parse: [] } });
    } catch (error) {
      this.container.logger.error('/settings history failed:', error);
      return this.reply(interaction, "Couldn't read the history. Check the bot logs.");
    }
  }
}
