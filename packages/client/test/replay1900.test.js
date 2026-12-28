// #1900: three small things from the replay KT25 (17 Dec): the End form chip's card, the tide's words, and what a healer who cannot see is told.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, cpSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { formButtons } from '../formbuttons.js';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'replay1900-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const L = await import(pathToFileURL(join(tmp, 'logview.js')));
const { tideWords } = await import(pathToFileURL(join(tmp, 'water.js')));
const { sightHelp, touchHealers } = await import(pathToFileURL(join(tmp, 'sightwords.js')));
const { SPELLS } = await import(pathToFileURL(join(tmp, 'shared/content/index.js')));
const src = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

// ---- 1: the End form chip ----
test('the card reached from "End form" has "Leave the form" as its gold button and "Change form" plain; any other way it is as it was', () => {
  const c = () => ({}), l = { type: 'feature' };
  const [a, b] = formButtons({ now: true, leave: true, change: c, leaveSend: l });
  assert.deepEqual([a.label, !!a.primary, a.id, a.send], ['Leave the form', true, 'cp-leave', l]);
  assert.deepEqual([b.label, !!b.primary, b.id, b.send], ['Change form', false, 'cp-use', c]);
  const [x, y] = formButtons({ now: true, change: c, leaveSend: l });
  assert.deepEqual([x.label, !!x.primary, y.label, !!y.primary], ['Change form', true, 'Leave the form', false]);
  assert.deepEqual(formButtons({ now: false, leave: true, change: c, leaveSend: l }).map((q) => [q.label, !!q.primary]), [['Take the form', true]], 'out of a form there is one button, whichever chip');
  assert.equal(formButtons({ now: true, leave: true, off: true, change: c, leaveSend: l })[1].disabled, true, 'a change that cannot be paid stays off');
  assert.equal(formButtons({ now: true, leave: true, off: true, change: c, leaveSend: l })[0].disabled, undefined, 'leaving is never off');
});
test('the chip says it is the way out, and only the chip', () => {
  assert.match(src('actionpanel.js'), /case 'chooser': return ctx\.openFeature\(e, r\.feature, r\.leave \? \{ leave: true \} : undefined\);/);
  assert.match(src('app.js'), /openFeature: \(e, id, o\) => \{ foldMenu\(\); CLS\.openFeature\(e, id, o\); \}/);
  assert.match(src('classes.js'), /openFeature\(e, id, o\) \{[^\n]*show\(panelOf\(e, f, o\)\)/);
  assert.match(src('classes.js'), /reopen: \(\) => formPanel\(e, f, o\)/);
});

// ---- 2: the tide's words ----
test('a player is told of the tide in the log as well as the toast, and the toast stays as long as the other important ones', () => {
  const ev = { type: 'water', by: 5 }, S = { map: { levels: [] }, entities: {}, settings: {} };
  const w = tideWords(ev, { S, dm: false, heroes: [] });
  assert.equal(w.line, 'The water rises 5 ft.'); assert.equal(w.toast, 'The water rises 5 ft.');
  assert.doesNotMatch(w.line, /tide|level|Sea cave|ft deep/i, 'nothing beyond the event already sent (#1887)');
  const m = L.createLog(); L.add(m, ev, [w.line, '', L.kindOf(ev)]);
  assert.ok(JSON.stringify(m.blocks).includes('The water rises 5 ft.'), 'the line is in the player\'s log');
  const a = src('app.js');
  assert.match(a, /if \(tide\) toast\(tide\.toast, true, TIDE_MS\);/);
  assert.match(a, /const TIDE_MS = 4500;/);
  assert.match(a, /LV\.add\(ev, line, S\.clock\);/);
});

// ---- 3: what would do ----
const sanator = { id: 'pc11', name: 'Sanator', spells: ['healing-word', 'cure-wounds', 'bless'], cond: {} };
const refusal = "Sanator can't see Ventus: Healing Word needs a creature the caster can see.";
test('a healer who cannot see is told of a healing spell of hers that works by touch, by name', () => {
  assert.deepEqual(touchHealers(sanator, SPELLS), ['Cure Wounds']);
  assert.equal(sightHelp(refusal, { e: sanator, S: { settings: {} }, spells: SPELLS }), `${refusal} Cure Wounds works by touch. If it is dark where they are, bring a light.`);       // #2272: the light is said at every table
});
test('without one, in the dark: "Bring a light."; Blinded, or in the light: nothing is added; the refusal stays the engine\'s', () => {
  const none = { ...sanator, spells: ['healing-word', 'bless'] };
  assert.equal(sightHelp(refusal, { e: none, S: { settings: { sight: 'light' } }, spells: SPELLS }), `${refusal} Bring a light.`);
  assert.equal(sightHelp(refusal, { e: { ...none, cond: { blinded: true } }, S: { settings: { sight: 'light' } }, spells: SPELLS }), refusal);
  assert.equal(sightHelp(refusal, { e: none, S: { settings: {} }, spells: SPELLS }), `${refusal} If it is dark where they are, bring a light.`);       // #2272: by rooms a player is not sent the light
  assert.equal(sightHelp('Ventus is dead.', { e: sanator, S: {}, spells: SPELLS }), 'Ventus is dead.', 'another refusal is left alone');
  assert.equal(sightHelp(refusal, { e: { ...sanator, name: 'Jed' }, S: {}, spells: SPELLS }), refusal, 'a refusal for another caster is left alone');
  assert.equal(sightHelp(refusal, { e: null, S: {}, spells: SPELLS }), refusal);
});
test('a touch spell the refusal is about is not offered as the way out, and a spell that needs sight is not one', () => {
  assert.deepEqual(touchHealers({ spells: ['healing-word'] }, SPELLS), []);
  assert.equal(sightHelp("Sanator can't see Ventus: Cure Wounds needs a creature the caster can see.", { e: { ...sanator, spells: ['cure-wounds'] }, S: {}, spells: SPELLS }), "Sanator can't see Ventus: Cure Wounds needs a creature the caster can see. If it is dark where they are, bring a light.");       // #2272
  const a = src('app.js');
  assert.match(a, /toast\(sightSay\(dry\(castAct\(\{ target: id \}\)\)\) \|\|/);
  assert.match(a, /else toast\(sightSay\(msg\)\);/);
});
