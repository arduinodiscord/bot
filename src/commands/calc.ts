import { ApplicationCommandRegistry, Command } from '@sapphire/framework';
import {
  InteractionContextType,
  MessageFlags,
  type AutocompleteInteraction,
  type SlashCommandStringOption,
  type SlashCommandSubcommandBuilder,
} from 'discord.js';
import universalEmbed from '../utils/embed';
import { Cooldown } from '../utils/cooldown';
import { isHelperInteraction } from '../utils/interactionRoles';
import { adcReply } from '../utils/calc/adc';
import { timerReply } from '../utils/calc/avrTimer';
import { baudReply } from '../utils/calc/baud';
import { batteryReply } from '../utils/calc/battery';
import { capcodeReply } from '../utils/calc/capcode';
import { dividerReply } from '../utils/calc/divider';
import { calcEmbed } from '../utils/calc/embed';
import { MAX_EXPRESSION_LENGTH, expressionReply } from '../utils/calc/expression';
import { CalcError, type CalcReply } from '../utils/calc/format';
import { LED_VF, ledReply } from '../utils/calc/led';
import { ohmReply } from '../utils/calc/ohm';
import { overflowReply } from '../utils/calc/overflow';
import { regulatorReply, transistorReply } from '../utils/calc/power';
import { rcReply } from '../utils/calc/rc';
import { BAND_COLORS, decodeReply, encodeReply } from '../utils/calc/resistor';
import { CONVERT_UNITS, awgReply, convertReply } from '../utils/calc/units';

/** Light per-user limit on public replies; helpers and staff are exempt. */
const publicCooldown = new Cooldown(5_000);

const choices = (values: readonly string[]) => values.map((v) => ({ name: v, value: v }));

const str = (sub: SlashCommandSubcommandBuilder, name: string, description: string, required = false) =>
  sub.addStringOption((o: SlashCommandStringOption) =>
    o.setName(name).setDescription(description).setRequired(required).setMaxLength(40)
  );

const withPrivate = (sub: SlashCommandSubcommandBuilder) =>
  sub.addBooleanOption((o) => o.setName('private').setDescription('Only you see it'));

const LED_COLOR_CHOICES = Object.keys(LED_VF).map((c) => ({
  name: `${c} (${LED_VF[c as keyof typeof LED_VF].toFixed(1)} V)`,
  value: c,
}));

/**
 * /calc: electronics and Arduino calculators. Every number goes through the
 * pure, unit-tested functions in src/utils/calc/; this file only maps options.
 */
export class CalcCommand extends Command {
  public constructor(context: Command.Context, options: Command.Options) {
    super(context, {
      ...options,
      name: 'calc',
      description: 'Electronics and Arduino calculators. Numbers take SI suffixes: 4.7k, 100n.',
    });
  }

