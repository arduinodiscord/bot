import { requireLevel } from '../utils/interactionRoles';
import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import {
  AttachmentBuilder,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  type SlashCommandStringOption,
} from 'discord.js';
import { config, automodRulesConfig, type AutomodRuleId } from '../utils/config';
import { getPrisma } from '../utils/db';
import {
  FILTER_TYPES,
  addFilters,
  filterCount,
  listFilters,
  removeFilters,
  splitFilterValues,
  type FilterType,
} from '../utils/automod/filters';
import { RULE_LABEL, SPAM_TRIGGER_LABEL, type SpamTrigger } from '../utils/automod/rules/evaluate';
import { phishingListLoadedAt, phishingListSize } from '../utils/automod/rules/phishingList';
import { guideSubcommand, keywordsGroup, runImageAutomodCommand } from '../utils/automod/imageCommands';

const TYPE_LABEL: Record<FilterType, string> = {
  word: 'banned words',
  domain: 'website denylist',
  'invite-allow': 'allowed invite codes',
};

const EVERYONE_LABEL = { off: 'ignored', withLink: 'only with a link', always: 'always' } as const;

/** Largest uploaded list accepted by `filter add file:` (plain text). */
const MAX_FILE_BYTES = 512 * 1024;
const MAX_REPLY = 1800;

/** Short preview of a list of values for a reply. */
const preview = (values: string[], max = 15): string =>
  values.slice(0, max).map((v) => `\`${v.replace(/`/g, "'")}\``).join(', ') + (values.length > max ? ` +${values.length - max} more` : '');

/**
 * /automod: staff management of the text automod. `filter add/remove/list`
 * edit the banned-word list, website denylist and invite allowlist
 * (comma/newline-separated values or an uploaded .txt for bulk imports);
 * `status` shows which rules are on and their thresholds.
 */
