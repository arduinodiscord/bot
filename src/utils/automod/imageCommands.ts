import {
  AttachmentBuilder,
  MessageFlags,
  PermissionFlagsBits,
  type ChatInputCommandInteraction,
  type SlashCommandSubcommandBuilder,
  type SlashCommandSubcommandGroupBuilder,
} from 'discord.js';
import { container } from '@sapphire/framework';
import { config } from '../config';
import { getPrisma } from '../db';
import { factsOfRaw, isManagerFacts } from '../roles';
import { buildGuidePayload, GUIDE_TITLE } from './console';
import {
  LEARNED_ACTIVATION_HITS,
  blockKeyword,
  isSeedKeyword,
  listBlockedKeywords,
  listLearnedKeywords,
  normalizeKeyword,
  removeLearnedKeyword,
  unblockKeyword,
} from './keywords';

/**
 * The image-automod parts of /automod, kept out of src/commands/automod.ts
 * so the text-rule subcommands there and these change independently:
 * - `/automod guide`: post (or refresh) the pinned button guide in the mod log.
 * - `/automod keywords list|remove|block|unblock`: review the words learned
 *   from confirmed scam images.
 */

const MAX_REPLY = 1800;

export function keywordsGroup(group: SlashCommandSubcommandGroupBuilder): SlashCommandSubcommandGroupBuilder {
  const keyword = (sub: SlashCommandSubcommandBuilder, what: string) =>
    sub.addStringOption((o) => o.setName('keyword').setDescription(what).setRequired(true).setMaxLength(64));
  return group
    .setName('keywords')
    .setDescription('Scam words learned from images moderators confirmed')
    .addSubcommand((sub) => sub.setName('list').setDescription('Learned words, how often seen, and blocked words'))
    .addSubcommand((sub) =>
      keyword(sub.setName('remove').setDescription('Forget a learned word (it can be learned again)'), 'Word to forget')
    )
    .addSubcommand((sub) =>
      keyword(sub.setName('block').setDescription('Forget a word and never learn or match it again'), 'Word to block')
    )
    .addSubcommand((sub) =>
      keyword(sub.setName('unblock').setDescription('Take a word off the block list'), 'Word to unblock')
    );
}

export function guideSubcommand(sub: SlashCommandSubcommandBuilder): SlashCommandSubcommandBuilder {
  return sub.setName('guide').setDescription('Post or refresh the pinned guide to the alert buttons in the mod log');
}

/** Manage Server, or a manager role. */
function isManagerInteraction(interaction: ChatInputCommandInteraction): boolean {
  const member = interaction.member;
  const roles = !member ? [] : Array.isArray(member.roles) ? member.roles : [...member.roles.cache.keys()];
  return isManagerFacts(factsOfRaw(interaction.memberPermissions, roles));
}

/**
 * Handle `/automod guide` and `/automod keywords ...`. Returns null for any
 * other subcommand, so the caller handles it.
 */
export function runImageAutomodCommand(interaction: ChatInputCommandInteraction): Promise<unknown> | null {
  const group = interaction.options.getSubcommandGroup(false);
  const sub = interaction.options.getSubcommand(false);
  const isGuide = !group && sub === 'guide';
  if (group !== 'keywords' && !isGuide) return null;
  if (!isManagerInteraction(interaction))
    return interaction.reply({
      content: 'You need the Manage Server permission or a manager role to use this.',
      flags: MessageFlags.Ephemeral,
    });
  return isGuide ? postGuide(interaction) : keywords(interaction, sub ?? '');
}

