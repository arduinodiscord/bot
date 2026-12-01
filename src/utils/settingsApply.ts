import { container } from '@sapphire/framework';
import { config } from './config';
import { sendToLogChannel } from './modlog/discord';
import type { MemberFacts } from './roles';
import { settingsWritable, withSettingsRepo } from './settings/botRepo';
import { getDef, type SettingKey } from './settings/registry';
import { relationProblems } from './settings/relations';
import { reloadSettingsNow } from './settings/sync';
import type { AppliedChange, PendingChange } from './settings/repo';
import { changeRefusal, changeText, parseSettingInput } from './settingsCommand';

export const NO_DATABASE = "Settings can't be changed: the bot has no database configured.";
export const RESTART_NOTE = 'This only takes effect after the bot restarts.';

/** What happened to a change request, as text for the manager. */
export interface ChangeResult {
  ok: boolean;
  message: string;
}

/**
 * Change one setting from Discord (/settings set|reset and the settings
 * menu). `raw` is the typed value (mentions, ids, comma lists, "none"), or
 * undefined to reset to the default. Same path as the CLI: validation,
 * cross-setting rules, a transaction with a history row, NOTIFY for the live
 * reload; then one line in the action log.
 */
export async function applySettingChange(opts: {
  key: SettingKey;
  raw: string | undefined;
  facts: MemberFacts;
  userId: string;
  guildId: string;
}): Promise<ChangeResult> {
  const { key, raw, facts, userId, guildId } = opts;
  const refusal = changeRefusal(key, facts);
  if (refusal) return { ok: false, message: refusal };
  if (!settingsWritable()) return { ok: false, message: NO_DATABASE };

  let change: PendingChange = { key, value: undefined };
  if (raw !== undefined) {
    const parsed = parseSettingInput(key, raw, guildId);
    if (!parsed.ok) return { ok: false, message: `Not saved: ${parsed.error}.` };
    change = { key, value: parsed.value };
  }

  let applied: AppliedChange[];
  try {
    const result = await withSettingsRepo(async (repo): Promise<{ problems: string[] } | { applied: AppliedChange[] }> => {
      const stored = new Map((await repo.load()).map((r) => [r.key, r.value]));
      const problems = relationProblems(stored, [change]);
      if (problems.length > 0) return { problems };
      return { applied: await repo.apply([change], userId, 'discord') };
    });
    if ('problems' in result) return { ok: false, message: `Not saved: ${result.problems.join('; ')}.` };
    applied = result.applied;
  } catch (error) {
    container.logger.error(`Settings: saving ${key} failed:`, error);
    return { ok: false, message: 'Not saved: the database write failed. Check the bot logs.' };
  }

  if (applied.length === 0)
    return { ok: true, message: `Already ${raw === undefined ? 'the default' : 'set to that'}. Nothing changed.` };
  // Show the new value straight away (the NOTIFY reload would follow shortly anyway).
  await reloadSettingsNow().catch(() => undefined);

  const { from, to } = changeText(applied[0]);
  const restart = getDef(key).restart ? `\n${RESTART_NOTE}` : '';
  const { from: logFrom, to: logTo } = changeText(applied[0], 400);
  await sendToLogChannel(config.modActionLogChannelId, {
    content: `Settings: <@${userId}> changed \`${key}\`: ${logFrom} → ${logTo}${getDef(key).restart ? ' (needs a restart)' : ''}`,
    allowedMentions: { parse: [] },
  });
  return { ok: true, message: `Saved. ${from} → ${to}${restart}` };
}
