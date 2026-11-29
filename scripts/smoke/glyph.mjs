import { sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip, tapDie } from './lib.mjs';

// ---------- Glyph of Warding, client (issue #958, spec C3) ----------
// A level 5 wizard with Glyph of Warding in an open meadow. The spell's choices (when it goes off, how near, for whom, which kinds, the damage type) are on the sheet. Two taps put the glyph on two touching cells,
// the die casts it: two `found` glyph objects stand and the slot is spent. Then a member of the party is walked onto one (the engine keeps monsters off glyph cells, DEBT W75 (2)): the rune goes off, both cells are spent and the glyph's effect has ended.
// SMOKE_SHOTS saves screenshots.
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];

export default async function glyph(browser, url) {
  for (const [name, opts] of SIZES) {
    await scenario(`Glyph of Warding at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/glyph-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const view = () => page.evaluate(() => { const h = window.hextable, hl = (h.R.inner ?? h.R).hl; return { hint: document.getElementById('hint-text')?.textContent, die: document.getElementById('btn-menu').classList.contains('waiting'), mode: h.mode.kind, cells: (h.mode.cells ?? []).length, area: hl.area?.length ?? 0, bad: !!hl.areaBad }; });
        const aim = (h) => page.evaluate(async (t) => {
          const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t);
          R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 18;
        }, h);
        const tapHex = async (h) => {
          await aim(h);
          await sleep(600);
          const pt = await page.evaluate((t) => window.hextable.R.screenOf(t), h);
          if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`hex ${JSON.stringify(h)} is not on screen where a tap can reach it: ${JSON.stringify(pt)}`);
          await tapAt(page, touch, pt.x, pt.y);
        };
        const choose = (group, v) => page.evaluate(([g, x]) => { const b = document.querySelector(`#ap-choices [data-ch="${g}"][data-v="${x}"]`); if (!b) throw new Error(`no option ${g}/${x}`); b.click(); }, [group, v]);
        const groups = () => page.evaluate(() => Object.fromEntries([...document.querySelectorAll('#ap-choices [data-ch]')].map((b) => [b.dataset.ch, 1])));
        const idle = () => wait(page, () => !window.hextable.timeline.busy(), null, 20000);
        const glyphs = () => state(page, (S) => S.map.objects.filter((o) => o.def === 'glyph').map((o) => ({ at: `${o.at.q},${o.at.r}`, state: o.state })));
        let ria;

        await run.do('an open meadow, a wizard with Glyph of Warding', async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async () => {
            const o = {}, N = 14; for (let q = -N; q <= N; q++) for (let r = Math.max(-N, -q - N); r <= Math.min(N, -q + N); r++) o[`${q},${r}`] = { t: 'grass' };
            const { newMap } = await import('./shared/map.js');
            await window.hextable.act({ type: 'loadMap', map: newMap({ id: 'meadow', name: 'Meadow', starts: [{ q: 0, r: 0 }, { q: 1, r: 0 }, { q: 0, r: 1 }, { q: -1, r: 1 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] }) });
          });
          await wait(page, () => window.hextable.state.map.id === 'meadow');
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            h.act({ type: 'setting', key: 'autoEngage', value: false });
            h.act({ type: 'addCharacter', record: D.derive({ name: 'Ria', class: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: [], spells: ['glyph-of-warding'] }).record, at: { q: -4, r: 3, z: 0 } });
          });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ria'));
          ria = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Ria').id);
          await closePanels(page);
          await chip(page, 'Ria');
        });

        await run.do('Glyph of Warding armed: the sheet offers when it goes off, for whom, which kinds and the damage type; a nearer trigger asks how near', async () => {
          await panelTab(page, 'spells');
          await page.click('#ap-spells [data-row="spell:glyph-of-warding"]');
          await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'glyph-of-warding');
          await sleep(400);
          let g = await groups();
          for (const k of ['on', 'who', 'gtypes', 'pick']) if (!g[k]) throw new Error(`no ${k} choice: ${JSON.stringify(g)}`);
          if (g.feet) throw new Error('a distance is asked before "near" is chosen');
          await shot('1-choices');
          await choose('on', 'near');
          await wait(page, () => window.hextable.mode.on === 'near');
          await sleep(200);
          g = await groups();
          if (!g.feet) throw new Error('no distance after "near"');
          await choose('on', 'enter');
          await wait(page, () => window.hextable.mode.on === 'enter');
          await choose('pick', 'cold');
          await wait(page, () => window.hextable.mode.choice === 'cold');
          await closePanels(page);
        });

        await run.do('two taps put it on two touching cells; the die waits and nothing was sent', async () => {
          await tapHex({ q: -3, r: 3 });
          await wait(page, () => window.hextable.mode.cells?.length === 1);
          let v = await view();
          if (!v.die || !/1 cell, goes off when a creature steps onto it/.test(v.hint) || v.area !== 1) throw new Error(`one cell: ${JSON.stringify(v)}`);
          await tapHex({ q: -3, r: 2 });
          await wait(page, () => window.hextable.mode.cells?.length === 2);
          v = await view();
          if (!v.die || !/2 cells/.test(v.hint) || v.area !== 2 || v.bad) throw new Error(`two cells: ${JSON.stringify(v)}`);
          if ((await glyphs()).length) throw new Error('a glyph was made before the die');
          await shot('2-two-cells');
        });

        await run.do('a cell out of reach is the engine\'s refusal in its words, and the die is not offered', async () => {
          await tapHex({ q: -3, r: 3 }); await wait(page, () => window.hextable.mode.cells?.length === 0);      // the first cell clears them all
          await tapHex({ q: 2, r: 3 }); await wait(page, () => window.hextable.mode.cells?.length === 1);
          const v = await view();
          if (v.die || !/Glyph of Warding: .*(reach|Touch)/.test(v.hint) || !v.bad) throw new Error(`refused: ${JSON.stringify(v)}`);
          await shot('3-refused');
          await tapHex({ q: 2, r: 3 }); await wait(page, () => window.hextable.mode.cells?.length === 0);
          await tapHex({ q: -3, r: 3 }); await wait(page, () => window.hextable.mode.cells?.length === 1);
          await tapHex({ q: -3, r: 2 }); await wait(page, () => window.hextable.mode.cells?.length === 2);
        });

        await run.do('the die casts it: two found glyphs stand, a slot is spent', async () => {
          await idle();
          const slots = await state(page, (S, id) => S.entities[id].slots[3], ria);
          await tapDie(page, touch);
          await wait(page, () => window.hextable.state.map.objects.filter((o) => o.def === 'glyph').length === 2, null, 15000);
          await idle();
          const g = await glyphs();
          if (g.length !== 2 || g.some((o) => o.state !== 'found') || g.map((o) => o.at).sort().join() !== '-3,2,-3,3') throw new Error(`glyphs: ${JSON.stringify(g)}`);
          const after = await state(page, (S, id) => S.entities[id].slots[3], ria);
          if (after !== slots - 1) throw new Error(`slots ${slots} -> ${after}`);
          await wait(page, () => window.hextable.mode.kind !== 'spell', null, 8000);
          await aim({ q: -3, r: 3 }); await sleep(600);
          await shot('4-cast');
        });

        await run.do('a creature walks onto one: the rune goes off, both cells are spent, the spell has ended', async () => {
          // The engine keeps its monsters off every glyph cell (DEBT W75 (2)), so a goblin cannot be walked onto one; a member of the party can.
          const id = await page.evaluate(async (me) => {
            const h = window.hextable, who = Object.values(h.state.entities).find((e) => e.side === 'party' && e.id !== me && e.kind === 'pc');
            await h.act({ type: 'place', actor: who.id, to: { q: -1, r: 3 } });
            return who.id;
          }, ria);
          await idle();
          await page.evaluate((g) => window.hextable.act({ type: 'move', actor: g, to: { q: -3, r: 3 } }), id);
          await wait(page, () => window.hextable.state.map.objects.filter((o) => o.def === 'glyph').every((o) => o.state === 'spent'), null, 20000);
          await idle();
          const r = await state(page, (S) => ({ went: S.timeline.some((e) => e.type === 'triggered'), fx: S.effects.some((x) => x.spell === 'glyph-of-warding'), hurt: S.timeline.some((e) => e.type === 'damage') }));
          if (!r.went || r.fx || !r.hurt) throw new Error(`rune: ${JSON.stringify(r)}`);
          await shot('5-spent');
        });
      } finally { await ctx.close(); }
    });
  }
}