  public override registerApplicationCommands(registry: ApplicationCommandRegistry) {
    registry.registerChatInputCommand((builder) =>
      builder
        .setName(this.name)
        .setDescription(this.description)
        .setContexts(InteractionContextType.Guild)
        .addSubcommand((sub) =>
          withPrivate(
            sub
              .setName('expression')
              .setDescription('Evaluate math, e.g. 4.7k*2 or 0x1F & 0b1010')
              .addStringOption((o) =>
                o
                  .setName('expr')
                  .setDescription('e.g. 5/(1k+2.2k) or 1<<5 | 0x0F')
                  .setRequired(true)
                  .setMaxLength(MAX_EXPRESSION_LENGTH)
              )
          )
        )
        .addSubcommand((sub) => {
          sub.setName('ohm').setDescription("Ohm's law and power: give any two of V, I, R, P");
          str(sub, 'v', 'Voltage, e.g. 5 or 3.3V');
          str(sub, 'i', 'Current in A, e.g. 20m or 0.02');
          str(sub, 'r', 'Resistance, e.g. 220 or 4.7k');
          str(sub, 'p', 'Power in W, e.g. 250m');
          return withPrivate(sub);
        })
        .addSubcommandGroup((group) =>
          group
            .setName('resistor')
            .setDescription('Resistor color code')
            .addSubcommand((sub) => {
              sub.setName('decode').setDescription('Color bands to value (3 to 6 bands)');
              for (let n = 1; n <= 6; n++)
                sub.addStringOption((o) =>
                  o
                    .setName(`band${n}`)
                    .setDescription(`Band ${n}${n === 1 ? ' (end away from gold/silver)' : ''}`)
                    .setRequired(n <= 3)
                    .setAutocomplete(true)
                );
              return withPrivate(sub);
            })
            .addSubcommand((sub) => {
              sub.setName('encode').setDescription('Value to color bands, plus nearest standard values');
              str(sub, 'value', 'Resistance, e.g. 4.7k, 220, 4k7 or 1M', true);
              return withPrivate(sub);
            })
        )
        .addSubcommand((sub) => {
          sub.setName('led').setDescription('Series resistor for an LED');
          str(sub, 'supply', 'Supply voltage, e.g. 5 or 3.3', true);
          sub.addStringOption((o) =>
            o.setName('color').setDescription('LED color (sets a typical forward voltage)').addChoices(...LED_COLOR_CHOICES)
          );
          str(sub, 'vf', 'Forward voltage from the datasheet (overrides color)');
          str(sub, 'current', 'Current in mA (default 20; 5 to 10 is enough for an indicator)');
          return withPrivate(sub);
        })
        .addSubcommand((sub) => {
          sub.setName('divider').setDescription('Voltage divider: Vout from R1/R2, or R1/R2 for a target Vout');
          str(sub, 'vin', 'Input voltage, e.g. 5', true);
          str(sub, 'vout', 'Target output voltage, e.g. 3.3');
          str(sub, 'r1', 'Top resistor (Vin to Vout)');
          str(sub, 'r2', 'Bottom resistor (Vout to ground)');
          sub.addStringOption((o) =>
            o.setName('series').setDescription('Standard values to pick from (default E24)').addChoices(...choices(['E12', 'E24', 'E96']))
          );
          return withPrivate(sub);
        })
        .addSubcommand((sub) => {
          sub.setName('rc').setDescription('RC time constant, charge time and cutoff frequency');
          str(sub, 'r', 'Resistance, e.g. 10k');
          str(sub, 'c', 'Capacitance, e.g. 100n or 10u');
          str(sub, 'fc', 'Cutoff frequency, to solve for R or C (e.g. 1k)');
          str(sub, 'percent', 'Charge time to this percent, e.g. 90');
          return withPrivate(sub);
        })
        .addSubcommand((sub) => {
          sub.setName('capcode').setDescription('Capacitor code to value (104) or value to code (100n, 4n7)');
          str(sub, 'value', 'Code like 104 or 229, or a value like 100n, 0.1u, 4n7', true);
          return withPrivate(sub);
        })
        .addSubcommand((sub) => {
          sub.setName('battery').setDescription('Battery life from capacity and average or duty-cycled current');
          str(sub, 'capacity', 'Capacity in mAh, e.g. 2000', true);
          str(sub, 'current', 'Average current in mA, e.g. 15 (or 150u)');
          str(sub, 'active', 'Active current in mA (with sleep and duty)');
          str(sub, 'sleep', 'Sleep current in mA, e.g. 50u for 50 µA');
          str(sub, 'duty', 'Percent of the time active, e.g. 1');
          str(sub, 'derating', 'Usable fraction of capacity (default 0.8)');
          return withPrivate(sub);
        })
        .addSubcommandGroup((group) =>
          group
            .setName('arduino')
            .setDescription('Arduino and AVR helpers')
            .addSubcommand((sub) => {
              sub.setName('adc').setDescription('ADC reading to voltage, or voltage to reading');
              str(sub, 'raw', 'Reading from analogRead(), e.g. 512');
              str(sub, 'volts', 'Voltage to convert to a reading');
              sub.addStringOption((o) =>
                o
                  .setName('board')
                  .setDescription('Board family (default AVR: Uno, Nano, Mega)')
                  .addChoices({ name: 'AVR (Uno, Nano, Mega)', value: 'avr' }, { name: 'ESP32', value: 'esp32' }, { name: 'Other', value: 'other' })
              );
              str(sub, 'vref', 'Reference: 5, 3.3 or 1.1 (default 5, ESP32 3.3)');
              sub.addIntegerOption((o) =>
                o
                  .setName('bits')
                  .setDescription('Resolution (default 10, ESP32 12)')
                  .addChoices(...[8, 10, 12, 14, 16].map((b) => ({ name: `${b}-bit`, value: b })))
              );
              str(sub, 'r1', 'Divider top resistor, for a scaled input');
              str(sub, 'r2', 'Divider bottom resistor (pin to ground)');
              return withPrivate(sub);
            })
            .addSubcommand((sub) => {
              sub.setName('timer').setDescription('ATmega328P timer prescaler and TOP for a frequency');
              str(sub, 'freq', 'Target frequency, e.g. 1k, 25k or 50', true);
              sub.addIntegerOption((o) =>
                o
                  .setName('timer')
                  .setDescription('Timer (default 1)')
                  .addChoices(
                    { name: 'Timer0 (8-bit, runs millis)', value: 0 },
                    { name: 'Timer1 (16-bit)', value: 1 },
                    { name: 'Timer2 (8-bit)', value: 2 }
                  )
              );
              sub.addStringOption((o) =>
                o
                  .setName('mode')
                  .setDescription('Default fast PWM')
                  .addChoices(
                    { name: 'Fast PWM', value: 'fast-pwm' },
                    { name: 'CTC interrupt rate', value: 'ctc' },
                    { name: 'CTC square wave (pin toggle)', value: 'ctc-toggle' }
                  )
              );
              str(sub, 'duty', 'Duty cycle in percent, fast PWM only');
              str(sub, 'fcpu', 'Clock, default 16M');
              return withPrivate(sub);
            })
            .addSubcommand((sub) => {
              sub.setName('baud').setDescription('AVR UART baud rate error (UBRR, U2X)');
              str(sub, 'baud', 'Baud rate, e.g. 115200', true);
              str(sub, 'fcpu', 'Clock, default 16M');
              return withPrivate(sub);
            })
            .addSubcommand((sub) => {
              sub.setName('rollover').setDescription('When millis() and micros() roll over');
              str(sub, 'fcpu', 'Clock, default 16M');
              return withPrivate(sub);
            })
        )
        .addSubcommand((sub) => {
          sub.setName('convert').setDescription('mm, inch, mil, °C, °F, dBm, mW, W');
          str(sub, 'value', 'Number to convert, e.g. 25.4', true);
          sub.addStringOption((o) =>
            o
              .setName('unit')
              .setDescription('Unit of the value')
              .setRequired(true)
              .addChoices(...CONVERT_UNITS.map((u) => ({ name: u === 'C' || u === 'F' ? `°${u}` : u, value: u })))
          );
          return withPrivate(sub);
        })
        .addSubcommand((sub) => {
          sub.setName('awg').setDescription('Wire gauge to diameter and area, or back');
          str(sub, 'gauge', 'AWG, e.g. 22 or 4/0');
          str(sub, 'mm', 'Diameter in mm');
          str(sub, 'mm2', 'Cross-section in mm²');
          return withPrivate(sub);
        })
        .addSubcommand((sub) => {
          sub.setName('transistor').setDescription('NPN switch base resistor');
          str(sub, 'load', 'Load (collector) current in mA, e.g. 100', true);
          str(sub, 'vdrive', 'Drive voltage, default 5');
          str(sub, 'vbe', 'Base-emitter voltage, default 0.7');
          str(sub, 'gain', 'Forced gain Ic/Ib, default 10 (hard saturation)');
          str(sub, 'hfe', 'Datasheet minimum hFE, to check the gain');
          return withPrivate(sub);
        })
        .addSubcommand((sub) => {
          sub.setName('regulator').setDescription('Linear regulator heat and whether it needs a heatsink');
          str(sub, 'vin', 'Input voltage, e.g. 12', true);
          str(sub, 'vout', 'Output voltage, e.g. 5', true);
          str(sub, 'load', 'Load current in mA, e.g. 500', true);
          str(sub, 'theta', 'θJA in °C/W, default 50 (TO-220, no heatsink)');
          str(sub, 'ambient', 'Ambient temperature in °C, default 25');
          return withPrivate(sub);
        })
    );
  }

