// The sheet of a film (sheet.ts): a plan may use only the costumes and the things its film's sheet names; with an
// approved sheet what is outside it is a gap, with a sheet not approved (or changed since) a warning.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sheetApproved, sheetLines, sheetPrint, type FilmSheet } from '../src/sheet.ts';
import { isAdvisory, norm } from '../src/standard.ts';

const SHEET: FilmSheet = {
  film: 't',
  heroes: [{ role: 'jj', outfit: 1 }, { role: 'jj_pajama', outfit: 1 }],
  items: [{ kind: 'spade', source: 'game', item: 'iron_shovel' }, { kind: 'sandpile', source: 'model', frames: ['sandpile1', 'sandpile2'] }],
  mobs: [{ kind: 'chicken', frames: ['chicken_flap1'] }],
};
const PLAN = {
  cast: { JJ: { role: 'jj', outfit: 1 }, JJP: { role: 'jj_pajama' }, MIK: { role: 'mikey', outfit: 1 } },
  shots: [
    { actors: { JJ: { props: [{ kind: 'spade' }] }, JJP: {} }, props: [{ kind: 'sandpile2' }, { kind: 'chicken_flap1' }] },
    { actors: { MIK: { props: [{ kind: 'ring' }], wear: [{ kind: 'crown' }] } }, props: [{ kind: 'altar' }, { kind: 'ring' }] },
    { actors: { MIK: { props: [{ kind: 'ring' }] } } },
  ],
};

test('the print of a sheet is its make-up: a name or a note does not change it, a new thing does', () => {
  const p = sheetPrint(SHEET);
  assert.match(p, /^[0-9a-f]{16}$/);
  assert.equal(sheetPrint({ ...SHEET, heroes: SHEET.heroes!.map((h) => ({ ...h, hero: 'JJ', note: 'x' }) as never).reverse() }), p);
  assert.notEqual(sheetPrint({ ...SHEET, items: [...SHEET.items!, { kind: 'ring', source: 'custom', item: 'ring' }] }), p);
  assert.equal(sheetApproved(SHEET), false);
  assert.equal(sheetApproved({ ...SHEET, approved: { print: p, by: 'owner' } }), true);
  // approved, then a costume was added: the approval is of another sheet
  assert.equal(sheetApproved({ ...SHEET, heroes: [...SHEET.heroes!, { role: 'mikey', outfit: 1 }], approved: { print: p, by: 'owner' } }), false);
});

test('a plan against its sheet: what is in the sheet passes (a frame of a thing too), the rest is named once with its first shot', () => {
  const lines = sheetLines(PLAN, { ...SHEET, approved: { print: sheetPrint(SHEET) } });
  assert.deepEqual(lines.map((l) => l.split(',')[0]), ['asset MIK: план 2', 'asset ring: план 2', 'asset crown: план 2', 'asset altar: план 2']);
  assert.ok(lines.every((l) => /нет в одобренном листе фильма/.test(l)));
  assert.ok(lines.every((l) => !isAdvisory(l)), 'с одобренным листом это пропуски: рендер не идёт');
  // the sheet is not approved yet: the same as warnings of the rule on trial
  const draft = sheetLines(PLAN, SHEET);
  assert.equal(draft.length, 4);
  assert.ok(draft.every((l) => l.startsWith('asset draft ') && isAdvisory(l)), draft.join('\n'));
  // the whole plan inside the sheet: nothing
  assert.deepEqual(sheetLines({ cast: PLAN.cast, shots: [PLAN.shots[0]] }, SHEET), []);
  assert.ok(norm('asset') && norm('asset draft'));
});
