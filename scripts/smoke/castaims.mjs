import { sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip, spawnNear, tapDie, waitShown } from './lib.mjs';

// ---------- two cast aims (issue #934, DEBT T115 (1) and T116) ----------
// Telekinesis: after the target is tapped, the spaces the engine takes are lit; a tap on one marks it, the die sends the cast with `hex`, and the cast event carries it as `to`.
// Plant Growth: after the area is marked, a tap on a cell inside it leaves it out (unshaded), a second tap puts it back; Done sends the cast with `except`. With no tap, no `except` is sent.
// SMOKE_SHOTS saves screenshots.
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }], ['390x844 with touch, Large text', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, large: true }]];       // #1879: Large text is measured by the aim-clear pass only

export default async function castaims(browser, url) {
  for (const [name, opts] of SIZES) {
    if (!opts.large) await scenario(`cast aims at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/castaims-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const view = () => page.evaluate(() => { const h = window.hextable, hl = (h.R.inner ?? h.R).hl; return { hint: document.getElementById('hint-text')?.textContent, die: document.getElementById('btn-menu').classList.contains('waiting'), done: (() => { const b = document.getElementById('hint-go'); return b && !b.hidden ? b.textContent : null; })(), kind: h.mode.kind, dest: h.mode.dest ?? null, except: h.mode.except ?? null, lit: hl.range?.length ?? 0, shaded: hl.area?.length ?? 0 }; });
        const tapHex = async (h) => {
          await page.evaluate(async (t) => {
            const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t);
            R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22;
          }, h);
          await sleep(600);
          const pt = await page.evaluate((t) => window.hextable.R.screenOf(t), h);
          if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`hex ${JSON.stringify(h)} is not on screen where a tap can reach it: ${JSON.stringify(pt)}`);
          await tapAt(page, touch, pt.x, pt.y);
        };
        const idle = () => wait(page, () => !window.hextable.timeline.busy(), null, 20000);
        const chars = [
          { name: 'Ria', class: 'wizard', level: 17, spells: ['telekinesis'], at: { q: -4, r: 3, z: 0 }, abilities: { str: 8, dex: 14, con: 14, int: 20, wis: 12, cha: 10 } },
          { name: 'Mira', class: 'wizard', level: 5, spells: ['fog-cloud'], at: { q: 0, r: -5, z: 0 }, abilities: { str: 8, dex: 14, con: 14, int: 18, wis: 12, cha: 10 } },
          { name: 'Fenn', class: 'druid', level: 9, spells: ['plant-growth', 'healing-word'], at: { q: 4, r: 3, z: 0 }, abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 18, cha: 10 } },
        ];
        let ria, fenn, rat, mira;       // `rat` is the creature Telekinesis moves

        await run.do('an open meadow, a wizard with Telekinesis and a druid with Plant Growth', async () => {
          await open(page, url); await playSolo(page);
          // an open meadow with no foe: a cast at a foe in view would open a fight and wait for its turn
          await page.evaluate(async () => {
            const o = {}, N = 14; for (let q = -N; q <= N; q++) for (let r = Math.max(-N, -q - N); r <= Math.min(N, -q + N); r++) o[`${q},${r}`] = { t: 'grass' };
            const { newMap } = await import('./shared/map.js');
            await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'meadow', name: 'Meadow', starts: [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 0, r: 1 }, { q: -1, r: 1 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] }) });
          });
          await wait(page, () => window.hextable.state.map.id === 'meadow');
          await page.evaluate(async (list) => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            for (const c of list) h.act({ type: 'addCharacter', record: D.derive({ name: c.name, class: c.class, level: c.level, abilities: c.abilities, skills: [], spells: c.spells }).record, at: c.at });
          }, chars);
          await wait(page, () => ['Ria', 'Mira', 'Fenn'].every((n) => Object.values(window.hextable.state.entities).some((e) => e.name === n)));
          ria = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Ria').id);
          fenn = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Fenn').id);
          await closePanels(page);
          await chip(page, 'Ria');
        });

        let cells;
        await run.do('Plant Growth: the area is marked, taps leave two grass cells out (unshaded), a second tap puts one back', async () => {
          await chip(page, 'Fenn');
          // three neighbouring grass cells near Fenn
          cells = await page.evaluate(async ([id]) => {
            const h = window.hextable, S = h.state, G = (await import('./shared/grid.js')).gridOf(S.map), e = S.entities[id];
            const grass = (c) => S.map.levels[0].tiles[`${c.q},${c.r}`]?.t === 'grass' && !S.map.levels[0].tiles[`${c.q},${c.r}`].overgrown && !Object.values(S.entities).some((o) => o.pos.q === c.q && o.pos.r === c.r);
            for (const a of G.range(e.pos, 6)) {
              if (G.dist(a, e.pos) < 2 || !grass(a)) continue;
              const ns = G.neighbors(a).filter(grass);
              if (ns.length >= 2 && G.dist(ns[0], e.pos) >= 2 && G.dist(ns[1], e.pos) >= 2) return [a, ns[0], ns[1]].map((c) => ({ q: c.q, r: c.r }));
            }
            return null;
          }, [fenn]);
          if (!cells) throw new Error('no three neighbouring grass cells near Fenn');
          await panelTab(page, 'spells');
          await page.click('#ap-spells [data-row="spell:plant-growth"]');
          await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'plant-growth');
          await closePanels(page);
          await tapHex(cells[0]);                            // marks the area there
          await wait(page, () => window.hextable.mode.pinned);
          let v = await view();
          if (v.done !== 'Done' || !/tap cells inside the area/.test(v.hint)) throw new Error(`marked: ${JSON.stringify(v)}`);
          const full = v.shaded;
          await shot('4-pg-marked');
          await tapHex(cells[1]);                            // leaves the second cell out
          await wait(page, () => (window.hextable.mode.except ?? []).length === 1);
          await tapHex(cells[0]);                            // and the first, which the area was marked on
          await wait(page, () => (window.hextable.mode.except ?? []).length === 2);
          await tapHex(cells[2]);                            // the third out
          await wait(page, () => (window.hextable.mode.except ?? []).length === 3);
          await tapHex(cells[2]);                            // and back in
          await wait(page, () => (window.hextable.mode.except ?? []).length === 2);
          v = await view();
          if (v.shaded !== full - 2 || !/2 cells left out/.test(v.hint) || v.done !== 'Done') throw new Error(`two out: ${JSON.stringify({ v, full })}`);
          await shot('5-pg-left-out');
        });

        await run.do('Done sends the cast with `except`: the two cells have no overgrowth, the cell put back has', async () => {
          await page.click('#hint-go');
          await wait(page, () => window.hextable.state.timeline.some((e) => e.type === 'cast' && e.spell === 'plant-growth'), null, 15000);
          await idle();
          const r = await state(page, (S, c) => c.map((x) => S.map.levels[0].tiles[`${x.q},${x.r}`].overgrown === true), cells);
          if (r[0] || r[1] || !r[2]) throw new Error(`overgrown at the three cells [left out, left out, put back]: ${JSON.stringify(r)}`);
          await wait(page, () => window.hextable.mode.kind !== 'spell', null, 8000);
          await shot('6-pg-done');
        });

        await run.do('Fog Cloud (#1064): the lit area grows from level 1 to level 3, and picking the slot again redraws it', async () => {
          await chip(page, 'Mira');
          const mira = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Mira').id);
          await panelTab(page, 'spells');
          await page.click('#ap-spells [data-row="spell:fog-cloud"]');
          await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'fog-cloud');
          // #2049: on a phone the sheet folds for an area whose only choice is the slot, at the lowest one (the die brings it back, before the spot is marked: a marked aim's die casts); the aim is marked on the renderer's own tap, which does not close it
          if (!(await page.evaluate(() => window.hextable.drawer.isOpen))) {
            await page.click('#btn-menu'); await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet');
          }
          const spot = await state(page, (S, i) => { const p = S.entities[i].pos; return { q: p.q, r: p.r + 5, z: p.z }; }, mira);
          await page.evaluate((h) => window.hextable.R.onTap({ hex: h }), spot);
          await wait(page, () => window.hextable.mode.aim);
          await sleep(400);
          const small = await view();
          if (small.shaded < 7 || !/Fog Cloud catches/.test(small.hint ?? '')) throw new Error(`level 1: ${JSON.stringify(small)}`);
          await shot('7-fog-1');
          await page.click('#ap-choices [data-ch="slot"][data-v="3"]');
          await wait(page, () => window.hextable.mode.slot === 3);
          await sleep(400);
          const big = await view();
          if (big.shaded <= small.shaded * 3) throw new Error(`the area did not grow with the slot: level 1 ${small.shaded} cells, level 3 ${big.shaded}`);
          await shot('8-fog-3');
          await page.click('#ap-choices [data-ch="slot"][data-v="1"]');
          await wait(page, () => window.hextable.mode.slot === 1);
          await sleep(400);
          const back = await view();
          if (back.shaded !== small.shaded) throw new Error(`level 1 again: ${back.shaded} cells, was ${small.shaded}`);
          await closePanels(page);
        });

        await run.do('#1599: a spell that helps, tapped on a foe drawn in front of a wounded friend, picks the friend', async () => {
          await page.keyboard.press('Escape'); await wait(page, () => window.hextable.mode.kind === 'move');       // Fog Cloud's aim is still armed; the die would wait on a tap
          // Mira (hurt) stands farthest from the camera, a tall foe (an ogre) in the cell nearest it, Fenn off to one side; Fenn arms Healing Word and the tap lands on the ogre's body
          const set = await page.evaluate(async ([m, f]) => {
            const h = window.hextable, S = h.state, R = h.R, G = (await import('./shared/grid.js')).gridOf(S.map), mm = S.entities[m], w = G.toWorld(mm.pos);
            R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22; R.cam.pitch = 0.6;
            await new Promise((r) => setTimeout(r, 700));
            const free = (c) => S.map.levels[0].tiles[`${c.q},${c.r}`] && !Object.values(S.entities).some((o) => o.pos.q === c.q && o.pos.r === c.r);
            const y = (c) => R.screenOf({ ...c, z: 0 })?.y ?? -1, x = (c) => R.screenOf({ ...c, z: 0 })?.x ?? -1, mx = x(mm.pos);
            const near = G.neighbors(mm.pos).filter(free).sort((a, b) => y(b) - y(a))[0];
            const side = G.range(mm.pos, 4).filter((c) => G.dist(c, mm.pos) === 3 && free(c) && (c.q !== near.q || c.r !== near.r)).sort((a, b) => Math.abs(x(b) - mx) - Math.abs(x(a) - mx))[0];
            await h.act({ type: 'setHp', actor: m, hp: 1 });
            await h.act({ type: 'place', actor: f, to: { q: side.q, r: side.r, z: 0 } });
            await h.act({ type: 'spawn', monster: 'ogre', at: { q: near.q, r: near.r, z: 0 }, name: 'Brute' });
            return { ogre: Object.values(h.state.entities).find((o) => o.name === 'Brute')?.id ?? null };
          }, [mira ?? await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Mira').id), fenn]);
          if (!set.ogre) throw new Error('the ogre was not made');
          const miraId = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Mira').id);
          await chip(page, 'Fenn');
          await panelTab(page, 'spells');
          await page.click('#ap-spells [data-row="spell:healing-word"]');
          await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'healing-word');
          await closePanels(page);
          await idle(); await sleep(700);
          // find a tap on the ogre's body whose ray also meets Mira behind it: the renderer's own pick says so (`along`)
          const behind = async () => {
            await page.evaluate(async ([o, m]) => {       // choosing a character moved the camera to it: back to the foe and the friend behind it, low
              const h = window.hextable, G = (await import('./shared/grid.js')).gridOf(h.state.map), a = G.toWorld(h.state.entities[o].pos), b = G.toWorld(h.state.entities[m].pos);
              h.R.cam.x = (a.x + b.x) / 2; h.R.cam.z = (a.z + b.z) / 2; h.R.cam.goal = null; h.R.cam.dist = 22; h.R.cam.pitch = 0.6;
            }, [set.ogre, miraId]);
            await sleep(700);
            const base = await page.evaluate(([o]) => window.hextable.R.screenOf(window.hextable.state.entities[o].pos), [set.ogre]);
            let found = null;
            await page.evaluate(() => { const R = window.hextable.R; window.__tap = R.onTap; window.__hit = null; R.onTap = (h) => { window.__hit = h; }; });
            try {
              const tried = [];
              for (let dy = 40; dy >= -260 && !found; dy -= 6) {
                if (!(await onCanvas(page, base.x, base.y + dy))) { tried.push(`${dy}:off`); continue; }
                await page.evaluate(() => { window.__hit = null; });
                await tapAt(page, touch, base.x, base.y + dy);
                await sleep(120);
                const hit = await page.evaluate(() => window.__hit);
                tried.push(`${dy}:${(hit?.along ?? []).map((x) => x === set.ogre ? 'ogre' : x === miraId ? 'mira' : 'other').join('>')}`);
                if (hit && hit.id === set.ogre && (hit.along ?? []).includes(miraId)) found = { dy, along: hit.along };
              }
              if (!found) throw new Error(`no tap on the ogre has Mira behind it along the ray (base ${JSON.stringify(base)}; tried ${tried.join(' ')})`);
            } finally { await page.evaluate(() => { window.hextable.R.onTap = window.__tap; }); }
            return { base, found };
          };
          const { base, found } = await behind();
          await tapAt(page, touch, base.x, base.y + found.dy);
          await wait(page, () => (window.hextable.mode.picked ?? []).length === 1);
          const got = await state(page, (S, a) => ({ picked: window.hextable.mode.picked[0], ogre: a[0], mira: a[1] }), [set.ogre, miraId]);
          if (got.picked !== got.mira) throw new Error(`the healing tap on the foe in front picked ${got.picked === got.ogre ? 'the foe' : got.picked}: ${JSON.stringify({ got, found })}`);
          await shot('0b-tap-friend-behind-foe');
          // DEBT T339: a class feature that helps, aimed at one creature, is the same tap: a cleric's Divine Spark in its Heal mode takes Mira (hurt) behind the ogre, and heals her
          await page.keyboard.press('Escape'); await wait(page, () => window.hextable.mode.kind === 'move');
          await page.evaluate(async ([m]) => {
            const D = await import('./shared/derive.js'), h = window.hextable, S = h.state, G = (await import('./shared/grid.js')).gridOf(S.map), mm = S.entities[m];
            const free = (c) => S.map.levels[0].tiles[`${c.q},${c.r}`] && !Object.values(S.entities).some((o) => o.pos.q === c.q && o.pos.r === c.r);
            const at = G.range(mm.pos, 4).filter((c) => G.dist(c, mm.pos) === 2 && free(c))[0];
            h.act({ type: 'addCharacter', record: D.derive({ name: 'Cleo', class: 'cleric', level: 2, abilities: { str: 10, dex: 12, con: 14, int: 10, wis: 16, cha: 10 }, skills: ['insight', 'religion'], spells: [] }).record, at: { q: at.q, r: at.r, z: 0 } });
          }, [miraId]);
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Cleo'));
          const cleo = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Cleo').id);
          await chip(page, 'Cleo');
          await panelTab(page, 'features');
          await page.click('#ap-features [data-row]:has-text("Divine Spark")');
          await waitShown(page, '#cp .cp-card');
          await page.click('#cp .cp-mode[data-mode="heal"]');
          await wait(page, () => window.hextable.mode.kind === 'feature' && window.hextable.mode.extra?.mode === 'heal');
          await closePanels(page);
          await idle(); await sleep(700);
          const again = await behind();
          await tapAt(page, touch, again.base.x, again.base.y + again.found.dy);
          await wait(page, ([m]) => window.hextable.state.entities[m].hp > 1, [miraId], 8000).catch(() => { throw new Error('Divine Spark (Heal) tapped on the foe in front did not heal Mira behind it'); });
          if (await state(page, (S, o) => S.entities[o].hp < S.entities[o].maxHp, set.ogre)) throw new Error('the foe in front was healed');
          await page.evaluate((c) => window.hextable.act({ type: 'remove', actor: c }), cleo);
          await page.evaluate(async ([o, m]) => { const h = window.hextable; h.R.cam.pitch = 0.95; await h.act({ type: 'remove', actor: o }); await h.act({ type: 'setHp', actor: m, hp: h.state.entities[m].maxHp }); }, [set.ogre, miraId]);
          await wait(page, (o) => !window.hextable.state.entities[o], set.ogre);
          await chip(page, 'Ria');
        });

        await run.do('#1771: Cone of Cold aimed through a friend says who is a friend, what to do, and where to aim instead', async () => {
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            h.act({ type: 'addCharacter', record: D.derive({ name: 'Cora', class: 'wizard', level: 9, abilities: { str: 8, dex: 14, con: 14, int: 18, wis: 12, cha: 10 }, skills: [], spells: ['cone-of-cold'] }).record, at: { q: -8, r: -2, z: 0 } });
            h.act({ type: 'addCharacter', record: D.derive({ name: 'Pip', class: 'fighter', level: 3, abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 }, skills: [], spells: [] }).record, at: { q: -9, r: 1, z: 0 } });
            await h.act({ type: 'spawn', monster: 'ogre', at: { q: -12, r: 3, z: 0 }, name: 'Gorm' });
          });
          await wait(page, () => ['Cora', 'Pip', 'Gorm'].every((n) => Object.values(window.hextable.state.entities).some((e) => e.name === n)));
          await chip(page, 'Cora');
          await panelTab(page, 'spells');
          await page.click('#ap-spells [data-row="spell:cone-of-cold"]');
          await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'cone-of-cold');
          await closePanels(page);
          await page.evaluate(() => window.hextable.R.onTap({ hex: { q: -12, r: 3 } }));       // aimed at the foe, the cone runs through Pip
          await wait(page, () => window.hextable.mode.aim);
          await sleep(500);
          const v = await view();
          if (!/(is a friend|are friends)/.test(v.hint ?? '') || !/Tap the die to cast here/.test(v.hint) || !/Outlined: [a-z-]+, \d+ ft/.test(v.hint)) throw new Error(`the friend hint: ${JSON.stringify(v)}`);
          if (!(await page.evaluate(() => (window.hextable.R.inner ?? window.hextable.R).hl.range.length > 0))) throw new Error('the spot that spares the friends is not outlined');
          await shot('9-cone-friend');
          // #2058: a second tap on the aimed spot does not cast while a friend is in the cone: only the die does.
          const sent = await state(page, (S) => S.timeline.length);
          await sleep(600);
          await page.evaluate(() => window.hextable.R.onTap({ hex: { q: -12, r: 3 } }));
          await sleep(900);
          if ((await state(page, (S) => S.timeline.length)) !== sent || !(await page.evaluate(() => window.hextable.mode.kind === 'spell' && !!window.hextable.mode.aim))) throw new Error('the second tap cast the cone through a friend');
          if (/again to cast/.test((await view()).hint ?? '')) throw new Error('the hint offers a second tap with a friend in the cone');
          await page.keyboard.press('Escape'); await wait(page, () => window.hextable.mode.kind === 'move');
          const gone = await page.evaluate(async () => { const h = window.hextable, ids = Object.values(h.state.entities).filter((e) => ['Cora', 'Pip', 'Gorm'].includes(e.name)).map((e) => e.id); for (const id of ids) await h.act({ type: 'remove', actor: id }); return ids; });       // the meadow as the next step expects it
          await wait(page, (ids) => ids.every((i) => !window.hextable.state.entities[i]), gone, 15000);
          await chip(page, 'Ria');
        });

        await run.do('a rat joins: the fight starts, and it is the wizard\'s turn', async () => {
          // A harmful cast (Telekinesis has a save) outside a fight only starts one, so the cast waits for the caster's turn. The DM ends the turns before it.
          rat = await spawnNear(page, 'rat', { near: ria, radius: 6, min: 4, sightFrom: ria, range: 50, name: 'Mote' });
          // Mira (a friend) stands in the free cell next to the rat that is lowest on the screen, the nearest to the camera, for the tap step after this one
          mira = await page.evaluate(async ([id]) => {
            const h = window.hextable, S = h.state, R = h.R, G = (await import('./shared/grid.js')).gridOf(S.map), t = S.entities[id], w = G.toWorld(t.pos);
            R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22;
            await new Promise((r) => setTimeout(r, 700));
            const free = G.neighbors(t.pos).filter((c) => S.map.levels[0].tiles[`${c.q},${c.r}`] && !Object.values(S.entities).some((o) => o.pos.q === c.q && o.pos.r === c.r));
            const best = free.map((c) => ({ c, y: R.screenOf({ ...c, z: 0 })?.y ?? -1 })).sort((a, b) => b.y - a.y)[0], m = Object.values(S.entities).find((e) => e.name === 'Mira');
            await h.act({ type: 'place', actor: m.id, to: { q: best.c.q, r: best.c.r, z: 0 } });
            return m.id;
          }, [rat]);
          await page.evaluate(async ([id]) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[id].pos }), [ria]);
          await wait(page, () => !!window.hextable.state.encounter);
          for (let i = 0; i < 14; i++) {
            await idle();
            const cur = await page.evaluate(async () => (await import('./shared/engine.js')).current(window.hextable.state));
            if (cur === ria) break;
            await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur);
            await wait(page, async (c) => (await import('./shared/engine.js')).current(window.hextable.state) !== c, cur, 15000);
            await sleep(500);
          }
          await idle();
          if ((await page.evaluate(async () => (await import('./shared/engine.js')).current(window.hextable.state))) !== ria) throw new Error('it did not become the wizard\'s turn');
          await closePanels(page);
        });

        await run.do('#1659: a tap with an attack armed on a friend asks first; Cancel sends nothing', async () => {
          await chip(page, 'Ria');
          await panelTab(page, 'attacks');
          await page.click('#ap-attacks [data-row^="atk:"]');
          await wait(page, () => window.hextable.mode.kind === 'attack');
          await closePanels(page);
          const before = await state(page, (S) => S.timeline.length);
          await page.evaluate(([id]) => window.hextable.R.onTap({ hex: window.hextable.state.entities[id].pos, id }), [mira]);
          await wait(page, () => !document.getElementById('hint').hidden && !document.getElementById('hint-go').hidden);
          const v = await page.evaluate(() => ({ text: document.getElementById('hint-text').textContent, go: document.getElementById('hint-go').textContent, cancel: document.getElementById('hint-cancel').hidden, h: document.getElementById('hint-go').getBoundingClientRect().height }));
          if (!/Mira is not your enemy/.test(v.text) || v.go !== 'Attack Mira' || v.cancel || v.h < 40) throw new Error(`the confirm: ${JSON.stringify(v)}`);
          await shot('0a-friend-confirm');
          if ((await state(page, (S) => S.timeline.length)) !== before) throw new Error('the attack was sent before the confirm');
          await page.click('#hint-cancel');
          await wait(page, () => window.hextable.mode.kind === 'move');
          await sleep(300);
          if ((await state(page, (S) => S.timeline.length)) !== before || await page.evaluate(() => /not your enemy/.test(document.getElementById('hint-text').textContent))) throw new Error('Cancel sent something or left the question');
        });

        await run.do('#1387: a friend stands in the cell nearest the camera; a tap on the foe\'s hex centre picks the foe, not the friend', async () => {
          await chip(page, 'Ria');
          await panelTab(page, 'spells');
          await page.click('#ap-spells [data-row="spell:telekinesis"]');
          await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'telekinesis');
          await closePanels(page);
          await page.evaluate(async ([id]) => {       // the camera on the rat
            const h = window.hextable, G = (await import('./shared/grid.js')).gridOf(h.state.map), w = G.toWorld(h.state.entities[id].pos);
            h.R.cam.x = w.x; h.R.cam.z = w.z; h.R.cam.goal = null; h.R.cam.dist = 22; h.R.cam.pitch = 0.6;       // a low camera: the friend's body stands over the foe's hex centre
          }, [rat]);
          await idle(); await sleep(700);
          const front = await page.evaluate(([id, m]) => { const R = window.hextable.R, S = window.hextable.state; return { mira: m, y: R.screenOf(S.entities[m].pos)?.y, ratY: R.screenOf(S.entities[id].pos)?.y }; }, [rat, mira]);
          if (!(front.y > front.ratY)) throw new Error(`the friend is not nearer the camera than the foe: ${JSON.stringify(front)}`);
          const pt = await page.evaluate(([id]) => window.hextable.R.screenOf(window.hextable.state.entities[id].pos), [rat]);
          if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`the rat is not on screen where a tap can reach it: ${JSON.stringify(pt)} ${await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? e.tagName + '#' + e.id + '.' + e.className : null; }, [pt.x, pt.y])}`);
          await tapAt(page, touch, pt.x, pt.y);
          await wait(page, () => (window.hextable.mode.picked ?? []).length === 1);
          const got = await state(page, (S, a) => ({ picked: window.hextable.mode.picked[0], rat: a[0], mira: a[1] }), [rat, mira]);
          if (got.picked !== got.rat) throw new Error(`the tap on the foe behind the friend picked ${got.picked === got.mira ? 'the friend' : got.picked}: ${JSON.stringify(got)}`);
          await shot('0-tap-foe-behind-friend');
          await page.evaluate(() => { window.hextable.R.cam.pitch = 0.95; });
        });

        await run.do('Telekinesis: tap the rat, then the aim asks for the space and lights what the engine takes', async () => {
          await chip(page, 'Ria');
          await panelTab(page, 'spells');
          if (!(await page.evaluate(() => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'telekinesis'))) await page.click('#ap-spells [data-row="spell:telekinesis"]');       // armed already by the step before (#1387)
          await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'telekinesis');
          await closePanels(page);
          await page.evaluate(([id]) => window.hextable.R.onTap({ hex: window.hextable.state.entities[id].pos, id }), [rat]);
          await wait(page, () => (window.hextable.mode.picked ?? []).length === 1);
          await sleep(500);
          const v = await view();
          if (v.lit < 4 || v.die || v.dest || !/Telekinesis: tap where it puts Mote, up to 30 ft/.test(v.hint)) throw new Error(`armed: ${JSON.stringify(v)}`);
          await shot('1-tk-armed');
        });

        let to, from;
        await run.do('a tap on a lit space marks it and the die waits', async () => {
          from = await state(page, (S, a) => ({ ...S.entities[a[0]].pos }), [rat]);
          to = await page.evaluate(async ([id]) => {
            const h = window.hextable, S = h.state, G = (await import('./shared/grid.js')).gridOf(S.map), sp = await import('./shared/engine.js'), t = S.entities[id];
            return (G.range(t.pos, 2).filter((x) => G.dist(x, t.pos) === 2).find((x) => sp.apply(structuredClone(S), { type: 'cast', actor: h.state.entities && Object.values(S.entities).find((e) => e.name === 'Ria').id, spell: 'telekinesis', target: id, hex: x }, { role: 'dm' }).ok)) ?? null;
          }, [rat]);
          if (!to) throw new Error('no space two hexes from the rat that the engine takes');
          await tapHex(to);
          await wait(page, () => !!window.hextable.mode.dest);
          const v = await view();
          if (!v.die || !/tap the die/.test(v.hint)) throw new Error(`marked: ${JSON.stringify(v)}`);
          await shot('2-tk-marked');
        });

        await run.do('the die sends the cast with the space: the rat stands on the space named', async () => {
          await idle(); await sleep(400);
          await tapDie(page, touch);
          await wait(page, () => window.hextable.state.timeline.some((e) => e.type === 'cast' && e.spell === 'telekinesis'), null, 15000);
          await idle();
          // the rat's Strength save cannot reach the DC (a Strength of 2 against a level 17 wizard): it stands on the space the cast named
          const pos = await state(page, (S, a) => ({ q: S.entities[a[0]].pos.q, r: S.entities[a[0]].pos.r }), [rat]);
          if (pos.q !== to.q || pos.r !== to.r) throw new Error(`the rat is not on the space named: ${JSON.stringify({ pos, to, from })}`);
          await wait(page, () => window.hextable.mode.kind !== 'spell', null, 8000);
          await shot('3-tk-done');

        });

      } finally { await ctx.close(); }
    });

    // #1864: the hint names a friend; the bar's button aims where a Fireball spares them. It moves the aim, marks it, and casts nothing; the die casts.
    await scenario(`aim clear of friends at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, { large, ...cx } = opts, ctx = await browser.newContext(cx);
      if (large) await ctx.addInitScript(() => { try { localStorage.setItem('hextable.uiSize', JSON.stringify('large')); } catch { /* none */ } });
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/castaims-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const idle = () => wait(page, () => !window.hextable.timeline.busy(), null, 20000);
        const bar = () => page.evaluate(() => { const g = document.getElementById('hint-go'), c = document.getElementById('hint-cancel'), r = g.getBoundingClientRect(), h = window.hextable, hl = (h.R.inner ?? h.R).hl; return { text: document.getElementById('hint-text').textContent, go: g.hidden ? null : g.textContent, h: r.height, w: r.width, x: r.x, iw: innerWidth, cancel: !c.hidden, aria: g.getAttribute('aria-label'), bar: document.getElementById('hint').getBoundingClientRect().height, aim: h.mode.aim ? `${h.mode.aim.q},${h.mode.aim.r}` : null, pinned: !!h.mode.pinned, alt: (hl.range ?? []).at(-1) ?? null, die: document.getElementById('btn-menu').classList.contains('waiting'), casts: h.state.timeline.filter((e) => e.type === 'cast').length }; });
        const press = async () => { if (touch) await page.locator('#hint-go').tap(); else { await page.focus('#hint-go'); if (!(await page.evaluate(() => document.activeElement?.id === 'hint-go'))) throw new Error('the button cannot be focused'); await page.keyboard.press('Enter'); } };
        let cora, pip, gorm;

        await run.do('an open meadow, a wizard with Fireball, a fighter at an ogre, the wizard\'s turn', async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async () => {
            const o = {}, N = 14; for (let q = -N; q <= N; q++) for (let r = Math.max(-N, -q - N); r <= Math.min(N, -q + N); r++) o[`${q},${r}`] = { t: 'grass' };
            const { newMap } = await import('./shared/map.js');
            await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'meadow', name: 'Meadow', starts: [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 0, r: 1 }, { q: -1, r: 1 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] }) });
          });
          await wait(page, () => window.hextable.state.map.id === 'meadow');
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            for (const id of Object.values(h.state.entities).map((e) => e.id)) await h.act({ type: 'remove', actor: id });
            await h.act({ type: 'addCharacter', record: D.derive({ name: 'Cora', class: 'wizard', level: 9, abilities: { str: 8, dex: 14, con: 14, int: 20, wis: 12, cha: 10 }, skills: [], spells: ['fireball'] }).record, at: { q: -8, r: -2, z: 0 } });
            await h.act({ type: 'addCharacter', record: D.derive({ name: 'Pip', class: 'fighter', level: 3, abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 }, skills: [], spells: [] }).record, at: { q: -3, r: 0, z: 0 } });
            await h.act({ type: 'spawn', monster: 'ogre', at: { q: -2, r: 0, z: 0 }, name: 'Gorm' });
          });
          await wait(page, () => ['Cora', 'Pip', 'Gorm'].every((n) => Object.values(window.hextable.state.entities).some((e) => e.name === n)));
          [cora, pip, gorm] = await state(page, (S) => ['Cora', 'Pip', 'Gorm'].map((n) => Object.values(S.entities).find((e) => e.name === n).id));
          await page.evaluate(async ([id]) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[id].pos }), [cora]);
          await wait(page, () => !!window.hextable.state.encounter);
          for (let i = 0; i < 14; i++) {
            await idle();
            const cur = await page.evaluate(async () => (await import('./shared/engine.js')).current(window.hextable.state));
            if (cur === cora) break;
            await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur);
            await wait(page, async (c) => (await import('./shared/engine.js')).current(window.hextable.state) !== c, cur, 15000);
          }
          await idle();
          if ((await page.evaluate(async () => (await import('./shared/engine.js')).current(window.hextable.state))) !== cora) throw new Error('it did not become the wizard\'s turn');
          await closePanels(page);
          await chip(page, 'Cora');
          await panelTab(page, 'spells');
          await page.click('#ap-spells [data-row="spell:fireball"]');
          await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'fireball');
          await closePanels(page);
        });

        let from;
        await run.do('a tap on the foe: the line names the friend and the hex that spares him, with the button beside Cancel', async () => {
          await page.evaluate(async ([id]) => { const h = window.hextable, G = (await import('./shared/grid.js')).gridOf(h.state.map), w = G.toWorld(h.state.entities[id].pos); h.R.cam.x = w.x; h.R.cam.z = w.z; h.R.cam.goal = null; h.R.cam.dist = 22; }, [gorm]);
          await sleep(600);
          await page.evaluate(() => { document.getElementById('toast').hidden = true; if (document.body.dataset.ui === 'large') document.getElementById('join').hidden = true; });       // in Large text the die's first-time note and the "Bring Pip in" bar sit over the foe
          const pt = await page.evaluate(([id]) => window.hextable.R.screenOf(window.hextable.state.entities[id].pos), [gorm]);
          if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`the foe is not on screen where a tap can reach it: ${JSON.stringify(pt)} over ${await page.evaluate(([x, y]) => { const o = document.elementFromPoint(x, y); return `${o?.tagName}#${o?.id}.${o?.className} in ${o?.closest('[id]')?.id}`; }, [pt?.x ?? 0, pt?.y ?? 0])}`);
          await tapAt(page, touch, pt.x, pt.y);
          await wait(page, () => /Outlined: [a-z-]+, \d+ ft/.test(document.getElementById('hint-text').textContent) && !document.getElementById('hint-go').hidden, null, 10000).catch(async () => { throw new Error(`the bar says: ${JSON.stringify(await bar())}`); });
          from = await bar();
          if (!/Pip is a friend/.test(from.text) || from.go !== 'Aim clear of friends (1 foe)' || !from.cancel || from.h < 43.5 || from.x < 0 || from.x + from.w > from.iw || !from.alt) throw new Error(`the bar: ${JSON.stringify(from)}`);
          await shot('10-aim-clear-offered');
          console.log(`#1879 bar ${name}: ${Math.round(from.bar)} px; ${JSON.stringify(from.text)} / ${JSON.stringify(from.go)}`);
          // #1879: on a phone at the normal text size the bar with the button is about 100 px (it was 145); the line does not say again what the button says; a screen reader has the full words on the button
          if (touch && !large && from.bar > 105) throw new Error(`the bar is ${from.bar} px high on a phone: ${JSON.stringify(from)}`);
          if (large && from.bar > 155) throw new Error(`the bar is ${from.bar} px high in Large text: ${JSON.stringify(from)}`);
          if (/no friend|Aim clear/.test(from.text) || !/^Aim clear of friends \(1 foe\): .* would catch Gorm and no friend$/.test(from.aria ?? '')) throw new Error(`the words: ${JSON.stringify(from)}`);
        });

        let alt2;
        await run.do('an update while it is up: the friend steps onto that hex, the bar is drawn again and the button names the new one', async () => {
          const [q, r] = from.alt.split(',').map(Number);
          await page.evaluate(([id, q, r]) => window.hextable.act({ type: 'place', actor: id, to: { q, r, z: 0 } }), [pip, q, r]);
          await wait(page, ([old]) => { const hl = (window.hextable.R.inner ?? window.hextable.R).hl, a = (hl.range ?? []).at(-1); return !!a && a !== old && !document.getElementById('hint-go').hidden; }, [from.alt], 10000).catch(async () => { throw new Error(`the bar says: ${JSON.stringify(await bar())}`); });
          alt2 = await bar();
          if (alt2.alt === from.alt || alt2.go !== 'Aim clear of friends (1 foe)') throw new Error(`after the update: ${JSON.stringify(alt2)}`);
          if (alt2.casts !== from.casts) throw new Error('something was cast');
        });

        await run.do('the button moves the aim there and marks it; nothing is cast, the friend is no longer named, the die waits', async () => {
          const before = await bar();
          await press();
          await wait(page, ([a]) => window.hextable.mode.aim && `${window.hextable.mode.aim.q},${window.hextable.mode.aim.r}` === a, [alt2.alt], 8000).catch(async () => { throw new Error(`the bar says: ${JSON.stringify(await bar())}`); });
          await idle(); await sleep(400);
          const v = await bar();
          if (v.aim !== alt2.alt || !v.pinned) throw new Error(`the aim: ${JSON.stringify(v)}`);
          if (v.casts !== before.casts || /is a friend|are friends/.test(v.text) || v.go) throw new Error(`after the button: ${JSON.stringify(v)}`);
          if (!/Fireball catches Gorm/.test(v.text) || !v.die) throw new Error(`the cast does not wait on the die: ${JSON.stringify(v)}`);
          await shot('11-aim-clear-aimed');
        });

        await run.do('the die casts it at that hex: the foe is hit, the friend is not', async () => {
          const hp = await state(page, (S, a) => ({ pip: S.entities[a[0]].hp, gorm: S.entities[a[1]].hp }), [pip, gorm]);
          await tapDie(page, touch);
          await wait(page, () => window.hextable.state.timeline.some((e) => e.type === 'cast' && e.spell === 'fireball'), null, 15000);
          await idle();
          const after = await state(page, (S, a) => ({ pip: S.entities[a[0]].hp, gorm: S.entities[a[1]]?.hp ?? 0, hex: S.timeline.filter((e) => e.type === 'cast' && e.spell === 'fireball').at(-1).hex ?? null }), [pip, gorm]);
          if (after.pip !== hp.pip) throw new Error(`the friend was hurt: ${JSON.stringify({ hp, after })}`);
          if (!(after.gorm < hp.gorm)) throw new Error(`the foe was not hurt: ${JSON.stringify({ hp, after })}`);
        });

      } finally { await ctx.close(); }
    });

    // #1869: a Cone of Cold from the caster, a friend in the way of every aim at the foe: no hex from here spares him, a short walk does. The bar offers it; the first press lights the path and the place; the next walks; the spell is then aimed there. Nothing is cast.
    if (!opts.large) await scenario(`walk to a clear aim at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (!process.env.SMOKE_SHOTS) return; await page.evaluate(() => { document.getElementById('toast').hidden = true; }); await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/castaims-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const idle = () => wait(page, () => !window.hextable.timeline.busy(), null, 20000);
        const bar = () => page.evaluate(() => { const g = document.getElementById('hint-go'), c = document.getElementById('hint-cancel'), r = g.getBoundingClientRect(), h = window.hextable, hl = (h.R.inner ?? h.R).hl, me = Object.values(h.state.entities).find((e) => e.name === 'Cora'); return { text: document.getElementById('hint-text').textContent, go: g.hidden ? null : g.textContent, h: r.height, x: r.x, w: r.width, iw: innerWidth, cancel: !c.hidden, kind: h.mode.kind, aim: h.mode.aim ? `${h.mode.aim.q},${h.mode.aim.r}` : null, pinned: !!h.mode.pinned, lit: (hl.range ?? []).length, pos: `${me.pos.q},${me.pos.r}`, die: document.getElementById('btn-menu').classList.contains('waiting'), casts: h.state.timeline.filter((e) => e.type === 'cast').length }; });
        const press = async () => { if (touch) await page.locator('#hint-go').tap(); else { await page.focus('#hint-go'); if (!(await page.evaluate(() => document.activeElement?.id === 'hint-go'))) throw new Error('the button cannot be focused'); await page.keyboard.press('Enter'); } };
        let cora, pip, gorm;

        await run.do('an open meadow, a wizard with Cone of Cold, a fighter in line with a ghoul, the wizard\'s turn', async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async () => {
            const o = {}, N = 14; for (let q = -N; q <= N; q++) for (let r = Math.max(-N, -q - N); r <= Math.min(N, -q + N); r++) o[`${q},${r}`] = { t: 'grass' };
            const { newMap } = await import('./shared/map.js');
            await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'meadow', name: 'Meadow', starts: [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 0, r: 1 }, { q: -1, r: 1 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] }) });
          });
          await wait(page, () => window.hextable.state.map.id === 'meadow');
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            for (const id of Object.values(h.state.entities).map((e) => e.id)) await h.act({ type: 'remove', actor: id });
            await h.act({ type: 'addCharacter', record: D.derive({ name: 'Cora', class: 'wizard', level: 9, abilities: { str: 8, dex: 14, con: 14, int: 20, wis: 12, cha: 10 }, skills: [], spells: ['cone-of-cold'] }).record, at: { q: -8, r: -2, z: 0 } });
            await h.act({ type: 'addCharacter', record: D.derive({ name: 'Pip', class: 'fighter', level: 3, abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 10, cha: 8 }, skills: [], spells: [] }).record, at: { q: -3, r: 0, z: 0 } });
            await h.act({ type: 'spawn', monster: 'ghoul', at: { q: -2, r: 0, z: 0 }, name: 'Gorm' });
          });
          await wait(page, () => ['Cora', 'Pip', 'Gorm'].every((n) => Object.values(window.hextable.state.entities).some((e) => e.name === n)));
          [cora, pip, gorm] = await state(page, (S) => ['Cora', 'Pip', 'Gorm'].map((n) => Object.values(S.entities).find((e) => e.name === n).id));
          await page.evaluate(async ([id]) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[id].pos }), [cora]);
          await wait(page, () => !!window.hextable.state.encounter);
          for (let i = 0; i < 14; i++) {
            await idle();
            const cur = await page.evaluate(async () => (await import('./shared/engine.js')).current(window.hextable.state));
            if (cur === cora) break;
            await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur);
            await wait(page, async (c) => (await import('./shared/engine.js')).current(window.hextable.state) !== c, cur, 15000);
          }
          await idle();
          if ((await page.evaluate(async () => (await import('./shared/engine.js')).current(window.hextable.state))) !== cora) throw new Error('it did not become the wizard\'s turn');
          await page.evaluate(async ([c, p, g]) => { const h = window.hextable; await h.act({ type: 'place', actor: c, to: { q: -8, r: 0, z: 0 } }); await h.act({ type: 'place', actor: p, to: { q: -7, r: 0, z: 0 } }); await h.act({ type: 'place', actor: g, to: { q: -5, r: 0, z: 0 } }); }, [cora, pip, gorm]);
          await wait(page, ([c, p, g]) => { const E = window.hextable.state.entities; return E[c].pos.q === -8 && E[c].pos.r === 0 && E[p].pos.q === -7 && E[g].pos.q === -5; }, [cora, pip, gorm]);
          await closePanels(page);
          await chip(page, 'Cora');
          await panelTab(page, 'spells');
          await page.click('#ap-spells [data-row="spell:cone-of-cold"]');
          await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'cone-of-cold');
          await closePanels(page);
        });

        let from;
        await run.do('a tap on the foe: the line names the friend and the walk that spares him; the bar says Walk, beside Cancel', async () => {
          await page.evaluate(async ([id]) => { const h = window.hextable, G = (await import('./shared/grid.js')).gridOf(h.state.map), w = G.toWorld(h.state.entities[id].pos); h.R.cam.x = w.x - 4; h.R.cam.z = w.z; h.R.cam.goal = null; h.R.cam.dist = 22; }, [gorm]);
          await sleep(600);
          const pt = await page.evaluate(([id]) => window.hextable.R.screenOf(window.hextable.state.entities[id].pos), [gorm]);
          if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`the foe is not on screen where a tap can reach it: ${JSON.stringify(pt)}`);
          await tapAt(page, touch, pt.x, pt.y);
          await wait(page, () => /Walking catches Gorm and no friend/.test(document.getElementById('hint-text').textContent) && /^Walk \d+ ft$/.test(document.getElementById('hint-go').textContent), null, 10000).catch(async () => { throw new Error(`the bar says: ${JSON.stringify(await bar())}`); });
          from = await bar();
          if (!/Pip is a friend/.test(from.text) || !from.cancel || from.h < 43.5 || from.x < 0 || from.x + from.w > from.iw || from.pos !== '-8,0') throw new Error(`the bar: ${JSON.stringify(from)}`);
          await shot('20-aim-walk-offered');
        });

        let shown;
        await run.do('the first press lights the path and the place and says what the next does; nobody moves, nothing is cast', async () => {
          await press();
          await wait(page, () => /Lit hex: it catches Gorm and no friend/.test(document.getElementById('hint-text').textContent), null, 8000).catch(async () => { throw new Error(`the bar says: ${JSON.stringify(await bar())}`); });
          shown = await bar();
          if (shown.pos !== from.pos || shown.casts !== from.casts || shown.lit <= from.lit || shown.go !== from.go) throw new Error(`after the first press: ${JSON.stringify({ from, shown })}`);
          await shot('21-aim-walk-shown');
        });

        await run.do('the next press walks; once it has arrived the spell is aimed there, the friend is no longer named, the die waits, and nothing was cast', async () => {
          await press();
          await wait(page, ([pos]) => { const me = Object.values(window.hextable.state.entities).find((e) => e.name === 'Cora'); return `${me.pos.q},${me.pos.r}` !== pos; }, [from.pos], 12000).catch(async () => { throw new Error(`the bar says: ${JSON.stringify(await bar())}`); });
          await idle();
          await wait(page, () => window.hextable.mode.kind === 'spell' && !!window.hextable.mode.aim && window.hextable.mode.pinned, null, 8000).catch(async () => { throw new Error(`not aimed: ${JSON.stringify(await bar())}`); });
          await sleep(400);
          const v = await bar();
          if (v.casts !== from.casts || /is a friend|are friends/.test(v.text) || !/Cone of Cold catches Gorm/.test(v.text) || !v.die || v.go) throw new Error(`after the walk: ${JSON.stringify(v)}`);
          const feet = await state(page, (S, a) => { const me = S.entities[a[0]], was = a[1].split(',').map(Number); return Math.max(Math.abs(me.pos.q - was[0]), Math.abs(me.pos.r - was[1])) * 5; }, [cora, from.pos]);
          const walked = Number((/Walk (\d+) ft/.exec(from.go) ?? [])[1]);
          if (!walked || feet !== walked) throw new Error(`walked ${feet} ft, the button said ${walked}`);
          await shot('22-aim-walk-arrived');
        });

        await run.do('the die casts it: the foe is hit, the friend is not', async () => {
          const hp = await state(page, (S, a) => ({ pip: S.entities[a[0]].hp, gorm: S.entities[a[1]].hp }), [pip, gorm]);
          await tapDie(page, touch);
          await wait(page, () => window.hextable.state.timeline.some((e) => e.type === 'cast' && e.spell === 'cone-of-cold'), null, 15000);
          await idle();
          const after = await state(page, (S, a) => ({ pip: S.entities[a[0]].hp, gorm: S.entities[a[1]]?.hp ?? 0 }), [pip, gorm]);
          if (after.pip !== hp.pip) throw new Error(`the friend was hurt: ${JSON.stringify({ hp, after })}`);
          if (!(after.gorm < hp.gorm)) throw new Error(`the foe was not hurt: ${JSON.stringify({ hp, after })}`);
        });

      } finally { await ctx.close(); }
    });
  }
}
