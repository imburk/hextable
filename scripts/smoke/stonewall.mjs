import { sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip, tapDie, openTab, waitShown, openChar } from './lib.mjs';

// ---------- Wall of Stone, client (issue #947, spec C2) ----------
// A level 17 wizard with Wall of Stone in an open meadow, the party standing on the starting hexes where the first panel will run. The spell's choices (how it is laid, how thick, which side) are on the sheet. In chain mode: a tap is
// an end, each next tap a panel of 10 ft from the last (the thin form, 20 ft, clears the chain), a tap that turns back on the chain is the engine's refusal in its own words, a tap on the last end takes it off; the
// preview lists the ally the wall would push; the die casts `panels`: two walls stand, the creatures it named have moved. Then the DM's Properties tool shows a panel's Hit Points and sets them (the wall keeps its `from`).
// Last, a fighter breaks a panel from the screen with the attack aim (issue #981, DEBT W84 (1)). SMOKE_SHOTS saves screenshots.
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];

export default async function stonewall(browser, url) {
  for (const [name, opts] of SIZES) {
    await scenario(`Wall of Stone at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/stonewall-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const view = () => page.evaluate(() => { const h = window.hextable, hl = (h.R.inner ?? h.R).hl; return { hint: document.getElementById('hint-text')?.textContent, die: document.getElementById('btn-menu').classList.contains('waiting'), mode: h.mode.kind, chain: (h.mode.chain ?? []).length, area: hl.area?.length ?? 0, lit: hl.range?.length ?? 0, targets: hl.targets ?? [], bad: !!hl.areaBad }; });
        const aim = (h) => page.evaluate(async (t) => {
          const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t);
          R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22;
        }, h);
        const tapHex = async (h) => {
          await aim(h);
          await sleep(600);
          const pt = await page.evaluate((t) => window.hextable.R.screenOf(t), h);
          if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`hex ${JSON.stringify(h)} is not on screen where a tap can reach it: ${JSON.stringify(pt)}`);
          await tapAt(page, touch, pt.x, pt.y);
        };
        // the choices are on the sheet: a tap on an option
        const choose = (group, v) => page.evaluate(([g, x]) => { const b = document.querySelector(`#ap-choices [data-ch="${g}"][data-v="${x}"]`); if (!b) throw new Error(`no option ${g}/${x}`); b.click(); }, [group, v]);
        const casts = () => state(page, (S) => S.timeline.filter((e) => e.type === 'cast' && e.spell === 'wall-of-stone').length);
        const idle = () => wait(page, () => !window.hextable.timeline.busy(), null, 20000);
        let ria, pushed = [], panel = null, brann = null;

        await run.do('an open meadow, a wizard with Wall of Stone, the party on the first panel\'s line', async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async () => {
            const o = {}, N = 14; for (let q = -N; q <= N; q++) for (let r = Math.max(-N, -q - N); r <= Math.min(N, -q + N); r++) o[`${q},${r}`] = { t: 'grass' };
            const { newMap } = await import('./shared/map.js');
            await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'meadow', name: 'Meadow', starts: [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 0, r: 1 }, { q: -1, r: 1 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] }) });
          });
          await wait(page, () => window.hextable.state.map.id === 'meadow');
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            const ab = { str: 8, dex: 14, con: 14, int: 20, wis: 12, cha: 10 };
            h.act({ type: 'addCharacter', record: D.derive({ name: 'Ria', class: 'wizard', level: 17, abilities: ab, skills: [], spells: ['wall-of-stone'] }).record, at: { q: -4, r: 3, z: 0 } });
          });
          await wait(page, () => ['Ria'].every((n) => Object.values(window.hextable.state.entities).some((e) => e.name === n)));
          ria = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Ria').id);
          await closePanels(page);
          await chip(page, 'Ria');
        });

        await run.do('Wall of Stone armed: the sheet offers how it is laid, how thick and which side', async () => {
          await panelTab(page, 'spells');
          await page.click('#ap-spells [data-row="spell:wall-of-stone"]');
          await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'wall-of-stone');
          await sleep(400);
          const g = await page.evaluate(() => Object.fromEntries(['laying', 'thick', 'side'].map((k) => [k, [...document.querySelectorAll(`#ap-choices [data-ch="${k}"]`)].map((b) => b.dataset.v)])));
          if (g.laying.join() !== 'straight,chain' || g.thick.join() !== 'thick,thin' || g.side.join() !== 'near,far') throw new Error(`choices: ${JSON.stringify(g)}`);
          await shot('1-choices');
          await choose('laying', 'chain');
          await wait(page, () => window.hextable.mode.laying === 'chain');
          await choose('thick', 'thin');                // the choice is made on the sheet before the aim: the die casts once an aim is laid
          await wait(page, () => window.hextable.mode.thick === false);
          await choose('thick', 'thick');
          await wait(page, () => window.hextable.mode.thick === true);
          await closePanels(page);
        });

        await run.do('chain: a tap is an end, the next a panel of 10 ft, the preview lists the creatures it pushes, and the die waits', async () => {
          await tapHex({ q: 0, r: 0 });
          await wait(page, () => window.hextable.mode.chain?.length === 1);
          let v = await view();
          if (v.die || !/tap the far end/.test(v.hint)) throw new Error(`one end: ${JSON.stringify(v)}`);
          await tapHex({ q: 2, r: 0 });
          await wait(page, () => window.hextable.mode.chain?.length === 2);
          v = await view();
          if (!v.die || !/1 panel \(10 ft\)/.test(v.hint) || !v.targets.length || !/It moves .* to the near side/.test(v.hint) || v.area < 2) throw new Error(`one panel: ${JSON.stringify(v)}`);
          const len = await page.evaluate(() => { const c = window.hextable.mode.chain; return Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]); });
          if (Math.abs(len - 10) > 0.01) throw new Error(`panel length ${len}`);
          pushed = await state(page, (S, ids) => ids.map((id) => ({ id, ...S.entities[id].pos })), v.targets);
          if (await casts()) throw new Error('a cast went out on the first panel');
          await shot('2-one-panel');
        });

        await run.do('a tap that turns back on the chain shows the engine\'s words; a tap on the last end takes it off', async () => {
          await tapHex({ q: 0, r: 0 });
          await wait(page, () => window.hextable.mode.chain?.length === 3);
          let v = await view();
          if (v.die || !/Wall of Stone: .*(cross|overlap)/.test(v.hint) || !v.bad) throw new Error(`refused: ${JSON.stringify(v)}`);
          if (await casts()) throw new Error('a cast went out on the refused chain');
          await shot('3-refused');
          await tapHex({ q: 0, r: 0 });                // the last end's own cell
          await wait(page, () => window.hextable.mode.chain?.length === 2);
          v = await view();
          if (!v.die) throw new Error(`taken off: ${JSON.stringify(v)}`);
        });

        await run.do('two panels laid, the die casts them', async () => {
          await tapHex({ q: 2, r: 3 }); await wait(page, () => window.hextable.mode.chain?.length === 3);
          const v = await view();
          if (!v.die || !/2 panels \(20 ft\)/.test(v.hint)) throw new Error(`two panels: ${JSON.stringify(v)}`);
          await shot('4-two-panels');
          await idle();
          await tapDie(page, touch);
          await wait(page, () => window.hextable.state.timeline.some((e) => e.type === 'cast' && e.spell === 'wall-of-stone'), null, 15000);
          await idle();
          const r = await state(page, (S, id) => ({ walls: S.map.walls.filter((w) => w.from).map((w) => ({ hp: w.hp, ac: w.ac })), at: id.map((p) => S.entities[p.id].pos) }), pushed);
          if (r.walls.length !== 2 || r.walls.some((w) => w.hp !== 180 || w.ac !== 15)) throw new Error(`walls: ${JSON.stringify(r)}`);
          if (r.at.some((p, i) => p.q === pushed[i].q && p.r === pushed[i].r)) throw new Error(`a creature the preview named was not moved: ${JSON.stringify({ pushed, at: r.at })}`);
          await wait(page, () => window.hextable.mode.kind !== 'spell', null, 8000);
          await shot('5-cast');
        });

        await run.do('the DM\'s Properties tool shows a panel\'s Hit Points and sets them; the panel keeps its spell', async () => {
          await openTab(page, 'dm'); await waitShown(page, '#dm');
          await page.click('#dm-edit'); await waitShown(page, '#editor');
          await page.click('#ed-tools [data-tool="props"]');
          await sleep(500);
          const spot = await state(page, (S) => { const w = S.map.walls.find((x) => x.from); return { id: w.id, from: w.from }; });
          for (let i = 0; i < 3; i++) { await aim({ q: 1, r: 0 }); await sleep(300); }
          // the editor covers part of the screen: bring the hex into the clear part
          await page.evaluate(() => { const R = window.hextable.R, s = R.screenOf({ q: 1, r: 0, z: 0 }), ed = document.querySelector('#editor'), top = ed && !ed.hidden ? ed.getBoundingClientRect().top : innerHeight; const a = R.planePoint(s.x, s.y, 0), b = R.planePoint(innerWidth / 2, Math.min(top, innerHeight) / 2, 0); R.cam.x += (a[0] - b[0]) * Math.sqrt(3) / 5; R.cam.z += (a[1] - b[1]) * Math.sqrt(3) / 5; R.cam.goal = null; });
          await sleep(500);
          const pt = await page.evaluate(() => window.hextable.R.screenOf({ q: 1, r: 0, z: 0 }));
          await tapAt(page, touch, pt.x, pt.y);
          await waitShown(page, '#ed-panelhp');
          if (!/180 of 180 Hit Points, AC 15/.test(await page.textContent('#ed-panelnote'))) throw new Error(`words: ${await page.textContent('#ed-panelnote')}`);
          await shot('6-panel');
          await page.fill('#ed-panelhp', '120');
          await page.click('#ed-panelset');
          await wait(page, (id) => window.hextable.state.map.walls.find((w) => w.id === id)?.hp === 120, spot.id);
          const w = await state(page, (S, id) => S.map.walls.find((x) => x.id === id), spot.id);
          if (w.from !== spot.from || w.maxHp !== 180) throw new Error(`the edit lost the spell's hold: ${JSON.stringify(w)}`);
          await page.click('#ed-done'); await sleep(500);
          panel = spot.id;
        });

        // #981 (DEBT W84 (1)): a fighter breaks a panel from the screen. The panel is left with 1 Hit Point (a DM edit), the fighter stands beside it, the Longsword is armed, the walls in reach are lit, and a tap on the space
        // across the panel sends `hitWall`; the log reads it as an attack at the wall. A miss is tried again (the dice are the game's own); when it hits, the panel is gone and the walls are drawn again.
        await run.do('a fighter beside a panel with 1 Hit Point: the Longsword lights the wall, a tap on it attacks it, the log and the dice say so, a hit takes the panel away', async () => {
          await page.evaluate(async (id) => {
            const D = await import('./shared/derive.js'), { gridOf } = await import('./shared/grid.js'), h = window.hextable, S = h.state, G = gridOf(S.map), w = S.map.walls.find((x) => x.id === id);
            await h.act({ type: 'mapEdit', ops: [{ op: 'wall', wall: { ...w, hp: 1 } }] });
            const mid = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2], c = G.cell(mid[0], mid[1]), taken = new Set(Object.values(S.entities).map((e) => `${e.pos.q},${e.pos.r}`));
            const free = G.range(c, 2).filter((x) => !taken.has(`${x.q},${x.r}`) && S.map.levels[0].tiles[`${x.q},${x.r}`]);
            const dist = (x) => { const p = G.center(x), dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], t = Math.max(0, Math.min(1, ((p[0] - w.a[0]) * dx + (p[1] - w.a[1]) * dy) / (dx * dx + dy * dy))); return Math.hypot(p[0] - (w.a[0] + t * dx), p[1] - (w.a[1] + t * dy)); };
            const near = free.filter((x) => dist(x) <= 5).sort((x, y) => dist(x) - dist(y));
            if (near.length < 2) throw new Error(`no two free spaces beside the panel: ${JSON.stringify(near)}`);
            window.__spots = { stand: near[0], tap: near[1] };
            h.act({ type: 'addCharacter', record: D.derive({ name: 'Brann', class: 'fighter', level: 5, abilities: { str: 18, dex: 12, con: 14, int: 10, wis: 10, cha: 10 }, skills: [] }).record, at: { ...near[0], z: 0 } });
          }, panel);
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Brann'));
          await wait(page, (id) => window.hextable.state.map.walls.find((x) => x.id === id)?.hp === 1, panel);
          brann = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Brann').id);
          // The attack aim is armed from the Attack group, which a fight opens (outside one the screen has no attack row): a goblin out of reach, a fight, and Brann's turn.
          await page.evaluate(() => { document.getElementById('dm-auto').checked = false; });
          const at = await page.evaluate(() => window.__spots.stand);
          await page.evaluate(async (c) => { const h = window.hextable; await h.act({ type: 'spawn', monster: 'goblin-warrior', at: { q: c.q - 7, r: c.r + 4 }, name: 'Gob' }); await h.act({ type: 'startEncounter', center: c, radius: 9 }); }, at);
          await wait(page, () => !!window.hextable.state.encounter, null, 15000);
          for (let k = 0; k < 30; k++) {
            const cur = await state(page, (S) => S.encounter.order[S.encounter.turn].id);
            if (cur === brann) break;
            await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur); await idle();
          }
          if ((await state(page, (S) => S.encounter.order[S.encounter.turn].id)) !== brann) throw new Error('it never became Brann\'s turn');
          await closePanels(page);
          await chip(page, 'Brann');
          const before = await page.evaluate(() => (window.hextable.R.inner ?? window.hextable.R).terrainKey ?? null);
          for (let go = 0; go < 10; go++) {
            const was = await state(page, (S) => S.timeline.filter((e) => e.type === 'attack' && e.wall).length);
            await panelTab(page, 'attacks');
            await page.click('#ap-attacks [data-row^="atk:"]');
            await wait(page, () => window.hextable.mode.kind === 'attack');
            await sleep(400);
            const v = await view();
            if (!v.lit || !/lit wall/.test(v.hint)) throw new Error(`the aim does not light the wall: ${JSON.stringify(v)}`);
            if (go === 0) await shot('7-aim');
            const spot = await page.evaluate(() => window.__spots.tap);
            await tapHex(spot);
            await wait(page, (n) => window.hextable.state.timeline.filter((e) => e.type === 'attack' && e.wall).length > n, was, 15000);
            await idle();
            if (go === 0) await shot('8-attacked');
            const gone = await state(page, (S, id) => !S.map.walls.some((x) => x.id === id), panel);
            if (gone) break;
            for (let k = 0; k < 30; k++) {         // a swing is the Action: the round goes round to Brann again
              const cur = await state(page, (S) => S.encounter.order[S.encounter.turn].id);
              if (cur === brann && (await state(page, (S) => S.encounter.budget.action)) > 0) break;
              await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur); await idle();
            }
            await closePanels(page); await chip(page, 'Brann');
          }
          const r = await state(page, (S, id) => ({ gone: !S.map.walls.some((x) => x.id === id), evs: S.timeline.filter((e) => e.type === 'attack' && e.wall).map((e) => ({ target: e.target, actor: e.actor, hit: e.hit, ac: e.ac })) }), panel);
          if (!r.evs.length || r.evs.some((e) => e.target !== null || e.actor !== brann || e.ac !== 15)) throw new Error(`the attacks: ${JSON.stringify(r)}`);
          if (!r.gone) throw new Error(`ten swings and the panel stands: ${JSON.stringify(r)}`);
          const lines = await page.evaluate(() => window.hextable.state.timeline.filter((e) => e.type === 'attack' && e.wall).map((e) => window.hextable.describe(e)));
          if (lines.some((l) => !/^Brann attacks the wall with .*vs AC 15\. (Hit|Miss|Critical hit)/.test(l))) throw new Error(`the log's words: ${JSON.stringify(lines)}`);
          // the renderer draws the walls again once the state reaches it (a slow frame may come after the beats): its own copy of the map loses the panel and its terrain key changes
          await wait(page, (n) => { const r = window.hextable.R.inner ?? window.hextable.R; return !r.state || r.state.map.walls.length === n; }, await state(page, (S) => S.map.walls.length), 20000);
          const after = await page.evaluate(() => (window.hextable.R.inner ?? window.hextable.R).terrainKey ?? null);
          if (before !== null && after === before) throw new Error(`the walls were not drawn again after the panel went: ${before} / ${after}`);
          await wait(page, () => window.hextable.mode.kind === 'move', null, 5000);
        });

        // #986 (DEBT W85): the same from the Explore tab outside a fight, and with a monster's own Scimitar on the DM's screen. A fresh panel at 1 Hit Point, a creature on a free space beside it, a tap on the space across it.
        // `beside(id, hp)` leaves the panel at `hp` and returns { stand, tap }: two free spaces within 5 feet of it, the nearest first.
        const beside = (id) => page.evaluate(async (wid) => {
          const { gridOf } = await import('./shared/grid.js'), h = window.hextable, S = h.state, G = gridOf(S.map), w = S.map.walls.find((x) => x.id === wid);
          await h.act({ type: 'mapEdit', ops: [{ op: 'wall', wall: { ...w, hp: 1 } }] });
          const mid = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2], c = G.cell(mid[0], mid[1]), taken = new Set(Object.values(S.entities).map((e) => `${e.pos.q},${e.pos.r}`));
          const free = G.range(c, 2).filter((x) => !taken.has(`${x.q},${x.r}`) && S.map.levels[0].tiles[`${x.q},${x.r}`]);
          const dist = (x) => { const p = G.center(x), dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], t = Math.max(0, Math.min(1, ((p[0] - w.a[0]) * dx + (p[1] - w.a[1]) * dy) / (dx * dx + dy * dy))); return Math.hypot(p[0] - (w.a[0] + t * dx), p[1] - (w.a[1] + t * dy)); };
          const near = free.filter((x) => dist(x) <= 5).sort((x, y) => dist(x) - dist(y));
          if (near.length < 2) throw new Error(`no two free spaces beside the panel: ${JSON.stringify(near)}`);
          // #1812: a tap strikes a wall only from a space that touches its line (a centre within half a space's width of it), not from the open floor one space further off.
          const on = near.slice(1).find((x) => dist(x) <= 3) ?? near[0];      // none free: the attacker's own space, which the wall runs by, is tapped
          return { stand: { q: near[0].q, r: near[0].r }, tap: { q: on.q, r: on.r } };
        }, id);
        const walls = () => state(page, (S) => S.timeline.filter((e) => e.type === 'attack' && e.wall).length);
        const standing = (id) => state(page, (S, wid) => S.map.walls.some((x) => x.id === wid), id);
        let second = null, spots = null;

        await run.do('outside a fight: the Explore tab offers Attack a wall, the aim lights the wall, a tap breaks the panel and no fight starts', async () => {
          await page.evaluate(() => window.hextable.act({ type: 'endEncounter' }));
          await wait(page, () => !window.hextable.state.encounter, null, 15000);
          await idle();
          second = await state(page, (S, was) => S.map.walls.find((x) => x.from && x.id !== was).id, panel);
          await page.evaluate((id) => { window.__w2 = structuredClone(window.hextable.state.map.walls.find((x) => x.id === id)); }, second);       // the spell laid two panels: the goblin's is a copy of this one, put up again
          spots = await beside(second);
          await page.evaluate((a) => window.hextable.act({ type: 'place', actor: a.id, to: a.to }), { id: brann, to: spots.stand });
          await wait(page, (a) => { const p = window.hextable.state.entities[a.id].pos; return p.q === a.to.q && p.r === a.to.r; }, { id: brann, to: spots.stand });
          await closePanels(page); await chip(page, 'Brann');
          for (let go = 0; go < 10; go++) {
            const was = await walls();
            await panelTab(page, 'explore');
            const row = '#ap-explore [data-row^="hitwall:"]';
            await wait(page, (q) => !!document.querySelector(q), row, 8000);
            if (go === 0) await shot('9-explore-row');
            await page.click(row);
            await wait(page, () => window.hextable.mode.kind === 'attack');
            await sleep(400);
            const v = await view();
            if (!v.lit || !/lit wall/.test(v.hint)) throw new Error(`the aim does not light the wall outside a fight: ${JSON.stringify(v)}`);
            if (go === 0) await shot('10-explore-aim');
            if (go === 0 && !touch) {       // #1001: a mouse over the space beside the wall lights that wall alone and the hint names it; off the wall it clears; a click there attacks
              await aim(spots.tap); await sleep(600);
              const pt = await page.evaluate((t) => window.hextable.R.screenOf(t), spots.tap);
              if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`hex is not on screen for the pointer: ${JSON.stringify(pt)}`);
              await page.mouse.move(pt.x - 40, pt.y - 40); await page.mouse.move(pt.x, pt.y);
              await wait(page, () => /^Click to attack this wall: /.test(document.getElementById('hint-text')?.textContent ?? ''), null, 5000);
              const hv = await view();
              if (!hv.area || !/^Click to attack this wall: (\d+ ft|beside you)/.test(hv.hint)) throw new Error(`the hover does not light the wall: ${JSON.stringify(hv)}`);
              await shot('10b-hover');
              await page.mouse.move(pt.x, Math.max(2, pt.y - 400)); await page.mouse.move(pt.x + 5, Math.max(2, pt.y - 405));
              await wait(page, () => /lit wall/.test(document.getElementById('hint-text')?.textContent ?? ''), null, 5000);
              await page.mouse.move(pt.x, pt.y);
              await wait(page, () => /^Click to attack this wall: /.test(document.getElementById('hint-text')?.textContent ?? ''), null, 5000);
            }
            await tapHex(spots.tap);
            await wait(page, (n) => window.hextable.state.timeline.filter((e) => e.type === 'attack' && e.wall).length > n, was, 15000);
            await idle();
            if (!(await standing(second))) break;
            await closePanels(page); await chip(page, 'Brann');
          }
          if (await standing(second)) throw new Error('ten swings outside a fight and the panel stands');
          if (await state(page, (S) => !!S.encounter)) throw new Error('an attack at a wall started a fight');
          await wait(page, () => window.hextable.mode.kind === 'move', null, 5000);
        });

        await run.do('the DM: a goblin\'s Scimitar on the Attacks tab lights the wall, a tap sends hitWall with the action, a hit takes the panel away', async () => {
          const third = 'stand-in';
          await page.evaluate(() => window.hextable.act({ type: 'mapEdit', ops: [{ op: 'wall', wall: { ...window.__w2, id: 'stand-in', hp: 1 } }] }));
          await wait(page, () => window.hextable.state.map.walls.some((x) => x.id === 'stand-in'), null, 10000);
          spots = await beside(third);
          await page.evaluate((at) => window.hextable.act({ type: 'spawn', monster: 'goblin-warrior', at, name: 'Gob2' }), spots.stand);
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Gob2'), null, 10000);
          const gob = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Gob2').id);
          await page.evaluate(async (c) => { const h = window.hextable; await h.act({ type: 'startEncounter', center: c, radius: 9 }); }, spots.stand);
          await wait(page, () => !!window.hextable.state.encounter, null, 15000);
          for (let go = 0; go < 12; go++) {
            for (let k = 0; k < 30; k++) {
              const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id ?? null);
              if (!cur) throw new Error(`no turn: ${JSON.stringify(await state(page, (S) => ({ enc: !!S.encounter, ents: Object.values(S.entities).map((e) => [e.name, e.hp, e.pos]), last: S.timeline.slice(-4).map((e) => e.type) })))}`);
              if (cur === gob && (await state(page, (S) => S.encounter.budget.action)) > 0) break;
              await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur); await idle();
            }
            await closePanels(page); await openChar(page); await page.evaluate((g) => window.hextable.select(g), gob); await sleep(300);
            const was = await walls();
            await panelTab(page, 'attacks');
            await page.click('#ap-attacks [data-row="act:scimitar"]');
            await wait(page, () => window.hextable.mode.kind === 'action');
            await sleep(400);
            const v = await view();
            if (!v.lit || !/lit wall/.test(v.hint)) throw new Error(`the action does not light the wall: ${JSON.stringify(v)}`);
            if (go === 0) await shot('11-action-aim');
            await tapHex(spots.tap);
            await wait(page, (n) => window.hextable.state.timeline.filter((e) => e.type === 'attack' && e.wall).length > n, was, 15000);
            await idle();
            if (go === 0) await shot('12-action-attacked');
            if (!(await standing(third))) break;
          }
          if (await standing(third)) throw new Error('twelve Scimitar swings and the panel stands');
          const evs = await state(page, (S, g) => S.timeline.filter((e) => e.type === 'attack' && e.wall && e.actor === g).map((e) => e.name), gob);
          if (!evs.length || evs.some((n) => n !== 'Scimitar')) throw new Error(`the goblin's attacks: ${JSON.stringify(evs)}`);
          await wait(page, () => window.hextable.mode.kind === 'move', null, 5000);
        });

        // #990 (DEBT W85): a monster's own Explore tab, outside a fight: the Scimitar's row arms the action, the wall is lit, a tap breaks the panel.
        await run.do('outside a fight: a goblin\'s Explore tab offers Attack a wall with its Scimitar, the aim lights the wall, a tap breaks the panel', async () => {
          await page.evaluate(() => window.hextable.act({ type: 'endEncounter' }));
          await wait(page, () => !window.hextable.state.encounter, null, 15000);
          await idle();
          await page.evaluate(() => window.hextable.act({ type: 'mapEdit', ops: [{ op: 'wall', wall: { ...window.__w2, id: 'monster-row', hp: 1 } }] }));
          await wait(page, () => window.hextable.state.map.walls.some((x) => x.id === 'monster-row'), null, 10000);
          spots = await beside('monster-row');
          await page.evaluate((at) => window.hextable.act({ type: 'spawn', monster: 'goblin-warrior', at, name: 'Gob3' }), spots.stand);
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Gob3'), null, 10000);
          const gob = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Gob3').id);
          for (let go = 0; go < 12; go++) {
            const was = await walls();
            await closePanels(page); await openChar(page); await page.evaluate((g) => window.hextable.select(g), gob); await sleep(300);
            await panelTab(page, 'explore');
            const row = '#ap-explore [data-row="hitwall:scimitar"]';
            await wait(page, (q) => !!document.querySelector(q), row, 8000);
            if (go === 0) await shot('13-monster-row');
            await page.click(row);
            await wait(page, () => window.hextable.mode.kind === 'action' && window.hextable.mode.id === 'scimitar');
            await sleep(400);
            const v = await view();
            if (!v.lit || !/lit wall/.test(v.hint)) throw new Error(`the monster's aim does not light the wall outside a fight: ${JSON.stringify(v)}`);
            if (go === 0) await shot('14-monster-aim');
            await tapHex(spots.tap);
            await wait(page, (n) => window.hextable.state.timeline.filter((e) => e.type === 'attack' && e.wall).length > n, was, 15000);
            await idle();
            if (!(await standing('monster-row'))) break;
          }
          if (await standing('monster-row')) throw new Error('twelve swings from the Explore tab and the panel stands');
          if (await state(page, (S) => !!S.encounter)) throw new Error('an attack at a wall started a fight');
          const evs = await state(page, (S, g) => S.timeline.filter((e) => e.type === 'attack' && e.wall && e.actor === g).map((e) => e.name), gob);
          if (!evs.length || evs.some((n) => n !== 'Scimitar')) throw new Error(`the goblin's attacks: ${JSON.stringify(evs)}`);
          await wait(page, () => window.hextable.mode.kind === 'move', null, 5000);
        });
      } finally { await ctx.close(); }
    });
  }
}
