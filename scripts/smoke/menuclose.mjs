// The ways the menu closes (docs/specs/one-token-menu.md, Decision 3 "Closing, always", R11, R16; docs/specs/menu.md, Decisions 2 and 5). Every state of the panel
// (the list, every page, a page with a section open, with none, "all on one page", Arrange, the sheet) closes by a tap on its own handle (the die for the sheet; for the
// menu the corner that opened it: the menu button on a phone, the x where it was on a column), a tap on the map and Escape, and by M; a phone's sheet also by a tap on
// its handle and a drag down on it, a wide screen's column by the x. The taps are real ones at the place on the screen (the handle must be on top and in reach in every
// state), and a closing tap does nothing else: nobody moves, nothing is selected. Then the list: the menu button opens it, a row opens its page, a closed menu opens on
// its list, and the die while the menu is out pulls out the sheet in its place (one overlay at a time).
import { sleep, scenario, wait, state, shown, waitShown, open, playSolo, tapAt } from './lib.mjs';

// The states: [name, how to get there]. `path` is opened through the menu itself; `make` sets a page's sections once it is up, and `until` says it is so.
const STATES = [
  ['the list', { arc: true }],
  ['Party (Turns)', { path: 'turns' }],
  ['Dice', { path: 'dice' }],
  ['a character\'s page with a filter chosen', { path: 'sheet', make: () => { const b = document.querySelector('#ap-rail [data-filter]:not([hidden]):not([data-filter="all"])'); if (b && b.getAttribute('aria-checked') !== 'true') b.click(); }, until: () => !!document.querySelector('#sheet.pin #ap-rail [data-filter]:not([data-filter="all"])[aria-checked="true"]') }],
  ['a character\'s page under All', { path: 'sheet', make: () => { document.querySelector('#ap-rail [data-filter="all"]')?.click(); }, until: () => document.getElementById('card').dataset.filter === 'all' && !document.querySelector('#ap-body .ap-sec[data-sec="sheet"]').hidden }],
  ['Log and chat, the log open', { path: 'log/log' }],
  ['Log and chat, Talk open', { path: 'log/talk' }],
  ['Setup with no section open', { path: 'settings', shut: true }],
  ['Setup, The menu open', { path: 'settings/menu' }],
  ['Setup, Leave the table open', { path: 'settings/leave' }],
  ['Arrange the symbols', { path: 'settings/menu', make: () => { if (!document.querySelector('#arrange:not([hidden])')) document.getElementById('set-arrange').click(); }, until: () => !!document.querySelector('#arrange:not([hidden])'), only: () => !!document.getElementById('set-arrange') }],
  ['DM tools with no section open', { path: 'dm', shut: true }],
  ['DM tools, Table rules open', { path: 'dm/rules' }],
  ['DM tools, all on one page', { path: 'dm/all' }],
  ['About', { path: 'about' }],
];

