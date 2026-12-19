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
const { askedAbout, levelButtons, levelColumns } = await import(pathToFileURL(join(tmp, 'reactionprompt.js')));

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

test('many level buttons wrap in a grid of at most four columns, so none is wider than the card (#1932)', () => {
  const js = readFileSync(join(here, '../reactionprompt.js'), 'utf8'), css = readFileSync(join(here, '../reactionprompt.css'), 'utf8');
  for (let n = 1; n <= 9; n++) {
    const c = levelColumns(n);
    assert.ok(c >= 1 && c <= 4, `${n} levels in ${c} columns`);
    if (n > 3) assert.ok([3, 4].includes(c) || c === n, `${n} levels: rows come out even or the whole row`);
    assert.ok(Math.ceil(n / c) <= 3, `${n} levels take at most three rows`);
  }
  assert.equal(levelColumns(6), 3); assert.equal(levelColumns(9), 3);
  assert.match(js, /rp-lv-many rp-cols-\$\{levelColumns\(slots\.length\)\}/, 'the card names the columns');
  const rule = css.match(/#rp\.rp-low \.rp-lv-many \.rp-levels \{[^}]*\}/)?.[0] ?? '';
  assert.match(rule, /display: grid/); assert.match(rule, /repeat\(var\(--cols, 4\), minmax\(0, 1fr\)\)/);
  const btn = css.match(/#rp\.rp-low \.rp-lv-many \.rp-levels \.rp-take \{[^}]*\}/)?.[0] ?? '';
  assert.match(btn, /grid-area: auto/, 'the answer button is not put in the card\'s own `take` area'); assert.match(btn, /min-width: 0/);
  assert.ok(!/\.rp-lv-many \.rp-levels \.rp-take \{[^}]*flex: 1 1 0/.test(css), 'the one-row flex of the levels is gone');
});

// The rendered check (needs Playwright, which is not a dependency: skipped where it is not installed): at 1280x800 and 390x844, with 6 and 9 levels, every level button lies inside the card's body and is 44 px tall.
test('no level button is clipped at 6 or 9 levels on a desk or a phone (#1932), rendered', async (t) => {
  const { createRequire } = await import('node:module'), { execSync } = await import('node:child_process');
  let chromium;
  try { chromium = createRequire(execSync('npm root -g', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() + '/')('playwright').chromium; } catch { return t.skip('Playwright is not installed'); }
  const browser = await chromium.launch().catch(() => null);
  if (!browser) return t.skip('no browser');
  try {
    const css = readFileSync(join(here, '../reactionprompt.css'), 'utf8'), base = readFileSync(join(here, '../style.css'), 'utf8').match(/:root \{[^}]*\}/)?.[0] ?? '';
    for (const [w, h] of [[1280, 800], [390, 844]]) for (const n of [6, 9]) {
      const page = await browser.newPage({ viewport: { width: w, height: h } });
      await page.setContent(`<style>${base} body { margin: 0; background: #222; --ui: 1; } ${css}</style><div id="rp" class="rp-low rp-side rp-dm"><div class="rp-card"><div class="rp-body"><div class="rp-opt rp-lv rp-lv-many rp-cols-${levelColumns(n)}"><div class="rp-name">Divine Smite</div><div class="rp-cost">x</div><div class="rp-levels">${Array.from({ length: n }, (_, i) => `<button class="rp-take">Level ${i + 1}</button>`).join('')}</div></div></div></div></div>`);
      const r = await page.evaluate(() => { const body = document.querySelector('.rp-body').getBoundingClientRect(); return [...document.querySelectorAll('.rp-levels .rp-take')].map((b) => { const q = b.getBoundingClientRect(); return { h: q.height, ok: q.left >= body.left - 0.5 && q.right <= body.right + 0.5 && b.scrollWidth <= b.clientWidth }; }); });
      assert.equal(r.length, n);
      assert.ok(r.every((b) => b.ok && b.h >= 44), `${n} levels at ${w}x${h}: ${JSON.stringify(r)}`);
      await page.close();
    }
  } finally { await browser.close(); }
});
