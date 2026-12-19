import { sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip } from './lib.mjs';

// ---------- aiming a spell at a wall: Stone Shape beside a wall (issue #823, DEBT W63 (4)) ----------
// A level 9 wizard with Stone Shape and a long wall one hex north of her. Armed, the wall is lit and listed on the sheet ("Wall ... north"); a tap far from it is not an aim; a mouse resting on it
// lights it; a tap on it chooses it; on a computer a second tap on it casts, on a phone the person picks it from the list (or taps it) and then taps the die. The wall has a gap and Ria walks through it.
async function aim(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-wallpick-${n}.png` }); };
      const view = () => page.evaluate(() => { const h = window.hextable, R = h.R, hl = (R.inner ?? R).hl; return { hint: document.getElementById('hint-text')?.textContent, die: document.getElementById('btn-menu').classList.contains('waiting'), kind: h.mode.kind, wall: h.mode.wall?.id ?? null, lit: hl.range?.length ?? 0, chosen: hl.area?.length ?? 0 }; });
      const tapHex = async (h, hover = false) => {
        await page.evaluate(async (t) => {
          const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t);
          R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22;
        }, h);
        await sleep(600);
        const pt = await page.evaluate((t) => window.hextable.R.screenOf(t), h);
        if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`hex ${JSON.stringify(h)} is not on screen where a tap can reach it: ${JSON.stringify(pt)}`);
        if (hover) {       // a mouse resting on the wall lights it alone, before any tap
          await page.mouse.move(pt.x, pt.y); await sleep(300);
          const v = await view();
          if (!v.chosen || v.wall) throw new Error(`hover: ${JSON.stringify(v)}`);
        }
        await tapAt(page, touch, pt.x, pt.y);
      };
      let ria, pos, north;
      // The hexes next to Ria that lie across the wall (north of her), nearest the wall's middle first.
      const across = () => page.evaluate(async ([p]) => {
        const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), me = G.center(p);
        return G.range(p, 1).filter((h) => G.center(h)[1] < me[1] - 1).map((h) => ({ q: h.q, r: h.r, dx: G.center(h)[0] - me[0] })).sort((a, b) => Math.abs(a.dx) - Math.abs(b.dx));
      }, [pos]);

      await run.do('a level 9 wizard with Stone Shape and a 60 ft wall just north of her', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const rec = D.derive({ name: 'Ria', class: 'wizard', level: 9, abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['stone-shape'] }).record;
          h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ria'));
        ria = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Ria').id);
        pos = await state(page, (S, i) => S.entities[i].pos, ria);
        await page.evaluate(async (p) => {
          const h = window.hextable, level = h.state.map.levels[0].id, G = (await import('./shared/grid.js')).gridOf(h.state.map), c = G.center(p);
          h.act({ type: 'mapEdit', ops: [{ op: 'wall', wall: { id: 'long-wall', kind: 'wall', level, a: [c[0] - 30, c[1] - 3], b: [c[0] + 30, c[1] - 3] } }] });
        }, pos);
        await wait(page, () => window.hextable.state.map.walls.some((w) => w.id === 'long-wall'));
        north = await across();
        if (!north.length) throw new Error('no hex across the wall');
        await closePanels(page);
        await chip(page, 'Ria');
      });

      // Does the wall stop a step from Ria's space to this hex? (the engine's own test of what a wall blocks; `walls.js` is served beside the page)
      const stops = (h) => page.evaluate(async ([i, t]) => { const W = await import('./shared/walls.js'), S = window.hextable.state; return W.barriers(S.map).blocked(S.map.levels[0].id, S.entities[i].pos, t, 'move'); }, [ria, h]);
      // Can Ria stand on this hex once the wall is out of the way? (#1299: the valley is random, and on about 1 map in 14 a tree, water or another creature on one of the two hexes across the
      // wall refuses the walk with "Can't get there." whatever the cast did. The wall is taken out of a copy of the state, so the answer is about the ground alone.)
      const standable = (h) => page.evaluate(async ([i, t]) => {
        const E = await import('./shared/engine.js'), S = structuredClone(window.hextable.state);
        S.map.walls = [];
        return [...E.moveOptions(S, S.entities[i]).values()].some((o) => o.canStop && o.h.q === t.q && o.h.r === t.r);
      }, [ria, h]);
      {                                  // the hexes Ria can walk to come first, so the tap that cuts the wall is made where the gap lets her through
        const ok = [], no = [];
        for (const h of north) ((await standable(h)) ? ok : no).push(h);
        if (!ok.length) throw new Error(`no hex across the wall is one Ria can stand on: ${JSON.stringify(north)}`);
        north = [...ok, ...no];
      }
      await run.do('before the cast the wall stops a step north from every hex across it', async () => {
        for (const h of north) if (!(await stops(h))) throw new Error(`a step to ${JSON.stringify(h)} is not stopped by the wall`);
      });

      await run.do('Stone Shape armed: the wall is lit; no wall is chosen and no die yet', async () => {
        await panelTab(page, 'spells');
        await page.click('#ap-spells [data-row="spell:stone-shape"]');
        await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'stone-shape');
        await sleep(300);
        const v = await view();
        if (v.lit < 1 || v.chosen || v.die || v.wall || !/Stone Shape: tap the lit wall/.test(v.hint)) throw new Error(`armed: ${JSON.stringify(v)}`);
        const listed = await page.evaluate(() => [...document.querySelectorAll('#ap-choices [data-ch="wall"]')].map((b) => b.textContent.replace(/\s+/g, ' ').trim()));
        if (listed.length !== 1 || !/^Wall .*north/.test(listed[0])) throw new Error(`the list holds ${JSON.stringify(listed)}`);
        await shot('1-armed');
      });

      if (touch) {
        await run.do('a phone: the wall is picked from the list on the sheet; the die is waiting', async () => {
          await page.click('#ap-choices [data-ch="wall"]');
          await wait(page, () => !!window.hextable.mode.wall);
          const v = await view();
          if (!v.die || !v.chosen) throw new Error(`picked: ${JSON.stringify(v)}`);
          await shot('2-picked');
        });
      } else {
        await run.do('a tap far from the wall is not an aim; a mouse on the wall lights it; a tap chooses it and the die waits', async () => {
          await closePanels(page);       // the sheet's list is the other way to pick; here the map is tapped
          await tapHex({ q: pos.q + 6, r: pos.r + 2 });
          if ((await view()).wall) throw new Error('a far tap chose a wall');
          const hex = north[0];
          await tapHex(hex, true);       // centres the view on it; the mouse rests on it, then the first tap chooses
          await wait(page, () => !!window.hextable.mode.wall);
          const v = await view();
          if (!v.die || !v.chosen || !/Stone Shape: the north wall/.test(v.hint)) throw new Error(`chosen: ${JSON.stringify(v)}`);
          await shot('2-chosen');
        });
      }

      await run.do(touch ? 'the die casts it: the wall has a gap and Ria walks through' : 'a second tap on the wall casts it: the wall has a gap and Ria walks through', async () => {
        const before = await state(page, (S) => S.map.walls.length);
        await sleep(500);
        if (touch) await page.click('#btn-menu'); else await tapHex(north[0]);
        await wait(page, () => window.hextable.state.timeline.some((e) => e.type === 'cast'), null, 15000);
        await wait(page, () => window.hextable.mode.kind !== 'spell', null, 8000);
        const after = await state(page, (S) => S.map.walls.map((w) => w.id).sort().join());
        if (!(await state(page, (S) => S.map.walls.length)) || after === 'long-wall' && before === 1) throw new Error(`the wall was not cut: ${after}`);
        // the hex across that lies in the gap: a step north from her space is no longer stopped, and she walks it
        let open = null;
        for (const h of north) if (!(await stops(h)) && (await standable(h))) { open = h; break; }
        if (!open) throw new Error('no hex across the wall is open to her after the cast');
        await page.evaluate(([i, t]) => window.hextable.act({ type: 'move', actor: i, to: t }), [ria, open]);
        // If she does not arrive, say why: the wait's own message does not show a move the engine refused (CI flake #1138: no `move` event followed, nothing says whether it was sent, dropped or rejected).
        await wait(page, ([i, t]) => { const p = window.hextable.state.entities[i].pos; return p.q === t.q && p.r === t.r; }, [ria, open], 10000).catch(async (err) => {
          const why = await page.evaluate(([i, t]) => { const h = window.hextable, S = h.state, e = S.entities[i]; return JSON.stringify({ toast: document.getElementById('toast')?.textContent ?? null, at: e.pos, to: t, moved: e.movement ?? e.moved ?? null, conditions: e.conditions ?? null, armed: !!h.armed, mode: h.mode.kind, log: S.timeline.slice(-4).map((x) => x.type) }); }, [ria, open]).catch(() => 'unknown');
          throw new Error(`${err.message}; after the move: ${why}`);
        });
        await shot('3-cast');
      });
    } finally { await ctx.close(); }
  });
}

// ---------- a foe drawn under the rim of its pit, beside a wall (#1800) ----------
// A goblin stands in a hex one step lower than the ground around it, the fighter on the rim beside it, a wall along the side of both. The fighter's "Attack a wall" aim is armed (the Explore tab; the same aim a
// weapon armed in a fight has). The rim in front draws over the goblin's feet, and a tap on its feet used to meet only that rim, a hex within a finger of the wall: the swing went at the wall ("The DM judges
// it"). Taken at the foot, the point a hero's script taps, the tap now attacks the goblin and no wall is struck.
async function pitFoe(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      let foe = null, tap = null;
      await run.do('a goblin in a pit, the fighter on the rim, a wall along the side of both', async () => {
        await open(page, url); await playSolo(page); await closePanels(page);
        await page.evaluate(async () => {
          const ring = (n) => { const o = {}; for (let q = -n; q <= n; q++) for (let r = Math.max(-n, -q - n); r <= Math.min(n, -q + n); r++) o[`${q},${r}`] = { t: 'stone' }; return o; };
          const { newMap } = await import('./shared/map.js'), tiles = ring(5);
          tiles['2,0'] = { t: 'stone', h: -5 };
          await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'pitfoe', name: 'Pit foe', starts: [{ q: -3, r: 0 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles }] }) });
        });
        await wait(page, () => window.hextable.state.map.id === 'pitfoe');
        foe = await page.evaluate(async () => {
          const h = window.hextable, G = (await import('./shared/grid.js')).gridOf(h.state.map), before = Object.keys(h.state.entities);
          h.act({ type: 'spawn', monster: 'goblin-warrior', at: { q: 2, r: 0, z: -5 } });
          await new Promise((r) => { const t = setInterval(() => { if (Object.keys(h.state.entities).length > before.length) { clearInterval(t); r(); } }, 50); });
          const id = Object.keys(h.state.entities).find((k) => !before.includes(k));
          h.act({ type: 'place', actor: 'fighter', to: { q: 1, r: 0, z: 0 } });
          await new Promise((r) => { const t = setInterval(() => { if (h.state.entities.fighter.pos.q === 1) { clearInterval(t); r(); } }, 50); });
          const cf = G.center(h.state.entities[id].pos), ch = G.center(h.state.entities.fighter.pos), len = Math.hypot(cf[0] - ch[0], cf[1] - ch[1]), ux = (cf[0] - ch[0]) / len, uy = (cf[1] - ch[1]) / len;
          const mx = (cf[0] + ch[0]) / 2 - uy * 4, my = (cf[1] + ch[1]) / 2 + ux * 4;       // beside the line between them, a wall of 14 ft along it
          h.act({ type: 'mapEdit', ops: [{ op: 'wall', wall: { id: 'pit-wall', kind: 'wall', level: 'ground', a: [mx - ux * 7, my - uy * 7], b: [mx + ux * 7, my + uy * 7] } }] });
          await new Promise((r) => { const t = setInterval(() => { if (h.state.map.walls.some((w) => w.id === 'pit-wall')) { clearInterval(t); r(); } }, 50); });
          return id;
        });
        await chip(page, 'Brenna');
      });
      await run.do('the Explore row arms the aim at the wall', async () => {
        await panelTab(page, 'explore');
        const row = '#ap-explore [data-row^="hitwall:"]';
        await wait(page, (q) => !!document.querySelector(q), row, 8000);
        await page.click(row);
        await wait(page, () => window.hextable.mode.kind === 'attack');
        await sleep(400);
      });
      await run.do('a view where the rim draws over the goblin\'s feet and the space shown there is within a finger of the wall', async () => {
        tap = await page.evaluate(async (id) => {
          const h = window.hextable, R = h.R, S = h.state, G = (await import('./shared/grid.js')).gridOf(S.map), { distToSegment } = await import('./shared/walls.js'), w = S.map.walls.find((x) => x.id === 'pit-wall');
          for (const yaw of [0, 0.7, 5.6, 1.4, 4.9, 2.1, 4.2, 2.8, 3.5]) {
            R.focus(id, true); R.cam.yaw = yaw; R.cam.goal = null;
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            await new Promise((r) => setTimeout(r, 300));
            const f = R.screenOf(S.entities[id].pos); if (!f) continue;
            const x = f.x, y = f.y - 6, hex = R.tileHex(x, y, S.map.levels[0]);
            if (hex && !(hex.q === 2 && hex.r === 0) && distToSegment(G.center(hex), [w.a, w.b]) <= 5 && document.elementFromPoint(x, y)?.id === 'gl') return { x, y, yaw, hex };
          }
          return null;
        }, foe);
        if (!tap) throw new Error('no view shows the rim over the goblin\'s feet beside the wall');
      });
      await run.do('a tap on the goblin\'s feet attacks the goblin, not the wall', async () => {
        // An attack at a creature outside a fight starts the fight (`encounterStart`; the swing itself waits its turn in the order); one at a wall never does (stonewall.mjs).
        const n = await state(page, (S) => S.timeline.length);
        await tapAt(page, touch, tap.x, tap.y);
        await wait(page, (n0) => window.hextable.state.timeline.slice(n0).some((e) => e.type === 'encounterStart' || e.type === 'attack'), n, 15000).catch(async (err) => {
          throw new Error(`${err.message}; toast ${JSON.stringify(await page.evaluate(() => [document.getElementById('toast')?.textContent, document.getElementById('hint-text')?.textContent, window.hextable.mode]))}`);
        });
        const evs = await page.evaluate(([f, n0]) => window.hextable.state.timeline.slice(n0).map((e) => (e.type === 'attack' ? { type: e.type, actor: e.actor, target: e.target, wall: !!e.wall } : { type: e.type })), [foe, n]);
        if (evs.some((e) => e.type === 'attack' && e.wall) || !evs.some((e) => e.type === 'encounterStart' || (e.type === 'attack' && e.actor === 'fighter' && e.target === foe))) throw new Error(`the tap on the goblin's feet went elsewhere: ${JSON.stringify(evs)} (goblin ${foe})`);
      });
    } finally { await ctx.close(); }
  });
}