  private compute(interaction: Command.ChatInputCommandInteraction): CalcReply {
    const o = interaction.options;
    const s = (name: string) => o.getString(name);
    const group = o.getSubcommandGroup(false);
    const sub = o.getSubcommand(true);

    if (group === 'resistor') {
      if (sub === 'decode') {
        const bands: string[] = [];
        for (let n = 1; n <= 6; n++) {
          const b = s(`band${n}`);
          if (b) bands.push(b);
          else if (n < 6 && s(`band${n + 1}`)) throw new CalcError(`Band ${n} is missing. Fill the bands in order.`);
        }
        return decodeReply(bands);
      }
      return encodeReply(o.getString('value', true));
    }

    if (group === 'arduino') {
      switch (sub) {
        case 'adc':
          return adcReply({ raw: s('raw'), volts: s('volts'), vref: s('vref'), bits: o.getInteger('bits'), board: s('board'), r1: s('r1'), r2: s('r2') });
        case 'timer':
          return timerReply({ freq: o.getString('freq', true), timer: o.getInteger('timer'), mode: s('mode'), duty: s('duty'), fcpu: s('fcpu') });
        case 'baud':
          return baudReply({ baud: o.getString('baud', true), fcpu: s('fcpu') });
        default:
          return overflowReply({ fcpu: s('fcpu') });
      }
    }

    switch (sub) {
      case 'expression':
        return expressionReply(o.getString('expr', true));
      case 'ohm':
        return ohmReply({ v: s('v'), i: s('i'), r: s('r'), p: s('p') });
      case 'led':
        return ledReply({ supply: o.getString('supply', true), color: s('color'), vf: s('vf'), current: s('current') });
      case 'divider':
        return dividerReply({ vin: o.getString('vin', true), vout: s('vout'), r1: s('r1'), r2: s('r2'), series: s('series') });
      case 'rc':
        return rcReply({ r: s('r'), c: s('c'), fc: s('fc'), percent: s('percent') });
      case 'capcode':
        return capcodeReply(o.getString('value', true));
      case 'battery':
        return batteryReply({ capacity: o.getString('capacity', true), current: s('current'), active: s('active'), sleep: s('sleep'), duty: s('duty'), derating: s('derating') });
      case 'convert':
        return convertReply({ value: o.getString('value', true), unit: o.getString('unit', true) });
      case 'awg':
        return awgReply({ gauge: s('gauge'), mm: s('mm'), mm2: s('mm2') });
      case 'transistor':
        return transistorReply({ load: o.getString('load', true), vdrive: s('vdrive'), vbe: s('vbe'), gain: s('gain'), hfe: s('hfe') });
      case 'regulator':
        return regulatorReply({ vin: o.getString('vin', true), vout: o.getString('vout', true), load: o.getString('load', true), theta: s('theta'), ambient: s('ambient') });
      default:
        throw new CalcError('Unknown calculator.');
    }
  }

