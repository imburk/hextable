
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { squareRoom } from '../../packages/rules/test/fixtures/square-room.js';
import { sleep, scenario, viewStill, wait, open, playSolo, closePanels, tapAt, onCanvas } from './lib.mjs';

// ---------- vendored Three.js (R10) ----------
// A normal page load fetches nothing under vendor/. Then, in the page, the vendored module is imported (gzipped by the
// server), a WebGLRenderer on an offscreen canvas draws a cube, and GLTFLoader and SkeletonUtils import.
async function threePass(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const asked = [], got = [];
      page.on('request', (r) => asked.push(r.url()));
      page.on('response', (r) => { if (r.url().includes('/vendor/')) got.push({ url: r.url(), enc: r.headers()['content-encoding'], vary: r.headers()['vary'], status: r.status() }); });
      // The library is fetched by a page that draws (the default since R14 step 1, #348; the only one since step 2, #355). A page that chose
      // the renderer that draws nothing (`?renderer=none`) still fetches nothing under vendor/: this was the check for the old renderer's page.
      await run.do('a page and a solo game on ?renderer=none fetch nothing under vendor/', async () => {
        await open(page, `${url}?renderer=none`); await playSolo(page); await sleep(1000);
        const v = asked.filter((u) => u.includes('/vendor/'));
        if (v.length) throw new Error(`the page fetched ${v.join(', ')}`);
      });
      await run.do('a normal page load and a solo game load the library and draw with the Three.js renderer', async () => {
        await open(page, url); await playSolo(page);
        await wait(page, () => window.hextable.R.kind === 'three' && window.hextable.state.entities.fighter, null, 30000);
        if (!asked.some((u) => u.endsWith('/vendor/three/three.module.js'))) throw new Error('the default page did not fetch the library');
        if (await page.evaluate(() => !document.getElementById('gl-status').hidden)) throw new Error('the loading message is still up');
      });
      await run.do('while the library loads the table says so; if it cannot load, a message says that, offers nothing else, and the table still plays', async () => {
        const ctx2 = await browser.newContext(opts);
        try {
          const p2 = await ctx2.newPage();
          p2.on('pageerror', (e) => run.problems.push(`page error: ${e.message}`));
          p2.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) run.problems.push(`console error: ${m.text()}`); });      // the blocked library is the point of this step
          let hold = true; await p2.route('**/vendor/**', async (route) => { while (hold) await sleep(100); route.continue(); });
          await open(p2, url); await playSolo(p2);
          await wait(p2, () => !document.getElementById('gl-status').hidden && /Loading the 3D view/.test(document.getElementById('gl-status-text').textContent), null, 10000);
          hold = false; await wait(p2, () => window.hextable.R.kind === 'three' && document.getElementById('gl-status').hidden, null, 30000);
          await p2.unroute('**/vendor/**'); await p2.route('**/vendor/**', (route) => route.abort());
          await p2.goto(url); await playSolo(p2);
          await wait(p2, () => document.getElementById('gl-status').classList.contains('failed'), null, 15000);
          const msg = await p2.evaluate(() => document.getElementById('gl-status-text').textContent);
          if (!/could not be loaded/.test(msg)) throw new Error(`the failure message reads: ${msg}`);
          if (await p2.evaluate(() => !!document.getElementById('gl-status-classic') || document.querySelector('#gl-status button'))) throw new Error('the failure message offers a button: there is no other renderer to offer');
          if ((await p2.evaluate(() => window.hextable.R.kind)) !== null) throw new Error('a renderer holds the canvas');
          await wait(p2, () => window.hextable.state.entities.fighter, null, 20000);      // the rest of the table is there
          await p2.evaluate(() => window.hextable.act({ type: 'setting', key: 'autoEngage', value: false }));
        } finally { await ctx2.close(); }
      });
      await run.do('a device with no WebGL 2 sees a message in place of the picture, no page error, and the table still plays (R14 step 2)', async () => {
        const ctx3 = await browser.newContext(opts);
        try {
          const p3 = await ctx3.newPage(); run.watch(p3);
          await ctx3.addInitScript(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (kind, ...a) { return kind === 'webgl2' ? null : g.call(this, kind, ...a); }; });
          await open(p3, url); await playSolo(p3);
          await wait(p3, () => document.getElementById('gl-status').classList.contains('failed') && /WebGL 2/.test(document.getElementById('gl-status-text').textContent), null, 15000);
          if ((await p3.evaluate(() => window.hextable.R.kind)) !== null) throw new Error('a renderer holds the canvas');
          const asked = await p3.evaluate(() => performance.getEntriesByType('resource').map((r) => r.name).filter((n) => n.includes('/vendor/')));
          if (asked.length) throw new Error(`the page fetched ${asked.join(', ')} though the picture cannot start`);
          await wait(p3, () => window.hextable.state.entities.fighter, null, 20000);
          await p3.evaluate(() => window.hextable.act({ type: 'setting', key: 'autoEngage', value: false }));
          if (process.env.SMOKE_SHOTS) await p3.screenshot({ path: join(process.env.SMOKE_SHOTS, `three-no-webgl2-${opts.hasTouch ? 'phone' : 'desk'}.png`) }).catch(() => {});
        } finally { await ctx3.close(); }
      });
      await run.do('the vendored module loads, draws a cube on an offscreen canvas, GLTFLoader and SkeletonUtils import', async () => {
        const r = await page.evaluate(async () => (await import('/three-check.js')).checkThree());
        if (!/^\d+$/.test(String(r.revision))) throw new Error(`revision: ${JSON.stringify(r)}`);
        if (r.pixel[0] < 200 || !(r.drawCalls >= 1)) throw new Error(`result: ${JSON.stringify(r)}`);
        console.log(`       three r${r.revision}, webgl2 ${r.webgl2}, middle pixel ${r.pixel}, ${r.drawCalls} draw call(s)`);
      });
      await run.do('the vendored files came over gzipped', async () => {
        const want = ['three.module.js', 'three.core.js', 'GLTFLoader.js', 'SkeletonUtils.js', 'BufferGeometryUtils.js'];
        for (const f of want) {
          const r = got.find((g) => g.url.endsWith('/' + f));
          if (!r) throw new Error(`${f} was not requested`);
          if (r.status !== 200 || r.enc !== 'gzip' || !/accept-encoding/i.test(r.vary ?? '')) throw new Error(`${f}: ${JSON.stringify(r)}`);
        }
        // and the server sends it plain to a client that does not accept gzip
        const plain = await fetch(url + 'vendor/three/three.module.js', { headers: { 'accept-encoding': 'identity' } });
        if (plain.headers.get('content-encoding')) throw new Error('identity request got a content-encoding');
      });
    } finally { await ctx.close(); }
  });
}

