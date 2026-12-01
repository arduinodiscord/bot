import { test } from 'node:test';
import assert from 'node:assert/strict';
import { embedLimitProblems } from '../embedLimits';
import { calcEmbed } from './embed';
import { expressionReply } from './expression';
import { dividerReply } from './divider';
import { timerReply } from './avrTimer';
import { decodeReply } from './resistor';
import { MAX_EXPRESSION_LENGTH } from './expression';

test('calcEmbed lays out inputs, bold result, formula and notes', () => {
  const embed = calcEmbed({
    title: 'T',
    inputs: 'in',
    result: ['a', 'b'],
    details: ['d'],
    formula: 'x = `y`',
    notes: ['n'],
  });
  assert.equal(embed.title, 'T');
  assert.equal(embed.description, "in\n**a**\n**b**\nd\nFormula: `x = 'y'`\nn");
});

test('calc embeds stay within Discord limits', () => {
  const replies = [
    expressionReply(`${'1+'.repeat(MAX_EXPRESSION_LENGTH / 2 - 1)}1`),
    dividerReply({ vin: '5', vout: '3.3' }),
    timerReply({ freq: '25k', duty: '50' }),
    decodeReply(['brown', 'black', 'black', 'red', 'brown', 'brown']),
  ];
  for (const r of replies) {
    const embed = calcEmbed(r, { footer: { text: 'footer' } });
    assert.deepEqual(embedLimitProblems(embed), []);
    assert.equal(embed.footer?.text, 'footer');
  }
});

test('user-facing text avoids em dashes and exclamation marks', () => {
  const replies = [
    dividerReply({ vin: '5', vout: '3.3' }),
    timerReply({ freq: '25k', duty: '50', timer: 1 }),
    decodeReply(['yellow', 'blue', 'red', 'gold']),
  ];
  for (const r of replies) {
    const text = calcEmbed(r).description ?? '';
    assert.ok(!text.includes('—'), text);
    assert.ok(!/!(?!=)/.test(text.replace(/```[\s\S]*```/, '')), text);
  }
});
