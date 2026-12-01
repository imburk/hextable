import { spawnNear, sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip, tapDie } from './lib.mjs';

// ---------- Walls the caster shapes, client (issue #1107, engine #1105) ----------
// A level 15 druid in an open meadow. Wind Wall: tap four cells, each beside the last (a tap on a far cell is refused with a hint, a tap on the last cell takes it off and it goes back on), the die casts `path`; the zone's cells
// equal the path. Wall of Thorns: the sheet offers Straight or Ring; in Ring the preview is the ring round the tapped space (12 hexes) and the die casts it: the zone's cells are that ring. SMOKE_SHOTS saves screenshots.
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];

export default async function wallshape(browser, url) {
  for (const [name, opts] of SIZES) {
    await scenario(`Shaped walls at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/wallshape-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const view = () => page.evaluate(() => { const h = window.hextable, hl = (h.R.inner ?? h.R).hl; return { hint: document.getElementById('hint-text')?.textContent, die: document.getElementById('btn-menu').classList.contains('waiting'), path: (h.mode.path ?? []).length, area: hl.area?.length ?? 0, bad: !!hl.areaBad }; });
        const aim = (h) => page.evaluate(async (t) => {
          const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t);
          R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22;
        }, h);
        const tapHex = async (h) => {
          await aim(h);
          await sleep(600);
          const pt = await page.evaluate((t) => window.hextable.R.screenOf(t), h); if (process.env.SMOKE_SHOTS && !(pt && (await onCanvas(page, pt.x, pt.y)))) await page.screenshot({ path: process.env.SMOKE_SHOTS + '/wallshape-miss.png' });
          if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`hex ${JSON.stringify(h)} is not on screen where a tap can reach it: ${JSON.stringify(pt)}`);
          await tapAt(page, touch, pt.x, pt.y);
        };
        const choose = (group, v) => page.evaluate(([g, x]) => { const b = document.querySelector(`#ap-choices [data-ch="${g}"][data-v="${x}"]`); if (!b) throw new Error(`no option ${g}/${x}`); b.click(); }, [group, v]);
        const casts = (id) => state(page, (S, sp) => S.timeline.filter((e) => e.type === 'cast' && e.spell === sp).length, id);
        const idle = () => wait(page, () => !window.hextable.timeline.busy(), null, 20000);
        const arm = async (id) => {
          await panelTab(page, 'spells');
          await page.click(`#ap-spells [data-row="spell:${id}"]`);
          await wait(page, (i) => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === i, id);
          await sleep(400);
        };
        const cells = (id) => page.evaluate((sp) => { const S = window.hextable.state, ev = S.timeline.filter((x) => x.type === 'cast' && x.spell === sp).pop(), z = S.effects.find((x) => x.spell === sp); return ev && z ? (ev.hexes ?? []).map((h) => (typeof h === 'string' ? h : `${h.q},${h.r}`)) : null; }, id);       // the cells the cast laid, with its zone standing
        // A harmful cast outside a fight only starts one (and waits for the caster's turn): the fight is started here and the turns are ended until it is the druid's.
        const myTurn = async (again) => {
          const cur = () => page.evaluate(async () => (await import('./shared/engine.js')).current(window.hextable.state));
          const tam = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Tam').id);
          if (!(await state(page, (S) => !!S.encounter))) {
            await spawnNear(page, 'rat', { near: tam, radius: 6, min: 4, sightFrom: tam, range: 50, name: 'Mote' }); await page.evaluate((id) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[id].pos }), tam); await wait(page, () => !!window.hextable.state.encounter); }
          for (let i = 0; i < 30; i++) {
            await idle();
            const c = await cur();
            if (c === tam && !again) break;
            again = false;
            await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), c);
            await wait(page, async (x) => (await import('./shared/engine.js')).current(window.hextable.state) !== x, c, 15000);
            await sleep(500);
          }
          await idle();
          if ((await cur()) !== tam) throw new Error('it did not become the druid\'s turn');
        };
        const path = [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 2, r: 0 }, { q: 2, r: 1 }];

        await run.do('an open meadow, a druid with Wind Wall and Wall of Thorns', async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async () => {
            const o = {}, N = 14; for (let q = -N; q <= N; q++) for (let r = Math.max(-N, -q - N); r <= Math.min(N, -q + N); r++) o[`${q},${r}`] = { t: 'grass' };
            const { newMap } = await import('./shared/map.js');
            await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'meadow', name: 'Meadow', starts: [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 0, r: 1 }, { q: -1, r: 1 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] }) });
          });
          await wait(page, () => window.hextable.state.map.id === 'meadow');
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            h.act({ type: 'addCharacter', record: D.derive({ name: 'Tam', class: 'druid', level: 15, abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 20, cha: 10 }, skills: [], spells: ['wind-wall', 'wall-of-thorns'] }).record, at: { q: -4, r: 3, z: 0 } });
          });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Tam'));
          await closePanels(page);
          await chip(page, 'Tam');
        });

        await run.do('Wind Wall: taps draw the path; a far cell is refused with a hint; the last cell comes off', async () => {
          await myTurn(false);
          await chip(page, 'Tam');
          await arm('wind-wall');
          await closePanels(page);
          await tapHex(path[0]);
          await wait(page, () => window.hextable.mode.path?.length === 1);
          let v = await view();
          if (!v.die || !/1 of 10 spaces/.test(v.hint)) throw new Error(`one cell: ${JSON.stringify(v)}`);
          await tapHex({ q: 5, r: 2 });                       // not beside the last
          await sleep(500);
          if ((await view()).path !== 1) throw new Error('a far cell was added');
          if (!/next to the last/.test(await page.textContent('#toast'))) throw new Error('no hint for the far cell');
          await wait(page, () => document.getElementById('toast').hidden, null, 6000);
          await tapHex(path[1]); await wait(page, () => window.hextable.mode.path?.length === 2);
          await tapHex({ q: 2, r: -1 }); await wait(page, () => window.hextable.mode.path?.length === 3);
          await tapHex({ q: 2, r: -1 }); await wait(page, () => window.hextable.mode.path?.length === 2);       // the last cell again takes it off
          await tapHex(path[2]); await wait(page, () => window.hextable.mode.path?.length === 3);
          await tapHex(path[3]); await wait(page, () => window.hextable.mode.path?.length === 4);
          v = await view();
          if (!v.die || v.area !== 4 || !/4 of 10 spaces/.test(v.hint)) throw new Error(`four cells: ${JSON.stringify(v)}`);
          await shot('1-path');
        });

        await run.do('the die casts the path: the zone is exactly those cells', async () => {
          await idle();
          await tapDie(page, touch);
          await wait(page, () => window.hextable.state.timeline.some((e) => e.type === 'cast' && e.spell === 'wind-wall'), null, 15000);
          await idle();
          const got = await cells('wind-wall');
          const want = path.map((c) => `${c.q},${c.r}`).sort().join(' ');
          const have = (got ?? []).sort().join(' ');
          if (want !== have) throw new Error(`zone cells ${have} != path ${want}`);
          await wait(page, () => window.hextable.mode.kind !== 'spell', null, 8000);
          await shot('2-cast');
        });

        await run.do('Wall of Thorns: the sheet offers Straight or Ring; Ring previews the 12 hexes round the space', async () => {
          await myTurn(true);
          await chip(page, 'Tam');
          await arm('wall-of-thorns');
          const g = await page.evaluate(() => [...document.querySelectorAll('#ap-choices [data-ch="shape"]')].map((b) => b.dataset.v));
          if (g.join() !== 'straight,ring') throw new Error(`shape choices: ${g}`);
          await choose('shape', 'ring');
          await wait(page, () => window.hextable.mode.shape === 'ring');
          await closePanels(page);
          await tapHex({ q: 6, r: 4 });
          await wait(page, () => window.hextable.mode.aim);
          const v = await view();
          if (!v.die || v.area !== 12 || !/ring/i.test(v.hint)) throw new Error(`ring: ${JSON.stringify(v)}`);
          await shot('3-ring');
        });

        await run.do('the die casts the ring: the zone is the 12 cells round the space', async () => {
          await idle();
          await tapDie(page, touch);
          await wait(page, () => window.hextable.state.timeline.some((e) => e.type === 'cast' && e.spell === 'wall-of-thorns'), null, 15000);
          await idle();
          const got = await cells('wall-of-thorns');
          if (!got || got.length !== 12) throw new Error(`ring cells: ${JSON.stringify(got)}`);
          const centre = { q: 6, r: 4 };
          const bad = got.map((c) => (typeof c === 'string' ? { q: +c.split(',')[0], r: +c.split(',')[1] } : c)).filter((c) => (Math.abs(c.q - centre.q) + Math.abs(c.r - centre.r) + Math.abs(c.q + c.r - centre.q - centre.r)) / 2 !== 2);
          if (bad.length) throw new Error(`not at distance 2: ${JSON.stringify(bad)}`);
          await shot('4-ring-cast');
        });
      } finally { await ctx.close(); }
    });
  }
}