// ---------- real shadows (R15) ----------
// On the Three.js renderer: the default is on for a computer or tablet and off for a phone; the Settings control and the page event switch it;
// with it on the picture differs from the picture with it off by a patch of floor (not by the whole screen), on a hex map and on a square one;
// and the sun's pass is not redrawn while nothing moves. Screenshots go to SMOKE_SHOTS.
async function pixelsApart(page, a, b) {
  return page.evaluate(async ([x, y]) => {
    const load = (u) => createImageBitmap(new Blob([Uint8Array.from(atob(u), (c) => c.charCodeAt(0))], { type: 'image/png' }));      // not fetch(data:): the page's policy refuses it
    const [p, q] = [await load(x), await load(y)], cv = new OffscreenCanvas(p.width, p.height), g = cv.getContext('2d', { willReadFrequently: true });
    g.drawImage(p, 0, 0); const A = g.getImageData(0, 0, p.width, p.height).data; g.clearRect(0, 0, p.width, p.height); g.drawImage(q, 0, 0); const B = g.getImageData(0, 0, p.width, p.height).data;
    let n = 0; for (let i = 0; i < A.length; i += 4) if (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]) > 24) n++;
    return { n, of: p.width * p.height };
  }, [a.toString('base64'), b.toString('base64')]);
}
async function threeShadows(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'desk', shots = process.env.SMOKE_SHOTS, ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); run.watch(page);
      const stats = () => page.evaluate(() => window.hextable.R.stats());
      const set = async (v) => { await page.evaluate((x) => { const e = document.getElementById('set-shadows'); e.value = x; e.dispatchEvent(new Event('change')); }, v); await sleep(500); };
      await run.do('the default is on for a computer and off for a phone; the Settings control, stored, switches it; the address wins', async () => {
        await open(page, `${url}?renderer=three`); await playSolo(page);
        await wait(page, () => window.hextable.R.kind === 'three' && window.hextable.state.entities.fighter, null, 20000);
        await sleep(800);
        let st = await stats();
        if (st.shadows !== !touch || st.shadowMode !== 'auto') throw new Error(`by default: ${JSON.stringify(st)}`);
        await set('on'); st = await stats();
        if (!st.shadows || st.shadowSize !== (touch ? 1024 : 2048)) throw new Error(`On: ${JSON.stringify(st)}`);
        if ((await page.evaluate(() => localStorage.getItem('hextable.shadows'))) !== '"on"') throw new Error('On was not stored');
        await set('off'); st = await stats();
        if (st.shadows || st.shadowSize !== 0) throw new Error(`Off: ${JSON.stringify(st)}`);
        await page.goto(`${url}?renderer=three&shadows=on`); await playSolo(page);
        await wait(page, () => window.hextable.R.kind === 'three' && window.hextable.state.entities.fighter, null, 20000);
        if (!(await stats()).shadows) throw new Error('?shadows=on did not win over the stored Off');
        if (!(await page.evaluate(() => document.getElementById('set-shadows').disabled))) throw new Error('the control is not off while the address sets the shadows');
      });
      for (const grid of ['hex', 'square']) {
        await run.do(`${grid}: shadows on differ from shadows off by a patch of floor, and the sun's pass rests while nothing moves`, async () => {
          if (grid === 'square') { await page.evaluate((m) => window.hextable.act({ type: 'loadMap', map: m }), squareRoom()); await wait(page, () => window.hextable.state.map.grid === 'square'); }
          else { await page.evaluate(() => window.hextable.ED.stock('dungeon')); await wait(page, () => window.hextable.state.map.id === 'dungeon'); }
          await closePanels(page); await sleep(1200);
          await page.evaluate(() => { const h = window.hextable, pc = Object.values(h.state.entities).find((e) => e.kind === 'pc'); h.R.focus(pc.id, true); h.R.rotate(0.3); h.R.zoom(0.7); });
          await sleep(1500);
          const clip = await page.evaluate(() => { const r = document.getElementById('gl').getBoundingClientRect(); return { x: 0, y: 0, width: Math.floor(r.width), height: Math.floor(r.height * 0.55) }; });      // the upper part: the action panel covers the rest on a phone
          await set('on'); await sleep(1800);
          const on = await page.screenshot({ clip }), before = await stats();
          await sleep(1500);
          const after = await stats();
          if (after.shadowPasses !== before.shadowPasses) throw new Error(`the sun's pass was drawn ${after.shadowPasses - before.shadowPasses} more times with nothing moving`);
          if (!(before.shadowPasses >= 1 && before.shadowCalls >= 1)) throw new Error(`no pass was drawn: ${JSON.stringify(before)}`);
          await set('off'); await sleep(1800);
          const off = await page.screenshot({ clip });
          const d = await pixelsApart(page, on, off), frac = d.n / d.of;
          console.log(`       ${grid} ${tag}: ${d.n} of ${d.of} pixels differ (${(frac * 100).toFixed(1)} %); sun's pass ${before.shadowCalls} draw calls, ${before.shadowPasses} passes; frame ms on ${before.frameMs.toFixed(1)}, off ${(await stats()).frameMs.toFixed(1)} (software GL: comparable only)`);
          if (shots) { await writeFile(join(shots, `shadows-${grid}-${tag}-on.png`), on); await writeFile(join(shots, `shadows-${grid}-${tag}-off.png`), off); }
          if (!(frac > 0.002)) throw new Error(`shadows on and off look alike (${d.n} pixels)`);
          if (!(frac < 0.35)) throw new Error(`shadows changed ${(frac * 100).toFixed(0)} % of the screen`);
        });
      }
    } finally { await ctx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=three.
// ---------- the edge of a fight (#305) ----------
// Hexes and squares, a computer and a phone with touch (`three` runs the hexes, `square` the squares; the classic renderer's runs went with it, R14 step 2, #355). Before a fight there is no edge; when it starts the default look dims
// everything outside the arena and draws no glowing edge; a move out of it is refused with the rule in words and the border cells nearest the
// tap flash (in either look); the Settings control (stored per device) brings the glowing edge back; when the fight ends the edge is gone.
// Screenshots go to SMOKE_SHOTS.
export async function arenaEdge(browser, url, label, { grid, ...opts }) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = `${grid}-${touch ? 'phone' : 'desk'}`, shots = process.env.SMOKE_SHOTS, ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); run.watch(page);
      const R = (fn, arg) => page.evaluate(`((a) => { const R = window.hextable.R.inner ?? window.hextable.R; return (${fn})(R, a); })(${JSON.stringify(arg ?? null)})`);
      const act = async (a) => { await page.evaluate((x) => window.hextable.act(x), a); await sleep(350); await wait(page, () => window.hextable.waiting === 0 && !window.hextable.timeline.busy(), null, 20000); };
      const shot = async (n) => { if (shots) await page.screenshot({ path: join(shots, `arena-edge-${tag}-${n}.png`) }); };
      await run.do('open a solo game and wait for the renderer', async () => {
        await open(page, url, { grid }); await playSolo(page);
        await wait(page, () => window.hextable.R.kind === 'three', null, 30000);
        await act({ type: 'setting', key: 'autoEngage', value: false });
        if (grid === 'square') { await act({ type: 'loadMap', map: squareRoom() }); await wait(page, () => window.hextable.state.map.id === 'square-room'); }
        await sleep(800); await shot('1-before');
        if (await R((r) => r.edge.n) !== 0) throw new Error('an edge is drawn with no fight');
      });
      await run.do('Settings has the control, set to the dimmed look by default', async () => {
        const v = await page.evaluate(() => document.getElementById('set-arena-edge')?.value);
        if (v !== 'dim') throw new Error(`the control reads ${v}`);
      });
      await run.do('a fight starts: no glowing edge in the default look', async () => {
        const S = await page.evaluate(() => window.hextable.state), party = Object.values(S.entities).filter((e) => e.side === 'party');
        let c = party[0].pos;
        if (grid === 'square') {
          let i = 0; for (const p of party) await act({ type: 'place', actor: p.id, to: { q: 5 + i++, r: 7, z: 0 } });
          await act({ type: 'spawn', monster: 'goblin-warrior', at: { q: 10, r: 8 } }); c = { q: 7, r: 7 };
        }
        await act({ type: 'startEncounter', center: { q: c.q, r: c.r }, radius: 3 });
        await wait(page, () => window.hextable.state.encounter, null, 8000);
        await sleep(2500); await shot('2-fight-dim');
        const n = await R((r) => r.edge.n);
        if (n !== 0) throw new Error(`the default look draws an edge (${n} vertices)`);
      });
      await run.do('a move out of the arena is refused with the rule in words, and the nearest border cells flash', async () => {
        await wait(page, () => { const S = window.hextable.state, id = S.encounter?.order[S.encounter.turn]?.id; return S.entities[id]?.side === 'party'; }, null, 60000);
        await sleep(1200);
        await page.evaluate(() => { const S = window.hextable.state; window.hextable.select(S.encounter.order[S.encounter.turn].id); });      // selecting may move the view: do it before looking
        await sleep(800);
        // The cell must be clear of the table's own controls by more than a finger's reach: on a phone the browser sends a tap that lands a few pixels from a button to the button (touch adjustment), and a cell
        // just under the dock's top edge (the party's chips) was tapped as the chip of the next creature, which moved the camera and gave no refusal at all (#688's sibling, run 44970650451).
        const findCell = () => page.evaluate(() => {
          const clear = (x, y) => [[0, 0], [30, 0], [-30, 0], [0, 30], [0, -30], [21, 21], [-21, 21], [21, -21], [-21, -21]].every(([dx, dy]) => { const e = document.elementFromPoint(x + dx, y + dy); return !e || e.id === 'gl'; });
          const H = window.hextable, S = H.state, ent = S.entities[S.encounter.order[S.encounter.turn].id], lv = S.map.levels[0]; let best = null;
          for (let dq = -9; dq <= 9; dq++) for (let dr = -9; dr <= 9; dr++) {
            const q = ent.pos.q + dq, r = ent.pos.r + dr, k = `${q},${r}`; if (!lv.tiles[k] || S.encounter.arena[k]) continue;
            const p = H.R.screenOf({ q, r, z: ent.pos.z ?? 0 }); if (!p || p.x < 20 || p.y < 170 || p.x > innerWidth - 80 || p.y > innerHeight - 20 || !clear(p.x, p.y)) continue;
            const d = Math.hypot(dq, dr); if (!best || d < best.d) best = { d, p, id: ent.id, q, r, ent: ent.pos };
          }
          return best && { x: best.p.x, y: best.p.y, q: best.q, r: best.r, ent: best.ent };
        });
        // A cell outside the arena must be on screen to be tapped, and on a phone the arena can fill the view: when none shows, the view is widened
        // through the renderer's own zoom (the camera settles) and the cells are looked for again.
        await viewStill(page);
        let t = await findCell();
        for (let k = 0; !t && k < 6; k++) { await page.evaluate(() => (window.hextable.R.inner ?? window.hextable.R).zoom(1.3)); await sleep(500); await viewStill(page); t = await findCell(); }
        if (!t) throw new Error('no hex outside the arena is on screen to tap');
        // The flash lasts 1.1 s of the renderer's clock, and a loaded machine can take longer than that to get from the tap to the check below: hold it
        // (as the screenshot below does) from before the tap, so what is checked is that a refused move lit the cells, not that the check was quick.
        await page.evaluate(() => { const R = window.hextable.R.inner ?? window.hextable.R; window.__pin = setInterval(() => { if (R.flashAt !== null) R.flashAt = R.now - 0.12; }, 16); });
        await page.evaluate(() => { window.__ev = []; for (const n of ['pointerdown', 'pointerup', 'pointercancel']) document.addEventListener(n, (e) => window.__ev.push(`${n}@${Math.round(e.timeStamp)}/${Math.round(performance.now())}`), true); });      // for the failure's words: when the pointer events were made and handled
        // A toast can be replaced by the next one before a poll reads it, so what the check reads is what the toast element held at any time since before the tap (a MutationObserver keeps it).
        await page.evaluate(() => { const el = document.getElementById('toast'); window.__toasts = []; new MutationObserver(() => { if (!el.hidden) window.__toasts.push(el.textContent); }).observe(el, { childList: true, characterData: true, subtree: true, attributes: true }); });
        const locked = () => page.evaluate(() => window.__toasts.find((x) => /arena is locked/i.test(x)) ?? null);
        // The tap is made on a view that has stopped (viewStill) and from where the cell is now. A tap is a pointerdown and a pointerup less than 600 ms apart, with less than 8 px between (render-three.js); if one is lost the pass says so
        // in words (a note below, and the pointer events with their times), asks the view again and taps once more, since a refused move changes nothing and so a second tap is the same question.
        let tries = 0, got = null;
        for (; tries < 3 && !got; tries++) {
          if (tries) { console.log(`       note: the tap ${tries} at ${Math.round(t.x)},${Math.round(t.y)} drew no refusal (toasts ${JSON.stringify(await page.evaluate(() => window.__toasts))}, pointer events ${JSON.stringify(await page.evaluate(() => window.__ev))}, tapped cell ${t.q},${t.r}, the pick there ${JSON.stringify(await page.evaluate((c) => { const R = window.hextable.R, p = R.screenOf({ q: c.q, r: c.r, z: 0 }); return { now: p, pick: p && R.planeHex(p.x, p.y, 0), mode: window.hextable.mode, ent: window.hextable.state.encounter?.order[window.hextable.state.encounter.turn]?.id }; }, t))}); tapping again`); await viewStill(page); t = (await findCell()) ?? t; }
          await page.evaluate(() => { window.__ev = []; if (!window.__evOn) { window.__evOn = true; for (const n of ['pointerdown', 'pointerup', 'pointercancel']) document.addEventListener(n, (e) => window.__ev.push(`${n}@${Math.round(e.timeStamp)}/${Math.round(performance.now())}`), true); } });      // when each pointer event was made and when it was handled
          await sleep(300); await tapAt(page, touch, t.x, t.y);
          got = await wait(page, () => window.__toasts.some((x) => /arena is locked/i.test(x)), null, tries < 2 ? 2500 : 5000).then(() => true, async (e) => { if (tries < 2) return null; throw new Error(`${e.message}; ${await page.evaluate(([[x, y], c]) => { const S = window.hextable.state, hit = document.elementFromPoint(x, y); return JSON.stringify({ tap: [x, y], hit: hit && (hit.id || hit.tagName + '.' + hit.className), toasts: window.__toasts, ev: window.__ev, mode: window.hextable.mode, turn: S.encounter?.order[S.encounter.turn]?.id, busy: window.hextable.timeline.busy(), waiting: window.hextable.waiting, cell: c, now: window.hextable.R.screenOf({ q: c.q, r: c.r, z: 0 }), start: c.ent, at: S.entities[S.encounter?.order[S.encounter.turn]?.id]?.pos, vw: [innerWidth, innerHeight] }); }, [[t.x, t.y], t])}`); });
        }
        const txt = await locked();
        if (!/until the fight ends/.test(txt) || !/lit area/.test(txt)) throw new Error(`the toast says: ${txt}`);
        const f = await R((r) => ({ n: r.flash.n, at: r.flashAt }));
        if (!(f.n > 0) || f.at === null) throw new Error(`no flash: ${JSON.stringify(f)}`);
        await sleep(400); await shot('3-refused-flash'); await page.evaluate(() => clearInterval(window.__pin));
        await wait(page, () => (window.hextable.R.inner ?? window.hextable.R).flashAt === null, null, 5000);       // and it goes out by itself
      });
      await run.do('the Settings control, stored, brings the glowing edge back and the other choice takes it away', async () => {
        const set = async (v) => { await page.evaluate((x) => { const e = document.getElementById('set-arena-edge'); e.value = x; e.dispatchEvent(new Event('change')); }, v); await sleep(600); };
        await set('edge'); await wait(page, () => (window.hextable.R.inner ?? window.hextable.R).edge.n > 0, null, 5000); await sleep(1500); await shot('4-fight-edge');
        const stored = await page.evaluate(() => localStorage.getItem('hextable.arenaEdge'));
        if (stored !== '"edge"') throw new Error(`stored: ${stored}`);
        await set('dim'); if (await R((r) => r.edge.n) !== 0) throw new Error('the edge is still drawn after choosing the dimmed look');
      });
      await run.do('the fight ends: the lighting returns and no edge is left', async () => {
        await act({ type: 'endEncounter' }); await wait(page, () => !window.hextable.state.encounter, null, 8000); await sleep(2500); await shot('5-after');
        if (await R((r) => r.edge.n) !== 0) throw new Error('an edge is drawn after the fight');
      });
    } finally { await ctx.close(); }
  });
}


