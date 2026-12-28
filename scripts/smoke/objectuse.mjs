import { sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closeMenu, panelTab, openTab, waitShown, chipPick } from './lib.mjs';

// ---------- using a map object from a distance (issue #1918) ----------
// A lever three hexes from the fighter, free roaming. One tap on it shows a card with "Pull"; one tap on that walks the hero to the nearest cell from which the engine lets it pull, and pulls: two taps in all
// (before: a tap walked the hero onto the lever's own cell, and the pull took the menu, the sheet, the Use tab and the row). Then a second lever four hexes off: the sheet's Use list holds it greyed with how far,
// and its row does the same walk and pull. Last, a hero standing on a lever's cell: a tap on the hero asks "the hero / the lever". At 1280x800 with a mouse and 390x844 with touch.
async function pass(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); run.watch(page);
      const shot = (n) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-objectuse-${n}.png` }) : null);
      const st = (id) => state(page, (S, i) => S.map.objects.find((o) => o.id === i)?.state, id);
      const heroPos = () => state(page, (S) => S.entities.fighter.pos);
      let taps = 0, cells;
      const look = async (hex) => {       // the camera over a hex; its page point
        await page.evaluate(async (t) => { const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t); R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22; }, hex);
        await sleep(700);
        const pt = await page.evaluate((t) => window.hextable.R.screenOf(t), hex);
        if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`hex ${JSON.stringify(hex)} is not where a tap can reach it: ${JSON.stringify(pt)}`);
        return pt;
      };
      const press = async (sel) => { taps++; await (touch ? page.locator(sel).tap() : page.locator(sel).click()); };

      await run.do('levers 3 and 4 hexes from the fighter, on free cells the fighter can walk to', async () => {
        await open(page, url); await playSolo(page);
        await closeMenu(page);
        cells = await page.evaluate(async () => {
          const w = await import('./shared/engine/world.js'), { gridOf } = await import('./shared/grid.js'), h = window.hextable, s = h.state, e = s.entities.fighter, G = gridOf(s.map);
          const reach = [...w.moveOptions(s, e, {}).values()].filter((r) => r.canStop !== false).map((r) => r.h);
          const occ = Object.values(s.entities).filter((x) => x.pos).map((x) => `${x.pos.q},${x.pos.r}`);
          const at = (d, not = []) => reach.filter((c) => G.dist(c, e.pos) === d && !occ.includes(`${c.q},${c.r}`) && !not.includes(`${c.q},${c.r}`)).sort((a, b) => (a.q - b.q) || (a.r - b.r))[0];
          const a = at(3), b = at(4, [`${a.q},${a.r}`]);
          h.act({ type: 'mapEdit', ops: [a, b].map((c, i) => ({ op: 'object', object: { id: `lev${i + 1}`, def: 'lever', level: s.map.levels[0].id, at: { q: c.q, r: c.r }, state: 'up', name: `Lever ${i + 1}` } })) });
          return { a: { q: a.q, r: a.r, z: a.z }, b: { q: b.q, r: b.r, z: b.z } };
        });
        await wait(page, () => window.hextable.state.map.objects.some((o) => o.id === 'lev2'));
        if (await state(page, (S) => !!S.encounter)) throw new Error('the pass needs a table out of a fight');
      });

      await run.do('one tap on the lever shows its card with Pull and what it takes to get there; the hero has not moved', async () => {
        const from = await heroPos(), pt = await look(cells.a);
        taps = 0; await tapAt(page, touch, pt.x, pt.y); taps++;
        await wait(page, () => !document.getElementById('use-card').hidden);
        const card = await page.evaluate(() => { const c = document.getElementById('use-card'); return { text: c.textContent.replace(/\s+/g, ' ').trim(), btn: [...c.querySelectorAll('button')].map((b) => ({ t: b.textContent.trim(), h: Math.round(b.getBoundingClientRect().height) })), r: c.getBoundingClientRect().toJSON() }; });
        if (!/Lever 1/.test(card.text) || !/Pull/.test(card.text) || !/walk \d+ ft first/.test(card.text)) throw new Error(`card says: ${card.text}`);
        if (card.btn.some((b) => b.h < 40)) throw new Error(`buttons under 40 px: ${JSON.stringify(card.btn)}`);
        if (card.r.left < 0 || card.r.right > (await page.evaluate(() => innerWidth)) || card.r.top < 0) throw new Error(`card is off screen ${JSON.stringify(card.r)}`);
        const now = await heroPos();
        if (now.q !== from.q || now.r !== from.r) throw new Error(`the tap moved the hero ${JSON.stringify(from)} -> ${JSON.stringify(now)}`);
        await shot('1-card');
      });

      await run.do('one tap on Pull walks the hero beside the lever and pulls it: two taps in all, and the hero never stood on the lever', async () => {
        await press('#use-card [data-verb="pull"]');
        await wait(page, () => window.hextable.state.map.objects.find((o) => o.id === 'lev1').state === 'down', null, 15000);
        if (taps !== 2) throw new Error(`${taps} taps`);
        const d = await page.evaluate(async () => { const { gridOf } = await import('./shared/grid.js'), s = window.hextable.state; return gridOf(s.map).dist(s.entities.fighter.pos, s.map.objects.find((o) => o.id === 'lev1').at); });
        if (d !== 1) throw new Error(`the hero stands ${d} hexes from the lever, not beside it`);
        if (!(await page.evaluate(() => document.getElementById('use-card').hidden))) throw new Error('the card is still open');
        await shot('2-pulled');
      });

      await run.do('the Use list holds the other lever greyed with how far, and its row walks and pulls', async () => {
        await panelTab(page, 'use');
        const row = await page.evaluate(() => { const r = document.querySelector('#ap-use [data-row="usefar:lev2:pull"]'); return r && { t: r.textContent.replace(/\s+/g, ' ').trim(), far: r.classList.contains('far'), off: r.getAttribute('aria-disabled') }; });
        if (!row) throw new Error('no row for the far lever');
        if (!/Lever 2, \d+ ft: walk and pull/.test(row.t) || !row.far || row.off !== 'false') throw new Error(`row: ${JSON.stringify(row)}`);
        await shot('3-use-list');
        await press('#ap-use [data-row="usefar:lev2:pull"]');
        await wait(page, () => window.hextable.state.map.objects.find((o) => o.id === 'lev2').state === 'down', null, 15000);
      });

      await run.do('a tap on a hero standing on a lever asks which was meant: the hero (selects him as before) or the lever (its card)', async () => {
        await closeMenu(page);
        // The companions follow the walk and may stand on the lever (#2255, g04): whoever is there is put on a free place first, and the fighter goes to the lever's own height.
        await page.evaluate(async (c) => {
          const w = await import('./shared/engine/world.js'), h = window.hextable, on = (x, k) => x.pos && x.pos.q === k.q && x.pos.r === k.r;
          for (const x of Object.values(h.state.entities).filter((e) => e.id !== 'fighter' && on(e, c))) {
            const s = h.state, free = [...w.moveOptions(s, x, {}).values()].filter((r) => r.canStop !== false).map((r) => r.h).find((k) => !on({ pos: k }, c) && !Object.values(s.entities).some((e) => on(e, k)));
            if (free) h.act({ type: 'place', actor: x.id, to: { q: free.q, r: free.r, z: free.z } });
          }
        }, cells.a);
        await wait(page, (c) => !Object.values(window.hextable.state.entities).some((e) => e.id !== 'fighter' && e.pos?.q === c.q && e.pos?.r === c.r), cells.a);
        await page.evaluate((c) => window.hextable.act({ type: 'place', actor: 'fighter', to: { q: c.q, r: c.r, z: c.z } }), cells.a);
        await wait(page, () => { const h = window.hextable.state, o = h.map.objects.find((x) => x.id === 'lev1'); return h.entities.fighter.pos.q === o.at.q && h.entities.fighter.pos.r === o.at.r; });
        const spot = await page.evaluate(() => window.hextable.R.bodyOf('fighter') ?? window.hextable.R.screenOf(window.hextable.state.entities.fighter.pos));
        await look(await heroPos());
        const body = await page.evaluate(() => window.hextable.R.bodyOf('fighter') ?? window.hextable.R.screenOf(window.hextable.state.entities.fighter.pos));
        void spot;
        await tapAt(page, touch, body.x, body.y);
        await wait(page, () => !document.getElementById('use-card').hidden);
        const text = await page.evaluate(() => document.getElementById('use-card').textContent);
        if (!/Which did you mean/.test(text) || !/Lever 1/.test(text)) throw new Error(`the card says: ${text}`);
        await shot('3b-which');
        await page.evaluate(() => document.querySelector('#use-card [data-pick="lev1"]').click());
        await wait(page, () => /Push back/.test(document.getElementById('use-card').textContent));
        await page.evaluate(() => document.querySelector('#use-card [data-close]').click());
        await tapAt(page, touch, body.x, body.y);
        await wait(page, () => /Which did you mean/.test(document.getElementById('use-card').textContent));
        await page.evaluate(() => document.querySelector('#use-card [data-hero]').click());
        await wait(page, () => document.getElementById('use-card').hidden && /selected/i.test(document.getElementById('toast').textContent));
      });

      await run.do('in a fight a lever more than a turn\'s walk away is told so: the card says it, a tap on Pull says it, and nothing moves', async () => {
        await closeMenu(page);
        await page.evaluate(async () => {
          const h = window.hextable, s = h.state, e = s.entities.fighter, { gridOf } = await import('./shared/grid.js'), G = gridOf(s.map);
          const far = Object.keys(s.map.levels[0].tiles).map((k) => k.split(',').map(Number)).map(([q, r]) => ({ q, r })).filter((c) => G.dist(c, e.pos) >= 12).sort((a, b) => G.dist(a, e.pos) - G.dist(b, e.pos))[0];
          h.act({ type: 'mapEdit', ops: [{ op: 'object', object: { id: 'lev3', def: 'lever', level: s.map.levels[0].id, at: far, state: 'up', name: 'Lever 3' } }] });
          h.act({ type: 'spawn', monster: 'goblin-minion', at: { q: e.pos.q, r: e.pos.r + 1, z: e.pos.z } });
          window.__far = far;
        });
        await wait(page, () => window.hextable.state.map.objects.some((o) => o.id === 'lev3') && Object.keys(window.hextable.state.entities).length > 3);
        await page.evaluate(() => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities.fighter.pos, radius: 14 }));
        await wait(page, () => !!window.hextable.state.encounter);
        await sleep(800);
        await page.evaluate(() => window.hextable.R.onTap({ hex: { ...window.__far }, id: null, pointer: 'mouse' }));
        await wait(page, () => !document.getElementById('use-card').hidden);
        const text = await page.evaluate(() => document.getElementById('use-card').textContent);
        if (!/too far to reach this turn|isn't/.test(text)) throw new Error(`the card says: ${text}`);
        const before = await heroPos();
        await page.evaluate(() => document.querySelector('#use-card [data-verb="pull"]').click());
        await sleep(900);
        const after = await heroPos();
        if ((await st('lev3')) !== 'up') throw new Error('the far lever was pulled');
        if (after.q !== before.q || after.r !== before.r) throw new Error('the hero moved though no cell reaches it');
        await shot('4-too-far');
      });

      await run.do('#1922: the card left open closes when the DM moves the hero', async () => {
        if (await page.evaluate(() => document.getElementById('use-card').hidden)) throw new Error('the card was not left open');
        await page.evaluate(async () => {
          const h = window.hextable, s = h.state, e = s.entities.fighter, { gridOf } = await import('./shared/grid.js'), G = gridOf(s.map);
          const at = G.neighbors(e.pos).find((c) => s.map.levels[0].tiles[`${c.q},${c.r}`] && !Object.values(s.entities).some((x) => x.pos && x.pos.q === c.q && x.pos.r === c.r));
          h.act({ type: 'place', actor: 'fighter', to: { q: at.q, r: at.r, z: e.pos.z } });
        });
        await wait(page, () => document.getElementById('use-card').hidden);
      });
    } finally { await ctx.close(); }
  });
}

// ---------- the row that asks waits visibly for its second tap (#1926) ----------
// A hosted table: the DM selects the hero a player plays and taps Pull on a lever's card. The first tap only asks ("<player> plays <hero>"); the row itself says "Tap again: ..." (armed) and nothing moves; the same row again walks and pulls.
async function hosted(browser, url, label, dmOpts, plOpts) {
  await scenario(label, async (run) => {
    const touch = !!dmOpts.hasTouch, tag = touch ? 'phone' : 'wide', dmCtx = await browser.newContext(dmOpts), plCtx = await browser.newContext(plOpts);
    try {
      const dm = await dmCtx.newPage(), pl = await plCtx.newPage();
      run.watch(dm, ' (DM)'); run.watch(pl, ' (player)');
      const shot = (n) => (process.env.SMOKE_SHOTS ? dm.screenshot({ path: `${process.env.SMOKE_SHOTS}/${tag}-objectuse-${n}.png` }) : null);
      let hero, cell;
      await run.do('the DM hosts, a player joins and plays the first hero', async () => {
        await open(dm, url); await dm.fill('#lobby-name', 'Screen DM'); await dm.click('#lobby-host');
        await wait(dm, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await dm.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(pl, url); await pl.fill('#lobby-name', 'Cal'); await pl.fill('#lobby-code', code); await pl.click('#lobby-join');
        await wait(pl, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(dm, 'dm'); await waitShown(dm, '#dm');
        await dm.locator('#dm-table button:has-text("Let in")').click();
        await waitShown(pl, '#lobby', false);
        await wait(pl, () => window.hextable.state?.entities?.fighter);
        await closeMenu(dm);
        const first = await state(dm, (S) => Object.values(S.entities).find((e) => e.kind === 'pc').name);
        hero = await state(dm, (S) => Object.values(S.entities).find((e) => e.kind === 'pc').id);
        await chipPick(pl, `Play as ${first}`, plOpts.hasTouch ? 'tap' : 'click');
        await wait(dm, (h) => !!window.hextable.state.entities[h].owner, hero);
      });
      await run.do('a lever three hexes from the player\'s hero; the DM selects the hero and taps the lever: its card opens', async () => {
        cell = await dm.evaluate(async (h) => {
          const w = await import('./shared/engine/world.js'), { gridOf } = await import('./shared/grid.js'), x = window.hextable, s = x.state, e = s.entities[h], G = gridOf(s.map);
          const occ = Object.values(s.entities).filter((y) => y.pos).map((y) => `${y.pos.q},${y.pos.r}`);
          const c = [...w.moveOptions(s, e, {}).values()].filter((r) => r.canStop !== false).map((r) => r.h).filter((c) => G.dist(c, e.pos) === 3 && !occ.includes(`${c.q},${c.r}`)).sort((a, b) => (a.q - b.q) || (a.r - b.r))[0];
          x.act({ type: 'mapEdit', ops: [{ op: 'object', object: { id: 'lev1', def: 'lever', level: s.map.levels[0].id, at: { q: c.q, r: c.r }, state: 'up', name: 'Lever 1' } }] });
          x.select(h);
          return { q: c.q, r: c.r, z: c.z };
        }, hero);
        await wait(dm, () => window.hextable.state.map.objects.some((o) => o.id === 'lev1'));
        await closeMenu(dm);
        await dm.evaluate((c) => window.hextable.R.onTap({ hex: c, id: null, pointer: 'mouse' }), cell);
        await wait(dm, () => !document.getElementById('use-card').hidden && /Pull/.test(document.getElementById('use-card').textContent));
      });
      await run.do('the first tap on Pull only asks: the row turns to "Tap again: Cal plays ...", armed, and the hero has not moved', async () => {
        const from = await state(dm, (S, h) => S.entities[h].pos, hero);
        await (touch ? dm.locator('#use-card [data-verb="pull"]').tap() : dm.locator('#use-card [data-verb="pull"]').click());
        await wait(dm, () => /^Tap again: Cal plays /.test(document.querySelector('#use-card [data-verb="pull"] span')?.textContent ?? ''));
        const row = await dm.evaluate(() => { const b = document.querySelector('#use-card [data-verb="pull"]'), r = b.getBoundingClientRect(), c = document.getElementById('use-card').getBoundingClientRect(); return { armed: b.classList.contains('armed') && b.getAttribute('aria-pressed') === 'true', h: r.height, inView: c.left >= 0 && c.right <= innerWidth && c.top >= 0 && c.bottom <= innerHeight }; });
        if (!row.armed || row.h < 40 || !row.inView) throw new Error(`the row: ${JSON.stringify(row)}`);
        await sleep(400);
        const now = await state(dm, (S, h) => S.entities[h].pos, hero);
        if (now.q !== from.q || now.r !== from.r) throw new Error('the first tap moved the hero');
        await shot('5-armed');
      });
      await run.do('the same row again walks the hero and pulls the lever', async () => {
        await (touch ? dm.locator('#use-card [data-verb="pull"]').tap() : dm.locator('#use-card [data-verb="pull"]').click());
        await wait(dm, () => window.hextable.state.map.objects.find((o) => o.id === 'lev1').state === 'down', null, 15000);
        if (!(await dm.evaluate(() => document.getElementById('use-card').hidden))) throw new Error('the card is still open');
      });
    } finally { await dmCtx.close(); await plCtx.close(); }
  });
}

export default async function (browser, url) {
  await pass(browser, url, 'a lever three hexes away is used in two taps at 1280x800', { viewport: { width: 1280, height: 800 } });
  await pass(browser, url, 'a lever three hexes away is used in two taps at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const DESK = { viewport: { width: 1280, height: 800 } }, PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
  await hosted(browser, url, 'a use row that asks shows it waits for the second tap at 1280x800', DESK, DESK);
  await hosted(browser, url, 'a use row that asks shows it waits for the second tap at 390x844 with touch', PHONE, PHONE);
}
