import { sleep, scenario, wait, open, playSolo, closePanels } from './lib.mjs';

// #2068 (docs/specs/buildings-look.md, Decision 3, B6): a map's backdrop drawn: the land, the cliff, the sea and the sky are built when a map with a backdrop is loaded and gone with
// one without; the first view of it is turned to show the sea; "Moving scenery" moves the waves only while it is on and the page is shown (Off stands them still, so a table
// with nothing else moving is not drawn again), and Setup's control changes it at once; below the land (#2072) the sky, land and sea go and rock stands round the
// level looked at. No page errors at either size.
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];
const BACKDROP = { land: { z: 0, kind: 'grass' }, drop: { to: -80, face: 'cliff', open: ['n', 'ne', 'e', 'nw', 'w'] }, water: { z: -75, kind: 'sea' }, sky: 'clock' };

export default async function grounds(browser, url) {
  for (const [name, opts] of SIZES) {
    await scenario(`the backdrop's land, cliff, sea and sky at ${name}`, async (run) => {
      const ctx = await browser.newContext(opts);
      await ctx.addInitScript(() => { try { if (localStorage.getItem('hextable.seen.ring') === null) localStorage.setItem('hextable.seen.ring', 'true'); } catch { /* storage unavailable */ } });
      const page = await ctx.newPage();
      run.watch(page);
      const load = (backdrop) => page.evaluate(async (bd) => {
        const ring = (n) => { const o = {}; for (let q = -n; q <= n; q++) for (let r = Math.max(-n, -q - n); r <= Math.min(n, -q + n); r++) o[`${q},${r}`] = { t: 'grass' }; return o; };
        const { newMap } = await import('./shared/map.js');
        await window.hextable.act({ type: 'loadMap', map: newMap({ id: bd ? 'cliff' : 'plain', name: 'Clifftop', starts: [{ q: 0, r: 4 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: ring(7) }], ...(bd && { backdrop: bd }) }) });
      }, backdrop);
      const t = () => page.evaluate(() => window.hextable.R.u.time.value);
      try {
        await run.do('load a map with a backdrop: land, cliff, sea and sky are drawn, and the first view looks out to sea', async () => {
          await open(page, url); await playSolo(page); await closePanels(page);
          await load(BACKDROP);
          await wait(page, () => window.hextable.state.map.id === 'cliff' && window.hextable.R.stats().grounds?.meshes >= 4);
          const st = await page.evaluate(() => window.hextable.R.stats());
          if (st.grounds.tris > 20000) throw new Error(`the grounds are ${st.grounds.tris} triangles`);
          const yaw = await page.evaluate(() => window.hextable.R.cam.yaw);
          if (Math.cos(yaw) < 0.2) throw new Error(`the first view is turned ${yaw}: it should stand inland (south) of the party, looking out to the sea`);
          await sleep(800);
          if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${opts.hasTouch ? 'phone' : 'desktop'}-grounds.png` });
        });
        await run.do('Moving scenery On: the waves move; Off: they stand still; On again with the page hidden: still', async () => {
          await page.evaluate(() => window.dispatchEvent(new CustomEvent('hextable-scenery', { detail: 'on' })));
          const a = await t(); await sleep(1500);
          if (!((await t()) > a)) throw new Error('the scenery did not move with Moving scenery on');
          await page.evaluate(() => window.dispatchEvent(new CustomEvent('hextable-scenery', { detail: 'off' })));
          await sleep(300); const b = await t(); await sleep(1500);
          if ((await t()) !== b) throw new Error('the scenery moved with Moving scenery off');
          await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); window.dispatchEvent(new CustomEvent('hextable-scenery', { detail: 'on' })); });
          await sleep(300); const c = await t(); await sleep(1500);
          if ((await t()) !== c) throw new Error('the scenery moved while the page was hidden');
          await page.evaluate(() => { delete document.hidden; });
        });
        await run.do("Setup's Moving scenery control is there, with Automatic, On and Off, and changes the renderer at once", async () => {
          const opts2 = await page.evaluate(() => [...document.querySelectorAll('#set-scenery option')].map((o) => o.value).join());
          if (opts2 !== 'auto,on,off') throw new Error(`options: ${opts2}`);
          await page.evaluate(() => { const s = document.getElementById('set-scenery'); s.value = 'off'; s.dispatchEvent(new Event('change')); });
          await wait(page, () => window.hextable.R.sceneryMode === 'off' && JSON.parse(localStorage.getItem('hextable.scenery')) === 'off');
        });
        // #2072 (KT52 finding 2): below the land the view is inside the rock: no sky, land or sea, the rock round the level in the terrain, and back out again.
        await run.do('below the land (a cellar under the clifftop): no sky, land or sea; rock round the cellar in the terrain; over it again, the backdrop as before', async () => {
          await page.evaluate(async (bd) => {
            const ring = (n, t) => { const o = {}; for (let q = -n; q <= n; q++) for (let r = Math.max(-n, -q - n); r <= Math.min(n, -q + n); r++) o[`${q},${r}`] = { t }; return o; };
            const { newMap } = await import('./shared/map.js');
            await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'cellar', name: 'Clifftop', starts: [{ q: 0, r: 4 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: ring(7, 'grass') }, { id: 'cellar', name: 'Cellar', z: -30, tiles: ring(2, 'stone') }], backdrop: bd }) });
          }, BACKDROP);
          await wait(page, () => window.hextable.state.map.id === 'cellar' && window.hextable.R.stats().grounds?.meshes >= 4);
          const verts = () => page.evaluate(() => window.hextable.R.terrain.mesh.geometry.attributes.position.count);
          const shown = () => page.evaluate(() => { const g = window.hextable.R.gr; return { sky: g.sky.visible, sea: g.sea.visible, land: g.land.every((m) => m.visible) }; });
          await page.evaluate(() => window.hextable.R.setCeiling(Infinity)); await sleep(500);
          const over = await verts(), s0 = await shown();
          if (!s0.sky || !s0.sea || !s0.land) throw new Error(`over the land: ${JSON.stringify(s0)}`);
          await page.evaluate(async () => { const h = window.hextable, p = Object.values(h.state.entities).find((e) => e.side === 'party' && e.pos); await h.act({ type: 'place', actor: p.id, to: { q: 0, r: 0, z: -30 } }); h.select(p.id); h.R.setCeiling(-21); });       // a hero in the cellar, under the ground's tiles
          await wait(page, () => !window.hextable.R.gr.sky.visible && !window.hextable.R.gr.sea.visible);
          const under = await verts(), s1 = await shown();
          if (s1.land) throw new Error('the land is drawn below it');
          const cells = await page.evaluate(async () => (await import('./grounds.js')).rockAround(window.hextable.state.map, -21)?.cells.length ?? 0);
          if (!cells || under < cells * 18 || under > over * 4) throw new Error(`the rock round the cellar: ${cells} cells, ${under} vertices of terrain (${over} over the land)`);       // a hex top is 6 triangles
          if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${opts.hasTouch ? 'phone' : 'desktop'}-grounds-cellar.png` });
          await page.evaluate(async () => { const h = window.hextable, p = Object.values(h.state.entities).find((e) => e.side === 'party' && e.pos?.z === -30); await h.act({ type: 'place', actor: p.id, to: { q: 0, r: 4, z: 0 } }); h.R.setCeiling(Infinity); });       // back up on the clifftop
          await wait(page, () => window.hextable.R.gr.sky.visible && window.hextable.R.gr.sea.visible);
        });
        await run.do('a map without a backdrop draws none of it', async () => {
          await load(null);
          await wait(page, () => window.hextable.state.map.id === 'plain' && window.hextable.R.stats().grounds === null);
        });
      } finally { await ctx.close(); }
    });
  }
}
