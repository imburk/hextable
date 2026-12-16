import { scenario, wait, calm, state, open, playSolo, tapAt, onCanvas, closePanels, viewStill, panelTab, spawnNear, settle } from './lib.mjs';

// ---------- #1856: a foe that cannot be struck from here: the game offers the walk to it ----------
// A level 5 fighter with a longsword, a goblin two hexes off with a short wall between them, in a fight on the fighter's turn. The longsword armed, the bar names the foe and the walk ("a wall is between. Walk N ft to reach it") with a Walk button.
// A tap on the foe (or Walk) lights the path and the hex and moves nothing; the next walks, and never strikes: the attack is armed again, the foe marked, and one more tap (or Enter) strikes.
// The desktop run does all of it by keys: V marks the foe, Enter shows the walk, Enter walks, Enter strikes.

async function scene(browser, url, label, opts, keys, dist) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); run.watch(page);
      const shot = (n) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/walkup-${touch ? 'phone' : 'desk'}-${n}.png` }).catch(() => {}) : null);
      let hero, goblin;
      const hint = () => page.textContent('#hint-text');
      const toast = () => page.evaluate(() => { const t = document.getElementById('toast'); return t.hidden ? '' : t.textContent; });
      const posOf = (id) => state(page, (S, i) => S.entities[i].pos, id);
      const tapFoe = async () => {
        await page.evaluate(async (i) => { const H = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = H.toWorld(window.hextable.state.entities[i].pos); R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 20; }, goblin);
        await settle(page, goblin);
        const pt = await page.evaluate((i) => { const b = window.hextable.R.bodyOf(i); return b ? { x: b.x, y: (b.y + b.head.y) / 2 } : window.hextable.R.screenOf(window.hextable.state.entities[i].pos); }, goblin);
        if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`the goblin is not where a tap can reach it: ${JSON.stringify(pt)}`);
        await tapAt(page, touch, pt.x, pt.y);
      };

      await run.do('a fighter, a goblin beside her or two hexes off, a short wall between them, a fight on her turn', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const rec = D.derive({ name: 'Wen', class: 'fighter', level: 5, abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 10 }, skills: ['athletics', 'perception'], weapons: ['longsword'] }).record;
          h.act({ type: 'addCharacter', record: rec, at: { q: 0, r: 0, z: 0 } });
          document.getElementById('dm-auto').checked = false;
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Wen'));
        hero = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Wen').id);
        await page.evaluate(() => { const h = window.hextable; for (const e of Object.values(h.state.entities)) if (e.side === 'foe') h.act({ type: 'remove', actor: e.id }); });
        await wait(page, () => !Object.values(window.hextable.state.entities).some((e) => e.side === 'foe'));
        goblin = await spawnNear(page, 'goblin-warrior', { near: hero, min: dist, radius: dist });
        await page.evaluate(async ([H, F]) => {       // a wall across the line, short enough to walk round
          const h = window.hextable, G = (await import('./shared/grid.js')).gridOf(h.state.map), a = h.state.entities[H].pos, b = h.state.entities[F].pos;
          const p = G.center(a), c = G.center(b), side = Math.hypot(G.center({ q: a.q + 1, r: a.r })[0] - p[0], G.center({ q: a.q + 1, r: a.r })[1] - p[1]), m = [(p[0] + c[0]) / 2, (p[1] + c[1]) / 2];
          const len = Math.hypot(c[0] - p[0], c[1] - p[1]) || 1, n = [-(c[1] - p[1]) / len, (c[0] - p[0]) / len], k = side * 1.1;
          h.act({ type: 'mapEdit', ops: [{ op: 'wall', wall: { id: 'walk-wall', kind: 'wall', level: h.state.map.levels[0].id, a: [m[0] + n[0] * k, m[1] + n[1] * k], b: [m[0] - n[0] * k, m[1] - n[1] * k] } }] });
        }, [hero, goblin]);
        await wait(page, () => window.hextable.state.map.walls.some((w) => w.id === 'walk-wall'));
        await page.evaluate(([H, F]) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[F].pos }), [hero, goblin]);
        await wait(page, () => window.hextable.waiting === 0 && window.hextable.state.encounter, null, 20000);
        for (let i = 0; i < 30; i++) {
          const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
          if (cur === hero) break;
          await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur);
          await wait(page, () => window.hextable.waiting === 0, null, 20000);
        }
        await calm(page); await closePanels(page);
        await page.evaluate((i) => window.hextable.select(i), hero);
      });

      await run.do('the longsword armed: the bar names the foe, the wall and the walk, with a Walk button', async () => {
        await panelTab(page, 'attacks');
        const row = page.locator('#ap-attacks [data-row="atk:longsword"]');
        await (touch ? row.tap() : row.click());
        await wait(page, () => window.hextable.mode.kind === 'attack');
        await closePanels(page); await viewStill(page).catch(() => {});
        await wait(page, () => /Walk \d+ ft to reach it/.test(document.getElementById('hint-text').textContent), null, 8000).catch(async () => { throw new Error(`the bar says: ${await hint()}`); });
        const t = await hint(), b = await page.evaluate(() => { const g = document.getElementById('hint-go'); return { hidden: g.hidden, text: g.textContent, h: g.getBoundingClientRect().height }; });
        if (!(dist === 1 ? /a wall is between\. Walk/ : /out of reach\. Walk/).test(t) || b.hidden || !/^Walk \d+ ft$/.test(b.text) || b.h < 40) throw new Error(`offer: ${JSON.stringify({ t, b })}`);
        await shot('1-offer');
      });

      let from, tl;
      await run.do(keys ? 'V marks the foe, Enter lights the path and the hex and moves nothing' : 'a tap on the foe lights the path and the hex and moves nothing', async () => {
        from = await posOf(hero); tl = await state(page, (S) => S.timeline.length);
        if (keys) { await page.evaluate(() => document.activeElement?.blur?.()); await page.keyboard.press('v'); await wait(page, () => /Marked: /.test(document.getElementById('hint-text').textContent), null, 4000); await page.keyboard.press('Enter'); }
        else await tapFoe();
        await wait(page, () => /to the lit hex/.test(document.getElementById('hint-text').textContent), null, 6000).catch(async () => { throw new Error(`the bar says: ${await hint()} toast "${await toast()}"`); });
        const hl = await page.evaluate(() => { const I = window.hextable.R.inner ?? window.hextable.R; return { area: (I.hl.area ?? []).length, range: (I.hl.range ?? []).length, kind: window.hextable.mode.kind }; });
        const now = await posOf(hero), tl2 = await state(page, (S) => S.timeline.length);
        if (hl.kind !== 'attack' || hl.area < 1 || now.q !== from.q || now.r !== from.r || tl2 !== tl) throw new Error(`shown: ${JSON.stringify({ hl, now, from, tl, tl2 })}`);
        await shot('2-shown');
      });

      await run.do(keys ? 'Enter walks, and the longsword is armed again with the foe marked' : 'the next tap walks; the longsword is armed again with the foe marked', async () => {
        if (keys) await page.keyboard.press('Enter'); else await tapFoe();
        await wait(page, ([f, id]) => { const p = window.hextable.state.entities[id].pos; return p.q !== f.q || p.r !== f.r; }, [from, hero], 8000);
        await calm(page);
        await wait(page, () => window.hextable.mode.kind === 'attack' && /Marked: /.test(document.getElementById('hint-text').textContent), null, 6000).catch(async () => { throw new Error(`after the walk: mode ${await page.evaluate(() => window.hextable.mode.kind)}, bar "${await hint()}"`); });
        const n = await state(page, (S) => S.timeline.filter((e) => e.type === 'attack').length);
        if (n !== 0) throw new Error('the walk struck by itself');
        await shot('3-armed');
      });

      await run.do(keys ? 'Enter strikes' : 'one more tap strikes', async () => {
        const n0 = await state(page, (S) => JSON.stringify(S.timeline).split('"type":"attack"').length - 1);
        if (keys) await page.keyboard.press('Enter'); else await tapFoe();
        await wait(page, (n) => JSON.stringify(window.hextable.state.timeline).split('"type":"attack"').length - 1 > n, n0, 8000).catch(async () => { throw new Error(`no strike: bar "${await hint()}" toast "${await toast()}"`); });
      });
    } finally { await ctx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=walkup.
export default async function (browser, url) {
  await scene(browser, url, 'a foe behind a wall is walked to and struck at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, false, 2);
  await scene(browser, url, 'a foe behind a wall is walked to and struck by keys alone at 1280x800', { viewport: { width: 1280, height: 800 } }, true, 1);
}
