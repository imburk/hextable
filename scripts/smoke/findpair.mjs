import { sleep, scenario, wait, open, playSolo, calm, closePanels } from './lib.mjs';
import { mkdirSync } from 'node:fs';
import { newMap } from '../../packages/rules/src/map.js';
import * as H from '../../packages/rules/src/hex.js';

// A flat stone field with nobody on it but the party, so no fight starts of itself.
const ground = Object.fromEntries(H.range({ q: 0, r: 0 }, 7).map((h) => [H.col(h), { t: 'stone' }]));
const MAP = newMap({ id: 'findpair-smoke', name: 'The searched field', starts: [{ q: -1, r: 0 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: ground }] });

// ---------- a Search made under Hunter's Mark shows both d20s (#1366, for the engine's `find`, #1358) ----------
// A ranger marks a goblin and searches. The check event carries `find: { why, mode, roll, total, rolls }`: the log line names both d20s, the one that counted and the total
// that found (or missed) the marked creature, and the dice thrown for the check are two d20s with the uncounted one set aside. The same on 1280x800 and 390x844 with touch.
const A = { str: 10, dex: 14, con: 14, int: 10, wis: 14, cha: 10 };
const SHEET = { name: 'Ash', class: 'ranger', level: 5, subclass: 'hunter', abilities: { ...A, dex: 18, wis: 16 }, skills: ['stealth', 'survival', 'perception'], weapons: ['longbow', 'shortsword'], choices: {}, spells: ['hunters-mark'] };

export default async function findpair(browser, url) {
  for (const [label, size, opts] of [['a Search under Hunter\'s Mark (desktop 1280x800)', 'desktop', { viewport: { width: 1280, height: 800 } }], ['a Search under Hunter\'s Mark (phone 390x844, touch)', 'phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]]) {
    await scenario(label, async (run) => {
      mkdirSync('/tmp/findpair-screens', { recursive: true });
      const ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        let id, ev;
        await run.do('a ranger marks a goblin and searches', async () => {
          await open(page, url); await playSolo(page);
          const act = async (x) => { await page.evaluate((y) => window.hextable.act(y), x); await calm(page); };
          const record = await page.evaluate(async (sheet) => { const D = await import('./shared/derive.js'), r = D.derive(sheet); if (!r.record) throw new Error(JSON.stringify(D.validate(sheet))); return r.record; }, SHEET);
          await act({ type: 'setting', key: 'autoEngage', value: false });
          await act({ type: 'loadMap', map: MAP });
          await act({ type: 'addCharacter', record, at: { q: -3, r: 0, z: 0 } });
          id = await page.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.name === 'Ash').id);
          await act({ type: 'spawn', monster: 'goblin-warrior', at: { q: 2, r: 0 } });
          const gob = await page.evaluate(() => Object.values(window.hextable.state.entities).find((e) => /goblin/i.test(e.name)).id);
          // The monsters do not play on their own here: the fight starts, and each turn before the ranger's is ended by hand.
          await page.evaluate(() => { document.getElementById('dm-auto').checked = false; });
          if (!(await page.evaluate(() => window.hextable.state.encounter))) await act({ type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 });
          const cur = () => page.evaluate(() => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id; });
          for (let k = 0; k < 30 && (await cur()) !== id; k++) await act({ type: 'endTurn', actor: await cur() });
          if ((await cur()) !== id) throw new Error(`it never became ${id}'s turn`);
          await act({ type: 'cast', actor: id, spell: 'hunters-mark', target: gob });
          await wait(page, (a) => window.hextable.state.effects?.some((x) => x.source === a && x.spell === 'hunters-mark'), id);
          await calm(page);
          const n = await page.evaluate(() => window.hextable.state.timeline.length);
          await page.evaluate((a) => window.hextable.act({ type: 'search', actor: a }), id);
          await wait(page, () => window.hextable.thrown.some((g) => g.type === 'check'));
          await sleep(700);      // the dice are in the air or down
          await page.screenshot({ path: `/tmp/findpair-screens/${size}-dice.png` });
          await calm(page);
          await wait(page, (k) => window.hextable.state.timeline.slice(k).some((e) => e.type === 'check' && e.search), n);
          await calm(page);
          ev = await page.evaluate((k) => window.hextable.state.timeline.slice(k).find((e) => e.type === 'check' && e.search), n);
        });
        await run.do('the event carries the pair; the log line names both d20s, the counted one and the total', async () => {
          if (!ev.find?.rolls || ev.find.rolls.length !== 2) throw new Error(`no pair on the event: ${JSON.stringify(ev.find)}`);
          const line = await page.evaluate((e) => window.hextable.describe(e), ev), [a, b] = ev.find.rolls;
          const want = [`${a} and ${b} with Advantage`, `the ${ev.find.roll} counts`, `= ${ev.find.total}`];
          for (const w of want) if (!line.includes(w)) throw new Error(`"${w}" is not in the line: ${line}`);
        });
        await run.do('the dice thrown for the check are two d20s, the uncounted one set aside', async () => {
          const g = await page.evaluate(() => window.hextable.thrown.filter((x) => x.type === 'check').at(-1));
          if (!g) throw new Error('no check thrown');
          const d20 = g.dice.filter((d) => d.sides === 20);
          if (d20.length !== 2) throw new Error(`${d20.length} d20s thrown: ${JSON.stringify(g.dice)}`);
          const counted = d20.filter((d) => !d.drop);
          if (counted.length !== 1 || counted[0].value !== ev.find.roll) throw new Error(`the counted die is not ${ev.find.roll}: ${JSON.stringify(d20)}`);
          if (!/for the marked creature/.test(g.sub) && ev.find.total !== ev.total) throw new Error(`the tray's words: ${g.sub}`);
        });
      } finally { await ctx.close(); }
    });
  }
}
