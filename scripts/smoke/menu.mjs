import { scenario, wait, state, open, closeMenu, menuStill, openMenu, openTab, waitShown, passTo, calm, sleep, playSolo, chipPick, tapAt } from './lib.mjs';

// ---------- one menu for the table screen: stages M1 and M2 (docs/specs/menu.md; #2063) ----------
// Solo, at 1280x800 with a mouse and at 390x844 with touch:
//   1. None of the old ways in is in the page (`#menu-arc`, `#menu-strip`, `#order`, `#c-end`, `#link-dot`). The menu button is in the top left, 44 px at least; out of a fight there is no chip and no End turn.
//   2. The button opens the list, and a x in the same corner closes it. Every row is 44 px at least and opens its page; Back returns to the list.
//   3. The die out of a fight opens the selected character's sheet, and puts it away.
//   4. In a fight the chip says the round and who is up, and opens Turns. End turn stands beside the die exactly when the turn is one this person runs, 44 by 96 px at least, clear of the die and of the chips,
//      in the same place whether the sheet is out or in, and it ends the turn. Nothing scrolls sideways.
// A hosted table, a DM and a player (the DM at 1280x800 and the player on a phone, then the other way round):
//   5. A creature the DM runs by hand: the DM's chip says "you run it" and End turn stands beside the DM's die; the player's chip says how long until them, and the player has no End turn.
//   6. The player's turn: the player's chip is filled and says "Your turn: <hero>", and the player's End turn ends it. The DM's chip names the player, the DM has no End turn, and Skip turn on that
//      hero's row of Turns asks for a second tap before it sends endTurn with skip.
// M3, two shapes (solo, both sizes, and again at Large text):
//   8. The phone's menu comes from the left, the full height, and leaves 44 px of dimmed map that closes it. The computer's menu is a column on the left.
//   9. The sheet rises from the bottom on a phone and is a column on the right on a computer, where Party (and Fly) stand clear of it. The two are never both out. With more than one
//      character the sheet has their round symbols at its top, and a tap on one switches the sheet to it.
//  10. The fan of symbols round the die, a setting, off unless turned on (solo, all four): turned on in Setup, a tap on the die out of a fight fans the symbols, each whole on the screen and clear of the die;
//      the menu button still opens the list; a second tap on the die puts the fan away; a symbol opens its page; on a turn I run the die is still the sheet. Turned off, the page has no element of it.
//   7. The connection is a line at the foot of the list. A link that is lost marks the player's menu button with its shape and its word, and the mark goes when the link is back.
const DESK = { viewport: { width: 1280, height: 800 } }, PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }).catch(() => {}) : null);
const press = (page, touch, sel) => (touch ? page.locator(sel).tap() : page.locator(sel).click());
const OLD = ['menu-arc', 'arc', 'menu-strip', 'order', 'c-end', 'link-dot', 'link-note'];
const oldGone = (page, who) => page.evaluate((ids) => ids.filter((i) => document.getElementById(i)), OLD).then((left) => { if (left.length) throw new Error(`still in the page (${who}): ${left.join(', ')}`); });
const noSideways = (page, who) => page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth })).then((r) => { if (r.sw > r.iw) throw new Error(`the page scrolls sideways (${who}): scrollWidth ${r.sw} > ${r.iw}`); });
// A control's box, or null when it is not on the screen.
const box = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e || e.hidden || !e.getClientRects().length || getComputedStyle(e).visibility === 'hidden') return null; const r = e.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height, text: e.textContent.trim() }; }, sel);
const apart = (a, b) => !a || !b || a.r <= b.l || b.r <= a.l || a.b <= b.t || b.b <= a.t;
const menu = (page) => page.evaluate(() => { const d = window.hextable.drawer; return { open: d.isOpen, list: d.arc, path: d.path.join('/'), tab: d.tab }; });
// M3: where the panel is and what shape it has.
const panel = (page) => page.evaluate(() => { const d = document.getElementById('drawer').getBoundingClientRect(), b = document.body.dataset, r = (id) => { const e = document.getElementById(id); if (!e || e.hidden || !e.getClientRects().length) return null; const q = e.getBoundingClientRect(); return { l: q.left, r: q.right, t: q.top, b: q.bottom }; };
  return { l: d.left, r: d.right, t: d.top, b: d.bottom, w: d.width, vw: innerWidth, vh: innerHeight, shape: b.menuShape, at: b.drawer, kind: b.menuKind, party: r('cam-party'), fly: r('cam-fly'), list: !!r('menu-root'), sheet: !!r('sheet'),
    both: document.getElementById('btn-menu').getAttribute('aria-expanded') === 'true' && document.getElementById('menu-open').getAttribute('aria-expanded') === 'true' }; });
