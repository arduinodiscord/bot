import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import {
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  type AutocompleteInteraction,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { isHomeGuild } from '../utils/homeGuild';
import type { MemberFacts } from '../utils/roles';
import { settingsWritable, withSettingsRepo } from '../utils/settings/botRepo';
import { SETTING_KEYS, isSettingKey, keyMatches, type SettingKey } from '../utils/settings/registry';
import { applySettingChange } from '../utils/settingsApply';
import { homeView } from '../utils/settingsPanel';
import { factsOfInteraction } from '../utils/interactionRoles';
import { getSetting, settingsStore } from '../utils/settings/store';
import {
  CATEGORIES,
  NOT_A_MANAGER,
  buildGetEmbed,
  buildHistoryEmbed,
  canUseSettings,
  keyChoices,
  valueChoices,
  viewReply,
} from '../utils/settingsCommand';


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
          sub.setName('menu').setDescription('Browse and change settings with menus (no keys needed)')
        )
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
    const facts = factsOfInteraction(interaction);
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
    // factsOfInteraction also knows the server owner (always a manager).
    const facts = factsOfInteraction(interaction);
    if (!interaction.guildId || !facts) return this.reply(interaction, 'This only works in the server.');
    if (!canUseSettings(facts)) return this.reply(interaction, NOT_A_MANAGER);

    switch (interaction.options.getSubcommand(true)) {
      case 'menu':
        return interaction.reply({ ...homeView(), flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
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
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await applySettingChange({
      key,
      raw: reset ? undefined : interaction.options.getString('value', true),
      facts,
      userId: interaction.user.id,
      guildId: interaction.guildId!,
    });
    return this.reply(interaction, `\`${key}\`: ${result.message}`);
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
