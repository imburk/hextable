// The species picker of the build screen (docs/specs/species.md, SP9, Decision 7): the pure parts of buildsheet.js (the list with the table's species marked, what is
// still to choose, what a change takes out, the traits with their tiers) and the import panel's species line (importfg.js). Run against the real rules; the homebrew
// species is invented for this test ("Lampwing", pack "ember-folk"). Not looked at in a browser here: scripts/smoke/species.mjs does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'speciespicker-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (f) => import(pathToFileURL(join(tmp, f)));
const { speciesChoices, speciesNote, speciesNeeds, speciesTidy, speciesAsks, speciesTraits, speciesSpellList, speciesHomebrew, KEEP, keptOf } = await imp('buildsheet.js');
const { speciesShown, reportText } = await imp('importfg.js');
const { validate, derive } = await imp('shared/derive.js');
const { importFgxml } = await imp('shared/import-fgxml.js');
const { loadPack, overlayOf, using } = await imp('shared/content/registry.js');
const { CONTENT } = await imp('shared/content/index.js');

const P = 'ember-folk', WING = `hb-${P}-lampwing`;
const lampwing = { id: WING, name: 'Lampwing', source: `homebrew:${P}`, checked: false, tier: 'auto', type: 'fey', sizes: ['small', 'medium'], speed: 30, text: 'Small bright folk of the lamp-lit woods.',
  features: [{ id: `hb-${P}-glow-sight`, name: 'Glow Sight', level: 1, tier: 'auto', checked: false, text: 'You see in the dark out to 30 feet.', grants: { senses: { darkvision: 30 } } }] };
const pack = loadPack({ format: 'hextable-pack', v: 1, pack: { id: P, name: 'Ember Folk', version: 1, license: 'CC0, by the author', attribution: 'Written for a test.' }, species: [lampwing] });
assert.ok(pack.ok, (pack.problems ?? []).join('; '));
const EMBER = overlayOf([pack.pack]);

const A = { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 8 };
const fighter = (more = {}) => ({ name: 'Brann', class: 'fighter', level: 1, abilities: A, skills: ['athletics', 'perception'], choices: { 'fighting-style': 'defense' }, armour: 'chain-mail', weapons: ['longsword'], ...more });

test('the Species list: none first, the SRD nine by name, a table\'s homebrew species after them and marked', () => {
  const plain = speciesChoices('');
  assert.deepEqual(plain[0], ['', 'None (typed in)']);
  assert.equal(plain.length, 1 + 9);
  assert.ok(plain.some(([v, t]) => v === 'tiefling' && t === 'Tiefling'));
  assert.ok(plain.every(([, t]) => !/this table/.test(t)), 'nothing is marked without a pack');
  using(EMBER, () => {
    const list = speciesChoices('');
    assert.deepEqual(list.at(-1), [WING, "Lampwing (this table's)"]);
    assert.equal(list.length, 11);
    assert.equal(speciesHomebrew(CONTENT.species[WING]), true);
    assert.equal(speciesHomebrew(CONTENT.species.tiefling), false);
    assert.match(speciesNote({ id: WING }), /^Homebrew species of this table, from the pack ember-folk\. Small bright folk/);
  });
});

test('a species the sheet names that is not loaded stays in the list and says so; an SRD one gets its own line', () => {
  assert.deepEqual(speciesChoices(WING).at(-1), [WING, `${WING} (not loaded at this table)`]);
  assert.match(speciesNote({ id: WING }), /not loaded at this table/);
  assert.match(speciesNote({ id: 'tiefling' }), /fiendish legacy/i);
  assert.equal(speciesNote(undefined), '');
  assert.deepEqual(speciesNeeds({ id: WING }, 5), [], 'nothing is asked of a species that is not here');
});

