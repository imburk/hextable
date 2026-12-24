import { mkdirSync } from 'node:fs';
import { scenario, wait, open, playSolo, closeMenu, calm, sleep, placeBeside } from './lib.mjs';

// ---------- the join and hint bars beside the DM tools, and the Turns head (#2103, #2106) ----------
// As the DM in solo: a fight starts with the rogue far off, so "Bring Pip into the fight?" is up. At 1280x800 the DM tools are opened: the bar stands whole in the part of the map they leave. In Turns the
// head's turn and clock do not run into each other. At 390x844 with touch the menu covers the screen (by design), so only the head is looked at, and the bar with the menu shut.
async function pass(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const tag = opts.hasTouch ? 'phone' : 'desktop', dir = process.env.SMOKE_SHOTS; if (dir) mkdirSync(dir, { recursive: true });
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); run.watch(page);
      const shot = (n) => (dir ? page.screenshot({ path: `${dir}/${tag}-joincard-${n}.png` }) : null);
      const box = (id) => page.evaluate((i) => document.getElementById(i).getBoundingClientRect().toJSON(), id);
      await run.do('a fight starts with the rogue left far off, and the bar asks', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; });
        await closeMenu(page);
        const foeId = await page.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.side === 'foe').id);
        await placeBeside(page, 'fighter', foeId);
        await page.evaluate(async (id) => {
          const h = window.hextable, { gridOf } = await import('./shared/grid.js'), G = gridOf(h.state.map);
          const foe = h.state.entities[id].pos;
          h.act({ type: 'follow', actor: 'rogue', leader: null });
          const cells = Object.keys(h.state.map.levels[0].tiles).map((k) => { const [q, r] = k.split(',').map(Number); return { q, r }; }).sort((a, b) => G.dist(foe, b) - G.dist(foe, a));
          // a cell from which the engine's own `joinFight` refuses the rogue (#2108), asked on copies of the game
          const { apply } = await import('./shared/engine.js'), DM = { role: 'dm' };
          const to = cells.find((t) => {
            const w = structuredClone({ ...h.state, timeline: [] });
            return apply(w, { type: 'place', actor: 'rogue', to: t }, DM).ok && !w.encounter && apply(w, { type: 'startEncounter', center: foe }, DM).ok
              && !w.encounter.order.some((o) => o.id === 'rogue') && apply(w, { type: 'joinFight' }, DM).events.some((e) => e.why === 'joinFight');
          });
          h.act({ type: 'place', actor: 'rogue', to });
          h.act({ type: 'startEncounter', center: foe });
        }, foeId);
        await calm(page, 30000);
        await wait(page, () => !document.getElementById('join').hidden, null, 20000);
      });
      await run.do('with the rogue too far to be brought in, no button offers it, and the card says why (#2108)', async () => {
        const card = await page.evaluate(() => ({ yes: document.getElementById('join-yes').hidden, text: document.getElementById('join-text').textContent }));
        if (!card.yes) throw new Error(`a Bring button is offered: ${card.text}`);
        if (!/^Nobody can be brought into the fight\. .*Pip/.test(card.text)) throw new Error(`the card says: ${card.text}`);
        await shot('0-nobody');
      });
      if (!opts.hasTouch) {
        await run.do('with the DM tools out the bar is clear of them and on the screen', async () => {
          await page.evaluate(() => window.hextable.drawer.open('dm'));
          await sleep(900);
          const bar = await box('join'), menu = await box('drawer');
          if (bar.left < menu.right) throw new Error(`the bar (${Math.round(bar.left)}) is under the menu (${Math.round(menu.right)})`);
          if (bar.right > opts.viewport.width) throw new Error(`the bar runs off the screen (${Math.round(bar.right)})`);
          await shot('1-dm');
        });
        await run.do('the hint bar, with a long line, is clear of them too (#2106)', async () => {
          const hint = await page.evaluate(() => {
            const h = document.getElementById('hint'); h.hidden = false;
            document.getElementById('hint-text').textContent = 'Tap a lit hex to move there, or tap a foe to attack it with your longsword. Tap your own figure to see what else you may do.';
            return h.getBoundingClientRect().toJSON();
          });
          const menu = await box('drawer');
          if (hint.left < menu.right) throw new Error(`the hint bar (${Math.round(hint.left)}) is under the menu (${Math.round(menu.right)})`);
          if (hint.right > opts.viewport.width) throw new Error(`the hint bar runs off the screen (${Math.round(hint.right)})`);
          await shot('1-hint');
        });
      }
      await run.do('the head of Turns keeps the turn and the clock apart', async () => {
        await page.evaluate(() => window.hextable.drawer.open('turns'));
        await sleep(900);
        const turn = await box('tr-turn'), clock = await box('tr-clock');
        if (!(clock.left >= turn.right + 6 || clock.top >= turn.bottom - 2)) throw new Error(`turn ${JSON.stringify(turn)} and clock ${JSON.stringify(clock)} run together`);
        await shot('2-turns');
        await closeMenu(page);
      });
    } finally { await ctx.close(); }
  });
}

export default async function (browser, url) {
  await pass(browser, url, 'joincard desktop', { viewport: { width: 1280, height: 800 } });
  await pass(browser, url, 'joincard phone', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
