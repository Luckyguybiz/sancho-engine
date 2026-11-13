// 3.1 the voice request against the locked script and Nikita's voice settings; 2.5 similarity to reference transcripts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { voiceGates, similarityGates, VOICE_RULES } from '../src/index.ts';

const script = JSON.parse(fs.readFileSync(new URL('../../core/test/fixtures/lib/script-grandpa-stories.json', import.meta.url), 'utf8'));
const text = script.phrases.map((p: { text: string }) => p.text).join(' ');
const ok = { text, voiceId: VOICE_RULES.voiceId, settings: { stability: 0.5, similarity_boost: 0.75, speed: 1.0 } };

test('the locked script with the channel voice passes', () => {
  assert.deepEqual(voiceGates(ok, script), []);
});

test('an edited word, a faster voice and another voice are each named', () => {
  const words = text.split(' ');
  words[2] = 'banana'; // «world,» of phrase 1
  const f = voiceGates({ ...ok, text: words.join(' '), voiceId: 'loY1uopAz31XyhAEhNSa', settings: { ...ok.settings, speed: 1.5 } }, script);
  assert.ok(f.every((x) => x.requirement === '3.1'));
  assert.ok(f.some((x) => x.text.includes('banana') && x.text.includes('фраза 1')));
  assert.ok(f.some((x) => x.text.includes('не ускоряем')));
  assert.ok(f.some((x) => x.text.includes('loY1uopAz31XyhAEhNSa')));
  assert.ok(voiceGates({ ...ok, text: text + ' subscribe now' }, script).some((x) => x.text.includes('лишнее «subscribe»')));
});

test('2.5: a reference that shares a long run of our words is found, an unrelated one is not', () => {
  const ours = script.phrases.slice(3, 6).map((p: { text: string }) => p.text).join(' ');
  const refs = [
    { id: 'copy', title: 'Something else', text: `so yesterday ${ours} and that was it` },
    { id: 'other', title: 'My Dog Ate My Homework', text: 'my dog ate my homework and my teacher did not believe me so I brought the dog to school the next day' },
  ];
  const r = similarityGates(script, refs);
  assert.ok(r.findings.some((x) => x.requirement === '2.5' && x.text.includes('copy')));
  assert.ok(!r.findings.some((x) => x.text.includes('other')));
  assert.equal(r.worst?.id, 'copy');
  assert.ok(similarityGates({ ...script, title: 'My Dog Ate My Homework' }, refs).findings.some((x) => x.text.includes('название')));
});
