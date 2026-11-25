import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import { EmbedBuilder, InteractionContextType } from 'discord.js';
import { version } from './../../package.json';
import universalEmbed from '../utils/embed';

export class AboutCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'about',
      description: 'Show information about this bot.',
    });
  }
  public override registerApplicationCommands(
    registry: ApplicationCommandRegistry
  ) {
    registry.registerChatInputCommand((builder) => {
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setContexts(InteractionContextType.Guild);
    });
  }

  public override chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    return interaction.reply({
      embeds: [
        new EmbedBuilder(universalEmbed).setTitle('About Arduino Bot').addFields([
          { name: 'Bot Version', value: version, inline: true },
          { name: 'Node Version', value: process.version, inline: true },
          {
            name: 'Contributing',
            value: '[GitHub](https://github.com/arduinodiscord/bot)',
            inline: true
          },
          {
            name: 'Privacy',
            value:
              '[Privacy Policy](https://github.com/arduinodiscord/bot/blob/main/PRIVACY.md)',
            inline: true
          },
        ]),
      ],
    });
  }
}
