import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelSelectMenuBuilder,
  ChannelType,
  EmbedBuilder,
  ModalBuilder,
  PermissionFlagsBits,
  RoleSelectMenuBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type APIEmbed,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import type { MemberFacts } from './roles';
import { SETTING_KEYS, getDef, isCliOnly, type SettingKey } from './settings/registry';
import { settingsStore } from './settings/store';
import { displayValue, isPrivilegeKey, rulesText, type SettingsSnapshot } from './settingsCommand';

/**
 * The /settings menu: browse settings by section and change them with the
 * control that fits the type (role and channel pickers, on/off buttons,
 * dropdowns, or a short form), so a manager never needs to know a key.
 *
 * Custom ids (all start with `setp|`):
 *   setp|home                      back to the section list
 *   setp|sec|<section>|<page>      a section's settings
 *   setp|key|<key>                 one setting
 *   setp|pick-sec                  (select) choose a section
 *   setp|pick-key|<section>        (select) choose a setting
 *   setp|val|<key>                 (select) new value from a dropdown/picker
 *   setp|bool|<key>|on|off         (button) switch
 *   setp|reset|<key>               (button) back to the default
 *   setp|edit|<key>                (button) open the form
 *   setp|modal|<key>               (modal) the form, input id "value"
 */
export const PANEL_PREFIX = 'setp|';
const COLOR = 0xdc5b05;
const PAGE_SIZE = 25;

// --- Sections ------------------------------------------------------------------------

export interface Section {
  id: string;
  label: string;
  description: string;
  /** Key prefixes in this section; the longest matching prefix across sections wins. */
  prefixes: string[];
}

export const SECTIONS: readonly Section[] = [
  { id: 'roles', label: 'Roles', description: 'Who counts as Trusted, helper, moderator, manager', prefixes: ['roles.'] },
  { id: 'channels', label: 'Server and log channels', description: 'Server, bot-commands channel, log channels', prefixes: ['core.', 'logs.'] },
  { id: 'help', label: 'Help channels and suggestions', description: 'Help posts, stale-post sweep, tag suggestions', prefixes: ['help.', 'suggest.'] },
  { id: 'server', label: 'Server tools', description: 'Sticky guide, role buttons, announcement publishing', prefixes: ['sticky.', 'roleSelect.', 'crosspost.'] },
  { id: 'moderation', label: 'Moderation commands', description: 'Warning escalation, ban appeal text', prefixes: ['moderation.'] },
  { id: 'modmail', label: 'Modmail', description: 'Ticket channels, limits, retention', prefixes: ['modmail.'] },
  { id: 'raid', label: 'Join raids', description: 'Join-wave alerts and the new-account gate', prefixes: ['raid.'] },
  {
    id: 'image',
    label: 'Automod: image spam',
    description: 'Image checks, scoring, learning mode, OCR',
    prefixes: ['automod.'],
  },
  { id: 'text', label: 'Automod: flooding and cross-posting', description: 'Short-message floods, same question in many channels', prefixes: ['automod.flood.', 'automod.crosspost.'] },
  { id: 'rules', label: 'Automod: text rules', description: 'Banned words, mentions, caps, emoji, zalgo', prefixes: ['automod.rules.'] },
  { id: 'spam', label: 'Automod: spam rule', description: 'Phishing links, invites, duplicates, timeouts and kicks', prefixes: ['automod.rules.spam.'] },
];

/** The section a key belongs to (longest prefix wins). */
export function sectionOf(key: string): Section | undefined {
  let best: Section | undefined;
  let bestLength = -1;
  for (const section of SECTIONS)
    for (const prefix of section.prefixes)
      if (key.startsWith(prefix) && prefix.length > bestLength) {
        best = section;
        bestLength = prefix.length;
      }
  return best;
}

export const keysOf = (sectionId: string): SettingKey[] =>
  SETTING_KEYS.filter((k) => sectionOf(k)?.id === sectionId);

// --- Names ----------------------------------------------------------------------------

const WORDS: Record<string, string> = {
  ms: '(ms)',
  pct: '(%)',
  ocr: 'OCR',
  dm: 'DM',
  url: 'URL',
  id: '',
  ids: '',
};

/** "moderatorRoleIds" -> "Moderator roles", "timeoutMs" -> "Timeout (ms)". */
function humanize(segment: string): string {
  const words = segment
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(' ')
    .map((w) => w.toLowerCase());
  const out: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const next = words[i + 1];
    // roleIds / channelIds read as plurals, roleId / channelId as singulars.
    if ((w === 'role' || w === 'channel' || w === 'message') && next === 'ids') {
      out.push(`${w}s`);
      i++;
      continue;
    }
    out.push(w in WORDS ? WORDS[w] : w);
  }
  const text = out.filter(Boolean).join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Plain name of a setting inside its section, e.g. "Triggers: invites". */