// ---------- the space of a foe that fell, beside a wall (#1812, T14 Dec item 6) ----------
// A goblin and the fighter stand side by side on flat ground, a wall running down both of their spaces. The fighter's "Attack a wall" aim is armed. The goblin falls (the DM sets its Hit Points to 0) and a tap on the
// space where it lies is none of a foe, a wall or the open floor of a neighbouring space: it used to swing at the wall ("attacks a wall... The DM judges it") and spend the attack. Now it says what can be tapped and
// spends nothing; a tap on the wall's own line (the space beside the fighter, with nobody on it) still attacks the wall.
async function deadFoe(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      let foe = null;
      const attacks = (n) => state(page, (S, k) => S.timeline.slice(k).filter((e) => e.type === 'attack').length, n);
      // A tap that the picker makes on a space with nobody on it: a view is turned until the tap lands on `hex` and on no creature (a pawn in front takes the tap: it is swallowed, not sent).
      const tapSpace = async (hex) => {
        await page.evaluate(() => { const R = window.hextable.R; window.__tap = R.onTap; window.__seen = []; R.onTap = (h) => { window.__seen.push({ id: h.id ?? null, q: h.hex?.q, r: h.hex?.r }); if (!h.id && h.hex?.q === window.__want.q && h.hex?.r === window.__want.r) { window.__got = true; window.__tap(h); } }; window.__got = false; });
        await page.evaluate((h) => { window.__want = h; }, hex);
        try {
          for (const yaw of [0, 0.7, 5.6, 1.4, 4.9, 2.1, 4.2, 2.8, 3.5]) {
            await page.evaluate(async ([h, y]) => { const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(h); R.cam.x = w.x; R.cam.z = w.z; R.cam.dist = 22; R.cam.yaw = y; R.cam.goal = null; }, [hex, yaw]);
            await sleep(450);
            const pt = await page.evaluate((h) => window.hextable.R.screenOf({ q: h.q, r: h.r, z: 0 }), hex);
            if (!pt || !(await onCanvas(page, pt.x, pt.y))) continue;
            await tapAt(page, touch, pt.x, pt.y); await sleep(500);
            if (await page.evaluate(() => window.__got)) return;
          }
          throw new Error(`no view puts a tap on the empty space ${JSON.stringify(hex)}: ${JSON.stringify(await page.evaluate(() => window.__seen))}`);
        } finally { await page.evaluate(() => { window.hextable.R.onTap = window.__tap; }); }
      };
      await run.do('a goblin beside the fighter on flat ground, a wall down both their spaces', async () => {
        await open(page, url); await playSolo(page); await closePanels(page);
        await page.evaluate(async () => {
          const ring = (n) => { const o = {}; for (let q = -n; q <= n; q++) for (let r = Math.max(-n, -q - n); r <= Math.min(n, -q + n); r++) o[`${q},${r}`] = { t: 'stone' }; return o; };
          const { newMap } = await import('./shared/map.js');
          await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'deadfoe', name: 'Dead foe', starts: [{ q: -3, r: 0 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: ring(5) }] }) });
        });
        await wait(page, () => window.hextable.state.map.id === 'deadfoe');
        foe = await page.evaluate(async () => {
          const h = window.hextable, G = (await import('./shared/grid.js')).gridOf(h.state.map), before = Object.keys(h.state.entities);
          h.act({ type: 'spawn', monster: 'goblin-warrior', at: { q: 2, r: 0, z: 0 } });
          await new Promise((r) => { const t = setInterval(() => { if (Object.keys(h.state.entities).length > before.length) { clearInterval(t); r(); } }, 50); });
          const id = Object.keys(h.state.entities).find((k) => !before.includes(k));
          h.act({ type: 'place', actor: 'fighter', to: { q: 1, r: 0, z: 0 } });
          await new Promise((r) => { const t = setInterval(() => { if (h.state.entities.fighter.pos.q === 1) { clearInterval(t); r(); } }, 50); });
          const cf = G.center(h.state.entities[id].pos), ch = G.center(h.state.entities.fighter.pos), len = Math.hypot(cf[0] - ch[0], cf[1] - ch[1]), ux = (cf[0] - ch[0]) / len, uy = (cf[1] - ch[1]) / len;
          const mx = (cf[0] + ch[0]) / 2 - uy * 2, my = (cf[1] + ch[1]) / 2 + ux * 2;       // 2 ft beside the line between them: both spaces lie along it
          h.act({ type: 'mapEdit', ops: [{ op: 'wall', wall: { id: 'dead-wall', kind: 'wall', level: 'ground', a: [mx - ux * 9, my - uy * 9], b: [mx + ux * 9, my + uy * 9] } }] });
          await new Promise((r) => { const t = setInterval(() => { if (h.state.map.walls.some((w) => w.id === 'dead-wall')) { clearInterval(t); r(); } }, 50); });
          return id;
        });
        await chip(page, 'Brenna');
      });
      await run.do('the goblin falls; the Explore row arms the aim at the wall', async () => {
        await page.evaluate((f) => window.hextable.act({ type: 'setHp', actor: f, hp: 0 }), foe);       // (any update puts an aim down: the goblin falls first)
        await wait(page, (f) => window.hextable.state.entities[f].dead === true, foe, 8000);
        await panelTab(page, 'explore');
        const row = '#ap-explore [data-row^="hitwall:"]';
        await wait(page, (q) => !!document.querySelector(q), row, 8000);
        await page.click(row);
        await wait(page, () => window.hextable.mode.kind === 'attack');
        await closePanels(page);
        const on = await page.evaluate(async (f) => {      // the goblin's space is one the wall runs along: the tap below is the one that used to strike it
          const h = window.hextable, H = await import('./hitwall.js'), S = h.state, e = S.entities.fighter, atk = e.attacks.find((a) => a.id === h.mode.id);
          const offers = H.wallsToHit(S, e, atk), at = `${S.entities[f].pos.q},${S.entities[f].pos.r}`;
          return { ok: offers.some((o) => o.hexes.includes(at)), at, fighter: e.pos, offers: offers.map((o) => ({ id: o.id, feet: o.feet, hexes: o.hexes })), walls: S.map.walls.map((w) => ({ id: w.id, a: w.a, b: w.b })), mode: h.mode };
        }, foe);
        if (!on.ok) throw new Error(`the dead goblin's space is not beside the offered wall: the step would test nothing ${JSON.stringify(on)}`);
      });
      await run.do('a tap on the space of the goblin that fell says what can be tapped, strikes nothing and keeps the aim', async () => {
        const n = await state(page, (S) => S.timeline.length), pos = await state(page, (S, f) => S.entities[f].pos, foe);
        await tapSpace(pos);
        await sleep(400);
        if ((await attacks(n)) !== 0) throw new Error(`the tap on the fallen goblin's space struck: ${JSON.stringify(await state(page, (S, k) => S.timeline.slice(k), n))}`);
        const said = await page.evaluate(() => ({ toast: document.getElementById('toast')?.textContent ?? '', shown: !document.getElementById('toast')?.hidden, mode: window.hextable.mode.kind }));
        if (!said.shown || !/tap a foe in reach/.test(said.toast) || said.mode !== 'attack') throw new Error(`the tap said ${JSON.stringify(said)}`);
      });
      await run.do('a tap on the open space beside the wall, with nobody on it, still attacks the wall', async () => {
        const n = await state(page, (S) => S.timeline.length);
        await page.evaluate(() => window.hextable.act({ type: 'place', actor: 'fighter', to: { q: 0, r: 0, z: 0 } }));
        await wait(page, () => window.hextable.state.entities.fighter.pos.q === 0, null, 8000);
        if ((await state(page, () => window.hextable.mode.kind)) !== 'attack') {       // the aim is armed again if the move put it down
          await panelTab(page, 'explore');
          await page.click('#ap-explore [data-row^="hitwall:"]');
          await wait(page, () => window.hextable.mode.kind === 'attack');
          await closePanels(page);
        }
        await tapSpace({ q: 1, r: 0 });
        await wait(page, (k) => window.hextable.state.timeline.slice(k).some((e) => e.type === 'attack' && e.wall), n, 15000).catch(async (err) => { throw new Error(`${err.message}; toast ${JSON.stringify(await page.evaluate(() => [document.getElementById('toast')?.textContent, window.hextable.mode.kind]))}`); });
      });
    } finally { await ctx.close(); }
  });
}

