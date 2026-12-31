// The sheet's standing instructions for the choices after a hit (issue #1384): Divine Smite is listed with Ask / Always / Never and a change is sent as `hitChoices`.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as actionpanel.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'reactionsheet-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (p) => import(pathToFileURL(join(tmp, p)).href);
const RX = await imp('reactionsheet.js');
const { apply } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');
const { derive } = await imp('shared/derive.js');
const { view } = await imp('shared/view.js');

const { CONTENT } = await imp('shared/content/index.js');
const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const PAL = { name: 'Aldric', class: 'paladin', level: 5, abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 16 }, skills: ['athletics', 'persuasion'], armour: 'chain-mail', weapons: ['longsword'], spells: ['bless', 'cure-wounds'] };
function game() {
  const s = newGame(5);
  ok(apply(s, { type: 'addCharacter', record: derive(PAL).record, at: { q: 0, r: 0, z: 0 } }, DM));
  return { s, id: Object.values(s.entities).find((e) => e.name === 'Aldric').id };
}
const sel = (html) => html.match(/<select id="[^"]*" data-hit-set="divine-smite">[\s\S]*?<\/select>/)?.[0];

// #1527: a party character nobody has claimed is asked through the DM, so its default is Ask, as a claimed hero's is (it read Never before).
test('Divine Smite is on the paladin\'s sheet with Ask, Always on a critical hit, Always and Never; an unclaimed hero reads Ask (default)', () => {
  const { s, id } = game(), e = s.entities[id];
  const html = RX.reactionsHtml(s, e, { dm: true });
  assert.match(html, /data-hit="divine-smite"/);
  const s1 = sel(html);
  assert.ok(s1, 'the select is there');
  assert.deepEqual([...s1.matchAll(/<option value="(\w+)"/g)].map((m) => m[1]), ['ask', 'crit', 'always', 'never']);
  assert.match(s1, /<option value="ask" selected>Ask me \(default\)<\/option>/);
  assert.match(s1, /<option value="never">Never<\/option>/);
  assert.match(RX.reactionsHtml(s, e, { panel: true, dm: true }), /id="ap-hit-divine-smite"/, 'the panel copy has its own ids');
});

test('A change is sent as hitChoices, the engine keeps it, and the sheet reads it back', () => {
  const { s, id } = game(), sent = [], sv = { dataset: { hitSet: 'divine-smite' }, value: 'never' };      // not the default (#1527: it set `ask`, which was not the default then)
  RX.bindReactions({ querySelectorAll: (q) => (q === '[data-hit-set]' ? [sv] : []) }, s.entities[id], (a) => sent.push(a));
  sv.onchange();
  assert.deepEqual(sent, [{ type: 'hitChoices', actor: id, set: { 'divine-smite': 'never' } }]);
  ok(apply(s, sent[0], DM));
  assert.match(sel(RX.reactionsHtml(s, s.entities[id], { dm: true })), /<option value="never" selected>Never<\/option>/);
});

test('A claimed hero\'s own view: Ask is the default, and what the player set is read from the reactions sent with the view', () => {
  const { s, id } = game();
  s.entities[id].owner = 'pat';
  const PL = { role: 'player', userId: 'pat' };
  let v = view(s, PL);
  assert.match(sel(RX.reactionsHtml(v, v.entities[id])), /<option value="ask" selected>Ask me \(default\)<\/option>/);
  ok(apply(s, { type: 'hitChoices', actor: id, set: { 'divine-smite': 'always' } }, PL));
  v = view(s, PL);
  assert.match(sel(RX.reactionsHtml(v, v.entities[id])), /<option value="always" selected>Always, when it fits<\/option>/);
});

test('A creature with no choice after a hit has no such row', () => {
  const s = newGame(5), any = Object.values(s.entities).find((e) => e.id === 'fighter');
  assert.doesNotMatch(RX.reactionsHtml(s, any, { dm: true }), /data-hit-set/);
});

test('a reroll or an added die says which rolls its own data is for: a failed ability check is not a failed saving throw (#2392)', () => {
  const { s, id } = game(), e = structuredClone(s.entities[id]), f = (cls, x) => CONTENT.classes[cls].features.find((y) => y.id === x);
  const words = (feat) => { e.feats = [{ id: feat.id, name: feat.name, ...feat.grants }]; return RX.reactionsHtml(s, e, { dm: true }).match(/<div class="rx rx-free"[\s\S]*?<small>([^<]*)<\/small>/)[1].split(' · ')[0]; };
  assert.equal(words(f('fighter', 'tactical-mind')), 'when you fail an ability check');
  assert.equal(words(f('fighter', 'indomitable')), 'when you fail a saving throw');
  assert.equal(words(f('rogue', 'stroke-of-luck')), 'when you fail an ability check, a saving throw or an attack roll');
  assert.equal(words(CONTENT.classes.bard.subclass.features.find((y) => y.id === 'peerless-skill')), 'when you fail an ability check or an attack roll');
  assert.equal(words(CONTENT.classes.warlock.subclass.features.find((y) => y.id === 'dark-ones-own-luck')), 'once you see the roll for an ability check or a saving throw');
});