const turnOf = (page) => page.evaluate(() => { const E = window.hextable.state.encounter; return E ? `${E.round}/${E.turn}/${E.order[E.turn]?.id}` : ''; });
const chipText = (page) => page.evaluate(() => { const c = document.getElementById('turn-chip'); return c.hidden ? null : { text: c.dataset.text, mine: c.classList.contains('mine'), label: c.getAttribute('aria-label') }; });
// The menu button's corner: on a column the panel covers the button and its own x stands there; on a phone's sheet the button itself is the x.
async function closeByCorner(page, touch, who) {
  const was = await box(page, '#menu-open'), own = await box(page, '#drawer-close');
  const top = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e?.closest('#menu-open, #drawer-close')?.id ?? e?.id ?? ''; }, [was.l + was.w / 2, was.t + was.h / 2]);
  if (top !== 'menu-open' && top !== 'drawer-close') throw new Error(`no way to close in the corner that opened the menu (${who}): ${top} is there`);
  if (top === 'drawer-close' && (Math.abs(own.l - was.l) > 24 || Math.abs(own.t - was.t) > 24 || own.h < 43)) throw new Error(`the menu's x is not where the menu button was (${who}): ${JSON.stringify({ own, was })}`);
  if (top === 'menu-open' && !(await page.evaluate(() => document.getElementById('menu-open').classList.contains('open') && /Close/.test(document.getElementById('menu-open').getAttribute('aria-label'))))) throw new Error(`the menu button does not say it closes the menu (${who})`);
  await press(page, touch, `#${top}`);
  await waitShown(page, '#drawer', false);
}
async function openList(page, touch) {
  await press(page, touch, '#menu-open');
  await wait(page, () => window.hextable.drawer.arc);
  await waitShown(page, '#menu-root'); await menuStill(page);
}

