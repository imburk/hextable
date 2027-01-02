import { scenario, wait, calm, state, open, playSolo, closeMenu, openMenu, tapAt, sleep, spawnNear, panelTab, waitShown, openAdvanced } from './lib.mjs';

// ---------- the DM's water and tide controls (#854, docs/specs/fly-swim-control.md E3) ----------
// As the DM, in solo: choose cells on the map by tapping, start a tide on them, see it in the list, end turns of a fight until it rises, stop it, and be told why a change is refused.
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }) : null);
const SIZES = [['wide', { viewport: { width: 1280, height: 800 } }], ['phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];
const tides = (page) => state(page, (S) => (S.tides ?? []).map((t) => ({ id: t.id, n: t.cells.length, at: t.at, to: t.to })));
const says = (page) => page.evaluate(() => { const e = document.getElementById('water-says'); return e.hidden ? '' : e.textContent; });

// ---------- a Water Walker goes under and comes up from the Move panel (#1372, DEBT T155 (2)) ----------
// Solo, a stone table with a pool 20 ft deep; the wizard casts Water Walk on the fighter, who stands on the surface. "Go under" and "Surface" are rows of Move: out of a fight the round trip
// works; in a fight "Go under" spends the Bonus Action and "Surface" is then greyed with the reason. On a phone the rows are 44 px tall.
const ID = 'fighter';
const rowState = (page, id) => page.evaluate((i) => { const b = [...document.querySelectorAll(`#ap-body [data-row="${i}"]`)].find((x) => x.getClientRects().length > 0); if (!b) return null; const r = b.getBoundingClientRect(); return { off: b.getAttribute('aria-disabled') === 'true', why: b.dataset.why ?? '', h: Math.round(r.height), text: b.textContent }; }, id);
async function walkerSmoke(browser, url) {
  for (const [tag, opts] of SIZES) {
    await scenario(`Water Walk: go under and surface at ${tag}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      await ctx.addInitScript(() => { try { if (localStorage.getItem('hextable.seen.ring') === null) localStorage.setItem('hextable.seen.ring', 'true'); } catch { /* storage unavailable */ } });
      try {
        const page = await ctx.newPage(); run.watch(page);
        const z = () => state(page, (S, id) => S.entities[id].pos.z ?? 0, ID);
        // Out of a fight the row is in Explore (there is no Move group); in a fight it is in Move.
        const tab = () => state(page, (S) => (S.encounter ? 'move' : 'explore'));
        const sel = (id) => `#ap-body .ap-sec:not([hidden]) [data-row="${id}"]`;
        const visit = async () => panelTab(page, await tab());
        const tapRow = async (id) => { await visit(); await waitShown(page, sel(id)); if (touch) await page.tap(sel(id)); else await page.click(sel(id)); await calm(page); };
        await run.do('a pool 20 ft deep, Water Walk on the fighter on the surface', async () => {
          await open(page, url); await playSolo(page); await closeMenu(page);
          await page.evaluate(async () => {
            const o = {}; for (let q = -6; q <= 6; q++) for (let r = Math.max(-6, -q - 6); r <= Math.min(6, -q + 6); r++) o[`${q},${r}`] = q >= 1 && q <= 4 ? { t: 'water', depth: 20 } : { t: 'stone' };
            const { newMap } = await import('./shared/map.js');
            await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'ww', name: 'Water Walk', starts: [{ q: -3, r: 0 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] }) });
          });
          await wait(page, () => window.hextable.state.map.id === 'ww');
          await page.evaluate(() => { const S = window.hextable.state; for (const id of Object.keys(S.entities)) if (!['fighter', 'wizard'].includes(id)) delete S.entities[id];
            Object.assign(S.entities.wizard, { pos: { q: -3, r: 1, z: 0 }, hp: 500, maxHp: 500, slots: { 3: 3 }, slotsMax: { 3: 3 } }); S.entities.wizard.spells.push('water-walk');
            Object.assign(S.entities.fighter, { pos: { q: 2, r: 0, z: 0 }, hp: 500, maxHp: 500 }); S.settings.autoEngage = false; });
          await page.evaluate(() => window.hextable.act({ type: 'cast', actor: 'wizard', spell: 'water-walk', targets: ['fighter'], slot: 3 }));
          await wait(page, () => (window.hextable.state.effects ?? []).some((f) => f.spell === 'water-walk'));
          await page.evaluate((id) => window.hextable.select(id), ID); await calm(page);
        });
        await run.do('Move offers "Go under" (and not "Surface"), with the Bonus Action in its words; a phone target is 44 px tall', async () => {
          await visit(); await waitShown(page, sel('dive'));
          const d = await rowState(page, 'dive');
          if (d.off || !/Go under/.test(d.text) || !/Bonus Action/.test(d.text)) throw new Error(JSON.stringify(d));
          if (touch && d.h < 44) throw new Error(`target ${d.h} px`);
          if (await rowState(page, 'surface')) throw new Error('Surface on the surface');
        });
        await run.do('out of a fight: Go under takes it under the surface, Surface brings it back up', async () => {
          await tapRow('dive'); await wait(page, () => window.hextable.state.entities.fighter.pos.z < 0);
          await visit(); await waitShown(page, sel('surface'));
          if (await rowState(page, 'dive')) throw new Error('Go under while under');
          await tapRow('surface'); await wait(page, () => (window.hextable.state.entities.fighter.pos.z ?? 0) === 0);
        });
        await run.do('in a fight: Go under spends the Bonus Action, and Surface is greyed with the reason', async () => {
          await closeMenu(page);
          await page.evaluate(() => { const S = window.hextable.state; window.hextable.act({ type: 'spawn', monster: 'goblin-warrior', at: { q: -6, r: 3 } }); });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.side !== 'party'));
          await page.evaluate(() => { const S = window.hextable.state; for (const e of Object.values(S.entities)) if (e.side !== 'party') Object.assign(e, { hp: 500, maxHp: 500 }); window.hextable.act({ type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }); });
          await wait(page, () => !!window.hextable.state.encounter);
          for (let i = 0; i < 20; i++) {
            if (await page.evaluate(() => { const S = window.hextable.state; return S.encounter.order[S.encounter.turn]?.id === 'fighter'; })) break;
            await calm(page);
            await page.evaluate(() => { const S = window.hextable.state, id = S.encounter.order[S.encounter.turn]?.id; if (id) window.hextable.act({ type: 'endTurn', actor: id }); });
            await sleep(200);
          }
          await calm(page);
          const b0 = await state(page, (S) => S.encounter.budget.bonus);
          await page.evaluate((id) => window.hextable.select(id), ID);
          await tapRow('dive'); await wait(page, () => window.hextable.state.entities.fighter.pos.z < 0);
          const b1 = await state(page, (S) => S.encounter.budget.bonus);
          if (b1 !== b0 - 1) throw new Error(`Bonus Action ${b0} -> ${b1}`);
          await visit(); await waitShown(page, sel('surface'));
          const u = await rowState(page, 'surface');
          if (!u.off || !/already used a Bonus Action/.test(u.text)) throw new Error(JSON.stringify(u));
          if (touch && u.h < 44) throw new Error(`target ${u.h} px`);
          if ((await z()) >= 0) throw new Error('not under the surface');
        });
      } finally { await ctx.close(); }
    });
  }
}

