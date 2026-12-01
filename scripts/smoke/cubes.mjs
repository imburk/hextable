import { spawnNear, sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip, tapDie } from './lib.mjs';

// ---------- Cubes the caster joins, client (issue #1111, engine #1109) ----------
// A level 15 druid in an open meadow, in a fight. Fire Storm: a tap on a space puts a cube there ("n of 10 cubes"), a tap on a placed cube takes it off, a cube that touches no other is warned about (the die stays lit),
// the die casts `cubes` in order; the cast event's cells are the union of the three cubes the engine lays. SMOKE_SHOTS saves screenshots.
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];

export default async function cubes(browser, url) {
  for (const [name, opts] of SIZES) {
    await scenario(`Fire Storm's cubes at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/cubes-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const view = () => page.evaluate(() => { const h = window.hextable, hl = (h.R.inner ?? h.R).hl; return { hint: document.getElementById('hint-text')?.textContent, die: document.getElementById('btn-menu').classList.contains('waiting'), cubes: (h.mode.cubes ?? []).length, area: hl.area?.length ?? 0, bad: !!hl.areaBad }; });
        const aim = (h) => page.evaluate(async (t) => {
          const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t);
          R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22;
        }, h);
        const tapHex = async (h) => {
          await aim(h);
          await sleep(600);
          const pt = await page.evaluate((t) => window.hextable.R.screenOf(t), h); if (process.env.SMOKE_SHOTS && !(pt && (await onCanvas(page, pt.x, pt.y)))) await page.screenshot({ path: process.env.SMOKE_SHOTS + '/cubes-miss.png' });
          if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`hex ${JSON.stringify(h)} is not on screen where a tap can reach it: ${JSON.stringify(pt)}`);
          await tapAt(page, touch, pt.x, pt.y);
        };
        const choose = (group, v) => page.evaluate(([g, x]) => { const b = document.querySelector(`#ap-choices [data-ch="${g}"][data-v="${x}"]`); if (!b) throw new Error(`no option ${g}/${x}`); b.click(); }, [group, v]);
        const casts = (id) => state(page, (S, sp) => S.timeline.filter((e) => e.type === 'cast' && e.spell === sp).length, id);
        const idle = () => wait(page, () => !window.hextable.timeline.busy(), null, 20000);
        const arm = async (id) => {
          await panelTab(page, 'spells');
          await page.click(`#ap-spells [data-row="spell:${id}"]`);
          await wait(page, (i) => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === i, id);
          await sleep(400);
        };
        const cells = (id) => page.evaluate((sp) => { const ev = window.hextable.state.timeline.filter((x) => x.type === 'cast' && x.spell === sp).pop(); return ev ? (ev.hexes ?? []).map((h) => (typeof h === 'string' ? h : `${h.q},${h.r}`)) : null; }, id);       // the cells the cast laid
        // What each cube alone lays, as the engine does (the same aimArea the screen asks), as keys.
        const lay = (cs) => page.evaluate(async (list) => {
          const E = await import('./shared/engine.js'), h = window.hextable, S = h.state, e = Object.values(S.entities).find((x) => x.name === 'Tam'), sp = (await import('./shared/content/index.js')).SPELLS['fire-storm'];
          const keys = new Set(); for (const c of list) for (const x of E.aimArea(S, e, sp.name, { ...sp.area, count: undefined }, sp.range, c, undefined, { player: false }).hexes) keys.add(`${x.q},${x.r}`);
          return [...keys];
        }, cs);
        // A harmful cast outside a fight only starts one (and waits for the caster's turn): the fight is started here and the turns are ended until it is the druid's.
        const myTurn = async (again) => {
          const cur = () => page.evaluate(async () => (await import('./shared/engine.js')).current(window.hextable.state));
          const tam = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Tam').id);
          if (!(await state(page, (S) => !!S.encounter))) {
            await spawnNear(page, 'rat', { near: tam, radius: 6, min: 4, sightFrom: tam, range: 50, name: 'Mote' }); await page.evaluate((id) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[id].pos }), tam); await wait(page, () => !!window.hextable.state.encounter); }
          for (let i = 0; i < 30; i++) {
            await idle();
            const c = await cur();
            if (c === tam && !again) break;
            again = false;
            await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), c);
            await wait(page, async (x) => (await import('./shared/engine.js')).current(window.hextable.state) !== x, c, 15000);
            await sleep(500);
          }
          await idle();
          if ((await cur()) !== tam) throw new Error('it did not become the druid\'s turn');
        };
        const cubes = [{ q: 0, r: 0 }, { q: 2, r: 0 }, { q: 1, r: 2 }];

        await run.do('an open meadow, a druid with Fire Storm', async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async () => {
            const o = {}, N = 14; for (let q = -N; q <= N; q++) for (let r = Math.max(-N, -q - N); r <= Math.min(N, -q + N); r++) o[`${q},${r}`] = { t: 'grass' };
            const { newMap } = await import('./shared/map.js');
            await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'meadow', name: 'Meadow', starts: [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 0, r: 1 }, { q: -1, r: 1 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] }) });
          });
          await wait(page, () => window.hextable.state.map.id === 'meadow');
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            h.act({ type: 'addCharacter', record: D.derive({ name: 'Tam', class: 'druid', level: 15, abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 20, cha: 10 }, skills: [], spells: ['fire-storm'] }).record, at: { q: -4, r: 3, z: 0 } });
          });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Tam'));
          await closePanels(page);
          await chip(page, 'Tam');
        });

        await run.do('Fire Storm: taps put cubes down, a cube with no neighbour is warned about, a tap on a placed cube takes it off', async () => {
          await myTurn(false);
          await chip(page, 'Tam');
          await arm('fire-storm');
          await closePanels(page);
          let v = await view();
          if (!/tap a space for each cube/.test(v.hint)) throw new Error(`before: ${JSON.stringify(v)}`);
          await tapHex(cubes[0]);
          await wait(page, () => window.hextable.mode.cubes?.length === 1);
          v = await view();
          if (!v.die || !/1 of 10 cubes/.test(v.hint) || v.area < 4) throw new Error(`one cube: ${JSON.stringify(v)}`);
          await tapHex({ q: 11, r: -6 });                       // far from the first: a cube that touches no other
          await wait(page, () => window.hextable.mode.cubes?.length === 2);
          v = await view();
          if (!v.die || !/touch(es)? no other/.test(v.hint)) throw new Error(`loose: ${JSON.stringify(v)}`);
          await tapHex({ q: 11, r: -6 });                       // its space again takes it off
          await wait(page, () => window.hextable.mode.cubes?.length === 1);
          await tapHex(cubes[1]); await wait(page, () => window.hextable.mode.cubes?.length === 2);
          await tapHex(cubes[2]); await wait(page, () => window.hextable.mode.cubes?.length === 3);
          v = await view();
          const want = (await lay(cubes)).length;
          if (!v.die || v.bad || !/3 of 10 cubes/.test(v.hint) || /touch/.test(v.hint) || v.area !== want) throw new Error(`three cubes: ${JSON.stringify(v)} want ${want} cells`);
          await shot('1-cubes');
        });

        await run.do('the die casts the cubes: the cast event\'s cells are the union', async () => {
          await idle();
          await tapDie(page, touch);
          await wait(page, () => window.hextable.state.timeline.some((e) => e.type === 'cast' && e.spell === 'fire-storm'), null, 15000);
          await idle();
          const got = await cells('fire-storm'), want = await lay(cubes);
          if (!got || got.slice().sort().join(' ') !== want.slice().sort().join(' ')) throw new Error(`cast cells ${JSON.stringify(got)} != union ${JSON.stringify(want)}`);
          await wait(page, () => window.hextable.mode.kind !== 'spell', null, 8000);
          await shot('2-cast');
        });
      } finally { await ctx.close(); }
    });
  }
}