test('a Tiefling asks for its legacy and the ability its spells use; both given, nothing is left; Save is the engine\'s: validate agrees step by step', () => {
  assert.deepEqual(speciesNeeds({ id: 'tiefling' }, 1), ['the Fiendish Legacy', 'the spell ability']);
  assert.deepEqual(speciesNeeds({ id: 'tiefling', lineage: 'infernal' }, 1), ['the spell ability']);
  assert.deepEqual(speciesNeeds({ id: 'tiefling', lineage: 'infernal', ability: 'cha' }, 1), []);
  assert.ok(validate(fighter({ species: { id: 'tiefling' } })).some((p) => /Choose the Fiendish Legacy/.test(p)));
  const sheet = fighter({ species: { id: 'tiefling', lineage: 'infernal', ability: 'cha' }, size: 'small' });
  assert.deepEqual(validate(sheet), []);
  const r = derive(sheet);
  assert.equal(r.record.size, 'small');
  assert.deepEqual(r.why.species.slice(0, 2), ['Tiefling (Fiendish Legacy: Infernal)', 'Small, Speed 30 ft']);
});

test('the Tiefling\'s traits come with their tiers: its own, then the lineage\'s; a trait of level 3 is there from the start', () => {
  const sp = CONTENT.species.tiefling, bare = speciesTraits(sp, { id: 'tiefling' });
  assert.deepEqual(bare.map((x) => x.f.id), ['darkvision', 'otherworldly-presence']);
  const t = speciesTraits(sp, { id: 'tiefling', lineage: 'abyssal' });
  assert.deepEqual(t.map((x) => `${x.f.name}:${x.f.tier}:${x.f.level}:${x.from}`), ['Darkvision:auto:1:', 'Otherworldly Presence:auto:1:', 'Abyssal Resistance:auto:1:Abyssal', 'Poison Spray:auto:1:Abyssal', 'Ray of Sickness:auto:3:Abyssal', 'Hold Person:auto:5:Abyssal']);
  const elf = speciesTraits(CONTENT.species.elf, { id: 'elf' });
  assert.ok(elf.some((x) => x.f.id === 'trance' && x.f.tier === 'assist'), 'a trait the engine plays in part is marked assist (the Elf\'s Trance: the DM keeps its Long Rest)');
  const dwarf = speciesTraits(CONTENT.species.dwarf, { id: 'dwarf' });
  assert.ok(dwarf.some((x) => x.f.tier === 'manual'), 'a trait the engine does not play is marked manual (the Dwarf\'s Stonecunning)');
});

test('the features that ask: an Elf\'s Keen Senses (a skill from a list) and the High Elf\'s cantrip (a spell to pick); a spell pick is the list\'s cantrips', () => {
  const sp = CONTENT.species.elf;
  assert.deepEqual(speciesAsks(sp, { id: 'elf' }, 1).map((x) => `${x.f.id}:${x.kind}`), ['keen-senses:skills']);
  assert.deepEqual(speciesAsks(sp, { id: 'elf', lineage: 'high-elf' }, 1).map((x) => `${x.f.id}:${x.kind}`), ['keen-senses:skills', 'prestidigitation:spell']);
  assert.deepEqual(speciesNeeds({ id: 'elf', lineage: 'high-elf', ability: 'int' }, 1), ['Keen Senses', 'Prestidigitation (a spell)']);
  const list = speciesSpellList({ list: 'wizard', level: 0, n: 1 });
  assert.ok(list.length > 5 && list.every((d) => d.level === 0 && d.classes.includes('wizard')));
  assert.ok(list.some((d) => d.id === 'prestidigitation'));
  const done = fighter({ species: { id: 'elf', lineage: 'high-elf', ability: 'int', choices: { 'keen-senses': ['perception'] }, spells: { prestidigitation: 'light' } } });
  assert.deepEqual(speciesNeeds(done.species, 1), []);
  assert.deepEqual(validate(done), []);
});