// ---------- a tap on what is not drawn (#1908, replay KT28) ----------
// Two islands of floor with a gap of nothing between them (what a player sees of a passage the party has not seen: the tiles are not sent, so nothing is drawn). A tap on the gap is no tap on the island behind it
// (the pick used to sink through the empty columns into the side of the far island): it meets nothing, and the page says so in the words of a tap past the map's edge. A tap on the island is still that hex.
async function dark(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      await run.do('load two islands of floor with nothing between them', async () => {
        await open(page, url); await playSolo(page); await closePanels(page);
        await page.evaluate(async () => {
          const rows = (a, b) => { const o = {}; for (let r = a; r <= b; r++) for (let q = -4; q <= 4; q++) o[`${q},${r}`] = { t: 'stone' }; return o; };
          const { newMap } = await import('./shared/map.js');
          await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'dk', name: 'Dark gap', starts: [{ q: 0, r: -6 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: { ...rows(-9, -4), ...rows(4, 9) } }] }) });
        });
        await wait(page, () => window.hextable.state.map.id === 'dk');
        await sleep(600);
      });
      const look = (h, mid = { q: 0, r: 0 }) => page.evaluate(async ([t, m]) => {
        const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(m);
        R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 30;
        await new Promise((r) => setTimeout(r, 700));
        const p = R.screenOf(t); return p && { x: p.x, y: p.y, top: document.elementFromPoint(p.x, p.y)?.id };
      }, [h, mid]);
      const tapGot = async (pt) => {
        await page.evaluate(() => { const R = window.hextable.R; window.__dk = { old: R.onTap, got: [] }; R.onTap = (raw) => { window.__dk.got.push({ none: !!raw?.none, id: raw?.id ?? null, hex: raw?.hex ?? null }); window.__dk.old(raw); }; });
        await tapAt(page, touch, pt.x, pt.y); await sleep(500);
        return page.evaluate(() => { const d = window.__dk; window.hextable.R.onTap = d.old; return { got: d.got, toast: document.getElementById('toast')?.hidden ? '' : document.getElementById('toast')?.textContent ?? '' }; });
      };
      await run.do('a tap on the gap meets nothing and says so', async () => {
        const pt = await look({ q: 0, r: 0, z: 0 });
        if (!pt || pt.top !== 'gl') throw new Error(`the gap is not on the map canvas: ${JSON.stringify(pt)}`);
        const r = await tapGot(pt);
        if (r.got.length !== 1 || !r.got[0].none || r.got[0].hex) throw new Error(`the tap on the gap met ${JSON.stringify(r.got)}`);
        if (!/Nothing there/.test(r.toast)) throw new Error(`toast ${JSON.stringify(r.toast)}`);
      });
      await run.do('a tap on the floor beyond is still that hex', async () => {
        const pt = await look({ q: 0, r: 6, z: 0 }, { q: 0, r: 5 });
        if (!pt || pt.top !== 'gl') throw new Error(`the island is not on the map canvas: ${JSON.stringify(pt)}`);
        const r = await tapGot(pt);
        if (r.got.length !== 1 || r.got[0].none || !r.got[0].hex || r.got[0].hex.r !== 6) throw new Error(`the tap on 0,6 met ${JSON.stringify(r.got)}`);
      });
    } finally { await ctx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=wallpick.
export default async function (browser, url) {
  await aim(browser, url, 'aiming Stone Shape at a wall at 1280x800', { viewport: { width: 1280, height: 800 } });
  await aim(browser, url, 'aiming Stone Shape at a wall at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await pitFoe(browser, url, 'a foe under the rim of its pit beside a wall at 1280x800', { viewport: { width: 1280, height: 800 } });
  await pitFoe(browser, url, 'a foe under the rim of its pit beside a wall at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await deadFoe(browser, url, 'the space of a foe that fell beside a wall at 1280x800', { viewport: { width: 1280, height: 800 } });
  await deadFoe(browser, url, 'the space of a foe that fell beside a wall at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await dark(browser, url, 'a tap on nothing drawn at 1280x800', { viewport: { width: 1280, height: 800 } });
  await dark(browser, url, 'a tap on nothing drawn at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
