import { sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip, tapDie, viewStill } from './lib.mjs';

// ---------- Dispel Magic aimed at a place (issue #1097, DEBT T139 (5)) ----------
// A level 5 wizard in an open meadow with Fog Cloud and Dispel Magic. Fog Cloud is cast (through the engine) on a place near her; Dispel Magic is armed. A tap on an empty hex with no spell on it marks it and says so;
// a tap far beyond 120 ft is the engine's refusal as a toast; a tap on a hex under the fog marks it, lights it's area and names it; the die (a second tap on a computer) casts it: the fog ends.
// SMOKE_SHOTS saves screenshots.
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];

// #2428: a floor arrow down to a floor none of which is in view (a small cellar far off) moves the view onto it.
async function floorDown(browser, url, name, opts) {
  await scenario(`a floor arrow down shows the floor at ${name}`, async (run) => {
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      await run.do('Place selected, then the arrow down: a cell of the cellar is on the screen', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const top = {}, low = {};
          for (let q = -6; q <= 6; q++) for (let r = -6; r <= 6; r++) top[`${q},${r}`] = { t: 'grass' };
          for (let q = 40; q <= 42; q++) low[`${q},0`] = { t: 'grass' };
          const { newMap } = await import('./shared/map.js');
          await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'twofloors', name: 'Two floors', starts: [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 0, r: 1 }, { q: -1, r: 1 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: top }, { id: 'cellar', name: 'Cellar', z: -20, tiles: low }] }) });
        });
        await wait(page, () => window.hextable.state.map.id === 'twofloors' && !window.hextable.timeline.busy());
        await closePanels(page);
        await page.evaluate(() => { window.hextable.select('fighter'); window.hextable.R.focus('fighter', true); document.getElementById('dm-place').click(); });
        await wait(page, () => window.hextable.mode.kind === 'place');
        await viewStill(page);
        const seen = () => page.evaluate(() => [40, 41, 42].some((q) => { const p = window.hextable.R.screenOf({ q, r: 0, z: -20 }); return p && p.x > 0 && p.x < innerWidth && p.y > 0 && p.y < innerHeight; }));
        if (await seen()) throw new Error('the cellar is in view before the arrow: the check proves nothing');
        await page.locator('#hint-down').click();
        await viewStill(page);
        if (!(await seen())) throw new Error('none of the cellar is on the screen');
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/floordown-${opts.hasTouch ? 'phone' : 'desktop'}.png` });
      });
    } finally { await ctx.close(); }
  });
}

export default async function placeaim(browser, url) {
  for (const [name, opts] of SIZES) await floorDown(browser, url, name, opts);
  for (const [name, opts] of SIZES) {
    await scenario(`Dispel Magic at a place at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/placeaim-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const view = () => page.evaluate(() => { const h = window.hextable, hl = (h.R.inner ?? h.R).hl; return { hint: document.getElementById('hint-text')?.textContent, die: document.getElementById('btn-menu').classList.contains('waiting'), mode: h.mode.kind, place: h.mode.place ?? null, lit: hl.range?.length ?? 0, area: hl.area?.length ?? 0, toast: document.getElementById('toast')?.hidden === false ? document.getElementById('toast').textContent : '' }; });
        const tapHex = async (h) => {
          await page.evaluate(async (t) => {
            const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t);
            R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 18;
          }, h);
          await sleep(600);
          const pt = await page.evaluate((t) => window.hextable.R.screenOf(t), h);
          if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`hex ${JSON.stringify(h)} is not on screen where a tap can reach it: ${JSON.stringify(pt)}`);
          await tapAt(page, touch, pt.x, pt.y);
        };
        const idle = () => wait(page, () => !window.hextable.timeline.busy(), null, 20000);
        const webs = () => state(page, (S) => (S.effects ?? []).filter((x) => x.spell === 'fog-cloud').length);
        let ria, webHex;

        await run.do('an open meadow, a wizard with Fog Cloud and Dispel Magic, a fog laid 3 hexes away', async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async () => {
            const o = {}, N = 22; for (let q = -N; q <= N; q++) for (let r = Math.max(-N, -q - N); r <= Math.min(N, -q + N); r++) o[`${q},${r}`] = { t: 'grass' };
            const { newMap } = await import('./shared/map.js');
            await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'meadow', name: 'Meadow', starts: [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 0, r: 1 }, { q: -1, r: 1 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] }) });
          });
          await wait(page, () => window.hextable.state.map.id === 'meadow');
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            h.act({ type: 'setting', key: 'autoEngage', value: false });
            h.act({ type: 'addCharacter', record: D.derive({ name: 'Ria', class: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: [], spells: ['fog-cloud', 'dispel-magic'] }).record, at: { q: -4, r: 3, z: 0 } });
          });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ria'));
          ria = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Ria').id);
          webHex = { q: -1, r: 3 };
          await idle();
          await page.evaluate(([id, hx]) => window.hextable.act({ type: 'cast', actor: id, spell: 'fog-cloud', hex: hx }), [ria, webHex]);
          await wait(page, () => (window.hextable.state.effects ?? []).some((x) => x.spell === 'fog-cloud'), null, 15000);
          await idle();
          await closePanels(page);
          await chip(page, 'Ria');
        });

        await run.do('Dispel Magic armed: the hint offers a creature or an empty hex', async () => {
          await panelTab(page, 'spells');
          await page.click('#ap-spells [data-row="spell:dispel-magic"]');
          await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'dispel-magic');
          await closePanels(page);
          await sleep(300);
          const v = await view();
          if (v.place || !/empty hex/.test(v.hint)) throw new Error(`armed: ${JSON.stringify(v)}`);
          await shot('1-armed');
        });

        await run.do('a tap on a hex out of range is the engine\'s words as a toast and marks nothing', async () => {
          await tapHex({ q: 22, r: 0 });
          await wait(page, () => document.getElementById('toast') && !document.getElementById('toast').hidden, null, 4000);
          const v = await view();
          if (v.place || !/reaches 120 ft|120/.test(v.toast)) throw new Error(`out of range: ${JSON.stringify(v)}`);
          await shot('2-refused');
        });

        await run.do('a tap on a hex under the fog marks it, lights it and names it; the die waits and nothing was cast', async () => {
          await wait(page, () => document.getElementById('toast')?.hidden !== false, null, 6000);       // the refusal's toast sits over the map for a moment
          await tapHex(webHex);
          await wait(page, () => !!window.hextable.mode.place);
          const v = await view();
          if (!v.die || v.area !== 1 || v.lit < 1 || !/where Fog Cloud reaches/.test(v.hint)) throw new Error(`marked: ${JSON.stringify(v)}`);
          if ((await webs()) !== 1) throw new Error('the fog went before the die');
          await shot('3-marked');
        });

        await run.do(touch ? 'the die casts it: the fog ends' : 'a second tap on the place casts it: the fog ends', async () => {
          await idle();
          await sleep(500);
          if (touch) await tapDie(page, touch); else await tapHex(webHex);
          await wait(page, () => !(window.hextable.state.effects ?? []).some((x) => x.spell === 'fog-cloud'), null, 15000);
          await idle();
          await wait(page, () => window.hextable.mode.kind !== 'spell', null, 8000);
          const n = await state(page, (S) => S.timeline.filter((e) => e.type === 'note' && /Dispel Magic: 1 spell ends/.test(e.text ?? '')).length);
          if (n < 1) throw new Error('no "1 spell ends" note');
          await shot('4-cast');
        });
      } finally { await ctx.close(); }
    });
  }
}