async function keywords(interaction: ChatInputCommandInteraction, sub: string): Promise<unknown> {
  if (sub === 'list') return list(interaction);
  const raw = interaction.options.getString('keyword', true);
  const keyword = normalizeKeyword(raw);
  if (!keyword)
    return interaction.reply({ content: 'That is not a valid keyword (letters, digits and spaces).', flags: MessageFlags.Ephemeral });
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const memoryOnly = getPrisma() ? '' : ' No database is configured, so this lasts until the bot restarts.';
  if (sub === 'remove') {
    const had = await removeLearnedKeyword(keyword);
    return interaction.editReply({
      content: had
        ? `Forgot \`${keyword}\`. It can be learned again from a future Confirm scam; use block to stop that.${memoryOnly}`
        : `\`${keyword}\` is not a learned word.${isSeedKeyword(keyword) ? ' It is a seed word from the automod.scamKeywords setting; block it to stop it matching.' : ''}`,
    });
  }
  if (sub === 'block') {
    const saved = await blockKeyword(keyword, interaction.user.id);
    const seed = isSeedKeyword(keyword) ? ' It is also a seed word: it no longer matches.' : '';
    return interaction.editReply({
      content: `Blocked \`${keyword}\`: it is forgotten and will never be learned or matched again.${seed}${
        getPrisma() && !saved ? ' **Saving to the database failed**, so this lasts until the bot restarts.' : memoryOnly
      }`,
    });
  }
  if (sub === 'unblock') {
    const had = await unblockKeyword(keyword);
    return interaction.editReply({ content: had ? `Unblocked \`${keyword}\`.` : `\`${keyword}\` was not blocked.` });
  }
  return interaction.editReply({ content: 'Unknown subcommand.' });
}

function list(interaction: ChatInputCommandInteraction): Promise<unknown> {
  const learned = listLearnedKeywords();
  const blocked = listBlockedKeywords();
  const header =
    `**Learned scam words** (${learned.length}): a word counts once it was seen in ${LEARNED_ACTIVATION_HITS}+ confirmed scam images.` +
    (getPrisma() ? '' : ' No database: memory only.');
  const lines = learned.map((k) => `${k.active ? 'active  ' : 'inactive'}  ${String(k.hits).padStart(3)}  ${k.keyword}`);
  const body = [
    ...(lines.length ? ['status    hits  word', ...lines] : ['(none yet)']),
    '',
    `Blocked (${blocked.length}): ${blocked.join(', ') || 'none'}`,
  ].join('\n');
  if (body.length + header.length < MAX_REPLY)
    return interaction.reply({ content: `${header}\n\`\`\`\n${body}\n\`\`\``, flags: MessageFlags.Ephemeral });
  return interaction.reply({
    content: header,
    files: [new AttachmentBuilder(Buffer.from(body + '\n'), { name: 'automod-keywords.txt' })],
    flags: MessageFlags.Ephemeral,
  });
}

/** Post the button guide in the mod log and pin it, or refresh the pinned one. */
async function postGuide(interaction: ChatInputCommandInteraction): Promise<unknown> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const channel = config.modLogChannelId
    ? await interaction.client.channels.fetch(config.modLogChannelId).catch(() => null)
    : null;
  if (!channel || !channel.isTextBased() || channel.isDMBased() || !channel.isSendable())
    return interaction.editReply({ content: 'logs.modChannelId is not set to a text channel the bot can post in.' });

  const payload = buildGuidePayload();
  const pins = await channel.messages.fetchPins().catch(() => null);
  const existing = pins?.items
    .map((p) => p.message)
    .find((m) => m.author.id === interaction.client.user.id && m.embeds[0]?.title === GUIDE_TITLE);
  if (existing) {
    const ok = await existing.edit({ embeds: payload.embeds, allowedMentions: payload.allowedMentions }).then(
      () => true,
      () => false
    );
    return interaction.editReply({ content: ok ? `Refreshed the pinned guide: ${existing.url}` : "Couldn't edit the pinned guide." });
  }
  try {
    const sent = await channel.send(payload);
    const perms = channel.permissionsFor(interaction.client.user);
    const canPin = Boolean(perms?.has(PermissionFlagsBits.PinMessages) || perms?.has(PermissionFlagsBits.ManageMessages));
    const pinned = await sent.pin().then(
      () => true,
      (error) => {
        container.logger.warn('Automod: pinning the button guide failed:', error);
        return false;
      }
    );
    return interaction.editReply({
      content: pinned
        ? `Posted and pinned the guide: ${sent.url}`
        : `Posted the guide (${sent.url}) but couldn't pin it${canPin ? '' : ': the bot needs Pin Messages'}. Pin it by hand.`,
    });
  } catch (error) {
    container.logger.error('Automod: posting the button guide failed:', error);
    return interaction.editReply({ content: "Couldn't post the guide in the mod log. Check my Send Messages and Embed Links permissions there." });
  }
}