// ---------- a tide in a cave far below the ground: the screen says what its heights mean (#1755) ----------
// Solo, a sea cave whose floor is at -140 ft: a landing, a causeway one cell wide (a room by name) and the ground beyond it. With the room chosen the section says where its floor is, and what the
// tide as typed would do ("to 15" there is 155 ft of water in 31 rounds; "to -125" is 15 ft in 3). The tide started from the screen changes no tile, and the hero on the landing walks onto the causeway.
async function caveSmoke(browser, url) {
  for (const [tag, opts] of SIZES) {
    await scenario(`a tide in a cave at -140 ft at ${tag}`, async (run) => {
      const ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage(); run.watch(page);
        const line = (id) => page.evaluate((i) => { const e = document.getElementById(i); return e.hidden ? '' : e.textContent; }, id);
        const until = async (id, re) => { try { await wait(page, ([i, src]) => { const e = document.getElementById(i); return !e.hidden && new RegExp(src).test(e.textContent); }, [id, re.source]); } catch { throw new Error(`#${id} says "${await line(id)}", wanted ${re}`); } };
        await run.do('a sea cave at -140 ft, the fighter on its landing', async () => {
          await open(page, url); await playSolo(page); await closeMenu(page);
          await page.evaluate(async () => {
            const tiles = {}; for (let q = -1; q <= 9; q++) tiles[`${q},0`] = { t: 'stone' };
            for (let q = -1; q <= 2; q++) for (const r of [-1, 1]) tiles[`${q},${r}`] = { t: 'stone' };
            const { newMap } = await import('./shared/map.js');
            await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'seacave', name: 'Sea cave', starts: [{ q: 0, r: 0 }], levels: [{ id: 'cave', name: 'Cave', z: -140, tiles }],
              regions: [{ id: 'causeway', name: 'Causeway', level: 'cave', hexes: ['3,0', '4,0', '5,0', '6,0'], revealed: true }] }) });
          });
          await wait(page, () => window.hextable.state.map.id === 'seacave');
          await page.evaluate(() => { const S = window.hextable.state; for (const id of Object.keys(S.entities)) if (id !== 'fighter') delete S.entities[id]; Object.assign(S.entities.fighter, { pos: { q: 1, r: 0, z: -140 }, hp: 500, maxHp: 500 }); S.settings.autoEngage = false; });
          await calm(page);
        });
        await run.do('with the room chosen the section says where its floor is, and that "to 5" is 145 ft of water; nothing runs off the side of the screen', async () => {
          await openMenu(page, 'dm/map'); await openAdvanced(page);
          await wait(page, () => !!document.querySelector('#dm-water:not([hidden]) #water-region'));
          if ((await line('water-level')) || (await line('water-plan'))) throw new Error('a level or a plan with no cells chosen');
          await page.selectOption('#water-region', 'causeway');
          await until('water-count', /4 cells chosen: Causeway/);
          await until('water-level', /^Their floor is at -140 ft; no water stands on them\.$/);
          await until('water-plan', /from -140 ft to 5 ft, 145 ft up in 29 rounds of a fight; 145 ft deep/);
          await page.locator('#water-tide').scrollIntoViewIfNeeded();
          const wide = await page.evaluate(() => ['water-level', 'water-plan', 'water-to', 'water-from', 'water-tide'].filter((i) => { const r = document.getElementById(i).getBoundingClientRect(); return r.left < 0 || r.right > innerWidth + 1; }));
          if (wide.length) throw new Error(`off the side of the screen: ${wide.join(', ')}`);
          await shot(page, `water-${tag}-cave`);
        });
        await run.do('the plan follows what is typed: "to 15" is 155 ft in 31 rounds, "to -125" is 15 ft in 3; a start height is said as set at once', async () => {
          await page.fill('#water-to', '15');
          await until('water-plan', /from -140 ft to 15 ft, 155 ft up in 31 rounds of a fight; 155 ft deep over the lowest floor at the end\. Nothing changes until a round of a fight ends\./);
          await page.fill('#water-to', '-140');
          await until('water-plan', /^As typed, no tide: it would start at -140 ft/);
          await page.fill('#water-to', '-125'); await page.fill('#water-from', '-135');
          await until('water-plan', /the water is set to -135 ft at once \(5 ft deep over the lowest floor\), then to -125 ft, 10 ft up in 2 rounds/);
          await page.fill('#water-from', '');
          await until('water-plan', /from -140 ft to -125 ft, 15 ft up in 3 rounds of a fight; 15 ft deep/);
          await shot(page, `water-${tag}-cave-plan`);
        });
        await run.do('the tide started from the screen changes no tile, and the fighter walks from the landing onto the causeway', async () => {
          const before = await state(page, (S) => JSON.stringify(S.map.levels[0].tiles));
          await page.click('#water-tide');
          await wait(page, () => window.hextable.state.tides?.length === 1);
          const t = await state(page, (S) => S.tides[0]);
          if (t.at !== -140 || t.to !== -125 || t.by !== 5 || t.cells.length !== 4) throw new Error(JSON.stringify(t));
          await until('water-tides', /T1: 4 cells on Cave, now at -140 ft, \+5 ft each round to -125 ft/);
          if ((await state(page, (S) => JSON.stringify(S.map.levels[0].tiles))) !== before) throw new Error('a tile changed when the tide was started');
          await closeMenu(page); await calm(page);
          await page.evaluate(() => window.hextable.act({ type: 'move', actor: 'fighter', to: { q: 5, r: 0 } }));
          try { await wait(page, () => { const p = window.hextable.state.entities.fighter.pos; return p.q === 5 && p.r === 0 && p.z === -140; }); }
          catch { throw new Error(`the fighter is at ${JSON.stringify(await state(page, (S) => S.entities.fighter.pos))}; toast "${await page.evaluate(() => document.getElementById('toast').textContent)}"`); }
        });
      } finally { await ctx.close(); }
    });
  }
}