async function solo(browser, url, label, opts, large = false) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = `${touch ? 'phone' : 'wide'}${large ? '-large' : ''}`;
    const ctx = await browser.newContext(opts);
    if (large) await ctx.addInitScript(() => { try { localStorage.setItem('hextable.uiSize', JSON.stringify('large')); } catch { /* none */ } });
    try {
      const page = await ctx.newPage(); run.watch(page);
      let hero;
      await run.do('out of a fight: the old ways in are gone, the menu button is in the top left, and there is no chip and no End turn', async () => {
        await open(page, url); await playSolo(page); await closeMenu(page); await calm(page);
        hero = await state(page, (S) => Object.values(S.entities).find((e) => e.kind === 'pc').id);
        await oldGone(page, 'solo');
        const b = await box(page, '#menu-open');
        if (!b || b.h < 43 || b.w < 43 || b.l > 40 || b.t > 40) throw new Error(`the menu button: ${JSON.stringify(b)}`);
        if (await box(page, '#turn-chip')) throw new Error('a turn chip out of a fight');
        if (await box(page, '#turn-end')) throw new Error('End turn out of a fight');
        if (await box(page, '#link-line')) throw new Error('a connection line at a table with no server');
        await noSideways(page, 'solo, exploring'); await shot(page, `menu-${tag}-explore`);
      });

      await run.do('the button opens the list; every row is 44 px at least; the x in the same corner closes it', async () => {
        await openList(page, touch);
        const rows = await page.evaluate(() => [...document.querySelectorAll('#menu-root .menu-row, #menu-root .pr')].filter((b) => !b.hidden && b.getClientRects().length).map((b) => ({ id: b.id || b.dataset.id, h: b.getBoundingClientRect().height, name: (b.querySelector('.mr-name, strong')?.textContent ?? '').trim(), go: b.dataset.go ?? '' })));
        const small = rows.filter((r) => r.h < 43.5), names = rows.map((r) => r.name);
        if (small.length) throw new Error(`rows under 44 px: ${JSON.stringify(small)}`);
        for (const want of ['Party', 'Dice', 'Log and chat', 'Setup', 'DM tools', 'About', 'Help and feedback']) if (!names.includes(want)) throw new Error(`no row "${want}" in ${names.join(', ')}`);
        if ((await page.textContent('#drawer-title')).trim() !== 'Menu') throw new Error('the list is not headed Menu');
        await noSideways(page, 'solo, the list'); await shot(page, `menu-${tag}-list`);
        // M3: the menu comes from the left at both sizes: a column on a computer; on a phone the full height and the width of the screen less 44 px, and the 44 px of dimmed map beside it close it.
        const m = await panel(page);
        if (m.kind !== 'menu' || m.shape !== 'columns' || m.at !== 'left' || m.l > 1 || m.t > 1 || m.b < m.vh - 1 || m.sheet || m.both) throw new Error(`the menu is not a panel from the left: ${JSON.stringify(m)}`);
        if (touch ? Math.abs(m.vw - m.r - 44) > 1.5 : (m.w < 340 || m.w > 580)) throw new Error(`the menu's width: ${JSON.stringify(m)}`);
        if (touch) {
          const at = [m.vw - 22, Math.round(m.vh / 2)];
          if ((await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, at)) !== 'drawer-scrim') throw new Error('the 44 px beside the phone\'s menu are not the dimmed map');
          await page.touchscreen.tap(at[0], at[1]);
          await waitShown(page, '#drawer', false);
          await openList(page, touch);
        }
        await closeByCorner(page, touch, 'solo');
      });

      await run.do('every row opens its page, and Back returns to the list', async () => {
        await openList(page, touch);
        for (const go of ['turns', 'dice', 'log', 'settings', 'dm', 'about']) {
          await press(page, touch, `#menu-root [data-go="${go}"]`);
          await wait(page, (g) => window.hextable.drawer.path[0] === g, go);
          await menuStill(page);
          const back = await box(page, '#drawer-back');
          if (!back || !/Menu/.test(back.text) || back.h < 43) throw new Error(`no way back to the list from ${go}: ${JSON.stringify(back)}`);
          await press(page, touch, '#drawer-back');
          await wait(page, () => window.hextable.drawer.arc);
        }
        await press(page, touch, '#tab-help');
        await wait(page, () => window.hextable.drawer.path.join('/') === 'settings/help');
        await page.evaluate(() => window.hextable.drawer.open([]));
        await press(page, touch, `#menu-root #party .pr[data-id="${hero}"]`);
        await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet');
        if (await box(page, '#drawer-back')) throw new Error('the sheet has a way back to the list: it is the die\'s panel');
        await closeMenu(page);
      });

      await run.do('the die out of a fight opens the selected character\'s sheet, and a second tap puts it away', async () => {
        await page.evaluate((h) => { window.hextable.select(h); window.hextable.act({ type: 'harm', actor: h, amount: 1 }); }, hero);      // an action, so Undo stands beside the die with Say
        await press(page, touch, '#btn-menu');
        await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet');
        await menuStill(page);
        const name = await state(page, (S, h) => S.entities[h].name, hero);
        if ((await page.textContent('#c-name')).trim() !== name) throw new Error('the sheet is not the selected character\'s');
        await shot(page, `menu-${tag}-sheet`);
        // M3: the sheet is its own shape: it rises from the bottom on a phone; on a computer it is a column on the right, and Party and Fly stand clear of it. The list is not out with it.
        const m = await panel(page);
        if (m.kind !== 'sheet' || m.list || m.both) throw new Error(`the sheet and the menu are both out, or the panel is not the sheet's: ${JSON.stringify(m)}`);
        if (touch ? (m.shape !== 'sheet' || m.l > 1 || m.r < m.vw - 1 || m.t < 40 || m.b < m.vh - 1) : (m.shape !== 'columns' || m.at !== 'right' || m.r < m.vw - 1 || m.w < 340 || m.w > 580 || m.t > 1)) throw new Error(`the sheet's shape: ${JSON.stringify(m)}`);
        if (!touch) for (const k of ['party', 'fly']) if (m[k] && m[k].r > m.l + 1) throw new Error(`${k} is under the sheet's column: ${JSON.stringify(m)}`);
        if (!touch && !m.party) throw new Error('Party is not shown beside the sheet');
        // Say, Undo and Redo keep clear of the sheet's column (and its filters) and of the die, at this size and at a TV's.
        for (const size of touch ? [] : [large ? 'large' : 'normal', 'tv', large ? 'large' : 'normal']) {
          await page.evaluate((s) => window.hextable.ui.setSize(s), size); await menuStill(page);
          const col = await box(page, '#drawer'), die = await box(page, '#btn-menu');
          const chips = await page.evaluate(() => [...document.querySelectorAll('#chips button')].filter((b) => !b.hidden && b.getClientRects().length && getComputedStyle(b).visibility !== 'hidden').map((b) => { const r = b.getBoundingClientRect(); return { id: b.id, l: r.left, t: r.top, r: r.right, b: r.bottom }; }));
          if (!chips.length) throw new Error(`no chip beside the die (${size})`);
          const over = chips.filter((c) => !apart(c, col) || !apart(c, die) || c.l < 0);
          if (over.length || chips.some((c) => Math.abs(c.t - chips[0].t) > 2)) throw new Error(`the chips are not in a row clear of the column and the die (${size}): ${JSON.stringify({ chips, col, die })}`);
          if (size === 'tv') await shot(page, `menu-${tag}-sheet-tv`);
        }
        // The die in the sheet's own corner (Setup, "Bottom right"): the column ends above the die, so the chips stay beside it, under the column, and do not jump left of the column.
        if (!touch) {
          for (const size of [large ? 'large' : 'normal', 'tv']) {
            await page.evaluate((s) => { window.hextable.ui.setSize(s); window.hextable.drawer.setToken('right'); }, size); await menuStill(page);
            const die = await box(page, '#btn-menu'), levels = await box(page, '#menu-levels'), row = await box(page, '#chips');
            if (!row || !die || !levels || die.r < m.vw - 40 || row.r > die.l || die.l - row.r > 16 || row.b <= die.t || row.t >= die.b || row.t < levels.b - 1) throw new Error(`the die on the right: the chips are not beside it and under the sheet's column (${size}): ${JSON.stringify({ row, die, levels })}`);
            await shot(page, `menu-${tag}-sheet-die-right-${size}`);
          }
          // A column that does leave no room (a narrower screen, the die in the middle): the row stands above the die, and the last-thing line stands above the row, not under it.
          await page.evaluate((s) => { window.hextable.ui.setSize(s); window.hextable.drawer.setToken('center'); }, large ? 'large' : 'normal');
          await page.setViewportSize({ width: 1100, height: 800 }); await menuStill(page);
          await wait(page, () => document.body.classList.contains('chips-up'));
          const row = await box(page, '#chips'), line = await box(page, '#lastline');
          if (!row || !line || !apart(row, line)) throw new Error(`the chips' row is over the last-thing line: ${JSON.stringify({ row, line })}`);
          await page.setViewportSize(opts.viewport); await menuStill(page);
        }
        // the symbols of my characters at the top of the sheet: a thumb high, the one shown marked; a tap switches the sheet
        const sy = await page.evaluate(() => [...document.querySelectorAll('#c-chars .c-char')].map((b) => { const r = b.getBoundingClientRect(); return { id: b.dataset.char, sel: b.getAttribute('aria-pressed') === 'true', name: b.getAttribute('aria-label'), w: r.width, h: r.height, on: r.left >= 0 && r.right <= innerWidth && r.top >= 0 }; }));
        if (sy.length !== 4 || sy.filter((x) => x.sel).length !== 1 || sy.find((x) => x.sel).id !== hero || sy.some((x) => x.w < 43.5 || x.h < 43.5 || !x.on || !x.name)) throw new Error(`the symbols at the top of the sheet: ${JSON.stringify(sy)}`);
        const other = sy.find((x) => !x.sel);
        await press(page, touch, `#c-chars .c-char[data-char="${other.id}"]`);
        await wait(page, (n) => document.getElementById('c-name').textContent.trim() === n && document.querySelector('#c-chars .c-char[aria-pressed="true"]')?.getAttribute('aria-label') === n, other.name);
        if (!(await page.evaluate(() => window.hextable.drawer.isOpen && window.hextable.drawer.path[0] === 'sheet'))) throw new Error('a tap on a symbol put the sheet away');
        await press(page, touch, `#c-chars .c-char[data-char="${hero}"]`);
        await wait(page, (n) => document.getElementById('c-name').textContent.trim() === n, name);
        await press(page, touch, '#btn-menu');
        await waitShown(page, '#drawer', false);
      });

      await run.do('the fan turned on in Setup: a tap on the die fans the symbols; the menu button still works; turned off, it is gone', async () => {
        const turnFan = async (on) => {
          await openMenu(page, 'settings/menu'); await waitShown(page, '#set-die-fan');
          if ((await page.isChecked('#set-die-fan')) === on) throw new Error(`the box was already ${on ? 'ticked' : 'unticked'}`);
          await press(page, touch, '#set-die-fan');
          await wait(page, (v) => window.hextable.drawer.fan === v, on);
          await closeMenu(page);
        };
        const fan = async () => {
          await press(page, touch, '#btn-menu');
          await wait(page, () => window.hextable.drawer.fanned && [...document.querySelectorAll('#arc .arc-b')].length > 0 && [...document.querySelectorAll('#arc .arc-b')].every((b) => getComputedStyle(b).opacity === '1' && !b.getAnimations().length));
        };
        const gone = () => wait(page, () => !window.hextable.drawer.fanned && !window.hextable.drawer.isOpen && !document.getElementById('menu-arc')?.getClientRects().length);
        await turnFan(true);
        await fan();
        const at = await page.evaluate(() => { const die = document.getElementById('btn-menu').getBoundingClientRect(); return { panel: !document.getElementById('drawer').hidden && !!document.getElementById('drawer').classList.contains('open'),
          list: [...document.querySelectorAll('#arc .arc-b')].map((b) => { const r = b.getBoundingClientRect(), mid = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return { key: b.dataset.place, w: r.width, h: r.height, on: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, clear: r.right <= die.left || r.left >= die.right || r.bottom <= die.top || r.top >= die.bottom, top: mid?.closest('.arc-b') === b }; }) }; });
        const keys = at.list.map((b) => b.key), bad = at.list.filter((b) => b.w < 43.5 || b.h < 43.5 || !b.on || !b.clear || !b.top);
        if (at.panel || bad.length) throw new Error(`the fan: ${JSON.stringify({ panel: at.panel, bad })}`);
        for (const want of [`c:${hero}`, 'turns', 'dice', 'log', 'settings', 'dm']) if (!keys.includes(want)) throw new Error(`no symbol for ${want} in ${keys.join(', ')}`);
        await noSideways(page, 'solo, the fan'); await shot(page, `menu-${tag}-fan`);
        await press(page, touch, '#btn-menu'); await gone();                                   // a second tap puts it away
        await fan(); await openList(page, touch);                                              // the menu button still works, over the fan
        if (await page.evaluate(() => window.hextable.drawer.fanned || !!document.getElementById('menu-arc').getClientRects().length)) throw new Error('the fan stayed out under the list');
        await closeMenu(page);
        await fan(); await press(page, touch, '#arc .arc-b[data-place="dice"]');
        await wait(page, () => window.hextable.drawer.path[0] === 'dice' && !window.hextable.drawer.fanned);
        await waitShown(page, '#dicepanel'); await menuStill(page); await closeMenu(page);
        await turnFan(false);
        await oldGone(page, 'solo, the fan turned off');
        await press(page, touch, '#btn-menu');
        await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet');
        await menuStill(page); await closeMenu(page);
      });

      await run.do('a fight on a hero\'s turn: the chip says the round and "Your turn", End turn stands beside the die and clear of it and of the chips', async () => {
        await page.evaluate(() => { const h = window.hextable; h.act({ type: 'startEncounter', center: h.state.entities.m1.pos, radius: 14 }); });
        await wait(page, () => !!window.hextable.state.encounter);
        await passTo(page, hero); await calm(page); await closeMenu(page);
        await wait(page, () => document.getElementById('btn-menu').classList.contains('turn'));
        const name = await state(page, (S, h) => S.entities[h].name, hero);
        await wait(page, (n) => new RegExp(`^Round \\d+ \u00b7 Your turn: ${n}$`).test(document.getElementById('turn-chip').dataset.text ?? ''), name);
        const c = await chipText(page);
        if (!c.mine || !/Open Turns$/.test(c.label)) throw new Error(`the chip: ${JSON.stringify(c)}`);
        const chip = await box(page, '#turn-chip'), btn = await box(page, '#menu-open');
        if (!chip || chip.h < 43 || chip.l < btn.r || Math.abs(chip.t - btn.t) > 4 || chip.r > opts.viewport.width) throw new Error(`the chip is not beside the menu button: ${JSON.stringify({ chip, btn })}`);
        const end = await box(page, '#turn-end'), die = await box(page, '#btn-menu'), chips = await box(page, '#chips');
        if (!end || end.text !== 'End turn' || end.h < 43.5 || end.w < 95.5) throw new Error(`End turn: ${JSON.stringify(end)}`);
        if (!apart(end, die) || !apart(end, chips) || die.l - end.r < 8 || die.l - end.r > 16) throw new Error(`End turn is not 12 px from the die and clear of the chips: ${JSON.stringify({ end, die, chips })}`);
        if (end.l < 0 || end.b > opts.viewport.height) throw new Error(`End turn is off the screen: ${JSON.stringify(end)}`);
        await noSideways(page, 'solo, my turn'); await shot(page, `menu-${tag}-myturn`);
      });

      await run.do('the chip opens Turns; End turn does not move when the sheet comes out; it ends the turn', async () => {
        await press(page, touch, '#turn-chip');
        await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.path[0] === 'turns');
        await waitShown(page, '#tracker'); await menuStill(page);
        await closeMenu(page);
        const before = await box(page, '#turn-end');
        await press(page, touch, '#btn-menu');
        await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet');
        await menuStill(page);
        const after = await box(page, '#turn-end');
        if (!after || Math.abs(after.l - before.l) > 1 || Math.abs(after.t - before.t) > 1) throw new Error(`End turn moved when the sheet came out: ${JSON.stringify({ before, after })}`);
        const top = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, [after.l + after.w / 2, after.t + after.h / 2]);
        if (top !== 'turn-end') throw new Error(`End turn is under ${top} while the sheet is out`);
        if (await page.$('#c-end')) throw new Error('the sheet has an End turn of its own');
        await shot(page, `menu-${tag}-sheet-myturn`);
        await page.waitForFunction(() => !window.hextable.timeline.busy());
        const t0 = await turnOf(page);
        await press(page, touch, '#turn-end');
        await wait(page, (t) => { const E = window.hextable.state.encounter; return !E || `${E.round}/${E.turn}/${E.order[E.turn]?.id}` !== t; }, t0);
        await calm(page);
        // End turn is there exactly when the turn is one this person runs (the rule that lights the ring).
        const say = await page.evaluate(() => ({ home: window.hextable.home, end: !document.getElementById('turn-end').hidden, lit: document.getElementById('btn-menu').classList.contains('turn') }));
        if ((say.home === 'sheet') !== say.end || say.end !== say.lit) throw new Error(`End turn, the ring and the rule disagree: ${JSON.stringify(say)}`);
        await closeMenu(page); await noSideways(page, 'solo, after End turn');
      });

      await run.do('with the fan on, the die on a turn I run is still the sheet, and End turn stands beside it', async () => {
        await passTo(page, hero); await calm(page); await closeMenu(page);
        await page.evaluate(() => window.hextable.drawer.setFan(true));
        await wait(page, () => document.getElementById('btn-menu').classList.contains('turn') && !document.getElementById('turn-end').hidden);
        await press(page, touch, '#btn-menu');
        await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet' && !window.hextable.drawer.fanned);
        await menuStill(page); await closeMenu(page);
      });
    } finally { await ctx.close(); }
  });
}

