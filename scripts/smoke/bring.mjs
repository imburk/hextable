import { sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip } from './lib.mjs';

// ---------- who comes with Dimension Door (issue #1088, DEBT T137 (1)) ----------
// A level 7 wizard with Dimension Door, a fighter beside her and a second one 30 ft off. Armed, a tap on a space the engine takes marks it; the hint then asks who comes, within 5 ft: only the near
// fighter is lit; a tap on the far one is refused in the engine's words; a tap on the near one names her and the button reads Done. `bringTom` sends the cast with her (both stand at the new place);
// otherwise the button reads Bring nobody and only the wizard goes. No page error.
async function bring(browser, url, label, opts, bringTom) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-bring${bringTom ? '' : '-nobody'}-${n}.png` }); };
      const view = () => page.evaluate(() => { const h = window.hextable, R = h.R, hl = (R.inner ?? R).hl, go = document.getElementById('hint-go'); return { hint: document.getElementById('hint-text')?.textContent, die: document.getElementById('btn-menu').classList.contains('waiting'), dest: h.mode.dest ?? null, bring: h.mode.bring ?? [], allies: hl.allies ?? [], go: go.hidden ? null : go.textContent, goH: go.hidden ? 0 : go.getBoundingClientRect().height }; });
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
      let ria, tom, far, dest;

      await run.do('a level 7 wizard with Dimension Door, a fighter beside her and one 30 ft away', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const mk = (name, cls, level, spells) => D.derive({ name, class: cls, level, abilities: { str: 14, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: [], spells }).record;
          // The valley is random: a fixed hex may be rock or water, and the engine then stands the creature on the nearest open one, which can leave Tom two hexes from Ria. So look for the
          // trio first (on a copy of the game): Ria on a hex, Tom on a hex beside her, Far on one 30 ft off, each placed exactly where asked; nearest to the old spot first.
          const G = (await import('./shared/grid.js')).gridOf(h.state.map), sp = await import('./shared/engine.js'), S0 = h.state;
          const recs = [mk('Ria', 'wizard', 7, ['dimension-door']), mk('Tom', 'fighter', 7, []), mk('Far', 'fighter', 7, [])];
          const open = (x) => !!S0.map.levels[0].tiles[`${x.q},${x.r}`];
          const placed = (S, i, x) => { const e = Object.values(S.entities).find((c) => c.name === recs[i].name); return !!e && e.pos.q === x.q && e.pos.r === x.r && (e.pos.z ?? 0) === 0; };
          const tries = (G.range({ q: -4, r: 3 }, 12)).filter(open).sort((a, b) => G.dist(a, { q: -4, r: 3 }) - G.dist(b, { q: -4, r: 3 }));
          let trio = null;
          for (const a of tries) {
            for (const t of G.range(a, 1).filter((x) => open(x) && G.dist(x, a) === 1)) for (const f of G.range(a, 6).filter((x) => open(x) && G.dist(x, a) === 6 && G.dist(x, t) > 1)) {
              const S = structuredClone(S0); let ok = true;
              for (const [i, x] of [a, t, f].entries()) { const r = sp.apply(S, { type: 'addCharacter', record: recs[i], at: { ...x, z: 0 } }, { role: 'dm' }); if (!r.ok || !placed(r.state ?? S, i, x)) { ok = false; break; } }
              if (ok) { trio = [a, t, f]; break; }
            }
            if (trio) break;
          }
          if (!trio) throw new Error('no open ground on this map for a wizard, a fighter beside her and one 30 ft away');
          for (const [i, x] of trio.entries()) h.act({ type: 'addCharacter', record: recs[i], at: { ...x, z: 0 } });
        });
        await wait(page, () => ['Ria', 'Tom', 'Far'].every((n) => Object.values(window.hextable.state.entities).some((e) => e.name === n)));
        [ria, tom, far] = await state(page, (S) => ['Ria', 'Tom', 'Far'].map((n) => Object.values(S.entities).find((e) => e.name === n).id));
        // a space several hexes from Ria that the engine takes with Tom named (found by asking it, as the aim does)
        dest = await page.evaluate(async ([r, t]) => {
          const h = window.hextable, S = h.state, e = S.entities[r], G = (await import('./shared/grid.js')).gridOf(S.map), sp = await import('./shared/engine.js');
          const ok = (x) => sp.apply(structuredClone(S), { type: 'cast', actor: r, spell: 'dimension-door', hex: x, targets: [t] }, { role: 'dm' }).ok;
          for (const n of [6, 5, 7, 8, 4, 9]) { const f = G.range(e.pos, n).filter((x) => G.dist(x, e.pos) === n && S.map.levels[0].tiles[`${x.q},${x.r}`]).find(ok); if (f) return f; }
          return null;
        }, [ria, tom]);
        if (!dest) throw new Error('no space near Ria that the engine takes with Tom');
        await closePanels(page);
        await chip(page, 'Ria');
      });

      await run.do('Dimension Door armed, a space tapped: the hint asks who comes, only Tom is lit', async () => {
        await panelTab(page, 'spells');
        await page.click('#ap-spells [data-row="spell:dimension-door"]');
        await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'dimension-door');
        await closePanels(page);
        await tapHex(dest);
        await wait(page, () => !!window.hextable.mode.dest);
        await sleep(300);
        const v = await view();
        if (!/Tap one creature within 5 ft to bring/.test(v.hint) || v.go !== 'Bring nobody' || !v.die || v.allies.length !== 1 || v.allies[0] !== tom) throw new Error(`who comes: ${JSON.stringify(v)}`);
        if (touch && v.goH < 40) throw new Error(`the button is too small for a thumb: ${v.goH}px`);
        await shot('1-asked');
      });

      await run.do('a tap on the far fighter is refused in the engine\'s words and changes nothing', async () => {
        await page.evaluate(([f]) => { document.getElementById('toast')?.replaceChildren(); }, [far]);
        await tapHex(await state(page, (S, i) => S.entities[i].pos, far));
        await sleep(300);
        const v = await view(), t = await page.evaluate(() => document.getElementById('toast')?.textContent ?? '');
        if (v.bring.length || !/within 5 ft|away/.test(t)) throw new Error(`far tap: ${JSON.stringify({ v, t })}`);
        await shot('2-far-refused');
        await wait(page, () => document.getElementById('toast')?.hidden !== false, null, 10000);       // the toast would cover the next tap
      });

      if (bringTom) {
        await run.do('a tap on Tom names her: the button reads Done', async () => {
          await tapHex(await state(page, (S, i) => S.entities[i].pos, tom));
          await wait(page, () => (window.hextable.mode.bring ?? []).length === 1);
          const v = await view();
          if (v.go !== 'Done' || !/bringing Tom/.test(v.hint)) throw new Error(`named: ${JSON.stringify(v)}`);
          await shot('3-named');
        });
      }

      await run.do(bringTom ? 'Done casts it with Tom: both stand within 5 ft of the new space' : 'Bring nobody casts it alone: Tom stays', async () => {
        await sleep(500);
        await page.click('#hint-go');
        await wait(page, ([id, d]) => { const p = window.hextable.state.entities[id].pos; return p.q === d.q && p.r === d.r; }, [ria, dest], 15000);
        const where = await page.evaluate(async ([t, d]) => { const S = window.hextable.state, G = (await import('./shared/grid.js')).gridOf(S.map); return G.dist(S.entities[t].pos, d); }, [tom, dest]);
        if (bringTom ? where < 1 || where > 1 : where < 3) throw new Error(`Tom is ${where} from the new space`);
        const sent = await state(page, (S) => S.timeline.filter((e) => e.type === 'cast' && e.spell === 'dimension-door').length);
        if (sent !== 1) throw new Error(`${sent} casts`);
        await wait(page, () => window.hextable.mode.kind !== 'spell', null, 8000);
        await shot('4-landed');
      });
    } finally { await ctx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=bring.
export default async function (browser, url) {
  await bring(browser, url, 'who comes with Dimension Door at 1280x800', { viewport: { width: 1280, height: 800 } }, true);
  await bring(browser, url, 'nobody comes with Dimension Door at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, false);
  await bring(browser, url, 'who comes with Dimension Door at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, true);
}
