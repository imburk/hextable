import { sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip, spawnNear, waitDie } from './lib.mjs';

// ---------- a spell's later action (issue #1011, engine #1009) ----------
// A level 5 druid casts Call Lightning (set up through `act`). On her next turn the Action tab has "Call Lightning again": a tap arms the cast's own aim, a tap on the map marks the point
// (the area is lit, a Cast waits), the die (touch) or a second tap on the point (mouse) sends one `again` action. A damage line appears, the Action is spent (the turn bar says so and the row is greyed),
// the effect is the one that was running (no second cast, no new Concentration) and no page error. SMOKE_SHOTS saves screenshots.
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];

export default async function again(browser, url) {
  for (const [name, opts] of SIZES) {
    await scenario(`a spell's later action at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/again-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const view = () => page.evaluate(() => { const h = window.hextable, hl = (h.R.inner ?? h.R).hl; return { hint: document.getElementById('hint-text')?.textContent, die: document.getElementById('btn-menu').classList.contains('waiting'), kind: h.mode.kind, again: h.mode.again ?? null, pinned: !!h.mode.pinned, area: (hl.area ?? []).length }; });
        const tapHex = async (h) => {
          await page.evaluate(async (t) => {
            const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t);
            R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22;
          }, h);
          await sleep(600);
          const pt = await page.evaluate((t) => window.hextable.R.screenOf(t), h);
          if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`hex ${JSON.stringify(h)} is not on screen where a tap can reach it: ${JSON.stringify(pt)}`);
          await tapAt(page, touch, pt.x, pt.y);
        };
        const idle = () => wait(page, () => !window.hextable.timeline.busy(), null, 20000);
        const turn = () => state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
        let fenn, target, spot, fxId, budget0;

        await run.do('a level 5 druid with Call Lightning, an ogre in sight, a fight on her turn', async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            const rec = D.derive({ name: 'Fenn', class: 'druid', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 18, cha: 10 }, skills: [], spells: ['call-lightning'] }).record;
            h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
          });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Fenn'));
          fenn = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Fenn').id);
          target = await spawnNear(page, 'ogre', { near: fenn, radius: 8, min: 4, sightFrom: fenn, name: 'Target' });
          spot = await state(page, (S, id) => S.entities[id].pos, target);
          await page.evaluate((t) => { document.getElementById('dm-auto').checked = false; window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[t].pos, radius: 14 }); }, target);
          await wait(page, () => window.hextable.state.encounter, null, 8000);
          await idle();
          for (let i = 0; i < 40 && (await turn()) !== fenn; i++) {
            const cur = await turn();
            await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
            await idle();
          }
          if ((await turn()) !== fenn) throw new Error('it never became Fenn\'s turn');
        });

        await run.do('Fenn casts Call Lightning (set up through act); the spell runs and the Action is spent', async () => {
          await page.evaluate(([f, at]) => window.hextable.act({ type: 'cast', actor: f, spell: 'call-lightning', hex: { q: at.q, r: at.r } }), [fenn, spot]);
          await wait(page, () => window.hextable.state.effects.some((x) => x.spell === 'call-lightning'), null, 10000);
          await idle();
          fxId = await state(page, (S) => S.effects.find((x) => x.spell === 'call-lightning').id);
          const left = await state(page, (S) => S.encounter.budget.action);
          if (left !== 0) throw new Error(`the cast should have spent the Action: ${left}`);
        });

        await run.do('on her next turn the Action tab offers "Call Lightning again"', async () => {
          for (let i = 0; i < 40; i++) {
            const cur = await turn();
            if (cur === fenn && (await state(page, (S) => S.encounter.budget.action)) > 0) break;
            await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
            await idle();
          }
          if ((await turn()) !== fenn) throw new Error('it never became Fenn\'s turn again');
          budget0 = await state(page, (S) => S.encounter.budget.action);
          if (!budget0) throw new Error('the Action was not renewed');
          await closePanels(page);
          await chip(page, 'Fenn');
          await panelTab(page, 'cost:action');
          const row = await page.evaluate((f) => { const r = document.querySelector(`#ap-cost [data-row="again:${f}"]`); return r ? { text: r.textContent, off: r.classList.contains('off') } : null; }, fxId);
          if (!row || !/Call Lightning again/.test(row.text) || row.off) throw new Error(`no usable row: ${JSON.stringify(row)}`);
          await shot('1-row');
        });

        await run.do('a tap arms it: the cast\'s own aim, the hint asks for a point', async () => {
          await page.click(`#ap-cost [data-row="again:${fxId}"]`);
          await wait(page, (f) => window.hextable.mode.kind === 'spell' && window.hextable.mode.again === f, fxId);
          await sleep(300);
          const v = await view();
          if (v.die || !/Call Lightning/.test(v.hint ?? '')) throw new Error(`armed: ${JSON.stringify(v)}`);
          await shot('2-armed');
        });

        let before;
        await run.do('a tap on the map marks the point: the area is lit and the die waits', async () => {
          await closePanels(page);
          await tapHex(spot);
          await wait(page, () => window.hextable.mode.pinned);
          await sleep(300);
          const v = await view();
          if (!v.die || !v.area || v.again !== fxId) throw new Error(`marked: ${JSON.stringify(v)}`);
          before = await state(page, (S) => ({ n: S.timeline.length, cast: S.timeline.filter((e) => e.type === 'cast').length, effects: S.effects.length }));
          await shot('3-marked');
        });

        await run.do(touch ? 'the die sends it' : 'a second tap on the point sends it', async () => {
          await idle(); await sleep(500);
          if (touch) { await waitDie(page); await page.locator('#btn-menu').tap(); } else await tapHex(spot);
          await wait(page, (n) => window.hextable.state.timeline.slice(n).some((e) => e.type === 'act' && e.action === 'again:call-lightning'), before.n, 15000);
          await idle();
        });

        await run.do('a damage line appears, in words; no second casting; the same effect runs', async () => {
          const got = await page.evaluate((n) => {
            const h = window.hextable, S = h.state, ev = S.timeline.slice(n);
            const line = ev.find((e) => e.type === 'act' && e.action === 'again:call-lightning');
            return { act: line ? h.describe(line) : null, dmg: ev.filter((e) => e.type === 'damage').map((e) => h.describe(e)), casts: S.timeline.filter((e) => e.type === 'cast').length, effects: S.effects.length };
          }, before.n);
          if (!/uses Call Lightning again\./.test(got.act ?? '')) throw new Error(`the log line: ${JSON.stringify(got)}`);
          if (!got.dmg.length || !/takes \d+ lightning damage/.test(got.dmg[0] ?? '')) throw new Error(`no damage line: ${JSON.stringify(got)}`);
          if (got.casts !== before.cast || got.effects !== before.effects) throw new Error(`a second casting: ${JSON.stringify([got, before])}`);
        });

        await run.do('the Action is spent: the turn bar says so, the row is greyed with the engine\'s words, the aim is put down', async () => {
          await wait(page, () => window.hextable.mode.kind !== 'spell', null, 8000);
          await closePanels(page);
          await chip(page, 'Fenn');
          await panelTab(page, 'cost:action');
          const s = await page.evaluate((f) => ({ pip: document.querySelector('#c-res [data-cost="action"]')?.className ?? '', row: document.querySelector(`#ap-cost [data-row="again:${f}"]`)?.textContent ?? '', left: window.hextable.state.encounter.budget.action }), fxId);
          if (!/spent/.test(s.pip) || s.left !== 0 || (s.row && !/already used/.test(s.row))) throw new Error(`spent: ${JSON.stringify(s)}`);
          await shot('4-spent');
        });
      } finally { await ctx.close(); }
    });
  }
}
