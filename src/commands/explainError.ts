import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import {
  ApplicationCommandType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
} from 'discord.js';
import { helpAssistConfig } from '../utils/config';
import { isHomeGuild, HOME_GUILD_ONLY_MESSAGE } from '../utils/homeGuild';
import { isHelperInteraction } from '../utils/interactionRoles';
import { messageText } from '../utils/automod/signature';
import { decodeErrors } from '../utils/helpAssist/errorDecoder';
import { decoderEmbed, tagRow } from '../utils/helpAssist/assist';

/** Embeds per explanation; a long log can match many entries. */
const MAX_EMBEDS = 3;

/**
 * Right-click a message > Apps > Explain error: explains the recognised
 * errors in it (avrdude, Guru Meditation, missing library, ...). Members get
 * the explanation privately; helpers and up post it as a reply to the message
 * so the asker sees it too.
 */
export class ExplainErrorCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, { ...options, name: 'Explain error' });
  }

  public override registerApplicationCommands(registry: ApplicationCommandRegistry) {
    registry.registerContextMenuCommand((builder) =>
      builder
        .setName('Explain error')
        .setType(ApplicationCommandType.Message)
        .setContexts(InteractionContextType.Guild)
    );
  }

  public override async contextMenuRun(interaction: Command.ContextMenuCommandInteraction) {
    if (!interaction.isMessageContextMenuCommand()) return;
    if (!isHomeGuild(interaction.guildId))
      return interaction.reply({ content: HOME_GUILD_ONLY_MESSAGE, flags: MessageFlags.Ephemeral });
    if (!helpAssistConfig.decoderContextMenuEnabled)
      return interaction.reply({ content: 'Explain error is switched off.', flags: MessageFlags.Ephemeral });

    const target = interaction.targetMessage;
    const decoded = decodeErrors(messageText(target)).slice(0, MAX_EMBEDS);
    if (decoded.length === 0)
      return interaction.reply({
        content: "I don't recognise an error in that message. Paste the full error text from the IDE (or serial monitor) in a code block.",
        flags: MessageFlags.Ephemeral,
      });

    const payload = { embeds: decoded.map((d) => decoderEmbed(d, false)), components: tagRow(decoded) };

    const sendFlag = interaction.channel?.isThread()
      ? PermissionFlagsBits.SendMessagesInThreads
      : PermissionFlagsBits.SendMessages;
    const publicReply = isHelperInteraction(interaction) && interaction.memberPermissions?.has(sendFlag);
    if (!publicReply) return interaction.reply({ ...payload, flags: MessageFlags.Ephemeral });

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const sent = await target.reply({ ...payload, allowedMentions: { repliedUser: false } }).catch(() => null);
    if (!sent) return interaction.editReply({ ...payload, content: "I couldn't post here, so here it is privately." });
    return interaction.editReply({ content: 'Posted the explanation.' });
  }
}
