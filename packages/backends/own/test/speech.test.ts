// The audio tags of a line ([laughs]) are played by the voice, never shown, counted or mouthed as words.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasTag, spokenAlignment, spokenText } from '../src/speech.ts';
import { wordsOfTake } from '../src/gestures.ts';

test('a tag is taken out of the text and of the times of the take; the words keep their own times', () => {
  assert.equal(spokenText('[laughs] Save me a slice!'), 'Save me a slice!');
  assert.equal(spokenText('Wait [gasps] , why is it PINK?!'), 'Wait, why is it PINK?!');
  assert.equal(spokenText('No tags here.'), 'No tags here.');
  assert.ok(hasTag('[whispers] Bye') && !hasTag('Bye [') && !hasTag('Bye'));
  const text = '[laughs] Save me!', chars = [...text];
  const al = { characters: chars, starts: chars.map((_, i) => i * 0.1), ends: chars.map((_, i) => i * 0.1 + 0.08) };
  const s = spokenAlignment(text, al)!;
  assert.equal(s.characters.join(''), 'Save me!');
  // «Save» starts where the take says it does (after the laugh), not at 0
  const w = wordsOfTake(spokenText(text), 2, s);
  assert.deepEqual(w.map((x) => x.text), ['Save', 'me!']);
  assert.ok(Math.abs(w[0].t0 - 0.9) < 1e-9, `${w[0].t0}`);
});
