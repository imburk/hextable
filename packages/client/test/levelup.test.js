// "Level up" where the player is looking (issue #672): when a character's experience reaches the next level, and the words for why a
// button is off. The engine's `levelUp` is the DM's alone; these words come from what the page is given and name no rule of their own.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'levelup-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { levelReady, levelUpWhy, levelUpHtml, levelUpChip, levelWho, levelKey, levelCardHtml, ask, askText, askedFor, canAsk } = await import(pathToFileURL(join(tmp, 'levelup.js')));
const { apply } = await import(pathToFileURL(join(tmp, 'shared/engine.js')));
const { newGame } = await import(pathToFileURL(join(tmp, 'shared/scenario.js')));

const DM = { role: 'dm', userId: 'dm' };

test('a starter is ready for level 2 at 300 XP, not before; a monster never is', () => {
  const s = newGame(5), f = s.entities.fighter;
  assert.equal(levelReady(f), false, 'no XP recorded yet');
  f.xp = 299; assert.equal(levelReady(f), false);
  f.xp = 300; assert.equal(levelReady(f), true);
  assert.equal(levelReady(s.entities.m1), false);
});

test('the DM can level up a ready starter; the reason is empty and the button is live', () => {
  const s = newGame(5), f = s.entities.fighter; f.xp = 300;
  assert.equal(levelUpWhy(s, f, { dm: true }), '');
  const html = levelUpHtml(s, f, { dm: true });
  assert.match(html, /Brenna can reach level 2\./);
  assert.match(html, /<button type="button" class="lu-go" data-levelup="fighter">Level up Brenna<\/button>/);
  assert.doesNotMatch(html, /disabled|lu-why/);
});

test('a player sees the line, the reason as text, and one live button that asks the DM, never a Level up button (#1911, #1944)', () => {
  const s = newGame(5), f = s.entities.fighter; f.xp = 300;
  const html = levelUpHtml(s, f, { dm: false, tag: 'cc' });
  assert.match(html, /Brenna can reach level 2\./);
  assert.match(html, /<button type="button" class="lu-ask" data-asklevel="fighter">Ask the DM to level up Brenna<\/button>/);
  assert.doesNotMatch(html, /data-levelup|lu-go|disabled/, 'the DM does the levelling: nothing that looks like it, nothing faded');
  assert.match(html, /<p class="lu-why" id="cc-why-fighter">Only the DM levels a character up at this table\. Ask your DM\.<\/p>/);
});

test('nothing is drawn for a character that is not ready', () => {
  const s = newGame(5);
  assert.equal(levelUpHtml(s, s.entities.fighter, { dm: true }), '');
});

