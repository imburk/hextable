import { sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closeMenu, openMenu } from './lib.mjs';

// ---------- the DM sets a map object's state (issue #1221) ----------
// As the DM in solo: a lowered portcullis and a closed door beside the fighter. Map, sight and light lists each with the states its definition has and one button for each; a tap on
// "raised" sends setObject and the portcullis is raised; "Pick on the map" closes the menu, a tap on the door picks it and brings the menu back with that object first; its "open" button opens it.
// Run at 1280x800 with a mouse and at 390x844 with touch; the section must not make the page scroll sideways and its buttons must be thumb-sized.
async function pass(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); run.watch(page);
      const shot = (n) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-objectstate-${n}.png` }) : null);
      const st = (id) => state(page, (S, i) => S.map.objects.find((o) => o.id === i)?.state, id);
      const press = (sel) => (touch ? page.locator(sel).tap() : page.locator(sel).click());
      let pos;

      await run.do('a lowered portcullis and a closed door stand beside the fighter', async () => {
        await open(page, url); await playSolo(page);
        pos = await state(page, (S) => S.entities.fighter.pos);
        await page.evaluate((p) => {
          const h = window.hextable, level = h.state.map.levels[0].id;
          h.act({ type: 'mapEdit', ops: [
            { op: 'object', object: { id: 'gate', def: 'portcullis', level, at: { q: p.q + 2, r: p.r }, edge: 0, state: 'lowered', name: 'Barracks gate' } },
            { op: 'object', object: { id: 'door', def: 'door-wooden', level, at: { q: p.q + 4, r: p.r - 1 }, edge: 0, state: 'closed' } },
          ] });
        }, pos);
        await wait(page, () => window.hextable.state.map.objects.some((o) => o.id === 'gate') && window.hextable.state.map.objects.some((o) => o.id === 'door'));
        await closeMenu(page);
      });

      await run.do('Map, sight and light lists both, each with exactly the states of its definition; the current one is disabled', async () => {
        await openMenu(page, 'dm/map');
        await wait(page, () => !!document.querySelector('#dm-objects:not([hidden]) #objs-gate'));
        await page.locator('#objs-gate').scrollIntoViewIfNeeded();
        const got = await page.evaluate(() => [...document.querySelectorAll('#objs-list [data-object]')].map((b) => `${b.dataset.object}:${b.dataset.state}:${b.disabled}`));
        const want = ['gate:lowered:true', 'gate:raised:false', 'door:closed:true', 'door:open:false', 'door:locked:false', 'door:broken:false'];
        if (got.join() !== want.join()) throw new Error(`buttons ${got.join()}`);
        const small = await page.evaluate(() => [...document.querySelectorAll('#objs-list button')].filter((b) => b.getBoundingClientRect().height < 40).length);
        if (small) throw new Error(`${small} buttons are under 40 px high`);
        const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1 || document.getElementById('dm-objects').scrollWidth > document.getElementById('dm-objects').clientWidth + 1);
        if (wide) throw new Error('the section is wider than the screen');
        await shot('1-section');
      });

      await run.do('the Raised button sends setObject: the portcullis is raised and its button now says so', async () => {
        await press('#objs-list [data-object="gate"][data-state="raised"]');
        await wait(page, () => window.hextable.state.map.objects.find((o) => o.id === 'gate').state === 'raised');
        if ((await st('door')) !== 'closed') throw new Error('the door changed');
        await wait(page, () => document.querySelector('#objs-list [data-object="gate"][data-state="raised"]').disabled);
      });

      await run.do('Pick on the map closes the menu and a hint asks for a tap; a tap on empty ground is told no object is there', async () => {
        await press('#objs-pick');
        await wait(page, () => !document.getElementById('hint').hidden && /Tap a door, gate or trap/.test(document.getElementById('hint-text').textContent));
        await sleep(400);
        const far = { q: pos.q - 3, r: pos.r + 2, z: pos.z };
        await page.evaluate((h) => window.hextable.R.onTap({ hex: h, id: null }), far);
        if (!(await page.evaluate(() => window.hextable.drawer.isOpen === false))) throw new Error('the menu came back for a tap on nothing');
        if (await page.evaluate(() => document.getElementById('hint').hidden)) throw new Error('picking ended on a tap on nothing');
      });

      await run.do('a tap on the door picks it: the menu comes back with the door first, and its Open button opens it', async () => {
        const hex = { q: pos.q + 4, r: pos.r - 1 };
        await page.evaluate(async (t) => {
          const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t);
          R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22;
        }, hex);
        await sleep(600);
        const pt = await page.evaluate((t) => window.hextable.R.screenOf(t), hex);
        if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`the door is not on screen where a tap can reach it: ${JSON.stringify(pt)}`);
        await tapAt(page, touch, pt.x, pt.y);
        await wait(page, () => window.hextable.drawer.isOpen && document.querySelector('#objs-list .objs-row')?.id === 'objs-door');
        // #2268: the picked card is in view and has the focus
        await wait(page, () => { const r = document.getElementById('objs-door'), b = r?.getBoundingClientRect(); return !!b && document.activeElement === r && b.top >= 0 && b.bottom <= innerHeight + 1; });
        await sleep(900);       // the drawer's slide is over
        const off = await page.evaluate(() => { const r = document.getElementById('objs-door').getBoundingClientRect(); const moved = []; for (let e = document.getElementById('objs-door'); e; e = e.parentElement) if (e.scrollLeft) moved.push(`${e.id || e.className}:${e.scrollLeft}`); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, moved }; });
        if (off.moved.length || off.left < 0 || off.right > opts.viewport.width || off.top < 0 || off.bottom > opts.viewport.height) throw new Error(`the picked card is not whole on screen: ${JSON.stringify(off)}`);
        await shot('2-picked');
        await press('#objs-list [data-object="door"][data-state="open"]');
        await wait(page, () => window.hextable.state.map.objects.find((o) => o.id === 'door').state === 'open');
        if ((await st('gate')) !== 'raised') throw new Error('the gate changed');
      });
    } finally { await ctx.close(); }
  });
}

// Registered in scripts/smoke.mjs with the objectaim entry (SMOKE_ONLY=objectaim runs both): both are about an object on the map, and the CI jobs list entries, not files.
export default async function (browser, url) {
  await pass(browser, url, 'the DM sets object states at 1280x800', { viewport: { width: 1280, height: 800 } });
  await pass(browser, url, 'the DM sets object states at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
