import { sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip, tapDie } from './lib.mjs';

// ---------- a wall's direction and a rolling sphere (issue #795, DEBT W46) ----------
// A level 9 wizard in a fight. Flaming Sphere is cast, then rolled with the Bonus tab's control and one tap on the map. On a later turn Wall of Fire is armed: the first tap puts it
// down, a tap on another space names the way it runs (the preview is the engine's own cells for that direction), and the same space again casts it with `toward`.
async function walls(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-walls-${n}.png` }); };
      const hlArea = () => page.evaluate(() => [...((window.hextable.R.inner ?? window.hextable.R).hl.area ?? [])].sort());
      const view = () => page.evaluate(() => ({ hint: document.getElementById('hint-text')?.textContent, kind: window.hextable.mode.kind, toward: window.hextable.mode.toward ?? null }));
      const expected = (ria, at, toward) => page.evaluate(async ([id, a, t]) => {
        const E = await import('./shared/engine.js'), C = await import('./shared/content/index.js'), G = await import('./shared/grid.js'), S = window.hextable.state;
        return E.areaHexes(S, S.entities[id], C.SPELLS['wall-of-fire'], a, t ?? undefined).map(G.key).sort();
      }, [ria, at, toward]);
      const tapHex = async (h) => {
        await page.evaluate(async (t) => {
          const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t);
          R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22;
        }, h);
        await sleep(600);
        const pt = await page.evaluate((t) => window.hextable.R.screenOf(t), h);
        if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`over ${await page.evaluate(([x, y]) => { const el = document.elementFromPoint(x, y); return el?.id + '/' + el?.className + '/' + el?.closest('[id]')?.id; }, [pt.x, pt.y])} hex ${JSON.stringify(h)} is not on screen where a tap can reach it: ${JSON.stringify(pt)}`);
        await tapAt(page, touch, pt.x, pt.y);
      };
      const myTurn = async (ria) => {
        for (let i = 0; i < 30; i++) {
          const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
          if (cur === ria) break;
          await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
          await wait(page, () => window.hextable.waiting === 0, null, 20000);
        }
        await wait(page, (i) => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id === i; }, ria, 20000);
      };
      let ria, pos, fx;

      await run.do('a level 9 wizard in a fight on her turn, with Flaming Sphere out', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const rec = D.derive({ name: 'Ria', class: 'wizard', level: 9, abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['flaming-sphere', 'wall-of-fire'] }).record;
          h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ria'));
        ria = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Ria').id);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; const S = window.hextable.state; const foe = Object.values(S.entities).find((e) => e.side === 'foe' && e.hp > 0); window.hextable.act({ type: 'startEncounter', center: foe.pos, radius: 14 }); });
        await wait(page, () => window.hextable.state.encounter, null, 8000);
        await wait(page, () => window.hextable.waiting === 0, null, 20000);
        await myTurn(ria);
        pos = await state(page, (S, i) => S.entities[i].pos, ria);
        await page.evaluate(([i, p]) => window.hextable.act({ type: 'cast', actor: i, spell: 'flaming-sphere', hex: { q: p.q + 2, r: p.r } }), [ria, pos]);
        await wait(page, () => window.hextable.state.effects.some((f) => f.spell === 'flaming-sphere'), null, 15000);
        await wait(page, () => window.hextable.waiting === 0, null, 20000);
        fx = await state(page, (S) => S.effects.find((f) => f.spell === 'flaming-sphere').id);
        await closePanels(page);
        await chip(page, 'Ria');
      });

      await run.do('the Bonus tab has a roll control; one tap arms it, one tap on the map rolls the sphere', async () => {
        const where = () => state(page, (S, id) => { const f = S.effects.find((x) => x.id === id); return f.zone?.origin ?? null; }, fx);
        const before = await where();
        await panelTab(page, 'bonus');
        await page.click(`#ap-cost [data-row="roll:${fx}"]`);
        await wait(page, () => window.hextable.mode.kind === 'roll');
        const v = await view();
        if (!/tap the space it rolls to/.test(v.hint)) throw new Error(`hint: ${v.hint}`);
        await shot('1-roll-armed');
        const n = await state(page, (S) => S.timeline.filter((e) => e.type === 'zoneMoved').length);
        await tapHex({ q: pos.q + 5, r: pos.r });
        await wait(page, (k) => window.hextable.state.timeline.filter((e) => e.type === 'zoneMoved').length > k, n, 15000);
        if ((await view()).kind === 'roll') throw new Error('still aiming the roll');
        const after = await where();
        if (before && after && before.q === after.q && before.r === after.r) throw new Error('the sphere did not move');
        await shot('2-rolled');
      });

      await run.do('next turn: Wall of Fire is armed, the first tap places it and previews it across', async () => {
        await page.evaluate((i) => window.hextable.act({ type: 'endTurn', actor: i }), ria);
        await myTurn(ria);
        await closePanels(page);
        await chip(page, 'Ria');
        await panelTab(page, 'spells');
        await page.click('#ap-spells [data-row="spell:wall-of-fire"]');
        await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'wall-of-fire');
        await closePanels(page);
        await wait(page, () => window.hextable.mode.kind === 'spell');
        pos = await state(page, (S, i) => S.entities[i].pos, ria);
        const spot = { q: pos.q + 4, r: pos.r };
        await tapHex(spot);
        const got = await hlArea(), want = await expected(ria, spot, null);
        if (!got.length || JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`default preview: ${JSON.stringify([got, want])} ${JSON.stringify(await page.evaluate(() => ({ ...window.hextable.mode, hint: document.getElementById('hint-text')?.textContent })))}`);
        if (!/another space for the way/.test((await view()).hint)) throw new Error(`hint: ${(await view()).hint}`);
        await shot('3-wall-placed');
      });

      await run.do('a second tap names the way it runs: the preview is the engine\'s cells for that direction', async () => {
        const spot = { q: pos.q + 4, r: pos.r }, way = { q: spot.q, r: spot.r + 3 };
        const across = await expected(ria, spot, null);
        await tapHex(way);
        const got = await hlArea(), want = await expected(ria, spot, { q: way.q, r: way.r });
        if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`toward preview: ${JSON.stringify([got, want])}`);
        if (JSON.stringify(want) === JSON.stringify(across)) throw new Error('the direction changed nothing');
        const v = await view();
        if (!v.toward || v.toward.r !== way.r) throw new Error(`toward not kept: ${JSON.stringify(v)}`);
        await shot('4-wall-turned');
      });

      await run.do('tapping the wall\'s own spot skips the direction; naming it again and tapping it casts toward it', async () => {
        const spot = { q: pos.q + 4, r: pos.r }, way = { q: spot.q, r: spot.r + 3 };
        await tapHex(spot);
        if ((await view()).toward) throw new Error('skip kept the direction');
        const flat = await hlArea();
        if (JSON.stringify(flat) !== JSON.stringify(await expected(ria, spot, null))) throw new Error('skip did not go back to the default');
        await tapHex(way);
        await sleep(500);
        const n = await state(page, (S) => S.timeline.filter((e) => e.type === 'cast').length);
        await tapHex(way);
        await tapDie(page, touch).catch(() => {});
        await wait(page, (k) => window.hextable.state.timeline.filter((e) => e.type === 'cast').length > k, n, 15000);
        await wait(page, () => window.hextable.state.effects.some((f) => f.spell === 'wall-of-fire'), null, 15000);
        if ((await view()).kind === 'spell') throw new Error('still armed after the casting');
        const laid = await state(page, (S) => (S.effects.find((f) => f.spell === 'wall-of-fire').zone?.hexes ?? []).map((h) => (typeof h === 'string' ? h : Array.isArray(h) ? h.slice(0, 2).join(',') : `${h.q},${h.r}`)).sort());
        const want = await expected(ria, spot, { q: way.q, r: way.r });
        if (!laid.length || JSON.stringify(laid) !== JSON.stringify(want)) throw new Error(`the wall was not laid toward the space named: ${JSON.stringify([laid, want])}`);
        await shot('5-cast');
      });
    } finally { await ctx.close(); }
  });
}

