// #2254: the sea cave stops of the Cliff Keep playtest. Made-up creatures and maps; the pure parts are imported as they are, with the rules laid beside the client as ./shared.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cpSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dir = mkdtempSync(join(tmpdir(), 'cave-'));
cpSync(join(root, 'client'), dir, { recursive: true });
cpSync(join(root, 'rules', 'src'), join(dir, 'shared'), { recursive: true });
const imp = (f) => import(pathToFileURL(join(dir, f)));
const src = readFileSync(join(root, 'client', 'app.js'), 'utf8');

const { sightHelp } = await imp('sightwords.js');
const { SPELLS } = await imp('shared/content/index.js');

const no = "Ora can't see Bim: Healing Word needs a creature the caster can see.";
const healer = (spells, extra = {}) => ({ name: 'Ora', spells: ['healing-word', ...spells], ...extra });
const dark = { settings: { sight: 'light' }, encounter: { round: 1 }, entities: {} };
const said = (e, S = dark, dm = false) => sightHelp(no, { e, S, spells: SPELLS, dm }).slice(no.length);

test('#2254: in a fight no spell that takes a minute is named, and the dark is said beside a touch spell', () => {
  assert.equal(said(healer(['regenerate'])), ' Bring a light.');
  assert.equal(said(healer(['regenerate', 'cure-wounds'])), ' Cure Wounds works by touch. Bring a light.');
  assert.equal(said(healer(['regenerate']), { ...dark, encounter: null }), ' Regenerate works by touch. Bring a light.', 'out of a fight there is a minute');
  assert.equal(said(healer(['cure-wounds']), { ...dark, settings: { sight: 'rooms' } }), ' Cure Wounds works by touch. If it is dark where they are, bring a light.', '#2272: by rooms too, as an "if"');
});

test('#2254: the DM is told in the DM\'s words, and nobody is told of a light where it would not help', () => {
  assert.equal(said(healer(['regenerate']), dark, true), ' Give Ora a torch (DM tools).');
  assert.equal(said(healer([], { light: { item: 'torch' } }), dark, true), ' Give Bim a torch (DM tools).', 'the caster has a light: the target is in the dark');
  assert.equal(said(healer([], { cond: { blinded: true } })), '');
  assert.equal(said(healer([]), { ...dark, entities: { b: { name: 'Bim', cond: { invisible: true } } } }), '');
  assert.match(src, /sightHelp\(msg, \{ e: S\?\.entities\[selId\], S, spells: SPELLS, dm: isDM\(\) \}\)/);
});

const { noStartWords, stagedFight } = await imp('adventurepanel.js');
const { newMap } = await imp('shared/map.js');

const floor = Object.fromEntries(Array.from({ length: 40 }, (_, q) => [`${q},0`, { t: 'stone' }]));
const table = (heroAt) => ({ map: newMap({ id: 'm', name: 'Made up', starts: [{ q: 0, r: 0 }], levels: [{ id: 'g', name: 'Ground', z: 0, tiles: floor }] }),
  entities: { f: { id: 'f', side: 'foe', pos: { q: 30, r: 0, z: 0 } }, h: { id: 'h', side: 'party', pos: { q: heroAt, r: 0, z: 0 } } } });
const fights = [{ key: 'a/e', rooms: [], ids: ['f'] }];

test('#2254: a staged fight with no hero near says why there is no Start the fight', () => {
  assert.equal(stagedFight(table(0), fights).plan, null);
  assert.equal(noStartWords(table(0), fights), "Start the fight shows when a hero on the foes' level is within 50 ft of a foe.");
  assert.equal(noStartWords(table(0), [{ ...fights[0], rooms: ['r'] }]), "Start the fight shows when a hero on the foes' level is within 50 ft of a foe or in their room.");
  assert.equal(noStartWords(table(20), fights), '', 'a hero 50 ft away: the button shows');
  assert.equal(noStartWords({ ...table(0), encounter: { round: 1 } }, fights), '', 'a fight is on');
  const dead = table(0); dead.entities.f.dead = true;
  assert.equal(noStartWords(dead, fights), '');
});

const { initTodo } = await imp('todo.js');

test('#2254: a note about a place on the map in play has Show on the map', () => {
  const heard = {}, went = [];
  const mount = { innerHTML: '', hidden: true, addEventListener: (k, f) => { heard[k] = f; }, querySelector: () => null, contains: () => true };
  const card = { n: 1, up: 1, t: 0, kind: 'manual', actor: null, name: 'Water', text: 'The water on Cave stands high (2 hexes).', ids: [], partial: true, at: { map: 'm', level: 'g', q: 1, r: 0, hexes: ['1,0'] } };
  const s = { map: table(0).map, entities: {}, todo: { n: 1, cards: [card] }, settings: {} };
  globalThis.document ??= { body: { classList: { contains: () => false } } };
  const td = initTodo({ mount, state: () => s, isDM: () => true, act: () => {}, toast: () => {}, place: () => {}, show: (at) => went.push(at) });
  td.sync();
  assert.match(mount.innerHTML, />Show on the map</);
  const el = { dataset: { n: '1' } }, b = { dataset: { where: '1' }, closest: (q) => (q === '.todo-card' ? el : null) };
  heard.click({ target: { closest: () => b } });
  assert.deepEqual(went, [card.at]);
  s.map = { ...s.map, id: 'other' };
  td.sync();
  assert.doesNotMatch(mount.innerHTML, /Show on the map/, 'its map is not in play');
});

const { dmStrikeWords } = await imp('hints.js');

test('#2254: the button says what the press does, and no toast speaks of the foe while it is offered', () => {
  assert.equal(dmStrikeWords('Flail', 'Ora', 10), "Walk 10 ft to it, then attack with Flail (Ora's turn)");
  assert.equal(dmStrikeWords('Poison Spray', 'Ora', null, true), "Ready Poison Spray at it (Ora's turn)");
  assert.equal(dmStrikeWords('Mace', 'Ora'), "Attack it with Mace (Ora's turn)");
  assert.match(src, /pl\.cantrip && pl\.weapon\) return \{ \.\.\.out, attack: pl\.cantrip\.name, arms: true \}/);
  assert.match(src, /dmStrikeWords\(dmo\.attack, shownName\(S, dmo\.e\), dmo\.walk, dmo\.arms\)/);
  assert.match(src, /if \(dmStrikeShown\) return void \(\$\('toast'\)\.hidden = true\);[^\n]*\n\s*toast\(`\$\{same \?/);
});
