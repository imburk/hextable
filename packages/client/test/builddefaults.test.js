// #2110: what the build screen offers a new character, checked for all twelve classes against the SRD text.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as buildsheet.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'builddefaults-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const D = await imp('builddefaults.js');
const { CONTENT } = await imp('shared/content/index.js');
const { ARRAY_BY_CLASS } = await imp('shared/scores.js');
const SRD = readFileSync(join(here, '../../../reference/srd52/srd52-flow.txt'), 'utf8');
const CLASSES = Object.keys(CONTENT.classes);

test('a new character of each class opens with the SRD table\'s scores, not 10s', () => {
  assert.equal(CLASSES.length, 12);
  for (const c of CLASSES) {
    assert.deepEqual(D.suggestedScores(c), ARRAY_BY_CLASS[c], c);       // the table itself is checked against the text in rules/test/scores.test.js
    assert.notStrictEqual(D.suggestedScores(c), ARRAY_BY_CLASS[c]);
  }
  assert.deepEqual(Object.values(D.suggestedScores('no-such-class')), [10, 10, 10, 10, 10, 10]);
});

test('what is still to choose is said by section, and nothing is said of a finished character', () => {
  const casters = [{ name: 'Wizard', cantrips: [1, 3], prepared: [0, 4] }];
  const l = D.missingLines({ weapons: [], armour: null, offerArmour: true, skills: 2, casters });
  assert.deepEqual(l.map((x) => [x.sec, x.t]), [['gear', 'No weapon chosen'], ['gear', 'No armour chosen'], ['skills', '2 skills not chosen'], ['spells', '2 cantrips not chosen'], ['spells', '4 spells not chosen']]);
  assert.equal(new Set(l.map((x) => x.key)).size, l.length);
  assert.deepEqual(D.missingLines({ weapons: ['mace'], armour: 'chain-shirt', offerArmour: true, skills: 0, casters: [{ name: 'Cleric', cantrips: [3, 3], prepared: [4, 4] }] }), []);
  assert.deepEqual(D.missingLines({ weapons: ['greataxe'], armour: null, offerArmour: false, skills: -1, casters: [] }), []);
  assert.match(D.missingLines({ weapons: ['mace'], skills: 0, casters: [...casters, { name: 'Cleric', cantrips: [3, 3], prepared: [3, 4] }] }).at(-1).t, /^Cleric: 1 spell not chosen$/);
});

// ---------- the starting kit, against the SRD text ----------
// A class's "Starting Equipment" paragraph, choice (A), as its list of items.
function srdKit(name) {
  const lines = SRD.split('\n'), core = lines.findIndex((l) => l.trim() === `Core ${name} Traits`);
  const at = lines.findIndex((l, i) => i > core && l.trim() === 'Starting Equipment');
  assert.ok(core > 0 && at > core && at - core < 40, `${name}: the Core Traits table is found`);
  const text = lines.slice(at + 1, at + 10).join(' ').replace(/\u00ad/g, '').replace(/\s+/g, ' ');
  return /\(A\) (.*?); (?:or )?\(B\)/.exec(text)[1].split(', ').map((t) => t.replace(/^and /, ''));
}
const plain = (t) => t.toLowerCase().replace(/ /g, '-');

test('each class\'s kit is the SRD\'s starting equipment, choice A, item for item', () => {
  assert.deepEqual(Object.keys(D.KITS).sort(), [...CLASSES].sort());
  for (const c of CLASSES) {
    const k = D.KITS[c], items = srdKit(CONTENT.classes[c].name);
    assert.deepEqual([...k.items], items, c);
    // the weapons of the kit are exactly the weapons among its items ("2 Daggers", "Arcane Focus (Quarterstaff)"), each once
    const weapons = items.map((t) => { const m = /\((\w+)\)$/.exec(t); const word = plain(m ? m[1] : t.replace(/^\d+ /, '')); return [word, word.replace(/s$/, '')].find((w) => Object.hasOwn(CONTENT.weapons, w)); }).filter(Boolean);
    assert.deepEqual([...k.weapons].sort(), weapons.sort(), `${c} weapons`);
    const armour = items.map(plain).filter((t) => Object.hasOwn(CONTENT.armour, t) && t !== 'shield');
    assert.deepEqual(armour, k.armour ? [k.armour] : [], `${c} armour`);
    assert.equal(k.shield, items.includes('Shield'), `${c} shield`);
  }
});

const sheetFor = (c) => ({ name: 'Tess', class: c, level: 1, abilities: D.suggestedScores(c), skills: [], weapons: [...D.KITS[c].weapons],
  ...(D.KITS[c].armour ? { armour: D.KITS[c].armour } : {}), ...(D.KITS[c].shield ? { shield: true } : {}), gear: D.kitGear(c) });

test('the kit is trained gear the sheet takes, and the class\'s usual weapon is the first attack, not the dagger', async () => {
  const { derive, validate } = await imp('shared/derive.js');
  const bad = /weapon|armour|gear|short names|proficien/i;
  for (const c of CLASSES) {
    const s = sheetFor(c);
    assert.deepEqual(validate(s).filter((m) => bad.test(m) && !/skill|Weapon Mastery|choose|chooses/i.test(m)), [], c);
    const r = derive(s).record;
    assert.equal(r.attacks[0].id, D.KITS[c].weapons[0], c);
    assert.equal(r.untrained, undefined, c);
    if (c !== 'bard') assert.notEqual(r.attacks[0].id, 'dagger', c);       // the Bard's kit has no other weapon
  }
  assert.deepEqual(D.kitGear('fighter'), ['8 Javelins', 'Dungeoneer’s Pack', '4 GP (not yet in your purse)']);
  assert.ok(D.kitGear('monk').includes('Artisan’s Tools or Musical Instrument'));
});

test('the suggested spells are all on the class\'s list, played fully (auto), and fill no more than may be chosen', () => {
  const casters = CLASSES.filter((c) => CONTENT.classes[c].casting);
  assert.deepEqual(Object.keys(D.SPELL_PICKS).sort(), [...casters].sort());
  for (const c of casters) {
    const p = D.SPELL_PICKS[c], cast = CONTENT.classes[c].casting;
    for (const [list, cantrip] of [[p.cantrips, true], [p.spells, false]]) for (const id of list) {
      const d = CONTENT.spells[id];
      assert.ok(d, `${c}: ${id}`);
      assert.equal(d.tier, 'auto', `${c}: ${id}`);
      assert.ok(d.classes.includes(c), `${c}: ${id} is not on the list`);
      assert.equal(d.level, cantrip ? 0 : 1, `${c}: ${id}`);
    }
    const opts = { spells: CONTENT.spells, cantrips: cast.cantrips[0], prepared: cast.prepared[0] };
    const got = D.suggestSpells(c, opts);
    assert.equal(got.length, opts.cantrips + opts.prepared, `${c}: level 1 is filled`);
    assert.deepEqual(D.suggestSpells(c, { ...opts, chosen: got }), [], c);
    assert.equal(D.suggestSpells(c, { ...opts, chosen: got.slice(1) }).length, 1, c);
  }
  assert.deepEqual(D.suggestSpells('cleric', { spells: CONTENT.spells, skip: new Set(['bless']), prepared: 1 }), ['healing-word']);
  assert.deepEqual(D.suggestSpells('fighter', { spells: CONTENT.spells, cantrips: 2, prepared: 2 }), []);
});