// ---------- the cut-away by room (docs/specs/buildings-look.md, B4) ----------
// Two rooms traced along hex sides, as a map is before its walls are straightened, with an open way between them. A hero is selected in the west room: the camera
// south of it, the room's walls toward the camera are cut down and its far walls stand. The hero walks into the east room: that room opens instead. Turned through
// a whole turn, no run of the walls goes up or down more than twice.
async function rooms(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-rooms-${n}.png` }); };
      // The cut as the renderer has it now, with the camera over `at` looking north (yaw 0: the camera south): the room, and for each run of it whether it is cut.
      const look = (at, yaw = 0) => page.evaluate(async ([h, y]) => {
        const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R.inner ?? window.hextable.R, w = G.toWorld(h);
        R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.yawGoal = null; R.cam.yaw = y; R.cam.dist = 22;
        await new Promise((r) => setTimeout(r, 500));
        const room = R.cutLook?.room ?? null, cut = new Set(R.cutSig ? R.cutSig.split(',') : []);
        const runs = R.floorData.flatMap((fl) => fl.runs ?? []).filter((r) => r.rooms.left.includes(room) || r.rooms.right.includes(room)).map((r) => ({ id: r.id, y: r.mid[1], cut: r.keys.every((k) => cut.has(k)), whole: r.keys.every((k) => cut.has(k)) || r.keys.every((k) => !cut.has(k)) }));
        return { room, runs, centre: R.cutLook?.centre ?? null };
      }, [at, yaw]);
      const check = (v, where) => {
        if (!v.room) throw new Error(`${where}: the renderer has no room for the hero`);
        if (v.runs.some((r) => !r.whole)) throw new Error(`${where}: a run is cut in part`);
        const near = v.runs.filter((r) => r.y > v.centre[1] + 3), far = v.runs.filter((r) => r.y < v.centre[1] - 3);
        if (!near.length || !near.every((r) => r.cut)) throw new Error(`${where}: the room's walls toward the camera are not all down: ${JSON.stringify(near)}`);
        if (!far.length || far.some((r) => r.cut)) throw new Error(`${where}: a far wall of the room is down: ${JSON.stringify(far)}`);
      };
      let hero, west, east;

      await run.do('a map of two rooms traced along hex sides; the hero selected in the west room: its near walls are down, its far walls stand', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const M = await import('./shared/map.js'), W = await import('./shared/walls.js'), H = await import('./shared/hex.js');
          const tiles = {}, label = new Map();
          for (let r = 0; r <= 4; r++) for (let q = -3; q <= 12; q++) { const x = q + r / 2; if (x < 0 || x >= 14) continue; tiles[`${q},${r}`] = { t: 'stone' }; label.set(`${q},${r}`, x < 7 ? 'W' : 'E'); }
          const walls = [], objects = [], seen = new Set();
          for (const [k, room] of label) {
            const [q, r] = k.split(',').map(Number);
            H.DIRS.forEach(([dq, dr], d) => {
              const nk = `${q + dq},${r + dr}`, other = label.get(nk), id = [k, nk].sort().join('|');
              if (other === room || seen.has(id)) return;
              seen.add(id);
              if (k === '5,2' && nk === '6,2') { objects.push({ id: 'way', def: 'door-wooden', level: 'ground', at: { q, r }, edge: d, state: 'open' }); return; }       // the way through: an open door
              const [a, b] = W.edgeSegment({ q, r }, d);
              walls.push({ id: `w${walls.length}`, level: 'ground', kind: 'wall', a, b });
            });
          }
          const starts = [[2, 1], [3, 1], [2, 3], [3, 3], [4, 2], [1, 2]].map(([q, r]) => ({ q, r, z: 0 }));
          window.hextable.act({ type: 'loadMap', map: M.newMap({ id: 'smoke-rooms', name: 'Two rooms', levels: [{ id: 'ground', name: 'Ground', z: 0, tiles }], walls, objects, starts }) });
        });
        await wait(page, () => window.hextable.state.map.id === 'smoke-rooms', null, 15000);
        await wait(page, () => window.hextable.waiting === 0, null, 20000);
        hero = await state(page, (S) => Object.values(S.entities).find((e) => e.side === 'party' && !e.dead).id);
        await page.evaluate((id) => window.hextable.act({ type: 'place', actor: id, to: { q: 2, r: 2 } }), hero);
        await wait(page, (id) => { const p = window.hextable.state.entities[id].pos; return p.q === 2 && p.r === 2; }, hero, 10000);
        await page.evaluate((id) => window.hextable.select(id), hero);
        west = await look({ q: 2, r: 2 });
        check(west, 'west room');
        await shot('1-west');
      });

      await run.do('the hero walks through the door to the east room: that room opens instead', async () => {
        await page.evaluate((id) => window.hextable.act({ type: 'move', actor: id, to: { q: 8, r: 2 } }), hero);
        await wait(page, (id) => { const p = window.hextable.state.entities[id].pos; return p.q === 8 && p.r === 2; }, hero, 20000);
        await wait(page, () => !window.hextable.timeline.busy(), null, 20000);
        east = await look({ q: 8, r: 2 });
        check(east, 'east room');
        if (east.room === west.room) throw new Error('the room did not change');
        if (JSON.stringify(east.runs) === JSON.stringify(west.runs)) throw new Error('the cut did not change');
        await shot('2-east');
      });

      await run.do('turned through a whole turn round the east room, no run goes up or down more than twice', async () => {
        const n = await page.evaluate(async () => {
          const R = window.hextable.R.inner ?? window.hextable.R, changes = new Map();
          let last = new Set(R.cutSig ? R.cutSig.split(',') : []);
          for (let i = 0; i < 72; i++) {
            R.cam.yaw += Math.PI / 36; R.dirty = true;
            await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
            const now = new Set(R.cutSig ? R.cutSig.split(',') : []);
            for (const k of new Set([...now, ...last])) if (now.has(k) !== last.has(k)) changes.set(k, (changes.get(k) ?? 0) + 1);
            last = now;
          }
          return Math.max(0, ...changes.values());
        });
        if (n > 2) throw new Error(`a wall changed ${n} times in one turn`);
      });
    } finally { await ctx.close(); }
  });
}