export function settingLabel(key: string): string {
  const section = sectionOf(key);
  const prefix = section?.prefixes.filter((p) => key.startsWith(p)).sort((a, b) => b.length - a.length)[0] ?? '';
  const parts = key.slice(prefix.length).split('.');
  return parts.map(humanize).join(': ').slice(0, 100);
}

// --- Views ------------------------------------------------------------------------------

type Row = ActionRowBuilder<MessageActionRowComponentBuilder>;
export interface PanelView {
  content?: string;
  embeds: APIEmbed[];
  components: Row[];
}

const row = (...components: MessageActionRowComponentBuilder[]): Row =>
  new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(...components);

const button = (id: string, label: string, style = ButtonStyle.Secondary, disabled = false) =>
  new ButtonBuilder().setCustomId(`${PANEL_PREFIX}${id}`).setLabel(label).setStyle(style).setDisabled(disabled);

const plain = (text: string, max = 100) => {
  const flat = text.replace(/<[#@&!]*(\d+)>/g, '$1').replace(/[*_`]/g, '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** The section list. */
export function homeView(): PanelView {
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle('Bot settings')
    .setDescription(
      'Pick a section, then a setting. Changes apply right away (a few need a restart; the setting says so) and are posted to the action log.'
    );
  const select = new StringSelectMenuBuilder()
    .setCustomId(`${PANEL_PREFIX}pick-sec`)
    .setPlaceholder('Choose a section')
    .addOptions(
      SECTIONS.map((s) => ({ label: s.label, value: s.id, description: s.description.slice(0, 100) }))
    );
  return { embeds: [embed.toJSON()], components: [row(select)] };
}

/** One section: its settings with current values, and a dropdown to open one. */
export function sectionView(sectionId: string, page: number, s: SettingsSnapshot = settingsStore): PanelView {
  const section = SECTIONS.find((x) => x.id === sectionId);
  if (!section) return homeView();
  const keys = keysOf(sectionId);
  const pages = Math.max(1, Math.ceil(keys.length / PAGE_SIZE));
  const index = Math.min(Math.max(page, 0), pages - 1);
  const shown = keys.slice(index * PAGE_SIZE, (index + 1) * PAGE_SIZE);

  const lines = shown.map((k) => {
    const name = s.isOverridden(k) ? `**${settingLabel(k)}**` : settingLabel(k);
    return `${name}: ${displayValue(k, s.get(k), 90)}`;
  });
  let description = lines.join('\n');
  if (description.length > 4000) description = `${description.slice(0, 3990)}…`;
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(`Settings: ${section.label}${pages > 1 ? ` (${index + 1}/${pages})` : ''}`)
    .setDescription(description || 'No settings here.')
    .setFooter({ text: 'Bold = changed from the default. Pick a setting below to change it.' });

  const select = new StringSelectMenuBuilder()
    .setCustomId(`${PANEL_PREFIX}pick-key|${sectionId}`)
    .setPlaceholder('Choose a setting to change')
    .addOptions(
      shown.map((k) => ({
        label: settingLabel(k) || k,
        value: k,
        description: plain(`Now: ${displayValue(k, s.get(k), 120)}`),
      }))
    );
  const nav = [button('home', 'All sections')];
  if (pages > 1)
    nav.push(
      button(`sec|${sectionId}|${index - 1}`, 'Previous', ButtonStyle.Secondary, index === 0),
      button(`sec|${sectionId}|${index + 1}`, 'Next', ButtonStyle.Secondary, index === pages - 1)
    );
  return { embeds: [embed.toJSON()], components: shown.length ? [row(select), row(...nav)] : [row(...nav)] };
}

const isRoleKey = (key: string) => /roleIds?$/i.test(key);
const isChannelKey = (key: string) => /channelIds?$/i.test(key);

/** Whether this member may change this setting from Discord (and why not). */
export function lockReason(key: SettingKey, facts: MemberFacts): string | null {
  if (isCliOnly(key)) return 'This setting can only be changed with the settings CLI on the server.';
  if (isPrivilegeKey(key) && !facts.permissions?.has(PermissionFlagsBits.ManageGuild) && !facts.isOwner)
    return 'Only members with Manage Server can change this setting.';
  return null;
}

/** One setting: details and the control for its type. */
export function settingView(key: SettingKey, facts: MemberFacts, status?: string, s: SettingsSnapshot = settingsStore): PanelView {
  const def = getDef(key);
  const section = sectionOf(key);
  const value = s.get(key);
  const embed = new EmbedBuilder()
    .setColor(COLOR)
    .setTitle(settingLabel(key) || key)
    .setDescription(def.description.slice(0, 4000))
    .addFields(
      { name: 'Now', value: displayValue(key, value, 1000), inline: true },
      { name: 'Default', value: displayValue(key, def.default, 1000), inline: true },
      { name: 'Allowed', value: rulesText(key).slice(0, 1024) }
    )
    .setFooter({ text: `Key: ${key}${def.restart ? ' • needs a restart' : ''}` });

  const back = [button(`sec|${section?.id ?? 'roles'}|0`, 'Back'), button('home', 'All sections')];
  const locked = lockReason(key, facts);
  if (locked) return { content: status, embeds: [embed.addFields({ name: 'Locked', value: locked }).toJSON()], components: [row(...back)] };

  const controls: Row[] = [];
  const list = Array.isArray(value) ? (value as string[]) : [];
  switch (def.type) {
    case 'bool':
      controls.push(
        row(
          button(`bool|${key}|on`, 'Turn on', ButtonStyle.Success, value === true),
          button(`bool|${key}|off`, 'Turn off', ButtonStyle.Danger, value === false)
        )
      );
      break;
    case 'enum':
      controls.push(
        row(
          new StringSelectMenuBuilder()
            .setCustomId(`${PANEL_PREFIX}val|${key}`)
            .setPlaceholder('Choose a value')
            .addOptions((def.values ?? []).map((v) => ({ label: v, value: v, default: v === value })))
        )
      );
      break;
    case 'enumList':
      controls.push(
        row(
          new StringSelectMenuBuilder()
            .setCustomId(`${PANEL_PREFIX}val|${key}`)
            .setPlaceholder('Choose any (none = empty)')
            .setMinValues(0)
            .setMaxValues((def.values ?? []).length)
            .addOptions((def.values ?? []).map((v) => ({ label: v, value: v, default: list.includes(v) })))
        )
      );
      break;
    case 'snowflake':
    case 'snowflakeList': {
      const many = def.type === 'snowflakeList';
      const current = many ? list : value ? [String(value)] : [];
      // A picker holds at most 25; a longer list is edited as text so no entry is lost.
      if (current.length > 25) {
        controls.push(row(button(`edit|${key}`, 'Edit', ButtonStyle.Primary)));
        break;
      }
      if (isRoleKey(key)) {
        controls.push(
          row(
            new RoleSelectMenuBuilder()
              .setCustomId(`${PANEL_PREFIX}val|${key}`)
              .setPlaceholder(many ? 'Choose roles (remove all to clear)' : 'Choose a role (remove to clear)')
              .setMinValues(0)
              .setMaxValues(many ? 25 : 1)
              .setDefaultRoles(current.slice(0, 25))
          )
        );
        break;
      }
      if (isChannelKey(key)) {
        controls.push(
          row(
            new ChannelSelectMenuBuilder()
              .setCustomId(`${PANEL_PREFIX}val|${key}`)
              .setPlaceholder(many ? 'Choose channels (remove all to clear)' : 'Choose a channel (remove to clear)')
              .setChannelTypes(
                ChannelType.GuildText,
                ChannelType.GuildForum,
                ChannelType.GuildAnnouncement,
                ChannelType.GuildVoice,
                ChannelType.GuildStageVoice,
                ChannelType.PublicThread
              )
              .setMinValues(0)
              .setMaxValues(many ? 25 : 1)
              .setDefaultChannels(current.slice(0, 25))
          )
        );
        break;
      }
      controls.push(row(button(`edit|${key}`, 'Edit', ButtonStyle.Primary)));
      break;
    }
    default:
      controls.push(row(button(`edit|${key}`, 'Edit', ButtonStyle.Primary)));
  }
  const nav = [...back];
  if (s.isOverridden(key)) nav.unshift(button(`reset|${key}`, 'Reset to default', ButtonStyle.Danger));
  return { content: status, embeds: [embed.toJSON()], components: [...controls, row(...nav)] };
}

/** The form for text, number and duration settings, prefilled with the current value. */
export function editModal(key: SettingKey, s: SettingsSnapshot = settingsStore): ModalBuilder {
  const def = getDef(key);
  const value = s.get(key);
  const current = Array.isArray(value) ? value.join(', ') : value === undefined || value === null ? '' : String(value);
  const long = def.type === 'stringList' || current.length > 80;
  const input = new TextInputBuilder()
    .setCustomId('value')
    .setLabel((settingLabel(key) || 'Value').slice(0, 45))
    .setStyle(long ? TextInputStyle.Paragraph : TextInputStyle.Short)
    .setRequired(false)
    .setPlaceholder(rulesText(key).slice(0, 100));
  if (current) input.setValue(current.slice(0, 4000));
  return new ModalBuilder()
    .setCustomId(`${PANEL_PREFIX}modal|${key}`)
    .setTitle('Change setting')
    .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input));
}

/** Split a panel custom id into its parts (without the prefix). */
export const panelParts = (customId: string): string[] =>
  customId.startsWith(PANEL_PREFIX) ? customId.slice(PANEL_PREFIX.length).split('|') : [];
