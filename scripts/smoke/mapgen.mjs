import { scenario, wait, state, waitShown, open, playSolo, closePanels, openTab } from './lib.mjs';

// ---------- "Make one for me" (#2384) ----------
// The DM makes a map and uses it (nothing changes until the second tap), a hero walks into its second room, and Undo brings the old map back. From the start page the same screen makes the map
// that is then open in the editor.
async function atTable(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const press = (sel) => (touch ? page.tap(sel) : page.click(sel));
      let before;
      await run.do('play solo and open Make one for me in the DM panel', async () => {
        await open(page, url); await playSolo(page); await wait(page, () => window.hextable.state.entities.fighter);
        await closePanels(page);
        before = await state(page, (S) => S.map.id);
        await openTab(page, 'dm'); await waitShown(page, '#dm');
        await press('#dm-make'); await waitShown(page, '#mapmaker');
      });
      await run.do('the preview is drawn, its controls are big enough, and Another draws another', async () => {
        const picture = () => page.evaluate(() => document.querySelector('#mm-preview').toDataURL());
        const first = await picture();
        await press('#mm-another');
        if ((await picture()) === first) throw new Error('Another drew the same picture');
        const small = await page.evaluate(() => [...document.querySelectorAll('#mapmaker button, #mapmaker label span')].filter((e) => { const r = e.getBoundingClientRect(); return r.width < 44 || r.height < 44 || r.left < 0 || r.right > innerWidth; }).map((e) => e.textContent));
        if (small.length) throw new Error(`too small or off the screen: ${small.join(', ')}`);
        if ((await state(page, (S) => S.map.id)) !== before) throw new Error('looking changed the table’s map');
      });
      await run.do('Use this map takes two taps, and the party is on it', async () => {
        await press('#mm-use');
        if ((await state(page, (S) => S.map.id)) !== before) throw new Error('one tap changed the map');
        await press('#mm-use');
        await wait(page, () => window.hextable.state.map.id === 'made-rooms');
        await waitShown(page, '#mapmaker', false);
      });
      await run.do('a hero opens the way and walks into the second room', async () => {
        await wait(page, () => !window.hextable.timeline.busy());
        const at = await page.evaluate(async () => {
          const { moveOptions } = await import('./shared/engine.js'), { gridOf, parse } = await import('./shared/grid.js');
          const S = () => window.hextable.state;
          for (const o of S().map.objects.filter((x) => x.edge !== undefined)) await window.hextable.act({ type: 'setObject', object: o.id, state: 'open' });
          const room = S().map.regions.find((r) => r.name === 'Room 2'), G = gridOf(S().map);
          const ways = moveOptions(S(), S().entities.fighter);
          const to = room.hexes.map((k) => ({ ...parse(k), z: 0 })).find((h) => ways.get(G.key(h))?.canStop);
          if (!to) return null;
          await window.hextable.act({ type: 'move', actor: 'fighter', to });
          const p = S().entities.fighter.pos;
          return room.hexes.includes(G.col(p));
        });
        if (!at) throw new Error(at === null ? 'no cell of Room 2 is in reach' : 'the hero is not in Room 2');
      });
      await run.do('Undo brings the old map back', async () => {
        await openTab(page, 'dm'); await waitShown(page, '#dm');
        for (let i = 0; i < 12 && (await state(page, (S) => S.map.id)) !== before; i++) {
          await wait(page, () => !window.hextable.timeline.busy() && !document.querySelector('#dm-undo').disabled);
          await press('#dm-undo');
          await page.waitForTimeout(250);
        }
        await wait(page, (id) => window.hextable.state.map.id === id, before);
      });
    } finally { await ctx.close(); }
  });
}

async function fromStart(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      await run.do('Make a map, Make one for me, a cave, Open in the editor', async () => {
        await open(page, url);
        await page.click('#start-map');
        await page.click('#map-make'); await waitShown(page, '#mapmaker');
        await page.click('#mapmaker input[value="cave"]');
        await page.click('#mm-edit');
        await waitShown(page, '#editor');
        await wait(page, () => window.hextable.state.map.id === 'made-cave');
      });
    } finally { await ctx.close(); }
  });
}

export default async function (browser, url) {
  await atTable(browser, url, 'make a map, desktop', { viewport: { width: 1280, height: 800 } });
  await atTable(browser, url, 'make a map, phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await fromStart(browser, url, 'make a map from the start page, phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