async function table(browser, url, label, dopts, popts) {
  await scenario(label, async (run) => {
    const dtouch = !!dopts.hasTouch, ptouch = !!popts.hasTouch;
    const dmCtx = await browser.newContext(dopts), plCtx = await browser.newContext(popts);
    try {
      const dm = await dmCtx.newPage(), pl = await plCtx.newPage();
      run.watch(dm, ' (DM)'); run.watch(pl, ' (player)');
      const sent = [];
      dm.on('websocket', (ws) => ws.on('framesent', (f) => { try { const m = JSON.parse(String(f.payload)); if (m.t === 'act') sent.push(m.action); } catch { /* not JSON */ } }));
      const at = `${url}?link=fast`;
      let hero, foe, name;
      await run.do('the DM hosts and a player joins and picks a hero from the list; the old ways in are gone on both seats', async () => {
        await open(dm, at); await dm.fill('#lobby-name', 'Screen DM'); await dm.click('#lobby-host');
        await wait(dm, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await dm.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(pl, at); await pl.fill('#lobby-name', 'Cal'); await pl.fill('#lobby-code', code); await pl.click('#lobby-join');
        await wait(pl, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(dm, 'dm'); await waitShown(dm, '#dm');
        await dm.locator('#dm-table button:has-text("Let in")').click();
        await waitShown(pl, '#lobby', false);
        await wait(pl, () => window.hextable.state?.entities?.fighter);
        await closeMenu(dm);
        name = await state(dm, (S) => Object.values(S.entities).find((e) => e.kind === 'pc').name);
        hero = await state(dm, (S) => Object.values(S.entities).find((e) => e.kind === 'pc').id);
        await chipPick(pl, `Play as ${name}`, ptouch ? 'tap' : 'click');
        await wait(dm, (h) => !!window.hextable.state.entities[h].owner, hero);
        await oldGone(dm, 'DM'); await oldGone(pl, 'player');
        if (await box(pl, '#turn-chip') || await box(dm, '#turn-end') || await box(pl, '#turn-end')) throw new Error('a chip or End turn out of a fight');
      });

      await run.do('the connection is a line at the foot of the list, and nothing of it stands on the map while it is good', async () => {
        await wait(pl, () => window.hextable.link?.known && window.hextable.link.state === 'good', null, 15000);
        if (await box(pl, '#menu-link')) throw new Error('a good link marks the menu button');
        await openList(pl, ptouch);
        await waitShown(pl, '#link-line');
        const line = (await pl.textContent('#link-line')).trim();
        if (!/^Connection: Good/.test(line) || !/Connected/.test(line) || !/The DM's connection: good/.test(line)) throw new Error(`the connection line says "${line}"`);
        const foot = await pl.evaluate(() => { const l = document.getElementById('link-line').getBoundingClientRect(), rows = [...document.querySelectorAll('#menu-root .menu-row, #menu-root .pr')].filter((b) => b.getClientRects().length).map((b) => b.getBoundingClientRect().bottom); return { top: l.top, last: Math.max(...rows), button: !!document.querySelector('#link-line button') }; });
        if (foot.top < foot.last - 1 || foot.button) throw new Error(`the line is not the foot of the list, or it is a button: ${JSON.stringify(foot)}`);
        await shot(pl, `menu-table-${ptouch ? 'phone' : 'wide'}-player-list`);
        await closeByCorner(pl, ptouch, 'player');
        await noSideways(pl, 'player');
      });

      await run.do('a creature the DM runs by hand: the DM has "you run it" and End turn; the player is told how long, and has no End turn', async () => {
        await dm.evaluate(() => { const h = window.hextable; h.act({ type: 'setting', key: 'autoEngage', value: false }); h.act({ type: 'startEncounter', center: h.state.entities.m1.pos, radius: 14 }); });
        await wait(dm, () => !!window.hextable.state.encounter);
        await dm.evaluate(() => { const a = document.getElementById('dm-auto'); a.checked = false; a.dispatchEvent(new Event('change', { bubbles: true })); });
        foe = await state(dm, (S) => S.encounter.order.map((o) => o.id).find((i) => S.entities[i].side === 'foe'));
        await passTo(dm, foe, { also: [pl] }); await calm(dm); await calm(pl); await closeMenu(dm); await closeMenu(pl);
        const fname = await state(dm, (S, f) => S.entities[f].name, foe);
        await wait(dm, (n) => new RegExp(`^Round \\d+ \u00b7 ${n} \u00b7 you run it$`).test(document.getElementById('turn-chip').dataset.text ?? ''), fname);
        if (!(await chipText(dm)).mine || !(await box(dm, '#turn-end'))) throw new Error('the DM runs the foe by hand and has no filled chip or no End turn');
        await wait(pl, (n) => new RegExp(`^Round \\d+ \u00b7 ${n} \u00b7 you (next|in \\d+)$`).test(document.getElementById('turn-chip').dataset.text ?? ''), fname);
        if ((await chipText(pl)).mine || await box(pl, '#turn-end')) throw new Error('the player has a filled chip or End turn on a foe\'s turn');
        const chip = await box(pl, '#turn-chip');
        if (chip.r > popts.viewport.width || chip.h < 43) throw new Error(`the player's chip: ${JSON.stringify(chip)}`);
        await noSideways(pl, 'player, a foe\'s turn'); await noSideways(dm, 'DM, a foe\'s turn');
        await shot(dm, `menu-table-${dtouch ? 'phone' : 'wide'}-dm-runs`); await shot(pl, `menu-table-${ptouch ? 'phone' : 'wide'}-player-waits`);
      });

      await run.do('the player\'s turn: the player\'s chip is filled, and End turn beside the player\'s die ends it; the DM\'s chip names the player and the DM has no End turn', async () => {
        await passTo(dm, hero, { also: [pl] }); await calm(dm); await calm(pl);
        await wait(pl, (n) => new RegExp(`^Round \\d+ \u00b7 Your turn: ${n}$`).test(document.getElementById('turn-chip').dataset.text ?? ''), name);
        await wait(dm, (n) => new RegExp(`^Round \\d+ \u00b7 ${n} \\(Cal\\)$`).test(document.getElementById('turn-chip').dataset.text ?? ''), name);
        if (await box(dm, '#turn-end')) throw new Error('the DM has End turn beside the die on another player\'s turn');
        const end = await box(pl, '#turn-end'), die = await box(pl, '#btn-menu'), chips = await box(pl, '#chips');
        if (!end || end.h < 43.5 || end.w < 95.5 || !apart(end, die) || !apart(end, chips)) throw new Error(`the player's End turn: ${JSON.stringify({ end, die, chips })}`);
        await shot(pl, `menu-table-${ptouch ? 'phone' : 'wide'}-player-turn`);
        await pl.waitForFunction(() => !window.hextable.timeline.busy());
        const n0 = sent.length, t0 = await turnOf(pl);
        await press(pl, ptouch, '#turn-end');
        await wait(pl, (t) => { const E = window.hextable.state.encounter; return `${E.round}/${E.turn}/${E.order[E.turn]?.id}` !== t; }, t0);
        if (sent.slice(n0).some((a) => a.type === 'endTurn')) throw new Error('the DM sent the endTurn, not the player');
        await wait(pl, () => document.getElementById('turn-end').hidden);
      });

      await run.do('the player\'s hero drops to 0 Hit Points on its own turn: End turn still stands beside the player\'s die and ends it', async () => {
        await passTo(dm, hero, { also: [pl] }); await calm(dm); await calm(pl);
        const full = await state(dm, (S, h) => S.entities[h].hp, hero), t0 = await turnOf(pl);
        await dm.evaluate((h) => window.hextable.act({ type: 'setHp', actor: h, hp: 0 }), hero);
        await wait(pl, (h) => window.hextable.state.entities[h].hp === 0, hero); await calm(pl);
        await wait(pl, () => !document.getElementById('turn-end').hidden);
        if ((await turnOf(pl)) !== t0) throw new Error('the turn moved by itself');
        const end = await box(pl, '#turn-end'), die = await box(pl, '#btn-menu');
        const top = await pl.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, [end.l + end.w / 2, end.t + end.h / 2]);
        if (top !== 'turn-end' || !apart(end, die)) throw new Error(`End turn at 0 Hit Points is under ${top}: ${JSON.stringify({ end, die })}`);
        await shot(pl, `menu-table-${ptouch ? 'phone' : 'wide'}-player-down`);
        await pl.waitForFunction(() => !window.hextable.timeline.busy());
        await press(pl, ptouch, '#turn-end');
        await wait(pl, (t) => { const E = window.hextable.state.encounter; return `${E.round}/${E.turn}/${E.order[E.turn]?.id}` !== t; }, t0);
        await dm.evaluate(([h, hp]) => window.hextable.act({ type: 'setHp', actor: h, hp }), [hero, full]);
        await wait(pl, ([h, hp]) => window.hextable.state.entities[h].hp === hp, [hero, full]);
      });

      await run.do('the DM skips the player\'s turn from the hero\'s row of Turns, which asks for a second tap', async () => {
        await passTo(dm, hero, { also: [pl] }); await calm(dm); await calm(pl);
        await press(dm, dtouch, '#turn-chip');
        await wait(dm, () => window.hextable.drawer.isOpen && window.hextable.drawer.path[0] === 'turns');
        await waitShown(dm, '#tracker'); await menuStill(dm);
        if (dtouch) await dm.evaluate(() => { const e = document.getElementById('tr-edit'); if (e && e.getClientRects().length && e.getAttribute('aria-pressed') !== 'true') e.click(); });      // on a phone the DM's buttons fold away until Edit
        const skip = `#tr-list li[data-id="${hero}"] button[data-do="skip"]`;
        await waitShown(dm, skip);
        await dm.waitForFunction(() => !window.hextable.timeline.busy());
        // A real tap at the button's place: the tracker is drawn again whenever a link report comes (often, under ?link=fast), and a tap that first waits for the button to hold still would never land.
        const tapSkip = async () => {
          await dm.evaluate((s) => document.querySelector(s).scrollIntoView({ block: 'center' }), skip); await sleep(200);
          const at = await dm.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, h: r.height, top: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest('button')?.dataset.do }; }, skip);
          if (at.h < 43 || at.top !== 'skip') throw new Error(`Skip turn is under 44 px or under something: ${JSON.stringify(at)}`);
          await tapAt(dm, dtouch, at.x, at.y);
        };
        const n0 = sent.length, t0 = await turnOf(dm);
        await tapSkip();
        await wait(dm, (s) => /Tap again to skip/.test(document.querySelector(s)?.textContent ?? ''), skip);
        if (sent.slice(n0).some((a) => a.type === 'endTurn') || (await turnOf(dm)) !== t0) throw new Error('the first tap on Skip turn ended the turn');
        await shot(dm, `menu-table-${dtouch ? 'phone' : 'wide'}-dm-skip`);
        await tapSkip();
        await wait(dm, (t) => { const E = window.hextable.state.encounter; return `${E.round}/${E.turn}/${E.order[E.turn]?.id}` !== t; }, t0);
        const last = sent.slice(n0).find((a) => a.type === 'endTurn');
        if (!last || last.skip !== true || last.actor !== hero) throw new Error(`the second tap did not send endTurn with skip: ${JSON.stringify(sent.slice(n0))}`);
        await closeMenu(dm);
      });

      // While the player is cut off the browser logs each failed reconnect as a console error. Those are the point of the step, not a fault (as in the pass `link`).
      const EXPECTED = /WebSocket connection to .* failed|ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_CONNECTION/;
      let cut = false;
      const pushProblem = run.problems.push.bind(run.problems);
      run.problems.push = (p) => (cut && /\(player\)/.test(p) && EXPECTED.test(p) ? run.problems.length : pushProblem(p));
      await run.do('a link that is lost marks the player\'s menu button with its shape and its word; the mark goes when the link is back', async () => {
        cut = true;
        await plCtx.setOffline(true);
        await pl.evaluate(() => window.hextable.dropSocket());
        await wait(pl, () => { const m = document.getElementById('menu-link'); return !m.hidden && m.dataset.state === 'lost'; }, null, 15000);
        const mark = await pl.evaluate(() => { const m = document.getElementById('menu-link'), b = document.getElementById('menu-open').getBoundingClientRect(); return { word: m.querySelector('.ld-word')?.textContent, shape: !!m.querySelector('.ld-lost svg'), says: document.getElementById('menu-says').textContent, w: b.width, right: b.right }; });
        if (mark.word !== 'Lost' || !mark.shape || !/Connection lost/.test(mark.says)) throw new Error(`the mark on the menu button: ${JSON.stringify(mark)}`);
        await waitShown(pl, '#offline-bar');
        await noSideways(pl, 'player, cut off'); await shot(pl, `menu-table-${ptouch ? 'phone' : 'wide'}-player-lost`);
        await plCtx.setOffline(false);
        await wait(pl, () => document.getElementById('menu-link').hidden && window.hextable.link?.state === 'good', null, 30000);
        await waitShown(pl, '#offline-bar', false);
        cut = false;
      });
    } finally { await dmCtx.close(); await plCtx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=menu.
export default async function (browser, url) {
  await solo(browser, url, 'menu: solo at 1280x800', DESK);
  await solo(browser, url, 'menu: solo at 390x844 with touch', PHONE);
  await solo(browser, url, 'menu: solo at 1280x800, Large text', DESK, true);
  await solo(browser, url, 'menu: solo at 390x844 with touch, Large text', PHONE, true);
  await table(browser, url, 'menu: the DM and a player, the DM at 1280x800 and the player on a phone', DESK, PHONE);
  await table(browser, url, 'menu: the DM and a player, the DM on a phone and the player at 1280x800', PHONE, DESK);
}