// ---------- the see-through opening (#2351) ----------
// A stair 30 ft down a trench between walls. Tilted from the side, the floor nearer the camera hides a hero on it: the renderer opens it round him, a tap goes through to the steps beside him, and on the open floor nothing is opened.
async function stair(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-stair-${n}.png` }); };
      let hero;
      const look = (at) => page.evaluate(async ([id, to]) => {
        await window.hextable.act({ type: 'place', actor: id, to });
        const h = window.hextable; h.select(id);
        await new Promise((r) => setTimeout(r, 1500));
        const R = h.R.inner ?? h.R; R.focus(id, true); R.cam.goal = null; R.cam.yawGoal = null; R.cam.distGoal = null; R.cam.pitchGoal = null; R.cam.yaw = 0; R.cam.pitch = 0.8; R.cam.dist = 18;
      }, [hero, at]);
      // What a tap on the middle of each of the two steps beside him meets, with the opening as drawn and (in the same breath, no frame between) with none.
      const taps = () => page.evaluate(() => {
        const R = window.hextable.R.inner ?? window.hextable.R, box = document.getElementById('gl').getBoundingClientRect();
        const at = (q) => { const p = R.screenOf({ q, r: 0, z: -5 * q }), h = p && R.hitAt(box.left + p.x, box.top + p.y, 'mouse'); return h?.hex ? `${h.hex.q},${h.hex.r},${h.hex.z}` : 'nothing'; };
        const open = [at(4), at(6)], was = R.peek.o; R.peek.o = null; const shut = [at(4), at(6)]; R.peek.o = was;
        return { r: R.peek.r, open, shut };
      });

      await run.do('a hero 25 ft down a walled stair: tilted, the floor in front of him is opened and a tap goes through it to the steps', async () => {
        await open(page, url); await playSolo(page); await closePanels(page);
        await page.evaluate(async () => {
          const { newMap } = await import('./shared/map.js'), G = (await import('./shared/grid.js')).gridOf({ grid: 'hex' });
          const tiles = {}, walls = [];
          for (let q = -6; q <= 8; q++) for (let r = -6; r <= 6; r++) tiles[`${q},${r}`] = { t: 'stone', ...(r === 0 && q >= 1 && q <= 7 && { h: -5 * q }) };
          for (let q = 1; q <= 7; q++) for (const r of [-1, 1]) for (const n of [{ q, r }, { q: q - r, r }]) {       // the two hexes of each side that touch this step
            const mine = G.corners({ q, r: 0 }), near = G.corners(n).filter(([x, y]) => mine.some(([u, v]) => Math.hypot(x - u, y - v) < 0.1));
            if (near.length === 2) walls.push({ id: `w${walls.length}`, level: 'g', a: near[0], b: near[1], kind: 'wall' });
          }
          await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'st', name: 'Stair', starts: [{ q: -4, r: 0 }, { q: -4, r: 1 }, { q: -4, r: -1 }, { q: -5, r: 0 }], levels: [{ id: 'g', name: 'Ground', z: 0, tiles }], walls }) });
        });
        await wait(page, () => window.hextable.state.map.id === 'st');
        hero = await state(page, (S) => Object.values(S.entities).find((e) => e.side === 'party').id);
        await look({ q: 5, r: 0, z: -25 });
        await wait(page, () => (window.hextable.R.inner ?? window.hextable.R).peek.r === 2.5, null, 15000);
        await sleep(600);
        await shot('1-open');
        const t = await taps();
        if (t.open[0] !== '4,0,-20' || t.open[1] !== '6,0,-30') throw new Error(`the steps beside him are not tapped: ${JSON.stringify(t)}`);
        if (t.open.join() === t.shut.join()) throw new Error(`the taps are the same with nothing opened: ${JSON.stringify(t)}`);
      });

      await run.do('back on the open floor nothing is opened', async () => {
        await look({ q: -3, r: 3, z: 0 });
        await wait(page, () => (window.hextable.R.inner ?? window.hextable.R).peek.r === 0, null, 15000);
        await sleep(600);
        if ((await page.evaluate(() => (window.hextable.R.inner ?? window.hextable.R).peek.r)) !== 0) throw new Error('it opened again');
        await shot('2-shut');
      });
    } finally { await ctx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=walls.
export default async function (browser, url) {
  await rooms(browser, url, 'the cut-away by room: a hero walks from room to room at 1280x800', { viewport: { width: 1280, height: 800 } });
  await rooms(browser, url, 'the cut-away by room: a hero walks from room to room at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await walls(browser, url, 'a wall\'s direction and a rolling sphere at 1280x800', { viewport: { width: 1280, height: 800 } });
  await walls(browser, url, 'a wall\'s direction and a rolling sphere at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await stair(browser, url, 'the see-through opening on a walled stair at 1280x800', { viewport: { width: 1280, height: 800 } });
  await stair(browser, url, 'the see-through opening on a walled stair at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
