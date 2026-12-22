// #1751 (queue P4): what the Character screen says on a phone. Pure: no page. A spell that takes longer than a turn to cast is greyed in a fight (so it is not a quick action nor noise); a spell
// aimed at a creature the caster can see keeps its row, greyed, with the reason, when the caster cannot see anyone (darkness, Blinded) and does not vanish; the status line's slot counts
// have a short form; a row that scrolls sideways says which edge has more. The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as groups.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'phone-sheet-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const AP = await import(pathToFileURL(join(tmp, 'actionpanel.js')));
const { groupsFor, panelContext, spellRow, spellWhy, needsSight, rangeIssue, statusHtml, edgeClasses } = AP;
// #2020 (T1b): the turn line's quick actions are gone; what is offered and usable in Attack and Cast is what they were drawn from.
const usableNow = (G) => G.groups.filter((g) => g.id === 'attacks' || g.id === 'spells').flatMap((g) => g.offered).filter((r) => ['arm', 'strike', 'spell'].includes(r.kind) && !r.why);
const { apply, current } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));
const { SPELLS } = await import(pathToFileURL(join(tmp, 'shared/content/index.js')));

const DM = { role: 'dm', userId: 'dm' };
const ok = (r) => { assert.ok(r.ok, r.error); return r; };
function turnOf(who, seed = 7) {
  const s = newGame(seed);
  ok(apply(s, { type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }, DM));
  for (let i = 0; i < 40 && current(s) !== who; i++) ok(apply(s, { type: 'endTurn', actor: current(s) }, DM));
  assert.equal(current(s), who, `${who} gets a turn`);
  return s;
}
const G = (s, id) => { const e = s.entities[id], ctx = panelContext(s, e, { dm: true }); return groupsFor(s, e, ctx, { dm: true }); };
const castRows = (g) => g.groups.find((x) => x.id === 'spells')?.offered ?? [];