  public override async autocompleteRun(interaction: AutocompleteInteraction) {
    const typed = String(interaction.options.getFocused()).trim().toLowerCase();
    const matches = BAND_COLORS.filter((c) => c.startsWith(typed) || (typed === 'gray' && c === 'grey'));
    return interaction.respond(matches.map((c) => ({ name: c, value: c }))).catch(() => undefined);
  }

  public override async chatInputRun(interaction: Command.ChatInputCommandInteraction) {
    let reply: CalcReply;
    try {
      reply = this.compute(interaction);
    } catch (error) {
      if (error instanceof CalcError)
        return interaction.reply({ content: error.message, flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      this.container.logger.error('/calc failed:', error);
      return interaction.reply({ content: 'Something went wrong with that calculation.', flags: MessageFlags.Ephemeral });
    }

    const embed = calcEmbed(reply, universalEmbed);
    let ephemeral = interaction.options.getBoolean('private') ?? false;
    let content: string | undefined;
    if (!ephemeral && !isHelperInteraction(interaction)) {
      const wait = publicCooldown.remaining(interaction.user.id);
      if (wait > 0) {
        ephemeral = true;
        content = `Public results are limited to one every 5 seconds, so this one is only visible to you (${Math.ceil(wait / 1000)}s left).`;
      } else publicCooldown.record(interaction.user.id);
    }

    return interaction.reply({
      content,
      embeds: [embed],
      flags: ephemeral ? MessageFlags.Ephemeral : undefined,
      allowedMentions: { parse: [] },
    });
  }
}
