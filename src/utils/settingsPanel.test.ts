import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PermissionFlagsBits } from 'discord.js';
import { embedLimitProblems } from './embedLimits';
import { factsOfRaw } from './roles';
import { SETTING_KEYS, type SettingKey } from './settings/registry';
import {
  SECTIONS,
  editModal,
  homeView,
  keysOf,
  lockReason,
  sectionOf,
  sectionView,
  settingLabel,
  settingView,
} from './settingsPanel';

const owner = factsOfRaw({ has: () => true }, [], true);
const manager = factsOfRaw({ has: (f: bigint) => f === PermissionFlagsBits.ManageMessages }, [], false);

type Json = { custom_id?: string; options?: unknown[]; components?: Json[] };
const rowsJson = (view: { components: { toJSON(): unknown }[] }) => view.components.map((r) => r.toJSON() as Json);

function checkComponents(view: { components: { toJSON(): unknown }[] }) {
  const rows = rowsJson(view);
  assert.ok(rows.length <= 5, 'at most 5 rows');
  for (const r of rows)
    for (const c of r.components ?? []) {
      if (c.custom_id) assert.ok(c.custom_id.length <= 100, `custom id too long: ${c.custom_id}`);
      if (c.options) assert.ok(c.options.length <= 25, 'at most 25 options');
    }
}

test('every setting is in exactly one section, and labels are readable', () => {
  for (const key of SETTING_KEYS) {
    assert.ok(sectionOf(key), `${key} has no section`);
    const label = settingLabel(key);
    assert.ok(label.length > 0 && label.length <= 100, `${key} -> "${label}"`);
  }
  assert.equal(SECTIONS.reduce((n, s) => n + keysOf(s.id).length, 0), SETTING_KEYS.length);
  assert.equal(settingLabel('roles.moderatorRoleIds'), 'Moderator roles');
});

test('home and every section page fit Discord limits', () => {
  checkComponents(homeView());
  assert.ok(SECTIONS.length <= 25);
  for (const section of SECTIONS) {
    const pages = Math.max(1, Math.ceil(keysOf(section.id).length / 25));
    for (let p = 0; p < pages; p++) {
      const view = sectionView(section.id, p);
      for (const embed of view.embeds) assert.deepEqual(embedLimitProblems(embed), [], section.id);
      checkComponents(view);
    }
  }
});

test('every setting view and form builds and fits Discord limits', () => {
  for (const key of SETTING_KEYS as readonly SettingKey[]) {
    const view = settingView(key, owner, 'status');
    for (const embed of view.embeds) assert.deepEqual(embedLimitProblems(embed), [], key);
    checkComponents(view);
    assert.doesNotThrow(() => editModal(key).toJSON(), key);
  }
});

test('CLI-only and privilege settings are locked in the menu', () => {
  assert.match(lockReason('core.serverId', owner) ?? '', /CLI/);
  assert.match(lockReason('roles.moderatorRoleIds', manager) ?? '', /Manage Server/);
  assert.equal(lockReason('roles.moderatorRoleIds', owner), null);
  assert.equal(lockReason('help.staleNudgeHours', manager), null);
  // A locked setting shows no controls besides navigation.
  const locked = settingView('roles.moderatorRoleIds', manager);
  const ids = rowsJson(locked).flatMap((r) => (r.components ?? []).map((c) => c.custom_id ?? ''));
  assert.ok(ids.every((id) => /^setp\|(sec|home)/.test(id)), ids.join(', '));
});
