// The creature a reaction question speaks of is brought into the clear part of the map on a phone (#1824): only one the viewer's own state has, with a place.
// The client imports the rules as ./shared, so the test lays the two side by side in a temporary folder, as lightprompt.test.js does.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, cpSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url)), tmp = mkdtempSync(join(tmpdir(), 'reactioncard-'));
cpSync(join(here, '../../rules/src'), join(tmp, 'shared'), { recursive: true });
cpSync(join(here, '..'), tmp, { recursive: true, filter: (p) => !/[\\/](vendor|test)$/.test(p) });
after(() => rmSync(tmp, { recursive: true, force: true }));
const { askedAbout, levelButtons } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));

const st = { entities: { gob: { pos: { q: 1, r: 2 } }, nopos: {} } };

test('the creature a question speaks of: the one that acted, else the one acted on, and only one the viewer knows', () => {
  assert.equal(askedAbout({ by: 'gob' }, st), 'gob');
  assert.equal(askedAbout({ target: 'gob' }, st), 'gob');
  assert.equal(askedAbout({ by: 'unknown', target: 'gob' }, st), 'gob', 'a creature the view has no record of is skipped');
  assert.equal(askedAbout({ by: 'nopos' }, st), undefined, 'no place, nothing to bring');
  assert.equal(askedAbout({ trigger: 'hit' }, st), undefined, 'the question names nobody (a creature the party does not know of)');
  assert.equal(askedAbout(null, st), undefined);
  assert.equal(askedAbout({ by: 'gob' }, null), undefined);
});

test('every question is the one compact card at the foot of the screen, with a body that scrolls and a foot that stays', () => {
  const css = readFileSync(join(here, '../reactionprompt.css'), 'utf8'), js = readFileSync(join(here, '../reactionprompt.js'), 'utf8');
  assert.match(css, /#rp\.rp-low \.rp-body \{[^}]*overflow-y: auto/);
  assert.match(css, /#rp\.rp-low \.rp-foot \{ flex: none/);
  assert.match(js, /const compact = !!q;/, 'not only the question after a hit');
  assert.ok(!/aria-modal="\$\{dm \? 'false' : 'true'\}"/.test(js), 'no card claims to be modal: the map stays in reach');
});

test('the creature is brought into the map on a desk as on a phone (#1868): no screen-size gate on bring', () => {
  const js = readFileSync(join(here, '../reactionprompt.js'), 'utf8');
  assert.match(js, /if \(id\) bring\(id, /);
  assert.ok(!/phone\(\)/.test(js));
});

// #1927 (KT38): the question after a hit. One way to pick the slot level, the standing instruction reads as a choice, and on a desk the card stands at an edge, not over the foes beside the one struck.
test('the question after a hit picks the slot level in one way: a button for each level, which answers; a single Use where a higher slot adds nothing', () => {
  const hit = { trigger: 'ownHit' };
  assert.equal(levelButtons(hit, [1, 2, 3], true), true);
  assert.equal(levelButtons(hit, [1], true), false, 'one level is one "Use" button');
  assert.equal(levelButtons(hit, [1, 2], false), false, 'a higher slot that adds nothing is not a choice');
  assert.equal(levelButtons({ trigger: 'hit' }, [1, 2], true), false, 'only the question after a hit: Shield and the rest keep their card');
  const js = readFileSync(join(here, '../reactionprompt.js'), 'utf8'), card = js.slice(js.indexOf('function card('), js.indexOf('function standing('));
  assert.match(card, /levelButtons\(q, slots, gains\)\) return `<div class="rp-opt rp-lv/);
  assert.match(card, /class="rp-take" data-take="\$\{esc\(o\.reaction\)\}" data-slot-now="\$\{l\}"/, 'each level button answers with that level, as the Use button did (`react`: take and slot)');
  const levels = card.slice(card.indexOf('class="rp-levels"'), card.indexOf('</div></div>`;', card.indexOf('class="rp-levels"')));
  assert.ok(!/data-slot="/.test(levels), 'no second picker (data-slot) beside the answers');
});

test('the standing instruction after a hit is a choice in a row with words of its own, in the same words, and a solid edge, not a dashed box', () => {
  const js = readFileSync(join(here, '../reactionprompt.js'), 'utf8'), css = readFileSync(join(here, '../reactionprompt.css'), 'utf8');
  assert.match(js, /class="rp-instr"><span class="rp-instr-lead"[^>]*>From now on:<\/span><button type="button" class="rp-crit" data-crit="1"/);
  assert.ok(js.includes('>Only on a critical hit</button>'), 'its words are unchanged');
  const crit = css.match(/#rp\.rp-low \.rp-crit \{[^}]*\}/)?.[0] ?? '';
  assert.ok(crit && !/dashed/.test(crit) && !/color: var\(--muted\)/.test(crit), `the box that reads as disabled is gone: ${crit}`);
});

test('on a desk the card after a hit stands at the right-hand edge; on a phone it is tighter', () => {
  const js = readFileSync(join(here, '../reactionprompt.js'), 'utf8'), css = readFileSync(join(here, '../reactionprompt.css'), 'utf8');
  assert.match(js, /classList\.toggle\('rp-side', !!q && q\.trigger === 'ownHit'\)/);
  assert.match(css, /@media \(min-width: 900px\) and \(min-height: 560px\) \{ #rp\.rp-low\.rp-side \{ place-items: end end;/);
  assert.match(css, /@media \(max-width: 600px\) \{[^@]*#rp\.rp-low\.rp-side \.rp-opt \{ padding: 3px 8px/);
});
