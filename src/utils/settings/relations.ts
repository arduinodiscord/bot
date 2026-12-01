import { getDef, isSettingKey, type SettingKey } from './registry';
import type { PendingChange } from './repo';

/**
 * Rules that span more than one setting (single-value bounds live in the
 * registry). Checked before a change is written, by the CLI and /settings.
 * Dependency-free like the registry.
 */

type Read = (key: SettingKey) => unknown;

interface Relation {
  keys: readonly SettingKey[];
  /** A problem message, or null when the values are fine. */
  check(read: Read): string | null;
}

const num = (read: Read, key: SettingKey) => read(key) as number;

const RELATIONS: Relation[] = [
  {
    keys: ['automod.score.high', 'automod.score.medium', 'automod.score.low'],
    check: (read) => {
      const [high, medium, low] = [
        num(read, 'automod.score.high'),
        num(read, 'automod.score.medium'),
        num(read, 'automod.score.low'),
      ];
      return high >= medium && medium >= low
        ? null
        : `score thresholds must be high >= medium >= low (now high ${high}, medium ${medium}, low ${low})`;
    },
  },
  {
    keys: ['automod.image.newMemberBurstThreshold', 'automod.image.burstThreshold'],
    check: (read) => {
      const strict = num(read, 'automod.image.newMemberBurstThreshold');
      const normal = num(read, 'automod.image.burstThreshold');
      return strict <= normal
        ? null
        : `automod.image.newMemberBurstThreshold (${strict}) must not be above automod.image.burstThreshold (${normal})`;
    },
  },
];

/**
 * Problems these changes would introduce, given the stored values (key ->
 * value; missing = default). A problem that already exists before the
 * change is not reported, so an unrelated change is never blocked by it.
 */
export function relationProblems(stored: ReadonlyMap<string, unknown>, changes: readonly PendingChange[]): string[] {
  const before: Read = (key) => (stored.has(key) ? stored.get(key) : getDef(key).default);
  const changed = new Map(changes.filter((c) => isSettingKey(c.key)).map((c) => [c.key, c.value]));
  const after: Read = (key) =>
    changed.has(key) ? (changed.get(key) === undefined ? getDef(key).default : changed.get(key)) : before(key);

  const problems: string[] = [];
  for (const relation of RELATIONS) {
    if (!relation.keys.some((k) => changed.has(k))) continue;
    const problem = relation.check(after);
    if (problem && relation.check(before) === null) problems.push(problem);
  }
  return problems;
}
