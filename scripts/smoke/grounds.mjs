import { sleep, scenario, wait, open, playSolo, closePanels, waitShown, openMenu, closeMenu, freeHero } from './lib.mjs';

// #2068 (docs/specs/buildings-look.md, Decision 3, B6): a map's backdrop drawn: the land, the cliff, the sea and the sky are built when a map with a backdrop is loaded and gone with
// one without; the first view of it is turned to show the sea; "Moving scenery" moves the waves only while it is on and the page is shown (Off stands them still, so a table
// with nothing else moving is not drawn again), and Setup's control changes it at once; below the land (#2072) the sky, land and sea go and rock stands round the
// level looked at. No page errors at either size.
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];
const BACKDROP = { land: { z: 0, kind: 'grass' }, drop: { to: -80, face: 'cliff', open: ['n', 'ne', 'e', 'nw', 'w'] }, water: { z: -75, kind: 'sea' }, sky: 'clock' };

// #2344: at a hosted table, a player's phone that is on the map before it has a hero is shown the hero when they take one: come in, from the ordinary tilt, not the
// sea map's low first view (a wall in the middle, the heroes low in the frame); and never where they have moved the view since the map was first seen.
async function hostedClaim(browser, url) {
  await scenario('a player on a phone takes a hero on a map with a backdrop, at a hosted table', async (run) => {
    const ctxs = [await browser.newContext({ viewport: { width: 1280, height: 800 } })];
    for (let i = 0; i < 2; i++) ctxs.push(await browser.newContext(SIZES[1][1]));
    try {
      const [dm, still, moved] = await Promise.all(ctxs.map((c) => c.newPage()));
      run.watch(dm, ' (DM)'); run.watch(still, ' (player)'); run.watch(moved, ' (player who moved the view)');
      let code;
      const join = async (p, who) => {
        await open(p, url); await p.fill('#lobby-name', who); await p.fill('#lobby-code', code); await p.click('#lobby-join');
        await openMenu(dm, 'dm'); await waitShown(dm, '#dm'); await dm.click('#dm-table button:has-text("Let in")');
        await waitShown(p, '#lobby', false); await wait(p, () => window.hextable.state?.map.id === 'cliff' && window.hextable.R.firstFar != null, null, 20000);
        await sleep(800);
      };
      const view = (p) => p.evaluate(() => ({ pitch: window.hextable.R.cam.pitch, dist: window.hextable.R.cam.dist }));
      const take = async (p) => { const b = await freeHero(p); await b.claim(); await closeMenu(p); await wait(p, (i) => !!window.hextable.state.entities[i].owner, b.id); await sleep(1500); return b.id; };
      const bodyAt = (p, id) => p.evaluate((i) => { const b = window.hextable.R.bodyOf(i); return b && [Math.round(b.x), Math.round(b.y)]; }, id);
      await run.do('the DM hosts and loads a map with a backdrop', async () => {
        await open(dm, url); await dm.fill('#lobby-name', 'DM'); await dm.click('#lobby-host');
        await wait(dm, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        code = await dm.evaluate(() => document.querySelector('#dm-table code').textContent);
        await dm.evaluate(async (bd) => {
          const ring = (n) => { const o = {}; for (let q = -n; q <= n; q++) for (let r = Math.max(-n, -q - n); r <= Math.min(n, -q + n); r++) o[`${q},${r}`] = { t: 'grass' }; return o; };
          const { newMap } = await import('./shared/map.js');
          await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'cliff', name: 'Clifftop', starts: [{ q: 0, r: 4 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: ring(7) }], backdrop: bd }) });
        }, BACKDROP);
      });
      await run.do('a player with no hero is shown the party from the ordinary tilt, and the hero they take', async () => {
        await join(still, 'Ann');
        const before = await view(still), party = await still.evaluate(() => Object.values(window.hextable.state.entities).filter((e) => e.side === 'party' && e.pos).map((e) => window.hextable.R.bodyOf(e.id)?.y));       // #2352: not the sea map's low first view, the heroes low in the frame
        if (!(before.pitch > 0.8) || !party.length || party.some((y) => !(y > 200 && y < 560))) throw new Error(`no hero yet: ${JSON.stringify(before)}, the party at ${party}`);
        if (process.env.SMOKE_SHOTS) await still.screenshot({ path: `${process.env.SMOKE_SHOTS}/phone-nohero.png` });
        const id = await take(still), after = await view(still), at = await bodyAt(still, id);
        if (!(after.pitch > 0.8) || !(after.dist <= before.dist) || !at || at[0] < 60 || at[0] > 330 || at[1] < 200 || at[1] > 640) throw new Error(`after ${JSON.stringify(after)}, the hero at ${at}`);
        if (process.env.SMOKE_SHOTS) await still.screenshot({ path: `${process.env.SMOKE_SHOTS}/phone-claim.png` });
      });
      await run.do('a player who moved the view keeps their tilt when they take a hero', async () => {
        await join(moved, 'Ben');
        await moved.evaluate(() => window.hextable.R.rotate(1));       // turned by hand: the renderer counts it as it counts a finger's pan
        const before = await view(moved); await take(moved); const after = await view(moved);
        if (Math.abs(after.pitch - before.pitch) > 0.01 || Math.abs(after.dist - before.dist) > 0.5) throw new Error(`before ${JSON.stringify(before)}, after ${JSON.stringify(after)}`);
      });
    } finally { for (const c of ctxs) await c.close(); }
  });
}

export default async function grounds(browser, url) {
  await hostedClaim(browser, url);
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