// ---------- a party creature is never lost behind a block or under a floor (#1792) ----------
// A two-level map of our own: a ground level with a block of hexes 8 feet high and a cellar 30 feet down. (1) A hero standing on the far side of the block, behind it from the camera, is
// drawn through it as a silhouette (the picture inside a box round the pawn changes when the silhouette is switched off). (2) A hero in the cellar, under the ground floor, is drawn
// at its true height the same way, its label says which level it is on, and a tap on the silhouette selects it and says the level. Both at 1280x800 and at 390x844 with touch.
const LEVEL_SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];

async function levelTokens(browser, url, name, opts) {
  await scenario(`party creatures through blocks and floors at ${name}`, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
    await ctx.addInitScript(() => { try { if (localStorage.getItem('hextable.seen.ring') === null) localStorage.setItem('hextable.seen.ring', 'true'); } catch { /* storage unavailable */ } });
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-leveltokens-${n}.png` }); };
      const R = (f, a) => page.evaluate(([src, x]) => { const r = window.hextable.R.inner ?? window.hextable.R; return new Function('r', 'x', `return (${src})(r, x)`)(r, x); }, [f.toString(), a]);
      const look = async (id, up = 0.9) => {       // the camera over a creature, and the box round where its pawn is drawn
        await page.evaluate(async (i) => {
          const h = window.hextable, G = (await import('./shared/grid.js')).gridOf(h.state.map), w = G.toWorld(h.state.entities[i].pos);
          h.R.cam.x = w.x; h.R.cam.z = w.z; h.R.cam.goal = null; h.R.cam.dist = 20;
        }, id);
        await sleep(700);
        return page.evaluate(([i, u]) => { const e = window.hextable.state.entities[i], p = window.hextable.R.screenOf(e.pos, u); return p && { x: Math.max(0, p.x - 26), y: Math.max(0, p.y - 40), width: 52, height: 64 }; }, [id, up]);
      };
      // How many pixels of a box differ between the picture with the silhouettes drawn and the picture without them (switched off for the second shot).
      const differs = async (id, box) => {
        const on = await page.screenshot({ clip: box });
        await R((r, i) => { const a = r.actors.get(i); a.partyWas = a.party; a.party = false; }, id);       // not a party creature for a moment: no silhouette
        await sleep(500);
        const off = await page.screenshot({ clip: box });
        await R((r, i) => { const a = r.actors.get(i); a.party = a.partyWas; r.dirty = true; }, id);
        await sleep(300);
        return page.evaluate(async ([a, b]) => {
          const dec = async (s) => { const bm = await createImageBitmap(new Blob([new Uint8Array(s)], { type: 'image/png' })), c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height; const g = c.getContext('2d'); g.drawImage(bm, 0, 0); return g.getImageData(0, 0, bm.width, bm.height).data; };
          const A = await dec(a), B = await dec(b); let n = 0;
          for (let i = 0; i < A.length; i += 4) if (Math.abs(A[i] - B[i]) + Math.abs(A[i + 1] - B[i + 1]) + Math.abs(A[i + 2] - B[i + 2]) > 60) n++;
          return n;
        }, [[...on], [...off]]);
      };
      let ids;
      await run.do('a two-level map: a tall block on the ground, a cellar below', async () => {
        await open(page, url); await playSolo(page); await closePanels(page);
        await page.evaluate(async () => {
          const { newMap } = await import('./shared/map.js');
          const ring = (n, t = {}) => { const o = {}; for (let q = -n; q <= n; q++) for (let r = Math.max(-n, -q - n); r <= Math.min(n, -q + n); r++) o[`${q},${r}`] = { t: 'stone', ...t }; return o; };
          const ground = ring(6); for (const k of ['0,0', '1,0', '0,1']) ground[k] = { t: 'stone', h: 8 };
          const map = newMap({ id: 'lt', name: 'Level tokens', starts: [{ q: -4, r: 2 }],
            levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: ground }, { id: 'cellar', name: 'Cellar', z: -30, tiles: ring(6) }] });
          await window.hextable.act({ type: 'loadMap', map });
        });
        await wait(page, () => window.hextable.state.map.id === 'lt');
        ids = await page.evaluate(() => Object.values(window.hextable.state.entities).filter((e) => e.side === 'party').map((e) => e.id));
        if (ids.length < 3) throw new Error(`party of ${ids.length}`);
      });
      await run.do('one hero stands behind the block from the camera, one in the open, one in the cellar under the ground floor', async () => {
        await page.evaluate(([a, b, c]) => { const act = window.hextable.act; act({ type: 'place', actor: b, to: { q: -4, r: 3, z: 0 } }); act({ type: 'place', actor: c, to: { q: -3, r: 2, z: -30 } }); act({ type: 'place', actor: a, to: { q: -2, r: -3, z: 0 } }); }, ids);
        await wait(page, ([a, c]) => { const S = window.hextable.state; return S.entities[c].pos.z === -30 && S.entities[a].pos.q === -2; }, [ids[0], ids[2]]);
        // the far side of the block: of the block's neighbours, the one the camera sees highest up the screen
        const behind = await page.evaluate(async (a) => {
          const h = window.hextable, R = h.R, G = (await import('./shared/grid.js')).gridOf(h.state.map);
          const w = G.toWorld({ q: 0, r: 0 }); R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 20;
          await new Promise((r) => setTimeout(r, 600));
          let best = null; for (const n of G.neighbors({ q: 0, r: 0 })) { if (h.state.map.levels[0].tiles[`${n.q},${n.r}`]?.h) continue; const p = R.screenOf({ q: n.q, r: n.r, z: 0 }); if (p && (!best || p.y < best.p.y)) best = { n, p }; }
          h.act({ type: 'place', actor: a, to: { q: best.n.q, r: best.n.r, z: 0 } }); return best.n;
        }, ids[0]);
        await wait(page, ([a, b]) => { const e = window.hextable.state.entities[a].pos; return e.q === b.q && e.r === b.r; }, [ids[0], behind]);
        await page.evaluate((i) => window.hextable.select(i), ids[1]);
        await sleep(600);
      });
      await run.do('the hero behind the block is drawn through it', async () => {
        const box = await look(ids[0]); await shot('1-behind-block');
        const n = await differs(ids[0], box);
        if (n < 40) throw new Error(`the silhouette changes ${n} pixels (needs 40)`);
      });
      await run.do('the hero in the cellar is drawn at its true height, and its label says Cellar (-30 ft)', async () => {
        const box = await look(ids[2]); await shot('2-cellar');
        const n = await differs(ids[2], box);
        if (n < 40) throw new Error(`the silhouette changes ${n} pixels (needs 40)`);
        const words = await page.evaluate((i) => { const nm = window.hextable.state.entities[i].name; const el = [...document.querySelectorAll('#labels .label')].find((l) => l.firstChild?.textContent === nm); const t = el?.querySelector('.lvl'); return t && !t.hidden ? t.textContent : (el?.firstChild?.dataset.lv || null); }, ids[2]);       // #2018: on a phone the level follows the name (the name span's data-lv), not a pill
        if (words !== 'Cellar (-30 ft)') throw new Error(`the label's level: ${words}`);
        const ground = await page.evaluate((i) => { const nm = window.hextable.state.entities[i].name; const el = [...document.querySelectorAll('#labels .label')].find((l) => l.firstChild?.textContent === nm); return el?.querySelector('.lvl')?.hidden; }, ids[0]);
        if (ground !== true) throw new Error('a hero on the level in view carries a level tag');
        const at = await page.evaluate((i) => { const r = window.hextable.R, e = window.hextable.state.entities[i], p = r.screenOf(e.pos, 0), q = r.screenOf({ ...e.pos, z: 0 }, 0); return { drawnBelow: p.y > q.y + 30 }; }, ids[2]);
        if (!at.drawnBelow) throw new Error('the cellar hero is not drawn below the ground floor');
      });
      await run.do('a tap on the silhouette selects the hero and says the level', async () => {
        await page.evaluate((i) => window.hextable.select(i), ids[1]);
        const pt = await page.evaluate((i) => window.hextable.R.screenOf(window.hextable.state.entities[i].pos, 0.8), ids[2]);
        if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`the silhouette is not on the canvas: ${JSON.stringify(pt)}`);
        await page.evaluate(() => { const R = window.hextable.R, f = R.onTap; window.__taps = []; R.onTap = (h) => { window.__taps.push(JSON.stringify(h).slice(0, 200)); return f(h); }; });
        await tapAt(page, touch, pt.x, pt.y);
        const picked = await page.evaluate((i) => window.hextable.state.entities[i].name, ids[2]);
        await wait(page, (n) => (document.getElementById('toast')?.textContent ?? '').includes(`Selected ${n}. On Cellar (-30 ft).`), picked, 4000)
          .catch(async (err) => { throw new Error(`${String(err.message).split(';')[0].slice(0, 60)}; tapped ${JSON.stringify(pt)}, the toast says "${await page.textContent('#toast')}", taps ${await page.evaluate(() => JSON.stringify(window.__taps))}, the ray: ${JSON.stringify(await page.evaluate(([x, y]) => { const r = window.hextable.R; return { hit: r.tapAt ? 'tapAt' : null, ground: r.planeHex(x, y) }; }, [pt.x, pt.y]))}`); });
        await shot('3-picked');
      });
      await run.do('in place mode a tap on the silhouette is a tap on the floor hex under it: the hero is placed on the ground, not in the cellar', async () => {
        await page.evaluate((i) => window.hextable.select(i), ids[1]);
        await page.evaluate(() => document.getElementById('dm-place').click());
        await wait(page, () => window.hextable.mode.kind === 'place', null, 4000);
        const pt = await page.evaluate((i) => window.hextable.R.screenOf(window.hextable.state.entities[i].pos, 0.8), ids[2]);
        if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`the silhouette is not on the canvas: ${JSON.stringify(pt)}`);
        await tapAt(page, touch, pt.x, pt.y);
        await wait(page, (i) => window.hextable.state.entities[i].pos.q !== -4 || window.hextable.state.entities[i].pos.r !== 3, ids[1], 4000);
        const at = await page.evaluate((i) => window.hextable.state.entities[i].pos, ids[1]);
        if (at.z !== 0 || (at.q === -3 && at.r === 2)) throw new Error(`placed at ${JSON.stringify(at)}: the silhouette's own hex was used`);
      });
      // #2032: a small keep of our own (a lawn, two rooms under a storey and a roof): drawn whole and closed while the party is outside, opened where a hero goes in, and its unexplored room grey for a player's eyes.
      await run.do('a keep with a roof is drawn closed with the party outside, opens when a hero goes in, and shows its unexplored room as grey mist through a player\'s eyes', async () => {
        await page.evaluate(async () => {
          const { newMap } = await import('./shared/map.js');
          const block = (q0, q1, r0, r1, t = 'stone') => { const o = {}; for (let r = r0; r <= r1; r++) for (let q = q0; q <= q1; q++) o[`${q},${r}`] = { t }; return o; };
          const map = newMap({ id: 'closedkeep', name: 'Closed keep', starts: [{ q: -3, r: 1 }, { q: -3, r: 2 }, { q: -2, r: 1 }, { q: -2, r: 2 }],
            levels: [{ id: 'g', name: 'Ground', z: 0, tiles: { ...block(-4, -1, 0, 3, 'grass'), ...block(0, 6, 0, 3) } }, { id: 'u', name: 'Upper', z: 20, tiles: block(0, 6, 0, 3) }, { id: 'r', name: 'Roof', z: 40, tiles: block(0, 6, 0, 3) }],
            regions: [{ id: 'hall', name: 'Hall', level: 'g', hexes: Object.keys(block(0, 3, 0, 3)), revealed: true }, { id: 'back', name: 'Back room', level: 'g', hexes: Object.keys(block(4, 6, 0, 3)), revealed: false }] });
          await window.hextable.act({ type: 'loadMap', map });
        });
        await wait(page, () => window.hextable.state.map.id === 'closedkeep');
        const keep = (id) => page.evaluate((i) => window.hextable.select(i), id);
        const ids2 = await page.evaluate(() => Object.values(window.hextable.state.entities).filter((e) => e.side === 'party').map((e) => e.id));
        await keep(ids2[0]); await sleep(500);
        const out = await page.evaluate(() => { const r = window.hextable.R.inner ?? window.hextable.R; return { open: r.open.size, ceiling: r.ceiling, buildings: r.bld.count }; });
        if (out.buildings !== 1 || out.open !== 0 || out.ceiling !== Infinity) throw new Error(`with the party outside: ${JSON.stringify(out)}`);
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-closedkeep-1-closed.png` });
        await page.evaluate((i) => window.hextable.act({ type: 'place', actor: i, to: { q: 1, r: 1, z: 0 } }), ids2[0]);
        await wait(page, (i) => { const r = window.hextable.R.inner ?? window.hextable.R; return window.hextable.state.entities[i].pos.q === 1 && r.open.size === 1 && r.ceiling < 20; }, ids2[0], 5000);
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-closedkeep-2-open.png` });
        const own = await page.evaluate(() => { const r = window.hextable.R.inner ?? window.hextable.R; return r.grey; });
        if (own !== null) throw new Error('the DM\'s own desk was given mist');
        await page.evaluate(() => { const r = window.hextable.R.inner ?? window.hextable.R; r.playersLook = true; r.setState(r.state, []); });
        const grey = await page.evaluate(() => { const r = window.hextable.R.inner ?? window.hextable.R; return r.grey && [r.grey('g', '5,1'), r.grey('g', '1,1'), r.grey('g', '-2,1')]; });
        if (JSON.stringify(grey) !== '[true,false,false]') throw new Error(`mist: ${JSON.stringify(grey)} (the unexplored room, the hall, the lawn)`);
        await sleep(700);
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-closedkeep-3-mist.png` });
        await page.evaluate(() => { (window.hextable.R.inner ?? window.hextable.R).playersLook = false; });
      });
    } finally { await ctx.close(); }
  });
}


// ---------- real lights and flames (S8b, docs/specs/sight.md; KT45 finding 2) ----------
// A dark cellar of our own with a hero carrying a torch, a lit brazier and a table on the rule `light`. The ground the party is sent is laid on the renderer (what the table server sends a player: `view()` of the state,
// a map without `light` on its levels), and checked: (1) the floor at the torch is warm (red over blue against the same tile with the lights turned off, and against the dark floor far from it), (2) the shader holds a point
// among seven sources (the torch and six braziers) and the program defines LIGHTS only then, (3) the cap is the device's (4, or 2 on a phone), (4) turning them off takes the points and keeps the warm ground,
// (5) the flames are built, and none of it raises a page error. Screenshots go to SMOKE_SHOTS when it is set. Both at 1280x800 and at 390x844 with touch.
export async function realLights(browser, url, name, opts) {
  await scenario(`three: real lights and flames at ${name}`, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
    await ctx.addInitScript(() => { try { if (localStorage.getItem('hextable.seen.ring') === null) localStorage.setItem('hextable.seen.ring', 'true'); } catch { /* storage unavailable */ } });
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-lights-${n}.png` }); };
      const R = (f, a) => page.evaluate(([src, x]) => { const r = window.hextable.R.inner ?? window.hextable.R; return new Function('r', 'x', `return (${src})(r, x)`)(r, x); }, [f.toString(), a]);
      await run.do('a dark cellar on the rule light, a hero with a torch and six lit braziers', async () => {
        await open(page, url); await playSolo(page); await closePanels(page);
        await page.evaluate(async () => {
          const { newMap } = await import('./shared/map.js');
          const o = {}; for (let q = -6; q <= 6; q++) for (let r = Math.max(-6, -q - 6); r <= Math.min(6, -q + 6); r++) o[`${q},${r}`] = { t: 'stone' };
          const map = newMap({ id: 'cellar-lit', name: 'A dark cellar', starts: [{ q: 0, r: 0 }], levels: [{ id: 'ground', name: 'Cellar', z: 0, light: 'dark', tiles: o }],
            objects: [[4, -1], [-3, 2], [-2, -2], [2, 3], [3, -3], [-4, 1]].map(([q, r], i) => ({ id: `br${i + 1}`, def: 'brazier', level: 'ground', at: { q, r }, state: 'lit' })) });
          await window.hextable.act({ type: 'loadMap', map });
          await window.hextable.act({ type: 'setting', key: 'sight', value: 'light' });
        });
        await wait(page, () => window.hextable.state.map.id === 'cellar-lit' && window.hextable.state.settings.sight === 'light');
        const hero = await page.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.side === 'party').id);
        await page.evaluate((i) => window.hextable.act({ type: 'setLight', actor: i, item: 'torch' }), hero);
        await wait(page, (i) => window.hextable.state.entities[i].light, hero);
        run.hero = hero;
      });
      await run.do('the player\'s view is laid on the renderer: the torch is a real light among no more than the cap of the device, the flames are built, and the program defines LIGHTS', async () => {
        await page.evaluate(async () => {
          const h = window.hextable, V = await import('./shared/view.js'), r = h.R.inner ?? h.R;
          const w = (await import('./shared/grid.js')).gridOf(h.state.map).toWorld({ q: 2, r: 0 }); r.cam.x = w.x; r.cam.z = w.z; r.cam.goal = null; r.cam.dist = 16;
          window.__pv = V.view(h.state, { role: 'player', id: 'p1' });
          if (!window.__pv.sight?.light) throw new Error('the view carries no light');
          if (window.__pv.map.levels[0].light !== undefined) throw new Error('the player\'s map says how bright the level is');
          r.setState(window.__pv, [], { instant: true });
        });
        await sleep(1500);
        const s = await R((r) => ({ lit: r.lit.on, chosen: [...r.lights.chosen], pts: r.lights.pts.length, flames: r.flames.n, defines: [...r.lit].every((m) => m.defines.LIGHTS === ''), half: r.gov.level?.half === true, phone: r.phone }));
        if (s.half) return;                 // a slow machine reached the governor's last step, which has no real lights: the floor below is still checked
        if (s.pts !== 7) throw new Error(`${s.pts} sources sent, not 7: ${JSON.stringify(s)}`);
        const cap = s.phone ? 2 : 4;
        if (s.chosen.length !== cap || !s.chosen.includes(`e:${run.hero}`) || !s.lit || !s.defines) throw new Error(`the cap is ${cap}: ${JSON.stringify(s)}`);
        if (!(s.flames > 200)) throw new Error(`no flame mesh: ${s.flames}`);
        await shot('1-torch');
      });
      await run.do('the floor beside the torch is warm, and the floor far from it is not', async () => {
        // The canvas is read from a screenshot (the page keeps no drawing buffer): the mean colour of the 3 by 3 pixels at the middle of a floor hex, in the page.
        const warm = async (q, r) => {
          const p = await page.evaluate(([q, r]) => (window.hextable.R.inner ?? window.hextable.R).screenOf({ q, r, z: 0 }, 0), [q, r]);
          const png = await page.screenshot();
          return page.evaluate(async ([a, p]) => {
            const bm = await createImageBitmap(new Blob([new Uint8Array(a)], { type: 'image/png' })), c = document.createElement('canvas'); c.width = bm.width; c.height = bm.height;
            const g = c.getContext('2d'); g.drawImage(bm, 0, 0); const k = bm.width / innerWidth, d = g.getImageData(Math.round(p.x * k) - 1, Math.round(p.y * k) - 1, 3, 3).data;
            let R = 0, B = 0; for (let i = 0; i < d.length; i += 4) { R += d[i]; B += d[i + 2]; }
            return { r: R / 9, b: B / 9, p };
          }, [[...png], p]);
        };
        const rendered = async () => { await R((r) => { r.dirty = true; }); await sleep(500); };
        await rendered();
        const near = await warm(1, 0), far = await warm(-5, 3);
        if (!(near.r > near.b * 1.25)) throw new Error(`the floor beside the torch is not warm: ${JSON.stringify(near)}`);
        if (!(near.r / Math.max(near.b, 1) > (far.r / Math.max(far.b, 1)) * 1.15)) throw new Error(`as warm as the far floor: ${JSON.stringify([near, far])}`);
      });
      await run.do('turned off, there is no point of light and the program drops LIGHTS; turned on, they return', async () => {
        await R((r) => r.setLights('off')); await sleep(800);
        const off = await R((r) => ({ n: r.lights.chosen.size, lit: r.lit.on }));
        if (off.n !== 0) throw new Error(`lights still chosen: ${JSON.stringify(off)}`);
        await sleep(600);
        if (await R((r) => r.lit.on)) throw new Error('the program still defines LIGHTS with no light lit');
        await shot('2-off');
        await R((r) => r.setLights('on')); await sleep(800);
        if ((await R((r) => r.lights.chosen.size)) === 0 && !(await R((r) => r.gov.level?.half === true))) throw new Error('turning them on brought none back');
      });
    } finally { await ctx.close(); }
  });
}

async function leveltokens(browser, url) {
  for (const [name, opts] of LEVEL_SIZES) await levelTokens(browser, url, name, opts);
}

export default async function (browser, url) {
  await threePass(browser, url, 'three: the vendored library at 1280x800', { viewport: { width: 1280, height: 800 } });
  await threeShadows(browser, url, 'three: real shadows at 1280x800', { viewport: { width: 1280, height: 800 } });
  await threeShadows(browser, url, 'three: real shadows at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const D = { viewport: { width: 1280, height: 800 } }, P = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  await arenaEdge(browser, url, 'arena edge: hexes, 1280x800', { ...D, grid: 'hex' });
  await arenaEdge(browser, url, 'arena edge: hexes, 390x844 with touch', { ...P, grid: 'hex' });
  await realLights(browser, url, '1280x800', D);       // S8b: real lights and flames in a dark cellar
  await realLights(browser, url, '390x844 with touch', P);
  await leveltokens(browser, url);       // #1792: a party creature behind a block or under a floor is drawn through it, with its level
}