test('it says why in the middle of a fight, for a character typed in by hand, and at level 20', () => {
  const s = newGame(5), f = s.entities.fighter; f.xp = 300;
  apply(s, { type: 'startEncounter', center: s.entities.m1.pos, radius: 40 }, DM);
  assert.match(levelUpWhy(s, f, { dm: true }), /can't level up in the middle of a fight\. It waits until the fight is over\./);
  const t = newGame(5), r = t.entities.rogue; delete r.sheet; r.xp = 300;
  assert.match(levelUpWhy(t, r, { dm: true }), /typed in by hand and has no build sheet/);
  const w = newGame(5), g = w.entities.wizard; g.level = 20; g.xp = 355000;
  assert.match(levelUpWhy(w, g, { dm: true }), /level 20/);
  assert.match(levelUpHtml(t, r, { dm: true }), /disabled/, 'the DM keeps the button, off, for a reason the DM can mend');
});

test('a name with markup in it is escaped', () => {
  const s = newGame(5), f = s.entities.fighter; f.xp = 300; f.name = '<b>"Bren"</b>';
  const html = levelUpHtml(s, f, { dm: true });
  assert.doesNotMatch(html, /<b>/); assert.match(html, /&lt;b&gt;/);
});

test('the character card chip: a live button for the DM, an off one with the reason for a player, nothing in a fight or when not ready', () => {
  const s = newGame(5), f = s.entities.fighter;
  assert.equal(levelUpChip(s, f, { dm: true }), '');
  f.xp = 300;
  const dm = levelUpChip(s, f, { dm: true });
  assert.match(dm, /Level 2 is ready/); assert.match(dm, /aria-label="Level up Brenna"/); assert.doesNotMatch(dm, /disabled/);
  const pl = levelUpChip(s, f, { dm: false });
  assert.doesNotMatch(pl, /data-levelup|lu-go|disabled/, '#1911: no faded button for a player'); assert.match(pl, /data-asklevel="fighter"/); assert.match(pl, /Level 2 is ready/); assert.match(pl, /id="chip-why-fighter">Only the DM levels a character up at this table\. Ask your DM\./);
  apply(s, { type: 'startEncounter', center: s.entities.m1.pos, radius: 40 }, DM);
  assert.equal(levelUpChip(s, f, { dm: true }), '', 'nothing on the card in a fight');
});

test('the level card (#1250): who it names, for the DM and for a player, and when it keeps quiet', () => {
  const s = newGame(5), f = s.entities.fighter, r = s.entities.rogue;
  assert.deepEqual(levelWho(s, { dm: true }), [], 'nobody ready');
  f.xp = 300; r.xp = 300; f.owner = 'p1'; r.owner = 'p2';
  assert.deepEqual(levelWho(s, { dm: true, userId: 'dm' }).map((e) => e.id).sort(), ['fighter', 'rogue'], 'the DM sees every party character, wherever the XP came from');
  assert.deepEqual(levelWho(s, { dm: false, userId: 'p1' }).map((e) => e.id), ['fighter'], 'a player sees only their own');
  assert.deepEqual(levelWho(s, { dm: false, userId: 'p3' }), []);
  const gone = new Set([levelKey(f)]);
  assert.deepEqual(levelWho(s, { dm: true, userId: 'dm', dismissed: gone }).map((e) => e.id), ['rogue'], 'a dismissed one stays away');
  f.level = 2; f.xp = 900;
  assert.equal(levelWho(s, { dm: true, userId: 'dm', dismissed: gone }).some((e) => e.id === 'fighter'), true, 'the next level asks again');
  f.xp = 300; f.level = 1;
  apply(s, { type: 'startEncounter', center: s.entities.m1.pos, radius: 40 }, DM);
  assert.deepEqual(levelWho(s, { dm: true, userId: 'dm' }).filter((e) => s.encounter.order.some((o) => o.id === e.id)), [], 'not in a fight');
});

test('the level card html: one live button for the DM; off with the reason for a player; a dismiss button of 44 px class', () => {
  const s = newGame(5), f = s.entities.fighter; f.xp = 300;
  const dm = levelCardHtml(s, [f], { dm: true });
  assert.match(dm, /data-levelup="fighter" aria-label="Level up Brenna">Level up</); assert.match(dm, /data-lc="close"/); assert.doesNotMatch(dm, /disabled/);
  const pl = levelCardHtml(s, [f], { dm: false });
  assert.doesNotMatch(pl, /data-levelup|lu-go|disabled/, '#1911: no faded button for a player'); assert.match(pl, /data-asklevel="fighter"/); assert.match(pl, /data-lc="close"/, 'the x stays'); assert.match(pl, /Brenna: level 2/); assert.match(pl, /Ask your DM\./);
});

// ---- Ask the DM (#1944) ----
// What has been asked is kept by the module for the tab, so each test here asks for a character of its own.
const hx = (s, over = {}) => { const sent = []; return { sent, state: s, act: (a) => { sent.push(a); return apply(s, a, { role: 'player', userId: 'p1' }); }, link: { known: true, state: 'good' }, ...over }; };

test('the note a player sends is the existing note action to the DM, in the words the spec names; it works through apply()', () => {
  const s = newGame(5), c = s.entities.cleric; c.xp = 300;
  assert.equal(askText(c), 'Odessa has 300 XP and is ready for level 2.');
  const h = hx(s);
  assert.equal(ask('cleric', h), true);
  assert.deepEqual(h.sent, [{ type: 'note', to: 'dm', text: 'Odessa has 300 XP and is ready for level 2.' }]);
  assert.equal(s.timeline.at(-1).type, 'privateNote');
  assert.equal(s.timeline.at(-1).to, 'dm');
});

test('after asking, every draw says "Asked." and the reason and the button are gone; the next level asks again', () => {
  const s = newGame(5), r = s.entities.rogue; r.xp = 300;
  assert.equal(askedFor(r), false);
  assert.equal(ask('rogue', hx(s)), true);
  for (const html of [levelUpHtml(s, r, { dm: false }), levelUpChip(s, r, { dm: false }), levelCardHtml(s, [r], { dm: false })]) {
    assert.match(html, /<span class="lu-asked" role="status" tabindex="-1">Asked\. Your DM levels Pip up\.<\/span>/);
    assert.doesNotMatch(html, /data-asklevel|lu-why/);
  }
  const h = hx(s); assert.equal(ask('rogue', h), false, 'a second tap sends nothing'); assert.deepEqual(h.sent, []);
  r.level = 2; r.xp = 900;
  assert.equal(askedFor(r), false, 'level 3 is a new question');
  assert.match(levelUpHtml(s, r, { dm: false }), /data-asklevel="rogue"/);
});

test('nothing is sent for a character that is not ready, and a lost link says so and does not claim "Asked."', () => {
  const s = newGame(5), w = s.entities.wizard;
  const h = hx(s);
  assert.equal(ask('wizard', h), false); assert.deepEqual(h.sent, [], 'not ready: no note');
  w.xp = 300;
  const lost = hx(s, { link: { known: true, state: 'lost' } });
  assert.equal(ask('wizard', lost), false);
  assert.equal(lost.sent.length, 1, 'act was called (it tells the player the link is lost)');
  assert.equal(askedFor(w), false);
  assert.match(levelUpHtml(s, w, { dm: false }), /data-asklevel="wizard"/, 'the button stays');
});

test('who is offered the button: not the DM, not in a fight, and, when told who is looking, only the owner', () => {
  const s = newGame(5), f = s.entities.fighter; f.xp = 300; f.owner = 'p1';
  assert.equal(canAsk(s, f, { dm: true }), false);
  assert.equal(canAsk(s, f, { dm: false }), true);
  assert.equal(canAsk(s, f, { dm: false, me: 'p1' }), true);
  assert.equal(canAsk(s, f, { dm: false, me: 'p2' }), false);
  assert.doesNotMatch(levelUpHtml(s, f, { dm: false, me: 'p2' }), /data-asklevel/);
  assert.match(levelUpHtml(s, f, { dm: false, me: 'p2' }), /Only the DM levels/, 'the words stay');
  assert.doesNotMatch(levelUpHtml(s, f, { dm: true }), /data-asklevel/);
  apply(s, { type: 'startEncounter', center: s.entities.m1.pos, radius: 40 }, DM);
  assert.equal(canAsk(s, f, { dm: false }), false, 'in a fight the DM waits: no ask');
});

test('the level card of a player carries the ask button with the id of the character', () => {
  const s = newGame(5), g = s.entities.fighter; g.xp = 300;
  assert.match(levelCardHtml(s, [g], { dm: false, me: 'p1' }), /class="lu-ask" data-asklevel="fighter"/);
});

test('the rewards card offers the ask only for the hero its player owns (#1944)', () => {
  const s = newGame(5), f = s.entities.fighter, r = s.entities.rogue; f.owner = 'p1'; r.owner = 'p2';
  for (const e of [f, r]) { e.level = 3; e.xp = 2700; }      // level 4 is ready: no other test asks for it (what was asked is kept for the tab, by character and level)
  const card = (e, me) => levelUpHtml(s, e, { dm: false, tag: 'cc', me });      // what conclusion.js draws for a row of the card
  assert.match(card(f, 'p1'), /data-asklevel="fighter"/, 'their own hero: the ask');
  assert.doesNotMatch(card(r, 'p1'), /data-asklevel/, 'a hero another player owns: no ask');
  assert.match(card(r, 'p1'), /Only the DM levels/, 'the words of why stay');
  assert.match(card(r, 'p2'), /data-asklevel="rogue"/);
  assert.doesNotMatch(levelUpHtml(s, f, { dm: true, tag: 'cc', me: 'p1' }), /data-asklevel/, 'the DM never asks');
});

test('conclusion.js hands levelUpHtml the viewer, and app.js gives conclusion.js and the sheet theirs (read out of the files)', () => {
  const con = readFileSync(join(here, '../conclusion.js'), 'utf8'), app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(con, /levelUpHtml\(st, e, \{ dm: ctx\.isDM\(\), tag: 'cc', me: ctx\.userId\?\.\(\) \?\? null \}\)/);
  assert.match(app, /initConclusion\(\{ act, state: \(\) => S, isDM, userId: \(\) => T\?\.you\?\.userId \?\? null,/);
  assert.match(app, /levelUpHtml\(S, e, \{ dm: isDM\(\), tag: 'sheet', me: T\?\.you\?\.userId \?\? null \}\)/);
});

test('the character card chip offers the ask only to the owner, and actionpanel.js hands it the viewer (#1944)', () => {
  const s = newGame(5), f = s.entities.fighter; f.xp = 300; f.owner = 'p1';
  assert.match(levelUpChip(s, f, { dm: false, me: 'p1' }), /data-asklevel="fighter"/);
  assert.doesNotMatch(levelUpChip(s, f, { dm: false, me: 'p2' }), /data-asklevel/);
  const ap = readFileSync(join(here, '../actionpanel.js'), 'utf8'), app = readFileSync(join(here, '../app.js'), 'utf8');
  assert.match(ap, /levelUpChip\(S, e, \{ dm: ctx\.isDM\(\), me: ctx\.userId\?\.\(\) \?\? null \}\)/);
  assert.match(app, /initActionPanel\(\{ userId: \(\) => T\?\.you\?\.userId \?\? null,/);
});

test('the level card lies over nothing of the atlas or the road scene: while one shows, the card is a part of it, under its head (#2392)', async () => {
  const { cardHome } = await import(pathToFileURL(join(tmp, 'levelup.js')));
  const main = {}, after_ = {}, atlas = { hidden: true, querySelector: () => main }, scene = { hidden: true }, strip = { hidden: false, parentElement: scene, nextElementSibling: after_ };
  const doc = { body: {}, getElementById: (id) => ({ atlas, scene, 'sc-journey': strip })[id] ?? null };
  assert.deepEqual(cardHome(doc), [doc.body, null], 'a strip inside a hidden scene is not shown');
  scene.hidden = false; assert.deepEqual(cardHome(doc), [scene, after_]);
  atlas.hidden = false; assert.deepEqual(cardHome(doc), [atlas, main], 'the atlas lies over the scene');
  atlas.hidden = true; strip.hidden = true; assert.deepEqual(cardHome(doc), [doc.body, null]);
});
