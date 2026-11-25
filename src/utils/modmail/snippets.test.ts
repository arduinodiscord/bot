import { test } from 'node:test';
import assert from 'node:assert/strict';
import tags from '../tags';
import { embedToText, renderTagSnippet, snippetChoices, snippetNameProblem } from './snippets';

test('snippet names: lowercase slug, max 32, no clash with tags', () => {
  assert.equal(snippetNameProblem('appeal-info', []), null);
  assert.equal(snippetNameProblem('rules_2', []), null);
  assert.match(snippetNameProblem('Appeal', [])!, /lowercase/);
  assert.match(snippetNameProblem('has space', [])!, /lowercase/);
  assert.match(snippetNameProblem('-leading', [])!, /lowercase/);
  assert.match(snippetNameProblem('a'.repeat(33), [])!, /lowercase/);
  assert.match(snippetNameProblem('ask', ['ask'])!, /already a tag/);
});

test('every real tag renders as a snippet without buttons and with transcript text', () => {
  for (const name of Object.keys(tags)) {
    const rendered = renderTagSnippet(name, '123');
    assert.ok(rendered, name);
    assert.ok(!('components' in rendered), name);
    assert.ok(rendered.text.startsWith(`[tag ${name}]`), name);
    assert.ok(rendered.embeds.length > 0 || rendered.content, name);
  }
});

test('unknown tags render as null', () => {
  assert.equal(renderTagSnippet('definitely-not-a-tag'), null);
});

test('embedToText flattens title, description, fields and image', () => {
  assert.equal(
    embedToText({
      title: 'T',
      description: 'D',
      fields: [{ name: 'F', value: 'V' }],
      image: { url: 'https://i/x.png' },
    }),
    '**T**\n\nD\n\nF\nV\n\n[image] https://i/x.png'
  );
});

test('snippet choices: custom first, filtered, labelled and capped at 25', () => {
  const choices = snippetChoices('ap', ['appeal', 'ban-info'], ['apple', 'ask']);
  assert.deepEqual(choices, [
    { name: 'appeal (snippet)', value: 'appeal' },
    { name: 'apple (tag)', value: 'apple' },
  ]);
  const many = snippetChoices('', Array.from({ length: 30 }, (_, i) => `s${i}`), ['t']);
  assert.equal(many.length, 25);
});