test('changing the lineage, the species or the level takes out what no longer applies, and nothing else', () => {
  const high = { id: 'elf', lineage: 'high-elf', ability: 'int', choices: { 'keen-senses': ['perception'] }, spells: { prestidigitation: 'light' } };
  assert.deepEqual(speciesTidy({ ...high, lineage: 'wood-elf' }, 1), { id: 'elf', lineage: 'wood-elf', ability: 'int', choices: { 'keen-senses': ['perception'] } }, 'the High Elf\'s cantrip goes with the lineage');
  assert.deepEqual(speciesTidy(high, 1), high, 'a sheet that is fine is left as it is');
  assert.deepEqual(speciesTidy({ id: 'tiefling', lineage: 'infernal', ability: 'dex' }, 1), { id: 'tiefling', lineage: 'infernal' }, 'an ability the species does not offer is dropped');
  assert.deepEqual(speciesTidy({ id: 'dwarf', lineage: 'x', ability: 'int' }, 1), { id: 'dwarf' }, 'a species with no lineage or ability keeps neither');
  assert.deepEqual(speciesTidy({ id: WING }, 1), { id: WING }, 'a species that is not loaded is untouched');
});

test('choosing a species with a typed Speed: the sheet is refused until it is taken out; the screen removes it and keeps the senses', () => {
  const typed = fighter({ speed: 25, senses: { darkvision: 60 }, species: { id: 'tiefling', lineage: 'infernal', ability: 'cha' } });
  assert.ok(validate(typed).some((p) => /Speed comes from the species/.test(p)));
  const { speed, ...kept } = typed; void speed;
  assert.deepEqual(validate(kept), []);
  assert.ok(KEEP.includes('species') && KEEP.includes('size') && KEEP.includes('speed'));
  assert.deepEqual(keptOf(typed).species, typed.species);
});

test('a size the species does not have is refused; a homebrew species of two sizes takes either inside `using`', () => {
  assert.ok(validate(fighter({ species: { id: 'dwarf' }, size: 'small' })).some((p) => /A Dwarf is Medium/.test(p)));
  using(EMBER, () => {
    assert.deepEqual(validate(fighter({ species: { id: WING }, size: 'small' })), []);
    assert.deepEqual(validate(fighter({ species: { id: WING } })), []);
    assert.equal(derive(fighter({ species: { id: WING } })).record.type, 'fey');
  });
});

test('the import panel names the species the importer mapped, with its lineage by name, a table\'s marked; nothing it did not map', () => {
  assert.equal(speciesShown({ imported: { species: { id: 'elf', name: 'Elf', lineage: 'wood-elf', homebrew: false } } }), 'Elf, Wood Elf');
  assert.equal(speciesShown({ imported: { species: { id: 'human', name: 'Human', lineage: null, homebrew: false } } }), 'Human');
  assert.equal(speciesShown({ imported: { species: { id: WING, name: 'Lampwing', lineage: null, homebrew: true } } }), "Lampwing (this table's)");
  assert.equal(speciesShown({ imported: { species: { id: 'tiefling', name: 'Tiefling', lineage: 'infernal', homebrew: false } } }), 'Tiefling, Infernal');
  for (const bad of [undefined, {}, { imported: {} }, { imported: { species: 'elf' } }, { imported: { species: { name: 7 } } }]) assert.equal(speciesShown(bad), '');
});

test('a real import: the species line is in the saved report, and the species list says what it now holds', () => {
  const xml = readFileSync(join(here, '../../rules/test/fixtures/fgxml-cleric.xml'), 'utf8');
  const { character, report } = importFgxml(xml);
  assert.ok(character.species?.id, 'the fixture\'s race was mapped');
  const line = speciesShown(report);
  assert.ok(line);
  assert.match(reportText(report, character), new RegExp(`^Species: ${line.replace(/[()]/g, '\\$&')}\\.$`, 'm'));
  assert.doesNotMatch(readFileSync(join(here, '../importfg.js'), 'utf8'), /Species are not in the pack/);
});
