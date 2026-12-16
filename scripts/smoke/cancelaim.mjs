import { sleep, scenario, wait, open, playSolo, tapAt, closePanels, panelTab, chip, shown } from './lib.mjs';

// ---------- cancelling a spell's aim gives the turn's bars back at once (issue #1846) ----------
// At 390x844 with touch. A spell armed from the sheet folds it when it has nothing to choose (a level 9 wizard's Cone of Cold) and keeps it when it has
// a slot to choose (a level 13 wizard's); the sheet may also be folded to its handle by a drag. Every way of cancelling (the hint bar's Cancel, Escape, with the
// spot marked or not, with the sheet folded to its handle or not) leaves the sheet open at Spells as it was, and the next spell is one tap on its row.
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const CASTERS = [['Ria', 9], ['Una', 13]];       // no slot to choose (the sheet folds when armed); a slot to choose (the sheet stays up)

export default async function cancelaim(browser, url) {
  for (const [name, level] of CASTERS) {
    await scenario(`cancelling an aim at 390x844 with touch: a level ${level} wizard`, async (run) => {
      const ctx = await browser.newContext(PHONE);
      try {
        const page = await ctx.newPage(); run.watch(page);
        const look = () => page.evaluate(() => {
          const h = window.hextable, d = h.drawer, vis = (s) => { const e = document.querySelector(s); if (!e || e.hidden || !e.getClientRects().length) return false; const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
          return { mode: h.mode.kind, open: d.isOpen, tab: d.tab, fold: document.body.classList.contains('aim-fold'), bars: vis('#ap-bar-spells'), spells: document.querySelector('#ap-bar-spells')?.getAttribute('aria-expanded') === 'true', row: vis('#ap-spells [data-row="spell:fireball"]'), cancel: vis('#hint-cancel') };
        });
        const arm = async (id) => { await panelTab(page, 'spells'); await page.tap(`#ap-spells [data-row="spell:${id}"]`); await wait(page, (i) => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === i, id); await sleep(700); };
        const mark = async () => { const pt = await page.evaluate((n) => { const h = window.hextable, e = Object.values(h.state.entities).find((x) => x.name === n); return h.R.screenOf({ q: e.pos.q + 3, r: e.pos.r }); }, name); await tapAt(page, true, pt.x, pt.y); await sleep(500); };
        const back = async (way) => {
          await wait(page, () => window.hextable.mode.kind === 'move', null, 4000).catch(() => {});
          await wait(page, () => { const e = document.querySelector('#ap-bar-spells'); if (!e || e.hidden || !e.getClientRects().length) return false; const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }, null, 3000).catch(() => {});
          const v = await look();
          if (v.mode !== 'move' || !v.open || v.tab !== 'sheet' || !v.bars || !v.spells || v.fold) throw new Error(`${way}: after the cancel ${JSON.stringify(v)}`);
          await page.tap('#ap-spells [data-row="spell:fireball"]');        // one tap on another spell arms it
          await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'fireball', null, 4000).catch(() => { throw new Error(`${way}: one tap on Fireball did not arm it`); });
          await sleep(300); await page.tap('#hint-cancel'); await wait(page, () => window.hextable.mode.kind === 'move');
        };
        await run.do(`a level ${level} wizard in an open meadow, selected`, async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async ([n, l]) => {
            const D = await import('./shared/derive.js'), h = window.hextable, o = {}, N = 14;
            for (let q = -N; q <= N; q++) for (let r = Math.max(-N, -q - N); r <= Math.min(N, -q + N); r++) o[`${q},${r}`] = { t: 'grass' };
            const { newMap } = await import('./shared/map.js');
            await h.act({ type: 'loadMap', map: newMap({ id: 'meadow', name: 'Meadow', starts: [{ q: 0, r: 0 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] }) });
            h.act({ type: 'addCharacter', record: D.derive({ name: n, class: 'wizard', level: l, abilities: { str: 8, dex: 14, con: 14, int: 20, wis: 12, cha: 10 }, skills: [], spells: ['fireball', 'cone-of-cold'] }).record, at: { q: 0, r: 0, z: 0 } });
          }, [name, level]);
          await wait(page, (n) => Object.values(window.hextable.state.entities).some((e) => e.name === n), name);
          await closePanels(page); await chip(page, name);
        });
        await run.do('the hint bar\'s Cancel, nothing marked', async () => { await arm('cone-of-cold'); await page.tap('#hint-cancel'); await back('hint Cancel'); });
        await run.do('Escape, nothing marked (a second Escape when the first put the menu away)', async () => {
          await arm('cone-of-cold'); await page.keyboard.press('Escape'); await sleep(300);
          if ((await look()).mode === 'spell') await page.keyboard.press('Escape');
          await back('Escape');
        });
        await run.do('the hint bar\'s Cancel with the spot marked', async () => { await arm('cone-of-cold'); await mark(); if (!(await look()).cancel) throw new Error('no Cancel with the spot marked'); await page.tap('#hint-cancel'); await back('hint Cancel, marked'); });
        await run.do('Escape with the spot marked', async () => {
          await arm('cone-of-cold'); await mark(); await page.keyboard.press('Escape'); await sleep(300);
          if ((await look()).mode === 'spell') await page.keyboard.press('Escape');
          await back('Escape, marked');
        });
        if (level === 13) await run.do('the sheet folded to its handle: Cancel, and the handle tapped first', async () => {
          await arm('cone-of-cold'); await page.evaluate(() => document.getElementById('drawer-scrim').dispatchEvent(new Event('wheel'))); await sleep(400);
          if (!(await look()).fold) throw new Error('the sheet did not fold to its handle');
          await page.tap('#hint-cancel'); await back('Cancel with the sheet folded');
          await arm('cone-of-cold'); await page.evaluate(() => document.getElementById('drawer-scrim').dispatchEvent(new Event('wheel'))); await sleep(400);
          await page.tap('#drawer-handle'); await sleep(400);
          if ((await look()).fold || !(await look()).bars) throw new Error('a tap on the handle did not bring the sheet back');
          await page.tap('#hint-cancel'); await back('Cancel after the handle');
        });
        if (level === 9) await run.do('a cast that is sent leaves the menu as it did (shut)', async () => {
          await arm('cone-of-cold'); await mark(); await mark(); await wait(page, () => window.hextable.mode.kind === 'move', null, 8000);
          await wait(page, () => !window.hextable.timeline.busy(), null, 20000);
          if ((await look()).open) throw new Error(`the sheet came back after a sent cast: ${JSON.stringify(await look())}`);
        });
      } finally { await ctx.close(); }
    });
  }
}