export default async function menuclose(browser, url) {
  for (const [label, opts, phone] of [['menuclose at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, true], ['menuclose at 1280x800', { viewport: { width: 1280, height: 800 } }, false]]) {
    await scenario(label, async (run) => {
      const ctx = await browser.newContext(opts);
      await ctx.addInitScript(() => { try { if (localStorage.getItem('hextable.seen.ring') === null) localStorage.setItem('hextable.seen.ring', 'true'); } catch { /* storage unavailable */ } });
      const page = await ctx.newPage();
      run.watch(page);
      try {
        await open(page, url);
        await playSolo(page);
        await sleep(600);
        const motion = (m) => page.evaluate((v) => window.hextable.drawer.setMotion(v), m);
        const is = () => page.evaluate(() => { const d = window.hextable.drawer, q = (i) => { const e = document.getElementById(i); return !!e && !e.hidden && e.getClientRects().length > 0; };
          return { open: d.isOpen, arc: d.arc, drawer: q('drawer'), scrim: q('drawer-scrim'), expanded: [document.getElementById('btn-menu').getAttribute('aria-expanded'), document.getElementById('menu-open').getAttribute('aria-expanded')].includes('true') ? 'true' : 'false', path: document.getElementById('drawer').dataset.path }; });
        const closed = async (what) => {
          await page.waitForFunction(() => !window.hextable.drawer.isOpen && document.getElementById('drawer').hidden && document.getElementById('drawer-scrim').hidden, null, { timeout: 4000 })
            .catch(async () => { throw new Error(`${what}: the menu did not close: ${JSON.stringify(await is())}`); });
          if ((await is()).expanded !== 'false') throw new Error(`${what}: the die or the menu button still says its panel is out`);
        };
        // Where things stand on the map: a closing tap must change none of it.
        const world = () => state(page, (S) => JSON.stringify([Object.values(S.entities).map((e) => [e.id, e.pos?.q, e.pos?.r]), !!S.encounter]) + '|' + (document.querySelector('#party .pr.sel')?.dataset.id ?? ''));
        const enter = async ([name, st]) => {
          if (st.arc) { await page.click('#menu-open'); await waitShown(page, '#menu-root'); await wait(page, () => window.hextable.drawer.arc); return; }
          await page.evaluate((p) => window.hextable.drawer.open(p), st.path);
          if (st.shut) await page.evaluate(() => { const b = document.querySelector('#drawer-body > .tabpanel:not([hidden]) > .acc-sec.open .acc-bar'); if (b) b.click(); });      // a page remembers its section: shut it
          await waitShown(page, '#drawer');
          const want = st.shut ? st.path : st.path;
          await page.waitForFunction(([w, exact]) => { const at = document.getElementById('drawer').dataset.path; return exact ? at === w : at.split('/')[0] === w.split('/')[0] && (!w.includes('/') || at === w); }, [want, !!st.shut], { timeout: 4000 })
            .catch(async () => { throw new Error(`${name}: could not get there: ${JSON.stringify(await is())}`); });
          if (st.make) { await waitShown(page, '#drawer-body > .tabpanel:not([hidden])'); await page.evaluate(st.make); }
          if (st.until) await page.waitForFunction(st.until, null, { timeout: 4000 }).catch(() => { throw new Error(`${name}: could not get there`); });
        };
        const die = () => page.evaluate(() => { const r = document.getElementById('btn-menu').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; });
        // A point of the dimmed map: beside the menu, above a phone's sheet, beside a wide screen's column. It must be the scrim that is there, nothing else.
        const mapPoint = async (name) => {
          for (const [x, y] of phone ? [[375, 300], [195, 40], [40, 60], [350, 60]] : [[640, 300], [1100, 300], [200, 300]]) {       // M3: beside the menu (a phone's leaves 44 px at the right), above a phone's sheet, between the two sides on a wide screen
            if ((await page.evaluate(([a, b]) => document.elementFromPoint(a, b)?.id, [x, y])) === 'drawer-scrim') return [x, y];
          }
          throw new Error(`${name}: no dimmed map to tap: ${JSON.stringify(await is())}`);
        };
        const risesOn = (st) => phone && st[1].path === 'sheet';
        const WAYS = [
          // Each handle closes its own panel (menu.md): the die the sheet; the corner that opened the menu a page of it (the menu button on a phone, the x where it was on a column).
          ['a tap on its handle', async (name, st) => {
            if (st?.path === 'sheet') { const [x, y] = await die(); const top = await page.evaluate(([a, b]) => document.elementFromPoint(a, b)?.closest('#btn-menu') !== null, [x, y]); if (!top) throw new Error(`${name}: the die is under something`); await tapAt(page, phone, x, y); return; }
            const at = await page.evaluate(() => { const b = document.getElementById('menu-open').getBoundingClientRect(), e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('#menu-open, #drawer-close'); if (!e) return null; const r = e.getBoundingClientRect(); return { id: e.id, x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height, near: Math.abs(r.left - b.left) <= 24 && Math.abs(r.top - b.top) <= 24 }; });
            if (!at || !at.near || at.w < 44 || at.h < 44) throw new Error(`${name}: nothing closes the menu in the corner that opened it: ${JSON.stringify(at)}`);
            await tapAt(page, phone, at.x, at.y);
          }],
          ['a tap on the map', async (name) => { const [x, y] = await mapPoint(name); await tapAt(page, phone, x, y); }],
          ['Escape', async () => { await page.keyboard.press('Escape'); }],
          ['M', async () => { await page.evaluate(() => document.activeElement?.blur?.()); await page.keyboard.press('m'); }],
        ];
        const SHEET_WAYS = [
          ['a tap on the handle', async (name) => { const r = await page.evaluate(() => { const h = document.getElementById('drawer-handle').getBoundingClientRect(); return [h.left + h.width / 2, h.top + h.height / 2, h.width, h.height]; }); if (r[3] < 44 || r[2] < 300) throw new Error(`${name}: the handle is ${r[2]} x ${r[3]}`); await tapAt(page, true, r[0], r[1]); }],
          ['a drag down on the handle', async () => { await page.evaluate(async () => { const h = document.getElementById('drawer-handle'), r = h.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + 20;
            const fire = (t, d) => h.dispatchEvent(new PointerEvent(t, { pointerId: 9, clientX: x, clientY: y + d, bubbles: true, isPrimary: true }));
            fire('pointerdown', 0); for (const d of [20, 45, 70, 90]) { fire('pointermove', d); await new Promise((ok) => setTimeout(ok, 30)); } fire('pointerup', 90); }); }],
        ];
        const COLUMN_WAYS = [
          ['the x in the heading', async (name) => { const ok = await page.evaluate(() => { const x = document.getElementById('drawer-close').getBoundingClientRect(); return x.width >= 44 && x.height >= 44; }); if (!ok) throw new Error(`${name}: the x is under 44 px`); await page.click('#drawer-close'); }],
        ];

        await run.do('every state closes by a tap on its handle, a tap on the map, Escape and M (and a tap does nothing else)', async () => {
          await motion('appear');
          let walked = 0;
          for (const st of STATES) {
            if (st[1].only && !(await page.evaluate(st[1].only))) continue;
            for (const [how, go] of WAYS) {
              await enter(st);
              const before = await world();
              await go(st[0], st[1]);
              await closed(`${st[0]}, ${how}`);
              if ((await world()) !== before) throw new Error(`${st[0]}: ${how} did more than close the menu`);
              walked++;
            }
          }
          if (walked < 56) throw new Error(`only ${walked} closings were walked`);
        });
        await run.do(phone ? 'a phone\'s sheet has no x: the handle closes it, by a tap and by a drag down, and a short drag springs back; its menu, a panel from the side, closes by the x' : 'a wide screen\'s columns close by the x, and have no handle', async () => {
          for (const st of STATES) {
            if (st[1].only && !(await page.evaluate(st[1].only))) continue;
            const rises = risesOn(st);       // M3: only the sheet of a character on a phone rises from the bottom; every other state is a panel from a side, with an x
            for (const [how, go] of rises ? SHEET_WAYS : COLUMN_WAYS) {
              await enter(st);
              if (rises ? await shown(page, '#drawer-close') : await shown(page, '#drawer-handle')) throw new Error(`${st[0]}: ${rises ? 'a phone\'s sheet shows an x' : 'a panel from the side shows a handle'}`);
              await go(st[0]);
              await closed(`${st[0]}, ${how}`);
            }
          }
          if (phone) {
            await enter(STATES[4]);
            await page.evaluate(async () => { const h = document.getElementById('drawer-handle'), r = h.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + 20;
              const fire = (t, d) => h.dispatchEvent(new PointerEvent(t, { pointerId: 9, clientX: x, clientY: y + d, bubbles: true, isPrimary: true }));
              fire('pointerdown', 0); for (const d of [8, 16, 24]) { fire('pointermove', d); await new Promise((ok) => setTimeout(ok, 120)); } fire('pointerup', 24); });
            await sleep(200);
            const at = await is();
            if (!at.open || !at.drawer) throw new Error(`a drag of 24 px closed the sheet: ${JSON.stringify(at)}`);
            if ((await page.evaluate(() => document.getElementById('drawer').style.transform)) !== '') throw new Error('the sheet did not spring back');
            await page.keyboard.press('Escape'); await closed('after the short drag');
          }
        });
        await run.do('with the slide on, each way still closes the menu, and the die never moves', async () => {
          await motion('slide');
          const home = (await die()).map(Math.round).join();
          for (const st of [STATES[0], STATES[1], STATES[9], STATES[4]]) {
            for (const [how, go] of [...WAYS, ...(risesOn(st) ? SHEET_WAYS : COLUMN_WAYS)]) {
              await enter(st); await sleep(st[1].arc ? 650 : 850);
              if ((await die()).map(Math.round).join() !== home) throw new Error(`${st[0]}: the die moved`);
              await go(st[0], st[1]);
              await closed(`${st[0]}, ${how}, sliding`);
              if ((await die()).map(Math.round).join() !== home) throw new Error(`${st[0]}: the die moved when the menu closed`);
            }
          }
          // a tap while the sheet is still rising acts on where things will be: the die closes it at once
          await enter(STATES[4]); const [x, y] = await die(); await tapAt(page, phone, x, y); await closed('a tap on the die while the sheet rises');
        });
        await run.do('the menu button opens the list; a row opens its page in the same panel; a closed menu opens on its list; the die while the menu is out pulls out the sheet in its place', async () => {
          await page.click('#menu-open'); await waitShown(page, '#menu-root'); await wait(page, () => window.hextable.drawer.arc);
          await sleep(850);
          const rows = await page.evaluate(() => [...document.querySelectorAll('#menu-root .menu-row, #menu-root .pr')].filter((b) => !b.hidden && b.getClientRects().length).map((b) => { const r = b.getBoundingClientRect(); return { go: b.dataset.go ?? b.dataset.id ?? b.id, h: r.height, on: r.left >= 0 && r.right <= innerWidth }; }));
          if (rows.length < 6 || rows.some((b) => b.h < 44 || !b.on)) throw new Error(`the list is not a list of rows a thumb high: ${JSON.stringify(rows)}`);
          if (await page.evaluate(() => !!document.getElementById('menu-arc') || !!document.getElementById('menu-strip'))) throw new Error('the arc or the strip is in the page');
          await page.click('#menu-root [data-go="turns"]');
          await wait(page, () => window.hextable.drawer.path[0] === 'turns');
          if (await shown(page, '#menu-root')) throw new Error('choosing a row left the list up beside its page');
          if ((await is()).path !== 'turns') throw new Error('the row chosen from the list did not open');
          await sleep(850);
          await page.keyboard.press('Escape'); await closed('the page opened from the list, Escape');
          // the list again after a page: a closed menu opens on its list, not on the page it was at
          await page.click('#menu-open'); await waitShown(page, '#menu-root');
          if ((await is()).path !== '') throw new Error('a closed menu opened on a page');
          // one overlay at a time: the die pulls out the sheet where the list was, and puts it away
          { const [x, y] = await die(); await tapAt(page, phone, x, y); }
          await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet' && window.hextable.drawer.path[0] === 'sheet');
          if (await shown(page, '#menu-root')) throw new Error('the list and the sheet are both out');
          await sleep(850);
          { const [x, y] = await die(); await tapAt(page, phone, x, y); } await closed('the sheet, the die');
          await page.click('#menu-open'); await waitShown(page, '#menu-root');
          const [mx, my] = await mapPoint('the list'); await tapAt(page, phone, mx, my); await closed('the list, the map');
          await motion('appear');
        });
      } finally { await ctx.close(); }
    });
  }
}