// ---------- the sea a room lies in (#2246) ----------
// Solo, a made-up cove: a causeway of three cells (a room) with sea on both sides of it at the same level, and a rock beyond. With the room chosen the section says the sea beside it stays
// where it is; one button takes it in (the count and the words change, the cells are lit), and the tide started then runs on all of it.
async function beside(browser, url) {
  for (const [tag, opts] of SIZES) {
    await scenario(`the water beside a chosen room is said and taken in at ${tag}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage(); run.watch(page);
        const line = () => page.evaluate(() => { const e = document.getElementById('water-beside'); return e.hidden ? '' : e.textContent; });
        const until = async (re) => { try { await wait(page, (src) => { const e = document.getElementById('water-beside'); return !e.hidden && new RegExp(src).test(e.textContent); }, re.source); } catch { throw new Error(`the line says "${await line()}", wanted ${re}`); } };
        const takeShown = () => page.evaluate(() => document.getElementById('water-take').getClientRects().length > 0);
        await run.do('a causeway of three cells with sea on both sides, and a room away from the water', async () => {
          await open(page, url); await playSolo(page); await closeMenu(page);
          await page.evaluate(async () => {
            const tiles = {}; for (let q = -1; q <= 4; q++) { tiles[`${q},0`] = { t: 'stone' }; for (const r of [-2, -1, 1, 2]) tiles[`${q},${r}`] = q >= 0 && q <= 3 ? { t: 'water', depth: 10 } : { t: 'stone' }; }
            for (let q = 7; q <= 9; q++) tiles[`${q},0`] = { t: 'stone' };
            const { newMap } = await import('./shared/map.js');
            await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'cove', name: 'Cove', starts: [{ q: -1, r: 0 }], levels: [{ id: 'cave', name: 'Cave', z: -140, tiles }],
              regions: [{ id: 'causeway', name: 'Causeway', level: 'cave', hexes: ['0,0', '1,0', '2,0'], revealed: true }, { id: 'far', name: 'Far ledge', level: 'cave', hexes: ['8,0'], revealed: true }] }) });
          });
          await wait(page, () => window.hextable.state.map.id === 'cove');
          await page.evaluate(() => { const S = window.hextable.state; for (const id of Object.keys(S.entities)) if (id !== 'fighter') delete S.entities[id]; Object.assign(S.entities.fighter, { pos: { q: -1, r: 0, z: -140 } }); S.settings.autoEngage = false; });
          await calm(page);
          await openMenu(page, 'dm/map'); await openAdvanced(page);
          await wait(page, () => !!document.querySelector('#dm-water:not([hidden]) #water-region'));
        });
        await run.do('a room with no water beside it: nothing new shows', async () => {
          await page.selectOption('#water-region', 'far');
          await wait(page, () => /1 cell chosen/.test(document.getElementById('water-count').textContent));
          if ((await line()) || (await takeShown())) throw new Error(`"${await line()}" with no water beside`);
        });
        await run.do('the causeway: the sea beside it is said, with its count and height and the dry ground; the button is in reach', async () => {
          await page.selectOption('#water-region', 'causeway');
          await page.fill('#water-to', '-130');
          await until(/^The water beside them \(16 cells\) stays at -140 ft\. \d+ cells of dry ground beside it lie lower than -130 ft and would stand dry behind the water\.$/);
          await page.locator('#water-take').scrollIntoViewIfNeeded();
          const r = await page.evaluate(() => { const b = document.getElementById('water-take').getBoundingClientRect(); return { l: b.left, r: b.right, h: b.height, w: innerWidth }; });
          if (r.l < 0 || r.r > r.w + 1 || r.h < 44) throw new Error(`the button: ${JSON.stringify(r)}`);
          await shot(page, `water-${tag}-beside`);
        });
        await run.do('"Take that water in too": 19 cells chosen, the words change, and every one of them is lit', async () => {
          if (touch) await page.tap('#water-take'); else await page.click('#water-take');
          await wait(page, () => /^19 cells chosen on Cave\.$/.test(document.getElementById('water-count').textContent));
          await until(/^The water beside them is taken in: 16 cells\./);
          const next = await page.evaluate(() => document.getElementById('water-take').textContent);
          if (!(await takeShown()) || next !== 'Take the rest in too') throw new Error(`low ground is left, and the one button says "${next}"`);      // #2272
          await shot(page, `water-${tag}-beside-taken`);
          await closeMenu(page); await calm(page); await sleep(400);
          await shot(page, `water-${tag}-beside-lit`);
        });
        await run.do('the tide started then runs on all of it', async () => {
          await openMenu(page, 'dm/map'); await openAdvanced(page);
          await page.fill('#water-from', '-135');
          await page.click('#water-tide');
          await wait(page, () => window.hextable.state.tides?.length === 1);
          const t = (await tides(page))[0];
          if (t.n !== 19 || t.at !== -135) throw new Error(JSON.stringify(t));
          const wet = await state(page, (S) => Object.values(S.map.levels[0].tiles).filter((x) => x.t === 'water' && S.map.levels[0].z + (x.h ?? 0) === -135).length);
          if (wet !== 19) throw new Error(`${wet} cells at -135`);
        });
        // #2265: the low ground round the sea, after the water beside: one more press, and the next tide floods it too
        await run.do('the water taken in again, one press of "Take the rest in too" adds the 11 dry cells that would stand as holes, and a tide floods them', async () => {
          await page.click('#water-tides .water-stop');
          await wait(page, () => !window.hextable.state.tides?.length);
          await page.selectOption('#water-region', 'causeway');
          await page.fill('#water-from', ''); await page.fill('#water-to', '-130');
          await until(/11 cells of dry ground beside it lie lower than -130 ft/);
          if (await page.evaluate(() => document.getElementById('water-low').getClientRects().length > 0)) throw new Error('the low ground offered before the water beside');
          await page.click('#water-take');
          await wait(page, () => document.getElementById('water-take').textContent === 'Take the rest in too');
          if (await page.evaluate(() => document.getElementById('water-low').getClientRects().length > 0)) throw new Error('a second button after the first press (#2272)');
          await page.locator('#water-take').scrollIntoViewIfNeeded();
          const r = await page.evaluate(() => { const b = document.getElementById('water-take').getBoundingClientRect(); return { l: b.left, r: b.right, h: b.height, w: innerWidth }; });
          if (r.l < 0 || r.r > r.w + 1 || r.h < 44) throw new Error(`the button: ${JSON.stringify(r)}`);
          await shot(page, `water-${tag}-low`);
          if (touch) await page.tap('#water-take'); else await page.click('#water-take');
          await wait(page, () => /^30 cells chosen on Cave\.$/.test(document.getElementById('water-count').textContent));
          await until(/^The water beside them is taken in: 16 cells\. The low ground is taken in: 11 cells\.$/);
          await shot(page, `water-${tag}-low-taken`);
          await page.fill('#water-from', '-135');
          await page.click('#water-tide');
          await wait(page, () => window.hextable.state.tides?.length === 1);
          const wet = await state(page, (S) => Object.values(S.map.levels[0].tiles).filter((x) => x.t === 'water' && S.map.levels[0].z + (x.h ?? 0) === -135).length);
          if (wet !== 30) throw new Error(`${wet} cells at -135`);
        });
      } finally { await ctx.close(); }
    });
  }
}

export default async function water(browser, url) {
  await walkerSmoke(browser, url);
  await caveSmoke(browser, url);
  await beside(browser, url);
  for (const [tag, opts] of SIZES) {
    await scenario(`water and tides at ${tag}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage(); run.watch(page);
        let cells = [];
        await run.do('the Water section is on Map, sight and light, with no tide running', async () => {
          await open(page, url); await playSolo(page); await closeMenu(page); await calm(page);
          await openMenu(page, 'dm/map'); await openAdvanced(page);
          await wait(page, () => !!document.querySelector('#dm-water:not([hidden]) #water-up'));
          if ((await tides(page)).length) throw new Error('a tide before anything was set');
          await shot(page, `water-${tag}-section`);
        });
        // #2461: the valley's water all stands at 0 ft, so the section starts with it chosen and the form filled from it
        await run.do('the map\'s water is chosen and the heights filled from it; Clear lets it go', async () => {
          await page.locator('#water-region').scrollIntoViewIfNeeded();
          await wait(page, () => /^19 cells chosen on .*, the water standing there\.$/.test(document.getElementById('water-count').textContent));
          const f = await page.evaluate(() => [document.getElementById('water-surf').value, document.getElementById('water-to').value]);
          if (f.join() !== '0,5') throw new Error(`surface and to: ${f}`);
          await shot(page, `water-${tag}-prefilled`);
          await page.click('#water-clear');
        });
        await run.do('a change with no cells chosen is refused in the section, and sends nothing', async () => {
          await page.click('#water-up');
          await wait(page, () => /Choose cells first/.test(document.getElementById('water-says').textContent));
        });
        await run.do('Pick on the map closes the menu, and three taps choose three hexes (a hint says so)', async () => {
          // three hexes that touch one another, on dry ground, nearest the middle of the screen (clear of the hint and the token)
          cells = await page.evaluate(() => {
            const h = window.hextable, S = h.state, l = S.map.levels[0], W = innerWidth, H = innerHeight;
            const cell = (q, r) => { const t = l.tiles[`${q},${r}`]; return t && t.t !== 'water' ? { q, r, z: l.z + (t.h ?? 0) } : null; };
            let best = null;
            for (const k of Object.keys(l.tiles)) {
              const [q, r] = k.split(',').map(Number), tri = [cell(q, r), cell(q + 1, r), cell(q, r + 1)];
              if (tri.some((c) => !c)) continue;
              const ps = tri.map((c) => h.R.screenOf(c));
              if (ps.some((p) => !p || p.x < 40 || p.x > W - 40 || p.y < 160 || p.y > H - 140)) continue;
              const d = Math.hypot(ps.reduce((a, p) => a + p.x, 0) / 3 - W / 2, ps.reduce((a, p) => a + p.y, 0) / 3 - H / 2);
              if (!best || d < best.d) best = { d, tri };
            }
            return best?.tri ?? [];
          });
          if (cells.length < 3) throw new Error(`only ${cells.length} cells beside the fighter`);
          await page.click('#water-pick');
          await wait(page, () => !document.getElementById('hint').hidden && /Water:/.test(document.getElementById('hint-text').textContent));
          await closeMenu(page); await sleep(400);
          for (const h of cells) {
            const p = await page.evaluate((c) => window.hextable.R.screenOf(c), h);
            if (!p) throw new Error(`no screen point for ${JSON.stringify(h)}`);
            await tapAt(page, touch, p.x, p.y); await sleep(250);
          }
          await shot(page, `water-${tag}-picked`);
          await openMenu(page, 'dm/map'); await openAdvanced(page);
          await wait(page, () => /3 cells chosen/.test(document.getElementById('water-count').textContent));
        });
        await run.do('Start a tide (up 5 ft to 5 ft): one tide of 3 cells, listed with Stop; nothing moves outside a fight', async () => {
          await page.click('#water-tide');
          await wait(page, () => window.hextable.state.tides?.length === 1);
          const t = (await tides(page))[0];
          if (t.n !== 3 || t.to !== 5) throw new Error(JSON.stringify(t));
          await wait(page, () => /T1: 3 cells/.test(document.getElementById('water-tides').textContent));
          await shot(page, `water-${tag}-tide`);
        });
        await run.do('a tide that cannot reach its end is refused with the engine\'s words, shown in the section', async () => {
          // #2210: a tide started has let go of its cells, so they are chosen again
          await wait(page, () => !/3 cells chosen/.test(document.getElementById('water-count').textContent));
          await page.click('#water-pick');
          await closeMenu(page); await sleep(400);
          for (const h of cells) { const p = await page.evaluate((c) => window.hextable.R.screenOf(c), h); await tapAt(page, touch, p.x, p.y); await sleep(250); }
          await openMenu(page, 'dm/map'); await openAdvanced(page);
          await wait(page, () => /3 cells chosen/.test(document.getElementById('water-count').textContent));
          await page.fill('#water-to', '0');
          await page.click('#water-tide');
          await wait(page, () => /already at/.test(document.getElementById('water-says').textContent));
          if ((await tides(page)).length !== 1) throw new Error('a refused tide was kept');
          await page.fill('#water-to', '5');
        });
        await run.do('end turns of a fight until the tide rises, and the cells become water', async () => {
          await closeMenu(page); await calm(page);
          const hero = await state(page, (S) => Object.values(S.entities).find((x) => x.side === 'party').id); await spawnNear(page, 'goblin-warrior', { near: hero, min: 3, radius: 8 });
          await page.evaluate(() => { const S = window.hextable.state, e = Object.values(S.entities).find((x) => x.side === 'party'); window.hextable.act({ type: 'startEncounter', center: e.pos }); });
          await wait(page, () => !!window.hextable.state.encounter);
          for (let i = 0; i < 40; i++) {
            if (await page.evaluate(() => window.hextable.state.tides?.[0]?.at > 0 || !window.hextable.state.tides?.length)) break;
            await calm(page);
            await page.evaluate(() => { const S = window.hextable.state, id = S.encounter?.order?.[S.encounter.turn]?.id; if (id) window.hextable.act({ type: 'endTurn', actor: id }); });
            await sleep(150);
          }
          const sf = await state(page, (S, c) => c.map((h) => S.map.levels.some((l) => l.tiles[`${h.q},${h.r}`]?.t === 'water')), cells);
          if (!sf.every(Boolean)) throw new Error(`the cells are not water: ${JSON.stringify(sf)} tides ${JSON.stringify(await tides(page))} enc ${JSON.stringify(await state(page, (S) => S.encounter && { round: S.encounter.round, turn: S.encounter.turn, order: S.encounter.order.map((o) => o.id) }))} toast ${await page.evaluate(() => document.getElementById("toast").textContent)}`);
          await calm(page); await sleep(600);
          await shot(page, `water-${tag}-risen`);
        });
        await run.do('after the fight a tide still running says it moves again in the next one, with Stop beside it (a new one on the cells still chosen if the first has ended)', async () => {
          await openMenu(page, 'dm/map'); await openAdvanced(page);
          if (!(await tides(page)).length) {
            await page.fill('#water-to', '15'); await page.fill('#water-from', '5');
            await page.click('#water-tide');
            await wait(page, () => window.hextable.state.tides?.length === 1);
          }
          await page.evaluate(() => window.hextable.act({ type: 'endEncounter' }));
          await wait(page, () => !window.hextable.state.encounter && /No fight now: it moves again in the next fight on this map\./.test(document.getElementById('water-tides').textContent));
          await page.locator('#water-tides .water-stop').scrollIntoViewIfNeeded();
          const r = await page.evaluate(() => { const b = document.querySelector('#water-tides .water-stop').getBoundingClientRect(); return { l: b.left, r: b.right, h: b.height, w: innerWidth }; });
          if (r.l < 0 || r.r > r.w + 1 || r.h < 44) throw new Error(`Stop: ${JSON.stringify(r)}`);
          await shot(page, `water-${tag}-after-fight`);
        });
        await run.do('Stop ends it', async () => {
          await page.click('#water-tides .water-stop');
          await wait(page, () => !window.hextable.state.tides?.length);
          await wait(page, () => /No tide is running/.test(document.getElementById('water-tides').textContent));
          await shot(page, `water-${tag}-stopped`);
        });
      } finally { await ctx.close(); }
    });
  }
}
