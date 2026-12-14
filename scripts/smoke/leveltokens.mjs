import { sleep, scenario, wait, open, playSolo, closePanels, tapAt, onCanvas } from './lib.mjs';

// ---------- a party creature is never lost behind a block or under a floor (#1792) ----------
// A two-level map of our own: a ground level with a block of hexes 8 feet high and a cellar 30 feet down. (1) A hero standing on the far side of the block, behind it from the camera, is
// drawn through it as a silhouette (the picture inside a box round the pawn changes when the silhouette is switched off). (2) A hero in the cellar, under the ground floor, is drawn
// at its true height the same way, its label says which level it is on, and a tap on the silhouette selects it and says the level. Both at 1280x800 and at 390x844 with touch.
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];

async function tokens(browser, url, name, opts) {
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
        const words = await page.evaluate((i) => { const nm = window.hextable.state.entities[i].name; const el = [...document.querySelectorAll('#labels .label')].find((l) => l.firstChild?.textContent === nm); const t = el?.querySelector('.lvl'); return t && !t.hidden ? t.textContent : null; }, ids[2]);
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
        await wait(page, (n) => (document.getElementById('toast')?.textContent ?? '').includes(`Selected ${n} on Cellar (-30 ft)`), picked, 4000)
          .catch(async (err) => { throw new Error(`${String(err.message).split(';')[0].slice(0, 60)}; tapped ${JSON.stringify(pt)}, the toast says "${await page.textContent('#toast')}", taps ${await page.evaluate(() => JSON.stringify(window.__taps))}, the ray: ${JSON.stringify(await page.evaluate(([x, y]) => { const r = window.hextable.R; return { hit: r.tapAt ? 'tapAt' : null, ground: r.planeHex(x, y) }; }, [pt.x, pt.y]))}`); });
        await shot('3-picked');
      });
    } finally { await ctx.close(); }
  });
}

export default async function leveltokens(browser, url) {
  for (const [name, opts] of SIZES) await tokens(browser, url, name, opts);
}
