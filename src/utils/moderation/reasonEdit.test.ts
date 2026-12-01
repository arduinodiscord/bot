import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editedReason, reasonEditProblem } from './reasonEdit';

const base = {
  editorId: 'mod',
  issuerId: 'other',
  botId: 'bot',
  ownerId: 'owner',
  editorManagesServer: false,
  editorTop: 5,
  issuerTop: 3 as number | null,
};

test('the original moderator, managers and higher ranks may edit a reason', () => {
  assert.equal(reasonEditProblem({ ...base, issuerId: 'mod', issuerTop: 9 }), null);
  assert.equal(reasonEditProblem(base), null);
  assert.equal(reasonEditProblem({ ...base, issuerTop: 9, editorManagesServer: true }), null);
  assert.equal(reasonEditProblem({ ...base, editorId: 'owner', issuerTop: 9 }), null);
});

test('equal or higher ranks and the owner are protected', () => {
  assert.match(reasonEditProblem({ ...base, issuerTop: 5 })!, /equal to or above/);
  assert.match(reasonEditProblem({ ...base, issuerTop: 9 })!, /equal to or above/);
  assert.match(reasonEditProblem({ ...base, issuerId: 'owner' })!, /owner/);
});

test('bot-issued cases and cases by people who left are editable', () => {
  assert.equal(reasonEditProblem({ ...base, issuerId: 'bot', issuerTop: 99 }), null);
  assert.equal(reasonEditProblem({ ...base, issuerTop: null }), null);
});

test('editedReason keeps the bot-added bracket detail', () => {
  assert.equal(editedReason('spam [1h]', 'flooding'), 'flooding [1h]');
  assert.equal(editedReason('spam [1h]', 'flooding [1h]'), 'flooding [1h]');
  assert.equal(editedReason('spam', 'flooding'), 'flooding');
  assert.equal(editedReason(null, 'flooding'), 'flooding');
  assert.equal(editedReason('x [3 message(s) in #general]', 'raid'), 'raid [3 message(s) in #general]');
});
