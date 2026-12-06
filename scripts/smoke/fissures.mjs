import { sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip, shown, spawnNear } from './lib.mjs';

// ---------- naming Earthquake's fissures (issue #1408, client for engine #1403; docs/specs/table-ui.md "Naming Earthquake's fissures") ----------
// Two level 17 wizards in a wide meadow, out of the circle. First one: arm Earthquake, tap the centre; the circle's edge is lit and the hint asks for fissure 1 of up to 6; a tap on a space that is no edge
// changes nothing; two taps on edge spaces name a fissure (its 10-foot band is lit), a second pair names another, Undo last takes it back, the pair again, Done casts with both: trenches open (tiles lower than
// before; the cast is made in a fight, on the caster's turn, and the trenches open when that turn ends). Second one: arm, tap the centre, Skip casts with none and no tile changes. SMOKE_SHOTS saves screenshots.
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];

export default async function fissures(browser, url) {
  for (const [name, opts] of SIZES) {
    await scenario(`Earthquake's fissures at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/fissures-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const view = () => page.evaluate(() => { const h = window.hextable, hl = (h.R.inner ?? h.R).hl; return { hint: document.getElementById('hint-text')?.textContent, kind: h.mode.kind, edge: [...(hl.range ?? [])], area: (hl.area ?? []).length, bad: !!hl.areaBad, named: (h.mode.fiss?.list ?? []).length, from: h.mode.fiss?.from ?? null }; });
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
        const press = async (sel) => { const b = page.locator(sel); await (touch ? b.tap() : b.click()); };
        const idle = () => wait(page, () => !window.hextable.timeline.busy(), null, 20000);
        const arm = async (id) => {
          await panelTab(page, 'spells');
          await page.click(`#ap-spells [data-row="spell:${id}"]`);
          await wait(page, (i) => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === i, id);
          await sleep(400);
        };
        const dropped = () => state(page, (S) => S.map.levels.reduce((n, l) => n + Object.values(l.tiles).filter((t) => t.h < 0).length, 0));
        const casts = () => state(page, (S) => S.timeline.filter((e) => e.type === 'cast' && e.spell === 'earthquake').length);
        const pair = (edge, by) => { const k = edge.map((s) => s.split(',').map(Number)), ends = [k.reduce((a, b) => (by(b) < by(a) ? b : a)), k.reduce((a, b) => (by(b) > by(a) ? b : a))]; return ends.map(([q, r]) => ({ q, r })); };
        const centre = { q: 0, r: 0 };
        // A harmful cast outside a fight only starts one: the fight is started with a rat far from the circle and the turns are ended until it is the caster's.
        const myTurn = async (who) => {
          const cur = () => page.evaluate(async () => (await import('./shared/engine.js')).current(window.hextable.state));
          const id = await state(page, (S, n) => Object.values(S.entities).find((e) => e.name === n).id, who);
          for (let i = 0; i < 30; i++) {
            await idle();
            const c = await cur();
            if (c === id) break;
            await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), c);
            await wait(page, async (x) => (await import('./shared/engine.js')).current(window.hextable.state) !== x, c, 15000);
            await sleep(400);
          }
          await idle();
          if ((await cur()) !== id) throw new Error(`it did not become ${who}'s turn`);
          return id;
        };

        await run.do('a wide meadow, two level 17 wizards with Earthquake standing out of the circle', async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async () => {
            const o = {}, N = 46; for (let q = -N; q <= N; q++) for (let r = Math.max(-N, -q - N); r <= Math.min(N, -q + N); r++) o[`${q},${r}`] = { t: 'grass' };
            const { newMap } = await import('./shared/map.js');
            await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'meadow', name: 'Meadow', starts: [{ q: -40, r: 0 }, { q: -40, r: 1 }, { q: -40, r: 2 }, { q: -40, r: 3 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] }) });
          });
          await wait(page, () => window.hextable.state.map.id === 'meadow');
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            h.act({ type: 'setting', key: 'autoEngage', value: false });
            for (const [n, at] of [['Ilse', { q: -36, r: 0, z: 0 }], ['Mira', { q: -36, r: 3, z: 0 }]]) h.act({ type: 'addCharacter', record: D.derive({ name: n, class: 'wizard', level: 17, abilities: { str: 8, dex: 14, con: 14, int: 20, wis: 12, cha: 10 }, skills: [], spells: ['earthquake'] }).record, at });
          });
          await wait(page, () => ['Ilse', 'Mira'].every((n) => Object.values(window.hextable.state.entities).some((e) => e.name === n)));
          // everyone else leaves the circle's ground too (the party's starting characters), so no cast has a foe or a friend to wait for
          await page.evaluate(() => { const S = window.hextable.state; Object.values(S.entities).filter((e) => !['Ilse', 'Mira'].includes(e.name) && e.pos && Math.max(Math.abs(e.pos.q), Math.abs(e.pos.r), Math.abs(e.pos.q + e.pos.r)) < 24).forEach((e, i) => window.hextable.act({ type: 'place', actor: e.id, to: { q: -40, r: 8 + i } })); });
          await idle();
          const ilse = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Ilse').id);
          await spawnNear(page, 'rat', { near: ilse, radius: 6, min: 4, sightFrom: ilse, range: 50, name: 'Mote' });
          await page.evaluate((id) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[id].pos, radius: 12 }), ilse);
          await wait(page, () => !!window.hextable.state.encounter, null, 8000);
          await closePanels(page);
          await myTurn('Ilse');
          await chip(page, 'Ilse');
        });

        let before;
        await run.do('arm Earthquake and tap the centre: the circle\'s edge is lit and the hint asks for fissure 1 of up to 6, with Done, Undo last and Skip', async () => {
          before = await dropped();
          await arm('earthquake');
          await closePanels(page);
          await tapHex(centre);
          await wait(page, () => /fissure 1 of up to 6/.test(document.getElementById('hint-text')?.textContent ?? ''), null, 8000);
          const v = await view();
          if (v.edge.length < 30 || v.bad) throw new Error(`the edge is not lit: ${JSON.stringify({ ...v, edge: v.edge.length })}`);
          for (const s of ['#fissure-bar', '#fissure-undo', '#fissure-skip', '#hint-go']) if (!(await shown(page, s))) throw new Error(`${s} is not shown`);
          if (!(await page.evaluate(() => document.getElementById('fissure-undo').disabled))) throw new Error('Undo last is on with nothing named');
          if (!/Done/.test(await page.textContent('#hint-go'))) throw new Error('the button is not Done');
          await shot('1-edge');
        });

        let ends;
        await run.do('a tap on a space that is not on the edge changes nothing; two taps on the edge name a fissure and light its band', async () => {
          await tapHex({ q: 5, r: 3 });
          await sleep(300);
          let v = await view();
          if (v.kind !== 'spell' || v.named || v.from) throw new Error(`an inner tap named something: ${JSON.stringify({ ...v, edge: 0 })}`);
          ends = [pair(v.edge, (c) => c[0]), pair(v.edge, (c) => c[1])];
          await tapHex(ends[0][0]);
          await wait(page, () => window.hextable.mode.fiss?.from);
          v = await view();
          if (!/where it ends/.test(v.hint) || !(await page.evaluate(() => !document.getElementById('fissure-undo').disabled))) throw new Error(`a start: ${JSON.stringify({ ...v, edge: 0 })}`);
          await tapHex(ends[0][1]);
          await wait(page, () => window.hextable.mode.fiss?.list.length === 1);
          v = await view();
          if (!/1 fissure named.*Fissure 2 of up to 6/.test(v.hint) || v.area < 20 || v.bad) throw new Error(`one fissure: ${JSON.stringify({ ...v, edge: 0 })}`);
          await shot('2-one');
        });

        await run.do('a second pair, Undo last takes it back, the pair again: two fissures named', async () => {
          await tapHex(ends[1][0]); await tapHex(ends[1][1]);
          await wait(page, () => window.hextable.mode.fiss?.list.length === 2);
          const both = (await view()).area;
          await press('#fissure-undo');
          await wait(page, () => window.hextable.mode.fiss?.list.length === 1);
          if ((await view()).area >= both) throw new Error('Undo last did not take the second band off');
          await tapHex(ends[1][0]); await tapHex(ends[1][1]);
          await wait(page, () => window.hextable.mode.fiss?.list.length === 2);
          const v = await view();
          if (!/2 fissures named.*Fissure 3 of up to 6/.test(v.hint) || v.area !== both) throw new Error(`two fissures: ${JSON.stringify({ ...v, edge: 0 })} want ${both} cells`);
          await shot('3-two');
        });

        await run.do('Done casts with both: the cast is made, and when her turn ends the trenches open (tiles lower than before)', async () => {
          const c0 = await casts();
          await press('#hint-go');
          await wait(page, () => window.hextable.state.timeline.some((e) => e.type === 'cast' && e.spell === 'earthquake'), null, 15000);
          await idle();
          if ((await casts()) !== c0 + 1) throw new Error('no cast');
          await wait(page, () => window.hextable.mode.kind !== 'spell', null, 8000);
          const now = await dropped();
          if (now !== before) throw new Error(`the ground dropped at the cast, before the turn ended: ${before} -> ${now}`);
          const who = await state(page, (S) => S.encounter.order[S.encounter.turn].id);
          await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), who);
          await wait(page, (b) => window.hextable.state.map.levels.reduce((n, l) => n + Object.values(l.tiles).filter((t) => t.h < 0).length, 0) > b, before, 15000);
          await idle();
          const after = await dropped();
          if (after < before + 20) throw new Error(`the ground did not drop: ${before} -> ${after} tiles lower than their base`);
          if (await shown(page, '#fissure-bar')) throw new Error('the fissure buttons are still up');
          await page.evaluate(async () => { const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld({ q: 0, r: 0 }); R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 40; });
          await sleep(800);
          await shot('4-trenches');
          before = after;
        });

        await run.do('a second caster: tap the centre, Skip casts with none and no tile changes', async () => {
          await closePanels(page);
          await myTurn('Mira');
          await chip(page, 'Mira');
          const c0 = await casts();
          await arm('earthquake');
          await closePanels(page);
          await tapHex(centre);
          await wait(page, () => /fissure 1 of up to 6/.test(document.getElementById('hint-text')?.textContent ?? ''), null, 8000);
          await press('#fissure-skip');
          await wait(page, () => window.hextable.state.timeline.filter((e) => e.type === 'cast' && e.spell === 'earthquake').length > 0 && window.hextable.mode.kind !== 'spell', null, 15000);
          await idle();
          if ((await casts()) !== c0 + 1) throw new Error('no second cast');
          const who = await state(page, (S) => S.encounter.order[S.encounter.turn].id);
          await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), who);
          await idle(); await sleep(500);
          const now = await dropped();
          if (now !== before) throw new Error(`Skip opened fissures: ${before} -> ${now}`);
        });

        await run.do('Cancel leaves the aim without casting', async () => {
          await myTurn('Ilse');
          await chip(page, 'Ilse');
          await arm('earthquake');
          await closePanels(page);
          await tapHex(centre);
          await wait(page, () => /fissure 1 of up to 6/.test(document.getElementById('hint-text')?.textContent ?? ''), null, 8000);
          const c0 = await casts();
          await press('#hint-cancel');
          await wait(page, () => window.hextable.mode.kind !== 'spell');
          if ((await casts()) !== c0) throw new Error('Cancel cast');
          if (await shown(page, '#fissure-bar')) throw new Error('the fissure buttons are still up after Cancel');
        });
      } finally { await ctx.close(); }
    });
  }
}