export class AutomodCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, { ...options, name: 'automod', description: 'Automod word and website lists, rule status, learned scam words and the alert guide.' });
  }

  public override registerApplicationCommands(registry: ApplicationCommandRegistry) {
    const typeOption = (o: SlashCommandStringOption) =>
      o
        .setName('type')
        .setDescription('Which list')
        .setRequired(true)
        .addChoices(
          { name: 'word (banned word or phrase)', value: 'word' },
          { name: 'domain (website denylist)', value: 'domain' },
          { name: 'invite-allow (invite code always allowed)', value: 'invite-allow' }
        );

    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .setContexts(InteractionContextType.Guild)
        .addSubcommandGroup((group) =>
          group
            .setName('filter')
            .setDescription('Edit the automod lists')
            .addSubcommand((sub) =>
              sub
                .setName('add')
                .setDescription('Add entries (comma- or newline-separated, or upload a .txt list)')
                .addStringOption(typeOption)
                .addStringOption((o) =>
                  o.setName('values').setDescription('Entries, comma-separated. For words, *word* matches inside other words').setMaxLength(6000)
                )
                .addAttachmentOption((o) => o.setName('file').setDescription('Text file with one entry per line (bulk import)'))
                .addStringOption((o) =>
                  o
                    .setName('mode')
                    .setDescription('Words only: whole word (default) or substring')
                    .addChoices({ name: 'whole word', value: 'word' }, { name: 'substring', value: 'substring' })
                )
            )
            .addSubcommand((sub) =>
              sub
                .setName('remove')
                .setDescription('Remove entries (comma-separated)')
                .addStringOption(typeOption)
                .addStringOption((o) => o.setName('values').setDescription('Entries to remove').setRequired(true).setMaxLength(6000))
            )
            .addSubcommand((sub) => sub.setName('list').setDescription('Show a list').addStringOption(typeOption))
        )
        .addSubcommand((sub) => sub.setName('status').setDescription('Which rules are on, and their thresholds'))
        // Image automod: learned scam words and the alert button guide.
        .addSubcommandGroup(keywordsGroup)
        .addSubcommand(guideSubcommand)
    );
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    // `keywords` and `guide` (image automod) have their own permission check.
    const image = runImageAutomodCommand(interaction);
    if (image) return image;
    // Configuring the automod is for community managers (role based).
    const refusal = requireLevel(interaction, 'manager');
    if (refusal) return interaction.reply({ content: refusal, flags: MessageFlags.Ephemeral });

    const group = interaction.options.getSubcommandGroup(false);
    const sub = interaction.options.getSubcommand(true);
    if (!group && sub === 'status') return interaction.reply({ content: this.status(), flags: MessageFlags.Ephemeral });

    const type = interaction.options.getString('type', true) as FilterType;
    if (!FILTER_TYPES.includes(type)) return interaction.reply({ content: 'Unknown list.', flags: MessageFlags.Ephemeral });

    if (sub === 'list') return this.list(interaction, type);
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    if (sub === 'remove') {
      const result = await removeFilters(type, splitFilterValues(interaction.options.getString('values', true)));
      const lines = [`Removed ${result.removed.length} from the ${TYPE_LABEL[type]}.`];
      if (result.removed.length) lines.push(preview(result.removed));
      if (result.missing.length) lines.push(`Not on the list: ${preview(result.missing)}`);
      if (result.fromEnv.length)
        lines.push(`Seeded from a setting, so they return on restart unless removed there too (npm run settings): ${preview(result.fromEnv)}`);
      return interaction.editReply({ content: lines.join('\n').slice(0, MAX_REPLY) });
    }

    // add
    let raw = interaction.options.getString('values') ?? '';
    const file = interaction.options.getAttachment('file');
    if (file) {
      if (file.size > MAX_FILE_BYTES)
        return interaction.editReply({ content: `That file is too large (max ${MAX_FILE_BYTES / 1024} KB).` });
      const body = await fetch(file.url, { signal: AbortSignal.timeout(15_000) })
        .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
        .catch(() => null);
      if (body === null) return interaction.editReply({ content: "Couldn't read the uploaded file." });
      raw += `\n${body}`;
    }
    const values = splitFilterValues(raw).filter((v) => !v.startsWith('#'));
    if (values.length === 0) return interaction.editReply({ content: 'Give some values or upload a list file.' });
    const mode = (interaction.options.getString('mode') ?? undefined) as 'word' | 'substring' | undefined;
    const result = await addFilters(type, values, interaction.user.id, type === 'word' ? mode : undefined);
    const lines = [`Added ${result.added.length} to the ${TYPE_LABEL[type]}.`];
    if (result.added.length) lines.push(preview(result.added));
    if (result.existing.length) lines.push(`Already listed: ${result.existing.length}`);
    if (result.invalid.length) lines.push(`Not valid ${type === 'domain' ? 'domains' : 'entries'}: ${preview(result.invalid, 10)}`);
    if (result.refused.length)
      lines.push(
        `Refused: ${result.refused
          .slice(0, 10)
          .map((r) => `\`${r.value}\` (${r.reason})`)
          .join(', ')}${result.refused.length > 10 ? ` +${result.refused.length - 10} more` : ''}`
      );
    if (!getPrisma()) lines.push('No database is configured, so these last until the bot restarts.');
    else if (!result.persisted) lines.push('**Saving to the database failed**: these last until the bot restarts.');
    return interaction.editReply({ content: lines.join('\n').slice(0, MAX_REPLY) });
  }

  private async list(interaction: Command.ChatInputCommandInteraction, type: FilterType) {
    const entries = listFilters(type);
    if (entries.length === 0)
      return interaction.reply({ content: `The ${TYPE_LABEL[type]} is empty.`, flags: MessageFlags.Ephemeral });
    const lines = entries.map(
      (e) => `${e.value}${e.matchMode === 'substring' ? ' (substring)' : ''}${e.source === 'env' ? ' (setting)' : ''}`
    );
    const body = lines.join('\n');
    const header = `**${TYPE_LABEL[type]}** (${entries.length}):`;
    if (body.length + header.length < MAX_REPLY)
      return interaction.reply({ content: `${header}\n\`\`\`\n${body}\n\`\`\``, flags: MessageFlags.Ephemeral });
    // Long lists (imported YAGPDB lists) go out as a file.
    return interaction.reply({
      content: header,
      files: [new AttachmentBuilder(Buffer.from(body + '\n'), { name: `automod-${type}.txt` })],
      flags: MessageFlags.Ephemeral,
    });
  }

  private status(): string {
    const c = automodRulesConfig;
    const on = (b: boolean) => (b ? 'on' : 'off');
    const actions = (id: AutomodRuleId) => [...c.rules[id].actions].join('+') || 'none';
    const rule = (id: AutomodRuleId, extra = '') =>
      `• **${RULE_LABEL[id]}** (\`${id}\`): ${on(c.rules[id].enabled)}; ${actions(id)}${extra ? `; ${extra}` : ''}`;
    const triggers = (Object.keys(c.spamTriggers) as SpamTrigger[])
      .map((t) => `${SPAM_TRIGGER_LABEL[t]} ${on(c.spamTriggers[t])}`)
      .join(', ');
    const phishing = c.phishingListUrl
      ? `downloaded list: ${phishingListSize()} domains${phishingListLoadedAt() ? ` (updated <t:${Math.floor(phishingListLoadedAt() / 1000)}:R>)` : ' (not loaded yet)'}`
      : 'downloaded list: off';
    return [
      `**Automod text rules**: ${on(c.enabled && Boolean(config.modLogChannelId))}${config.modLogChannelId ? '' : ' (logs.modChannelId is not set)'}`,
      rule('spam', `timeout ${c.spamTimeoutMs / 60_000} min`),
      `  Triggers: ${triggers}`,
      `  Duplicates: ${c.duplicateThreshold} identical in ${c.duplicateWindowMs / 1000}s (same channel); ${phishing}`,
      `  Violations: ${c.spamKickThreshold > 0 ? `kick at ${c.spamKickThreshold} spam violations in ${c.spamKickWindowMs / 3_600_000}h` : 'kick off'}`,
      rule('words', `${filterCount('word')} entries`),
      rule('mentions', `${c.mentionThreshold}+ unique mentions; @everyone/@here without permission: ${EVERYONE_LABEL[c.mentionEveryone]}`),
      rule('zalgo', 'stacked combining marks'),
      rule('caps', `${c.capsPct}%+ capitals over ${c.capsMinLetters}+ letters`),
      rule('emoji', `${c.emojiThreshold}+ emoji`),
      `Lists: ${filterCount('domain')} denylisted domain(s), ${filterCount('invite-allow')} allowed invite code(s). Persistence: ${getPrisma() ? 'database' : 'memory only'}.`,
      c.ignoreChannelIds.length ? `Ignored channels: ${c.ignoreChannelIds.map((id) => `<#${id}>`).join(' ')}` : '',
    ]
      .filter(Boolean)
      .join('\n')
      .slice(0, 2000);
  }
}
