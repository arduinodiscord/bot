import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import { InteractionContextType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { getPrisma } from '../utils/db';
import { respond } from '../utils/moderation/actions';
import { logModerationAction } from '../utils/automod/console';
import { buildHistoryEmbed, shortId } from '../utils/moderation/embeds';
import { WARNING_ID_PATTERN, fetchNotes, findNotes, removeNote } from '../utils/moderation/store';
import { requireLevel } from '../utils/interactionRoles';

/** Longest note we keep. */
export const NOTE_MAX = 1000;

/**
 * /modnote: quiet context about a member for the next moderator on shift
 * ("Explained the cross-posting rule on Nov 12, took it well"). Not a
 * warning: the member is never told, it doesn't count toward automatic
 * timeouts, and it isn't posted to the action log. Notes show in /warnings
 * and /modnote list. Moderators only.
 */
export class ModNoteCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'modnote',
      description: 'Private notes about a member for other moderators. The member is not told.',
    });
  }

  public override registerApplicationCommands(registry: ApplicationCommandRegistry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
        .setContexts(InteractionContextType.Guild)
        .addSubcommand((sub) =>
          sub
            .setName('add')
            .setDescription('Add a note. Not a warning: the member is not told.')
            .addUserOption((o) => o.setName('user').setDescription('Who the note is about').setRequired(true))
            .addStringOption((o) =>
              o
                .setName('note')
                .setDescription('What happened, e.g. "Explained the cross-posting rule, took it well"')
                .setMaxLength(NOTE_MAX)
                .setRequired(true)
            )
        )
        .addSubcommand((sub) =>
          sub
            .setName('list')
            .setDescription("Show a member's notes")
            .addUserOption((o) => o.setName('user').setDescription('Who to look up').setRequired(true))
        )
        .addSubcommand((sub) =>
          sub
            .setName('remove')
            .setDescription('Remove a note (its text is erased)')
            .addStringOption((o) =>
              o.setName('id').setDescription('The note id shown in /modnote list').setRequired(true)
            )
        )
    );
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    const refusal = requireLevel(interaction, 'moderator');
    if (refusal) return respond(interaction, refusal);
    const prisma = getPrisma();
    if (!prisma) return respond(interaction, 'Notes need a database, and none is configured.');

    const sub = interaction.options.getSubcommand(true);
    try {
      if (sub === 'add') {
        const user = interaction.options.getUser('user', true);
        if (user.bot) return respond(interaction, "Notes are for members, not bots.");
        const text = interaction.options.getString('note', true).trim().slice(0, NOTE_MAX);
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const id = await logModerationAction(interaction.user.id, user.id, 'note', text);
        if (!id) return respond(interaction, "Couldn't save the note. Try again in a moment.");
        return respond(
          interaction,
          `Note \`${shortId(id)}\` added for <@${user.id}>. They are not told. It shows in /warnings and /modnote list.`
        );
      }

      if (sub === 'list') {
        const user = interaction.options.getUser('user', true);
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
        const rows = await fetchNotes(prisma, user.id);
        const embed = buildHistoryEmbed({ id: user.id, tag: user.tag }, rows, rows.length, 0);
        embed.title = `Notes: ${user.tag}`.slice(0, 256);
        // The warnings/cases fields don't apply to a notes-only view.
        embed.fields = (embed.fields ?? []).filter((f) => f.name === 'User');
        if (rows.length === 0) embed.description = 'No notes.';
        return interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } });
      }

      // remove
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      const prefix = interaction.options.getString('id', true).trim();
      if (!WARNING_ID_PATTERN.test(prefix))
        return respond(interaction, 'That isn\'t a note id. Copy it from /modnote list (e.g. `1a2b3c4d`).');
      const found = await findNotes(prisma, prefix);
      if (found.length === 0) return respond(interaction, `No note with id \`${prefix}\`.`);
      if (found.length > 1) return respond(interaction, `More than one note starts with \`${prefix}\`. Use more characters.`);
      const [note] = found;
      if (note.revokedAt) return respond(interaction, `Note \`${shortId(note.id)}\` was already removed.`);
      const removed = await removeNote(prisma, note.id, interaction.user.id);
      return respond(
        interaction,
        removed
          ? `Removed note \`${shortId(note.id)}\` about <@${note.targetId}>.`
          : `Note \`${shortId(note.id)}\` was already removed.`
      );
    } catch (error) {
      this.container.logger.error(`/modnote ${sub} failed:`, error);
      return respond(interaction, 'Something went wrong. Try again in a moment.');
    }
  }
}
