// #2345: on the DM's wide screen Turns opens by itself when a fight starts. `opensTurns` (tracker.js) says when; the drawer's and the app's wiring is pinned in the
// source, and the smoke pass dmhero plays it in a browser.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// The client imports the rules as ./shared, so the two are laid side by side as tracker.test.js does.
const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'turnorder-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { opensTurns, TURNS_ROOM } = await import(pathToFileURL(join(tmp, 'tracker.js')));

const desk = { event: 'encounterStart', dm: true, width: 1280, height: 800, fight: 1 };
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('it opens on the DM\'s wide screen when a fight starts', () => {
  assert.equal(opensTurns(desk), true);
  assert.equal(opensTurns({ ...desk, width: TURNS_ROOM }), true);
  assert.equal(opensTurns({ ...desk, fight: 2, done: 1 }), true, 'the next fight opens it again');
});

test('phones, tablets held upright, players and solo games stay as they are', () => {
  for (const [why, more] of Object.entries({
    phone: { width: 390, height: 844 }, 'phone on its side': { width: 844, height: 390 }, 'narrow desk': { width: TURNS_ROOM - 1 },
    'tablet held upright': { width: 1180, height: 1400 }, player: { dm: false }, solo: { solo: true },
  })) assert.equal(opensTurns({ ...desk, ...more }), false, why);
});

test('not with another screen out, while aiming, under a question, with the setting off, or twice in one fight', () => {
  for (const [why, more] of Object.entries({
    'another screen': { screen: true }, aiming: { aiming: true }, question: { question: true }, 'setting off': { wanted: false }, 'closed earlier in this fight': { done: 1 },
  })) assert.equal(opensTurns({ ...desk, ...more }), false, why);
});

test('a rejoin in the middle of a fight opens nothing: only the fight\'s start does', () => {
  for (const event of [undefined, 'turn', 'joined', 'map', 'undone']) assert.equal(opensTurns({ ...desk, event }), false, String(event));
  const app = read('app.js'), at = app.indexOf("if (ev.type === 'encounterStart' && isDM()) turnsByItself(ev);");
  assert.ok(at > 0 && at < app.indexOf('isDM() && followTurn()) lookAtFight();'), 'called from the start\'s own beat, before the camera looks');
});

test('the setting is this device\'s, on unless turned off, and in Setup', () => {
  assert.match(read('app.js'), /wanted: prefs\.get\('hextable\.turnsOnFight'\) !== false/);
  assert.match(read('settings.js'), /prefs\.set\('hextable\.turnsOnFight', ev\.target\.checked\)/);
  assert.match(read('index.html'), /<input type="checkbox" id="set-turnorder" checked> Open the turn order when a fight starts</);
});

test('what opened by itself stands beside the map: no dimmed map, no Tab trap, gone with the fight', () => {
  const drawer = read('drawer.js');
  assert.match(drawer, /const modal = open && !standing;/);
  assert.match(drawer, /scrim\.hidden = !modal;/);
  assert.match(drawer, /ev\.key === 'Tab' && isOpen && !held && !standing/);
  assert.match(drawer, /if \(standing && S && !S\.encounter\) close\(false\);/);
});

test('what stands holds nothing back: it counts as shut for notices and cards, shows the waiting count, and stays under a question', () => {
  const drawer = read('drawer.js'), css = read('style.css');
  assert.match(drawer, /classList\.toggle\('drawer-open', modal\)/, 'to-do toasts (todo.js) and the Your table card (quickentry.css, hostcard.js) look at drawer-open');
  assert.match(drawer, /classList\.toggle\('drawer-standing', open && standing\)/);
  assert.match(drawer, /w\.hidden = !\(open && standing && n\)/, 'the count at the head only while it stands');
  assert.match(drawer, /held = !!\(S && \(S\.prompt \|\| S\.pending\)\) && !standing && !document\.querySelector\?\.\('#di\.di-folded'\);/);      // #2430: a dice question folded to its line holds nothing
  assert.ok(css.includes('body.drawer-standing[data-drawer="left"] :is(#toast, #rp-wait, #mill-card, .host-card)'));
  assert.match(css, /body\.drawer-standing\[data-drawer="left"\] #rp \{ left: var\(--join-col\); \}/);
  assert.match(read('index.html'), /<button type="button" id="drawer-waiting" hidden>/);
});
