// The Reactions tab's summary (docs/specs/player-screen.md, Decision 2; #1954): one line to a reaction, "Shield · asks you", "Opportunity Attack · always", and a Change button
// that opens today's selects in place. The sheet keeps its selects. The client imports the rules as ./shared, so the test lays the two side by side, as reactionsheet.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'reactions-summary-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const imp = (p) => import(pathToFileURL(join(tmp, p)).href);
const RX = await imp('reactionsheet.js');
const { apply } = await imp('shared/engine.js');
const { newGame } = await imp('shared/scenario.js');
const { derive } = await imp('shared/derive.js');

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
const WREN = { name: 'Wren', class: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['shield'] };
function game(set = {}) {
  const s = newGame(5);
  const id = ok(apply(s, { type: 'addCharacter', record: derive(WREN).record, at: { q: 0, r: 0, z: 0 } }, DM)).events.find((e) => e.id)?.id ?? Object.values(s.entities).find((e) => e.name === 'Wren').id;
  const e = Object.values(s.entities).find((x) => x.name === 'Wren');
  if (Object.keys(set).length) ok(apply(s, { type: 'reactions', actor: e.id, set }, DM));
  return { s, e: s.entities[e.id], id };
}
const text = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

test('the words of an instruction', () => {
  assert.equal(RX.reactionWords('ask'), 'asks you');
  assert.equal(RX.reactionWords('always'), 'always');
  assert.equal(RX.reactionWords('never'), 'never');
  assert.equal(RX.reactionWords('miss'), 'only if it turns a hit into a miss');
  assert.equal(RX.reactionLine({ name: 'Shield', now: 'ask' }), 'Shield \u00b7 asks you');
  assert.equal(RX.reactionLine({ name: 'Opportunity Attack', now: 'always' }), 'Opportunity Attack \u00b7 always');
});

test('the panel shows one line to a reaction and a Change button, and no select for them', () => {
  const { s, e } = game({ shield: 'ask' });
  const html = RX.reactionsHtml(s, e, { panel: true });
  const lines = [...html.matchAll(/<li data-rx-line="([^"]+)">([^<]*)<\/li>/g)].map((m) => [m[1], m[2]]);
  assert.deepEqual(lines.map((l) => l[0]).sort(), ['opportunity-attack', 'shield']);
  assert.ok(lines.some((l) => l[1] === 'Shield \u00b7 asks you'), JSON.stringify(lines));
  assert.ok(lines.some((l) => l[1] === 'Opportunity Attack \u00b7 always'), JSON.stringify(lines));
  assert.match(html, /<button type="button" class="rx-change" data-rx-change="open" aria-expanded="false">Change<\/button>/);
  assert.ok(!/data-rx-set=/.test(html), 'the selects are not drawn until Change');
});

test('Change opens the selects in place, with Done to fold them back', () => {
  const { s, e } = game({ shield: 'always' });
  const html = RX.reactionsHtml(s, e, { panel: true, edit: true });
  assert.deepEqual([...html.matchAll(/data-rx-set="([^"]+)"/g)].map((m) => m[1]).sort(), ['opportunity-attack', 'shield']);
  assert.match(html, /data-rx-change="close"[^>]*>Done</);
  assert.ok(!/data-rx-line=/.test(html) && !/data-rx-change="open"/.test(html));
  assert.match(html, /<select id="ap-rx-shield"/, 'today\'s selects, with the panel\'s ids');
});

test('the status line stays on top in a fight, and the sheet keeps its selects and no summary', () => {
  const { s, e } = game();
  ok(apply(s, { type: 'startEncounter', center: e.pos }, DM));
  const html = RX.reactionsHtml(s, s.entities[e.id], { panel: true });
  assert.match(text(html), /^Reaction this round: (ready|spent|not available) Opportunity Attack/);
  assert.ok(html.indexOf('data-rx-status') < html.indexOf('data-rx-sum'));
  const sheet = RX.reactionsHtml(s, s.entities[e.id], {});
  assert.ok(/data-rx-set="shield"/.test(sheet) && !/data-rx-sum/.test(sheet) && !/rx-change/.test(sheet));
});

test('the rest of the tab is not summarised: the choices after a hit keep their selects', () => {
  const s = newGame(5);
  ok(apply(s, { type: 'addCharacter', record: derive({ name: 'Aldric', class: 'paladin', level: 5, abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 10, cha: 16 }, skills: ['athletics', 'persuasion'], armour: 'chain-mail', weapons: ['longsword'] }).record, at: { q: 0, r: 0, z: 0 } }, DM));
  const e = Object.values(s.entities).find((x) => x.name === 'Aldric');
  const html = RX.reactionsHtml(s, e, { panel: true });
  assert.match(html, /data-hit-set="divine-smite"/);
});

// #1988: Change brings the editor's first row to the top of the scrolling pane (the summary may have been scrolled so only its button showed).
test('opening Change asks for the editor to be brought into view, once, and the rule leaves a margin', async () => {
  const { readFileSync } = await import('node:fs');
  const { s, e } = game({ shield: 'ask' });
  const calls = [];
  const el = (cls) => ({ scrollIntoView: (o) => calls.push([cls, o]) });
  const btn = { listeners: [], addEventListener(t, f) { if (t === 'click') this.listeners.push(f); } };
  const first = el('rx');
  const root = { querySelectorAll: (q) => (q === '[data-rx-change="open"]' ? [btn] : []), querySelector: (q) => (q === '.rx' ? first : null) };
  RX.bindReactions(root, e, () => {});
  assert.equal(calls.length, 0, 'a bind alone scrolls nothing');
  RX.bindReactions(root, e, () => {});
  assert.equal(calls.length, 0, 'a redraw alone scrolls nothing');
  btn.listeners[0]();                                   // the click on Change, before the panel redraws
  assert.equal(calls.length, 0, 'not before the editor is drawn');
  RX.bindReactions(root, e, () => {});                  // the redraw with the selects
  assert.equal(calls.length, 0, 'a frame later, after the focus has moved to Done');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(calls.length, 1);
  assert.equal(calls[0][1].block, 'start');
  RX.bindReactions(root, e, () => {}); await new Promise((r) => setTimeout(r, 60));
  assert.equal(calls.length, 1, 'a later redraw (a select changed) does not move the pane again');
  assert.match(readFileSync(join(here, '../style.css'), 'utf8'), /#ap-reactions \.rx[^{]*\{ scroll-margin-top: \d+px; \}/);
  assert.ok(s);
});