test('a casting time of a minute or more is greyed in a fight, with the engine\'s words, and is no quick action', () => {
  const s = turnOf('wizard'), e = s.entities.wizard;
  const longer = ['geas', 'hallow', 'planar-binding'].filter((id) => SPELLS[id] && !['action', 'bonus', 'reaction', 'free'].includes(SPELLS[id].time));
  assert.ok(longer.length >= 2, `the SRD has spells that take a minute or more: ${longer}`);
  e.spells.push(...longer);
  e.slotsMax = { 1: 9, 2: 9, 3: 9, 4: 9, 5: 9 }; e.slots = { ...e.slotsMax };
  for (const id of longer) {
    assert.match(spellWhy(s, e, SPELLS[id]), /takes longer than a turn to cast, so it can't be cast during a fight/, id);
    assert.ok(!castRows(G(s, 'wizard')).some((r) => r.spell === id), `${id} is not offered in a fight`);
  }
  const q = usableNow(G(s, 'wizard'));
  assert.ok(q.length > 0 && q.every((r) => !longer.includes(r.spell)), `what is usable: ${q.map((r) => r.label)}`);
  // With the Action spent nothing usable is left, and the long spells do not stand in for it.
  s.encounter.budget.action = 0; s.encounter.budget.bonus = 0;
  assert.deepEqual(usableNow(G(s, 'wizard')).map((r) => r.label), [], 'a spent turn has nothing usable to offer');
  // Out of a fight the same spell is a row with no such reason.
  const free = newGame(7), fe = free.entities.wizard;
  fe.spells.push(...longer); fe.slotsMax = { 1: 9, 2: 9, 3: 9, 4: 9, 5: 9 }; fe.slots = { ...fe.slotsMax };
  for (const id of longer) assert.doesNotMatch(spellWhy(free, fe, SPELLS[id]), /longer than a turn/, `${id} out of a fight`);
});

// A wizard on its turn with Hold Person (a creature the caster can see) in the dark valley, goblins within its range.
function dark() {
  const s = turnOf('wizard'), e = s.entities.wizard;
  e.spells.push('hold-person'); e.slotsMax = { 1: 9, 2: 9, 3: 9 }; e.slots = { 1: 9, 2: 9, 3: 9 };
  const foe = Object.values(s.entities).find((x) => x.side === 'foe' && !x.dead);
  e.pos = { q: foe.pos.q - 2, r: foe.pos.r, z: foe.pos.z };
  return { s, e, foe };
}
test('Hold Person needs a creature the caster can see: lit, it is a plain row; dark, it stays on the list greyed and says why', () => {
  assert.ok(needsSight(SPELLS['hold-person']), 'its entry says "a creature you can see"');
  assert.ok(!needsSight(SPELLS['fire-bolt']), 'a spell attack does not');
  const { s, e } = dark();
  const lit = spellRow(s, e, 'hold-person');
  assert.equal(lit.why, '', 'in the light it can be cast');
  assert.ok(!lit.keep && !lit.sight);
  for (const l of s.map.levels) l.light = 'dark';
  s.settings.sight = 'light';
  const row = spellRow(s, e, 'hold-person');
  assert.match(row.why, /can't see anyone within 60 ft \(too dark to see: sight needs light\): Hold Person needs a creature the caster can see\./);
  assert.ok(row.keep && row.sight, 'kept on the list in a fight');
  const cast = G(s, 'wizard');
  assert.ok(castRows(cast).some((r) => r.spell === 'hold-person' && r.why), 'a fight still offers the row, greyed');
  assert.ok(!usableNow(cast).some((r) => r.spell === 'hold-person'), 'but not as a usable one');
  const tip = cast.groups.find((g) => g.id === 'spells').tip;
  assert.ok(tip && !/Hold Person/.test(tip), `the Cast bar's tip names what can be done, not the greyed spell: ${tip}`);
});

test('a Blinded caster is told it is Blinded; with nobody in range the reason stays "Nobody within" and the row is left out of a fight', () => {
  const { s, e, foe } = dark();
  e.cond.blinded = true;
  const blind = spellRow(s, e, 'hold-person');
  assert.match(blind.why, new RegExp(`${e.name} is Blinded and can't see: Hold Person needs a creature the caster can see\\.`));
  assert.ok(blind.keep);
  delete e.cond.blinded;
  for (const x of Object.values(s.entities)) if (x.id !== e.id) x.pos = { q: e.pos.q + 40, r: e.pos.r, z: 0 };
  const far = spellRow(s, e, 'hold-person');
  assert.equal(far.why, 'Nobody within 60 ft.');
  assert.ok(!far.keep && !far.sight, 'nobody is there to be seen: not a sight problem');
  assert.ok(!castRows(G(s, 'wizard')).some((r) => r.spell === 'hold-person'), 'left out of a fight as before');
  assert.equal(rangeIssue(s, e, SPELLS['fire-bolt']).sight, false);
  void foe;
});

test('the status line: slot counts carry a short form, the long words stay for a screen reader', () => {
  const s = newGame(7), e = s.entities.wizard;
  const html = statusHtml(s, e, { mine: true, full: true });
  const l1 = `${e.slots[1]}/${e.slotsMax[1]}`;
  assert.ok(html.includes(`<span class="sl-long">Level 1 slots ${l1}</span>`), 'the long words are there');
  assert.ok(html.includes(`<span class="sl-short" aria-hidden="true">L1 ${l1}</span>`), 'and the short form, hidden from a screen reader');
});

test('edgeClasses: a sideways row says which edge has more', () => {
  const el = (scrollWidth, clientWidth, scrollLeft) => { const on = new Set(); return { scrollWidth, clientWidth, scrollLeft, classList: { toggle: (c, v) => (v ? on.add(c) : on.delete(c)), on } }; };
  const a = el(300, 360, 0); edgeClasses(a); assert.deepEqual([...a.classList.on], [], 'it all fits: no fade');
  const b = el(800, 360, 0); edgeClasses(b); assert.deepEqual([...b.classList.on], ['more-r']);
  const c = el(800, 360, 200); edgeClasses(c); assert.deepEqual([...c.classList.on].sort(), ['more-l', 'more-r']);
  const d = el(800, 360, 440); edgeClasses(d); assert.deepEqual([...d.classList.on], ['more-l']);
});

// #2020 T3: the list is the only thing that scrolls up and down; a filter is at least 44 px and the chosen one is filled and ticked, not a colour alone.
test('the sheet is one list under filters: the list scrolls, a filter is 44 px, the chosen one has a tick', () => {
  const css = readFileSync(join(here, '../actionpanel.css'), 'utf8');
  assert.match(css, /#sheet\.pin #ap-list \{[^}]*overflow-y: auto/);
  assert.match(css, /button\.ap-flt \{[^}]*min-width: 44px; min-height: 44px;/);
  assert.match(css, /button\.ap-flt\[aria-checked="true"\] \.ap-tick \{ visibility: visible; \}/);
  assert.doesNotMatch(css, /\.ap-bar\b|#ap-feats|data-fold/, 'the bars, tiles and feature chips are gone');
});

// docs/specs/menu.md, Decision 2 (M3): one who plays more than one character switches with the round symbols at the top of the sheet.
test('the sheet has the symbols of my characters at its top: drawn from the menu\'s rows, only with more than one, and a tap picks that character', () => {
  const html = readFileSync(join(here, '../index.html'), 'utf8'), ap = readFileSync(join(here, '../actionpanel.js'), 'utf8'), app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(html, /<header id="drawer-head">\s*<!--[^>]*-->\s*<div id="c-chars" role="group" aria-label="Your characters" hidden><\/div>/, 'the first thing in the head of the sheet, before its name');
  assert.match(readFileSync(join(here, '../actionpanel.css'), 'utf8'), /#drawer:not\(\[data-leaf="sheet"\]\) #c-chars \{ display: none; \}/, 'no other page has them');
  assert.match(ap, /box\.hidden = all\.length < 2;/, 'with one character there is nothing to switch to');
  assert.match(ap, /data-char="\$\{esc\(c\.id\)\}" aria-pressed="\$\{c\.sel \? 'true' : 'false'\}" aria-label="\$\{esc\(c\.name\)\}"/, 'each is a button with the character\'s name');
  assert.match(ap, /const b = ev\.target\.closest\('\[data-char\]'\); if \(b\) ctx\.pickChar\?\.\(b\.dataset\.char\);/);
  assert.match(app, /const sheetChars = \(\) => \[\.\.\.\$\('party'\)\.querySelectorAll\('\.pr\[data-id\]'\)\]\.filter\(\(b\) => !b\.querySelector\('\.pr-pre'\)\)/, 'the rows the list has, less a character nobody has taken yet');
});
