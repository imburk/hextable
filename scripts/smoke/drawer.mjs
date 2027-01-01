import { join } from 'node:path';
import { sleep, spawnNear, spotsFor, scenario, wait, state, shown, waitShown, open, playSolo, tapAt, closeMenu, openMenu, openFold, openArc, menuStill, settle, viewStill, onCanvas, calm, panelTab, freeHero } from './lib.mjs';

// ---------- the drawer (docs/specs/table-ui.md, Decisions 2 and 3) ----------
// The drawer opens and closes every way the spec lists, at both sizes; the side is a preference; About holds the SRD attribution
// as the SRD gives it; the lobby reaches About before any table; and the tracker lists a fight's turns in the engine's order.
const SRD_TEXT = 'This work includes material from the System Reference Document 5.2 (“SRD 5.2”) by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.';
const rectOf = (page, sel) => page.evaluate((x) => { const r = document.querySelector(x).getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight }; }, sel);
async function drawerPass(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, phone = opts.viewport.width < 900;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      await run.do('the lobby has an About link that opens the menu above it, with the SRD statement, and closes back to the link', async () => {
        await open(page, url);
        await waitShown(page, '#splash', false, 2000).catch(() => { throw new Error('the splash is still up over the lobby'); });
        await page.click('#lobby-about');
        await waitShown(page, '#drawer'); await waitShown(page, '#about');
        if (!(await page.evaluate(() => { const r = document.getElementById('drawer').getBoundingClientRect(); return document.elementFromPoint(r.left + 40, r.top + 120)?.closest('#drawer') !== null; }))) throw new Error('the menu is under the lobby');
        const text = await page.$eval('#ab-srd-text', (e) => e.textContent);
        if (text !== SRD_TEXT) throw new Error(`About does not carry the SRD statement as given: ${text}`);
        if ((await page.evaluate(() => document.getElementById('drawer').dataset.path)) !== 'about') throw new Error('About did not open as its own screen');
        await closeMenu(page);
        if ((await page.evaluate(() => document.activeElement?.id)) !== 'lobby-about') throw new Error('focus did not return to the About link');
      });
      await run.do('play solo: a token, a closed menu, no old panel buttons', async () => {
        await playSolo(page);
        await waitShown(page, '#btn-menu'); await waitShown(page, '#drawer', false);
        for (const id of ['btn-tracker', 'btn-log', 'btn-look', 'btn-dm']) if (await page.$('#' + id)) throw new Error(`#${id} is still on the page`);
      });
      // #1741: selection and stale confirms. The valley has no pit or lower level to ask about (the unit tests pin those words); what is checked here is on the map itself.
      await run.do('a tap on the selected hero sends it no move; Esc says what it put away and that the hero is still selected; a view that moves between a press and its lift does not change the hex tapped', async () => {
        const ID = 'fighter', posOf = () => state(page, (S, i) => ({ q: S.entities[i].pos.q, r: S.entities[i].pos.r, z: S.entities[i].pos.z }), ID);
        const toastNow = () => page.evaluate(() => { const t = document.getElementById('toast'); return t.hidden ? '' : t.textContent; });
        await calm(page); await page.evaluate((i) => window.hextable.R.focus(i, true), ID); await settle(page, ID); await viewStill(page);       // the hero is looked at (a phone starts with it off the screen)
        // #1913: the hero's feet and trunk (the lower half of the body, from foot to head) are his whatever hex the ray meets behind them; his head and shoulders, drawn over the next hex's floor, are tried in the next step.
        const at0 = await posOf(), body = await page.evaluate((i) => { const h = window.hextable, p = h.R.screenOf(h.state.entities[i].pos), b = h.R.bodyOf(i); return p && b && { x: p.x, y: p.y, up: p.y - b.head.y }; }, ID);
        let said = false, opened = false;
        for (const dy of [0, -0.15, -0.3, -0.45].map((t) => t * body.up)) {       // the hero's body, from its feet up to the waist: a tap there is on the hero, whatever hex the ray meets behind it
          if (!(await onCanvas(page, body.x, body.y + dy))) continue;
          await tapAt(page, touch, body.x, body.y + dy); await sleep(350);
          const t = await toastNow(), at = await posOf();
          if (at.q !== at0.q || at.r !== at0.r || /get there|Moving/.test(t)) throw new Error(`a tap on the selected hero at ${dy} moved it or asked to: ${JSON.stringify(at)} "${t}"`);
          if (/is selected|already there/.test(t)) said = true;
          // #1820 (ben2): the tap that says "Tap again for the sheet" is followed by a tap that opens it; a sheet that came up is put away before the next tap on the body.
          if (await wait(page, () => window.hextable.drawer.isOpen, null, 900).then(() => true, () => false)) { opened = true; await closeMenu(page); await sleep(200); }
        }
        if (!said) throw new Error('a tap on the selected hero said nothing');
        if (!opened) throw new Error('a second tap on the selected hero did not open its sheet');
        // Esc after an arm: the Leap row (the Move group's "More" outside a fight) arms the aim, Esc puts it down and says so.
        await panelTab(page, 'explore');
        await page.evaluate(() => { const d = document.querySelector('#ap-explore details.ap-more'); if (d && !d.open) d.open = true; });
        await (touch ? page.locator('#ap-explore [data-row="leap"]').tap({ timeout: 5000 }) : page.click('#ap-explore [data-row="leap"]', { timeout: 5000 }));
        await wait(page, () => window.hextable.mode.kind === 'leap');
        await closeMenu(page); await page.keyboard.press('Escape');
        await wait(page, () => window.hextable.mode.kind === 'move');
        const said2 = await toastNow();
        if (!/^Cancelled\. Brenna is still selected\.$/.test(said2)) throw new Error(`Esc said "${said2}"`);
        // The camera moves under a press: the hero goes to the hex the press began on (one step from it), not to the hex that is under the pointer when the finger lifts.
        await sleep(300); await calm(page); await settle(page, ID); await viewStill(page);
        const pick = await page.evaluate((i) => { const h = window.hextable, S = h.state, e = S.entities[i];
          for (const [dq, dr] of [[1, 0], [0, 1], [-1, 1], [1, -1], [0, -1], [-1, 0]]) { const q = e.pos.q + dq, r = e.pos.r + dr, p = h.R.screenOf({ q, r, z: e.pos.z });
            if (p && !Object.values(S.entities).some((o) => o.pos && o.pos.q === q && o.pos.r === r) && p.x > 20 && p.y > 20 && p.x < innerWidth - 20 && p.y < innerHeight - 140) return { q, r, x: p.x, y: p.y }; }
          return null; }, ID);
        if (!pick || !(await onCanvas(page, pick.x, pick.y))) throw new Error(`no free hex beside the hero could be pressed: ${JSON.stringify(pick)}`);
        const cdp = await page.context().newCDPSession(page), still = { x: Math.round(pick.x), y: Math.round(pick.y) };
        const t0 = Date.now() / 1000;       // the press lasts 150 ms by its own times, however long a slow machine takes to send and handle it (over 600 ms is no tap)
        const pointer = (type, touchPoints) => (touch ? cdp.send('Input.dispatchTouchEvent', { type, touchPoints, timestamp: t0 + (type === 'touchEnd' ? 0.15 : 0) }) : cdp.send('Input.dispatchMouseEvent', { type, timestamp: t0 + (type === 'mouseReleased' ? 0.15 : 0), x: still.x, y: still.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'mouse' }));
        await pointer(touch ? 'touchStart' : 'mousePressed', [still]);
        await page.evaluate(() => { const c = (window.hextable.R.inner ?? window.hextable.R).cam; c.x += 3.6; c.z += 1.2; });       // the follow camera moves the view by two hexes or so
        await sleep(120);
        await pointer(touch ? 'touchEnd' : 'mouseReleased', []);
        await wait(page, (p) => { const e = window.hextable.state.entities.fighter; return e.pos.q === p.q && e.pos.r === p.r; }, pick);
        await cdp.detach();
      });
      // #2418: the selected hero's figure as drawn is the hero, its head too, where the ray comes down on a free hex behind it (#1913 gave that floor the tap, and a DM lost her place). Plain grass is laid round him, and for each way the
      // view is turned a tap on his head moves him nowhere; then a tap on a hex beside the figure still walks him.
      await run.do('a tap on the head of the selected hero, over the floor of a free hex behind him, selects him and walks him nowhere, at four turns of the view; a tap beside the figure walks', async () => {
        const ID = 'fighter', posOf = () => state(page, (S, i) => ({ q: S.entities[i].pos.q, r: S.entities[i].pos.r, z: S.entities[i].pos.z }), ID);
        await calm(page);
        await page.evaluate(async (i) => {
          const h = window.hextable, G = (await import('./shared/grid.js')).gridOf(h.state.map), lv = h.state.map.levels[0], ops = [];
          for (const o of Object.values(h.state.entities)) if (o.side !== 'party' && o.pos && G.dist(o.pos, h.state.entities[i].pos) <= 3) h.act({ type: 'remove', actor: o.id });       // foes only: the party stays (the arc's symbols are read after)
          for (const t of G.range(h.state.entities[i].pos, 2)) if (lv.tiles[`${t.q},${t.r}`]) ops.push({ op: 'tile', level: lv.id, at: { q: t.q, r: t.r }, tile: { t: 'grass', lift: 0.6 } });
          h.act({ type: 'mapEdit', ops });
        }, ID);
        await wait(page, (i) => { const S = window.hextable.state, p = S.entities[i].pos; return S.map.levels[0].tiles[`${p.q},${p.r}`]?.t === 'grass' && window.hextable.waiting === 0; }, ID);
        let tried = 0;
        for (const yaw of [0.5, 1.0, 2.1, 3.6]) {
          await page.evaluate(([i, y]) => { const h = window.hextable; h.select(i); const c = (h.R.inner ?? h.R).cam; c.yaw = y; c.dist = 22; c.goal = null; c.distGoal = null; h.R.focus(i, true); }, [ID, yaw]);
          await settle(page, ID); await viewStill(page);
          const spot = await page.evaluate((i) => {
            const h = window.hextable, R = h.R, S = h.state, e = S.entities[i], b = R.bodyOf(i); if (!b) return null;
            for (const t of [0.9, 0.8, 0.7]) {
              const x = b.x + t * (b.head.x - b.x), y = b.y + t * (b.head.y - b.y), hit = R.hitAt(x, y, 'touch');
              if (hit?.id === i && hit.ground && (hit.ground.q !== e.pos.q || hit.ground.r !== e.pos.r) && !Object.values(S.entities).some((o) => o.pos && o.pos.q === hit.ground.q && o.pos.r === hit.ground.r) && S.map.levels[0].tiles[`${hit.ground.q},${hit.ground.r}`]?.t === 'grass') return { x, y, ground: hit.ground };
            }
            return null;
          }, ID);
          if (!spot || !(await onCanvas(page, spot.x, spot.y))) continue;       // this turn of the view draws his head over no free hex (or off the map)
          const from = await posOf();
          await page.evaluate(() => { document.getElementById('toast').hidden = true; });
          await tapAt(page, touch, spot.x, spot.y);
          await wait(page, () => window.hextable.drawer.isOpen || (/is selected|Selected/.test(document.getElementById('toast').textContent) && !document.getElementById('toast').hidden), null, 6000)       // the second such tap opens his sheet
            .catch(async () => { throw new Error(`a tap on the head of the selected hero at yaw ${yaw} (${JSON.stringify(spot)}) was not told as a tap on him`); });
          await sleep(300);
          const to = await posOf();
          if (to.q !== from.q || to.r !== from.r) throw new Error(`a tap on the head of the selected hero at yaw ${yaw} (${JSON.stringify(spot)}) walked him from ${JSON.stringify(from)} to ${JSON.stringify(to)}`);
          tried++; if (await page.evaluate(() => window.hextable.drawer.isOpen)) await closeMenu(page); await calm(page);
        }
        if (tried < 2) throw new Error(`only ${tried} of four turns of the view drew his head over a free hex: the check is too weak`);
        await settle(page, ID); await viewStill(page);
        const beside = await page.evaluate((i) => {
          const h = window.hextable, S = h.state, e = S.entities[i];
          for (const [dq, dr] of [[1, 0], [0, 1], [-1, 1], [1, -1], [0, -1], [-1, 0]]) {
            const q = e.pos.q + dq, r = e.pos.r + dr, p = h.R.screenOf({ q, r, z: e.pos.z }), hit = p && h.R.hitAt(p.x, p.y, 'touch');
            if (hit && !hit.id && !hit.self && p.x > 20 && p.y > 20 && p.x < innerWidth - 20 && p.y < innerHeight - 140 && !Object.values(S.entities).some((o) => o.pos && o.pos.q === q && o.pos.r === r)) return { q, r, x: p.x, y: p.y };
          }
          return null;
        }, ID);
        if (!beside || !(await onCanvas(page, beside.x, beside.y))) throw new Error(`no free hex beside the figure: ${JSON.stringify(beside)}`);
        await tapAt(page, touch, beside.x, beside.y);
        await wait(page, (p) => { const e = window.hextable.state.entities.fighter; return e.pos.q === p.q && e.pos.r === p.r; }, beside, 6000);
        await calm(page);
      });
      await run.do('the token is one 64 px die at the bottom centre, over the map, and the dock is gone', async () => {
        const r = await rectOf(page, '#btn-menu');
        if (Math.abs(r.w - 64) > 1 || Math.abs(r.h - 64) > 1) throw new Error(`the token is ${r.w} x ${r.h}`);
        if (Math.abs((r.l + r.r) / 2 - r.vw / 2) > 2) throw new Error(`the token is not at the centre: ${JSON.stringify(r)}`);
        // M3 (round 6): the token is at the bottom edge and stays there; M4: the dock is gone, the action rows are the groups of the Character screen.
        if (r.vh - r.b > 24 || r.vh - r.b < 8) throw new Error(`the token is not at the bottom edge: ${JSON.stringify(r)}`);
        if (await page.$('#dock, #ap-tabs')) throw new Error('the dock is still in the page (M4 took it away)');
        for (const gone of ['#top', '#status']) if (await page.$(gone)) throw new Error(`${gone} is still on the page (M3 took it away)`);
        // docs/specs/menu.md: the order strip, the arc, the strip of symbols and the sheet's End turn are out of the page; the menu button is in the top left; outside a fight there is no turn chip and no End turn.
        for (const gone of ['#order', '#menu-arc', '#menu-strip', '#c-end', '#link-dot']) if (await page.$(gone)) throw new Error(`${gone} is still on the page (menu.md, M2)`);
        const mb = await rectOf(page, '#menu-open');
        if (mb.w < 44 || mb.h < 44 || mb.l > 40 || mb.t > 40) throw new Error(`the menu button is not 44 px in the top left: ${JSON.stringify(mb)}`);
        if (await shown(page, '#turn-chip') || await shown(page, '#turn-end')) throw new Error('the turn chip or End turn is showing outside a fight');
        const who = await page.evaluate(() => { const b = document.getElementById('btn-menu'), q = b.getBoundingClientRect(); return { hit: document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)?.closest('#btn-menu') !== null, name: b.getAttribute('aria-label'), face: getComputedStyle(b.querySelector('.tk-face')).fill }; });
        if (!who.hit) throw new Error('something covers the token');
        if (who.name !== 'Your character') throw new Error(`the die is called ${who.name}`);
        if (!/^rgb\(201, 154, 62\)$/.test(who.face)) throw new Error(`the Classic die is not brass: ${who.face}`);
        if (await shown(page, '#menu-badge')) throw new Error('a badge shows with nothing waiting');
      });
      await run.do('the menu button opens a list of names: a row for each character, then Party, Dice, Log and chat, Setup, DM tools, About, Help and feedback', async () => {
        await page.click('#menu-open'); await waitShown(page, '#menu-root');
        await wait(page, () => window.hextable.drawer.arc);
        await sleep(800);
        if ((await page.getAttribute('#menu-open', 'aria-expanded')) !== 'true' || (await page.getAttribute('#btn-menu', 'aria-expanded')) !== 'false') throw new Error('aria-expanded: the menu button says its panel is out, the die does not');
        if ((await page.evaluate(() => document.getElementById('drawer').dataset.path)) !== '') throw new Error('it did not open on the list');
        if ((await page.textContent('#drawer-title')) !== 'Menu') throw new Error(`the list is headed ${await page.textContent('#drawer-title')}`);
        const syms = (await page.$$eval('#menu-root .pr, #menu-root .menu-row', (b) => b.filter((x) => !x.hidden && x.getClientRects().length).map((x) => { const r = x.getBoundingClientRect(), n = x.querySelector('strong, .mr-name'), q = n.getBoundingClientRect(); return { name: n.textContent.trim(), words: q.width > 20 && q.height > 8, char: x.classList.contains('pr'), spoken: x.textContent.replace(/\s+/g, ' ').trim(), w: r.width, h: r.height, l: r.left, t: r.top, r: r.right, b: r.bottom, svg: !!x.querySelector('svg, .pr-sig') }; }))).sort((a, b) => a.t - b.t);
        const names = syms.filter((x) => !x.char).map((x) => x.name);
        if (names.join() !== 'DM tools,Party,Dice,Log and chat,Setup,About,Help and feedback') throw new Error(`the rows: ${names}`);      // solo, the player is the DM too
        const chars = syms.filter((x) => x.char);
        if (chars.length !== 4 || syms.slice(1, 5).some((x) => !x.char)) throw new Error(`the characters are not the four rows under DM tools (#2358): ${JSON.stringify(syms.map((x) => x.name))}`);
        if (chars.some((c) => !/\d+ \/ \d+ HP|Your turn|Down|Play as/.test(c.spoken))) throw new Error(`a character's row does not say its state: ${JSON.stringify(chars.map((c) => c.spoken))}`);
        const vp = page.viewportSize();
        for (const x of syms) {
          if (x.h < 44 || x.w < 200) throw new Error(`${x.name} is ${x.w} x ${x.h}`);
          if (!x.svg || !x.name || !x.words) throw new Error(`${x.name || 'a row'} has no drawing or no words on the screen`);
          if (x.l < 0 || x.r > vp.width) throw new Error(`${x.name} is off the screen: ${JSON.stringify(x)}`);
        }
        for (let i = 1; i < syms.length; i++) if (syms[i].t < syms[i - 1].b - 1) throw new Error(`${syms[i].name} and ${syms[i - 1].name} overlap`);
        if (!(await page.evaluate(() => { const q = document.getElementById('btn-menu').getBoundingClientRect(); return document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2)?.closest('#btn-menu') !== null; }))) throw new Error('the list covers the die');
        if (await page.$('#drawer-tabs')) throw new Error('the old tab strip is still there');
        if (await page.$('#arc')) throw new Error('a part of the arc is still in the page');
        // The note about the health ring, once on a device: one line and Got it.
        if (!(await shown(page, '#ring-note')) || !/health/.test(await page.textContent('#ring-note-text'))) throw new Error('no note about the health ring the first time');
        await page.click('#ring-ok'); await waitShown(page, '#ring-note', false);
        if ((await page.evaluate(() => localStorage.getItem('hextable.seen.ring'))) !== 'true') throw new Error('the note was not put away for good');
        if (await shown(page, '#link-line')) throw new Error('a solo table shows a connection line');
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/menu-list-${phone ? 'phone' : 'wide'}.png` }).catch(() => {});
      });
      await run.do('a row opens its page in the same panel, a dialog from the left with an x and no handle: a column on a wide screen, the width of the screen less 44 px on a phone; the sheet of a character rises from the bottom on a phone and is a column on the right on a wide screen (menu.md, M3)', async () => {
        await openArc(page);
        await page.click('#menu-root [data-go="turns"]'); await waitShown(page, '#drawer'); await waitShown(page, '#tracker');
        await waitShown(page, '#menu-root', false);
        await sleep(900);
        const r = await rectOf(page, '#drawer');
        if (r.l > 2 || r.t > 2 || r.vh - r.b > 2) throw new Error(`the menu is not a panel from the left, the full height: ${JSON.stringify(r)}`);
        if (phone ? Math.abs(r.vw - r.r - 44) > 2 : (r.w < 340 || r.w > 580)) throw new Error(`the menu's width: ${JSON.stringify(r)}`);
        if ((await page.getAttribute('#drawer', 'role')) !== 'dialog') throw new Error('the menu is not a dialog over the map');
        const small = await page.evaluate(() => [...document.querySelectorAll('#drawer-back, #drawer-close')].filter((b) => b.getBoundingClientRect().height < 44 || b.getBoundingClientRect().width < 44).map((b) => b.id || b.dataset.id));
        if (small.length) throw new Error(`targets under 44 px: ${small}`);
        if (!(await shown(page, '#drawer-close'))) throw new Error('the menu has no x');
        if (await shown(page, '#drawer-handle')) throw new Error('the menu, a panel from the side, has a handle');
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/menu-screen-${phone ? 'phone' : 'wide'}.png` }).catch(() => {});
        // the sheet: its own shape
        await openMenu(page, 'sheet'); await sleep(900);
        const q = await rectOf(page, '#drawer');
        if (phone) {
          if (Math.abs(q.w - q.vw) > 2 && q.w > 561) throw new Error(`the sheet is ${q.w} wide`);
          if (Math.abs(q.t - 0.12 * q.vh) > 4) throw new Error(`the sheet does not stop 12% below the top: ${q.t}`);
          if (await shown(page, '#drawer-close')) throw new Error('a phone sheet has an x');
          if (!(await shown(page, '#drawer-handle')) || (await rectOf(page, '#drawer-handle')).h < 44) throw new Error('a phone sheet has no handle a thumb high');
        } else {
          if (Math.abs(q.r - q.vw) > 2 || q.w < 340 || q.w > 580 || q.t > 2) throw new Error(`a wide screen's sheet is a column on the right: ${JSON.stringify(q)}`);
          if (!(await shown(page, '#drawer-close')) || await shown(page, '#drawer-handle')) throw new Error('a column has an x and no handle');
          const p = await rectOf(page, '#cam-party');
          if (p.r > q.l + 1) throw new Error(`Party is under the sheet's column: ${JSON.stringify([p, q])}`);
        }
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/menu-sheet-${phone ? 'phone' : 'wide'}.png` }).catch(() => {});
        await openMenu(page, 'turns');
      });
      await run.do('every page is headed by its own name and has a way back to the list; the list marks the place it was left at; a section keeps the page\'s name, and a screen inside a screen has a way back that names it', async () => {
        const rows = await page.evaluate(() => document.querySelectorAll('#tr-list li[data-id]').length);
        if (rows < 4) throw new Error(`${rows} rows`);
        if ((await page.$eval('#drawer-title', (e) => e.tagName + e.textContent)) !== 'H2Party') throw new Error(`the heading: ${await page.textContent('#drawer-title')}`);
        if ((await page.evaluate(() => document.activeElement?.id)) !== 'drawer-title') throw new Error('focus did not move to the heading of the screen');
        if ((await page.textContent('#drawer-title')) === 'Menu' || (await page.getAttribute('#drawer-back', 'aria-label')) !== 'Back to Menu' || !(await shown(page, '#drawer-back'))) throw new Error(`a page is headed "Menu", or has no way back to the list: ${await page.$eval('#drawer-head', (e) => e.textContent)}`);
        const cur = () => page.$$eval('#menu-root [aria-current="page"]', (x) => x.map((b) => b.id || b.dataset.id));
        if ((await cur()).join() !== 'tab-turns') throw new Error(`the list marks ${await cur()}`);
        const strip = await page.$$eval('#menu-root .pr, #menu-root .menu-row:not([hidden])', (x) => x.map((b) => b.querySelector('strong, .mr-name').textContent.trim()));
        if (strip.slice(4).join() !== 'Party,Dice,Log and chat,Setup,DM tools,About,Help and feedback' || strip.length !== 11) throw new Error(`the list: ${strip}`);
        // Back to the list and another row: the page swaps where it is, and the heading is that page's name.
        await page.click('#drawer-back'); await wait(page, () => window.hextable.drawer.arc);
        if ((await page.evaluate(() => document.activeElement?.id)) !== 'tab-turns') throw new Error('back to the list did not leave the focus on the row it came from');
        await openMenu(page, 'settings');
        if ((await page.textContent('#drawer-title')) !== 'Setup' || (await cur()).join() !== 'tab-settings') throw new Error(`Setup: heading ${await page.textContent('#drawer-title')}, strip ${await cur()}`);
        await waitShown(page, '#tracker', false);
        await openMenu(page, 'sheet');
        const who = await state(page, (S) => S.entities[document.querySelector('#party .pr.sel').dataset.id].name);
        if ((await page.textContent('#drawer-title')) !== who) throw new Error(`a character's page is headed ${await page.textContent('#drawer-title')}, not ${who}`);
        // M10: a page with sections keeps its own name while a section is open; the section's bar says it is open, and Left shuts it with the focus on its bar.
        await openMenu(page, 'dm/creatures');
        // #1735: the Creatures screen is short bars with none open (it was one list of about 390 controls). #2021: Place selected, Hide and Remove lead it (the Selected creature block), and a tap on a bar opens its section in place without shutting another. #2143: the rare tools share one Advanced bar.
        { const f = await page.evaluate(() => { const s = document.getElementById('dm-sec-creatures'), v = (e) => e.getClientRects().length > 0; return { bars: [...s.querySelectorAll(':scope > .fold-bar')].filter(v).length, open: [...s.querySelectorAll(':scope > .fold-bar[aria-expanded="true"]')].length, controls: [...s.querySelectorAll('button, input, select, textarea')].filter(v).length, selected: [...s.querySelectorAll('#dm-selected button')].filter(v).map((b) => b.id).join(), h: Math.round(s.getBoundingClientRect().height) }; });
          if (f.bars < 4 || f.open !== 0 || f.selected !== 'dm-place,dm-hide,dm-remove' || f.controls !== f.bars + 3 || f.h > 480) throw new Error(`the Creatures screen on opening: ${JSON.stringify(f)}`);
          await openFold(page, 'give'); await openFold(page, 'creatures');
          const g = await page.evaluate(() => ({ give: document.getElementById('dm-fold-give').getAttribute('aria-expanded'), sec: document.getElementById('dm-give').getClientRects().length > 0, spawn: document.getElementById('dm-spawn').getClientRects().length > 0 }));
          if (g.give !== 'true' || !g.sec || !g.spawn) throw new Error(`a section opens in place and the others stay: ${JSON.stringify(g)}`);
          await page.click('#dm-fold-give'); await wait(page, () => document.getElementById('dm-fold-give').getAttribute('aria-expanded') === 'false' && document.getElementById('dm-fold-creatures').getAttribute('aria-expanded') === 'true'); }
        if ((await page.textContent('#drawer-title')) !== 'DM tools') throw new Error(`the heading with a section open: ${await page.textContent('#drawer-title')}`);
        if ((await page.getAttribute('#drawer-back', 'aria-label')) !== 'Back to Menu') throw new Error('a section of a page is not a screen under it: the way back is the list\'s, not the section\'s');
        if ((await page.getAttribute('#acc-bar-dm-creatures', 'aria-expanded')) !== 'true' || !(await shown(page, '#dm-spawn'))) throw new Error('Creatures is not open');
        await page.focus('#acc-bar-dm-creatures'); await page.keyboard.press('ArrowLeft'); await wait(page, () => document.getElementById('drawer').dataset.path === 'dm');
        if ((await page.evaluate(() => document.activeElement?.id)) !== 'acc-bar-dm-creatures') throw new Error('shutting a section did not leave the focus on its bar');
        // "All tools on one page" is a screen under DM tools: the way back names where it goes.
        await openMenu(page, 'dm/all');
        if (!/DM tools/.test(await page.textContent('#drawer-back')) || (await page.getAttribute('#drawer-back', 'aria-label')) !== 'Back to DM tools') throw new Error(`the way back says: ${await page.textContent('#drawer-back')}`);
        if (phone && (await page.evaluate(() => { const b = document.getElementById('drawer-back').getBoundingClientRect(); return b.width < 44 || b.height < 44; }))) throw new Error('the way back is under 44 px');
        await page.click('#drawer-back'); await wait(page, () => document.getElementById('drawer').dataset.path === 'dm');
        if ((await page.evaluate(() => document.activeElement?.dataset.sec)) !== 'all') throw new Error('back did not leave focus on the row that was chosen');
        if ((await page.textContent('#drawer-title')) !== 'DM tools') throw new Error('the heading after going back');
      });
      if (phone) await run.do('on a phone the menu runs to the bottom edge, its page ends above the die, with nothing of the old strip above its head', async () => {
        const d = await rectOf(page, '#drawer'), t = await rectOf(page, '#btn-menu');
        if (d.vh - d.b > 1) throw new Error(`the sheet stops ${d.vh - d.b} px short of the bottom`);
        const lv = await page.evaluate(() => document.getElementById('menu-levels').getBoundingClientRect().bottom);
        if (lv > t.t + 1) throw new Error(`the screen (${lv}) runs under the token (${t.t})`);
        if (await page.evaluate(() => { const h = document.getElementById('drawer-head').getBoundingClientRect(), d = document.getElementById('drawer-handle').getBoundingClientRect(); return h.top > d.bottom + 2; })) throw new Error('something stands between the handle and the head of the sheet');
      });
      await run.do('the die stays exactly where it is while the list comes out, a page opens, the place changes, and it closes', async () => {
        const at = () => page.evaluate(() => { const r = document.getElementById('btn-menu').getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map((v) => Math.round(v * 10) / 10).join(); });
        await closeMenu(page); await sleep(200);
        const home = await at(); const seen = [];
        await page.click('#menu-open'); await waitShown(page, '#menu-root');
        for (let i = 0; i < 6; i++) { seen.push(await at()); await sleep(150); }       // mid-slide too
        for (const where of ['sheet', 'turns', 'table/settings', 'dice']) { await openMenu(page, where); seen.push(await at()); }
        await closeMenu(page);
        for (let i = 0; i < 6; i++) { seen.push(await at()); await sleep(150); }
        const moved = seen.filter((x) => x !== home);
        if (moved.length) throw new Error(`the token moved: home ${home}, then ${[...new Set(moved)].join(' | ')}`);
      });
      await run.do('the corner that opened the menu and Escape close the list; Escape and the handle or x close a page; the die puts the sheet away; focus returns to the handle that opened the panel', async () => {
        const focus = () => page.evaluate(() => document.activeElement?.id);
        await page.click('#menu-open'); await waitShown(page, '#menu-root');
        await page.click('#drawer-close'); await waitShown(page, '#drawer', false);       // the panel's x stands where the menu button was, at both sizes (M3)
        if ((await focus()) !== 'menu-open') throw new Error(`focus did not return to the menu button (the corner, list): ${await focus()}`);
        if ((await page.getAttribute('#menu-open', 'aria-expanded')) !== 'false') throw new Error('aria-expanded after closing');
        await page.click('#menu-open'); await waitShown(page, '#menu-root');
        await page.keyboard.press('Escape'); await waitShown(page, '#drawer', false);
        if ((await focus()) !== 'menu-open') throw new Error('focus did not return to the menu button (Escape, list)');
        await openMenu(page, 'turns');
        await page.keyboard.press('Escape'); await waitShown(page, '#drawer', false);
        if ((await focus()) !== 'menu-open') throw new Error('focus did not return to the menu button (Escape, page)');
        await openMenu(page, 'turns');
        await page.click('#drawer-close'); await waitShown(page, '#drawer', false);
        if ((await focus()) !== 'menu-open') throw new Error('focus did not return to the menu button (the x)');
        // The die is the sheet's handle: it pulls it out and puts it away, and the focus comes back to it.
        await page.click('#btn-menu'); await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet' && window.hextable.drawer.path[0] === 'sheet');
        if ((await page.getAttribute('#btn-menu', 'aria-expanded')) !== 'true' || (await page.getAttribute('#menu-open', 'aria-expanded')) !== 'false') throw new Error('aria-expanded with the sheet out');
        if (await shown(page, '#drawer-back')) throw new Error('the sheet has a way back to the list');
        await page.click('#btn-menu'); await waitShown(page, '#drawer', false);
        if ((await focus()) !== 'btn-menu') throw new Error('focus did not return to the die (die, sheet)');
        if (!phone) {
          await page.keyboard.press('m'); await waitShown(page, '#menu-root');
          await page.keyboard.press('m'); await waitShown(page, '#drawer', false);
        }
      });
      await run.do('one tap on the map closes every level, and that tap does nothing else', async () => {
        await openMenu(page, 'table/settings'); await sleep(900);
        const clear = phone ? [375, 300] : [1200, 300];       // beside the menu: the 44 px of map a phone's menu leaves, the map beside a wide screen's column
        const at = await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, clear);
        if (at !== 'drawer-scrim') throw new Error(`the clear zone is ${at}, not the dimmed map's scrim`);
        const pos = await state(page, (S) => JSON.stringify(Object.values(S.entities).map((e) => e.pos)));
        await tapAt(page, touch, clear[0], clear[1]);
        await waitShown(page, '#drawer', false);
        if ((await state(page, (S) => JSON.stringify(Object.values(S.entities).map((e) => e.pos)))) !== pos) throw new Error('the tap moved somebody');
        if ((await page.evaluate(() => document.activeElement?.id)) !== 'menu-open') throw new Error('focus did not return to the menu button (the map)');
        // A closed menu opens on its list, and one tap on the map closes that too and does nothing else.
        await page.click('#menu-open'); await waitShown(page, '#menu-root'); await sleep(700);
        if ((await page.evaluate(() => document.getElementById('drawer').dataset.path)) !== '') throw new Error('a closed menu did not open on the list');
        if ((await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.id, clear)) !== 'drawer-scrim') throw new Error('with the list out the map is not the clear zone');
        await tapAt(page, touch, clear[0], clear[1]);
        await waitShown(page, '#drawer', false);
        if ((await state(page, (S) => JSON.stringify(Object.values(S.entities).map((e) => e.pos)))) !== pos) throw new Error('the tap that closed the list moved somebody');
        if (await page.evaluate(() => window.hextable.drawer.isOpen)) throw new Error('the menu is still open');
      });
      await run.do('a drag on the header toward the side it came from closes the menu; a drag down on the handle closes a phone\'s sheet', async () => {
        await openMenu(page, 'turns'); await sleep(900);
        await page.evaluate(() => { const h = document.getElementById('drawer-head'), r = h.getBoundingClientRect(), y = r.top + 20, x = r.left + 200;
          const fire = (t, d) => h.dispatchEvent(new PointerEvent(t, { pointerId: 7, clientX: x - d, clientY: y, bubbles: true, isPrimary: true }));
          fire('pointerdown', 0); fire('pointermove', 30); fire('pointermove', 90); fire('pointerup', 90); });
        await waitShown(page, '#drawer', false);
        await openMenu(page, 'sheet'); await sleep(900);
        await page.evaluate((isPhone) => { const h = document.getElementById(isPhone ? 'drawer-handle' : 'drawer-head'), r = h.getBoundingClientRect(), y = r.top + 20, x = r.left + 160;
          const fire = (t, d) => h.dispatchEvent(new PointerEvent(t, { pointerId: 7, clientX: isPhone ? x : x + d, clientY: isPhone ? y + d : y, bubbles: true, isPrimary: true }));       // a column on the right goes back to the right
          fire('pointerdown', 0); fire('pointermove', 30); fire('pointermove', 90); fire('pointerup', 90); }, phone);
        await waitShown(page, '#drawer', false);
      });
      await run.do('Tab stays inside the list, and inside an open page', async () => {
        await openArc(page);
        for (let i = 0; i < 30; i++) await page.keyboard.press('Tab');
        if (!(await page.evaluate(() => !!document.activeElement?.closest('#drawer')))) throw new Error(`focus left the list: ${await page.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)}`);
        await page.keyboard.press('Escape'); await waitShown(page, '#drawer', false);
        await openMenu(page, 'turns');
        for (let i = 0; i < 30; i++) await page.keyboard.press('Tab');
        if (!(await page.evaluate(() => !!document.activeElement?.closest('#drawer')))) throw new Error('focus left the menu');
        await page.keyboard.press('Escape'); await waitShown(page, '#drawer', false);
      });
      await run.do('keys: M opens the list with the focus on its first row, the arrow keys move between its rows, Enter opens one, and Left or Backspace on a page goes back to the list', async () => {
        await page.evaluate(() => document.getElementById('gl').focus?.());
        await page.keyboard.press('m'); await waitShown(page, '#menu-root'); await sleep(700);
        const at = () => page.evaluate(() => { const a = document.activeElement; return a?.dataset.id ? `c:${a.dataset.id}` : a?.dataset.go ?? a?.id ?? ''; });
        const order = await page.$$eval('#menu-root .pr, #menu-root .menu-row', (x) => x.filter((b) => !b.hidden && b.getClientRects().length).sort((p, q) => p.getBoundingClientRect().top - q.getBoundingClientRect().top).map((b) => (b.dataset.id ? `c:${b.dataset.id}` : b.dataset.go ?? b.id)));
        if ((await at()) !== order[0]) throw new Error(`the focus starts on ${await at()}, not the first row`);
        await page.evaluate(() => { window.__leaked = []; addEventListener('keydown', (e) => window.__leaked.push(e.key)); });
        await page.keyboard.press('ArrowDown'); if ((await at()) !== order[1]) throw new Error(`ArrowDown reached ${await at()}`);
        await page.keyboard.press('ArrowUp'); await page.keyboard.press('ArrowUp'); if ((await at()) !== order[0]) throw new Error(`ArrowUp reached ${await at()}`);
        await page.focus('#drawer-title'); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowDown'); if ((await at()) !== order[0]) throw new Error(`ArrowDown from the heading reached ${await at()}`);
        await page.keyboard.press('End'); if ((await at()) !== order.at(-1)) throw new Error(`End reached ${await at()}`);
        await page.keyboard.press('Home'); if ((await at()) !== order[0]) throw new Error(`Home reached ${await at()}`);
        await page.keyboard.press('ArrowRight'); if ((await at()) !== order[1]) throw new Error(`ArrowRight on the list reached ${await at()}`);
        await page.keyboard.press('ArrowLeft'); if ((await at()) !== order[0]) throw new Error(`ArrowLeft on the list reached ${await at()}`);
        await page.keyboard.press('Backspace');
        if ((await page.evaluate(() => window.__leaked.length)) !== 0) throw new Error(`a key on the list reached the game: ${await page.evaluate(() => window.__leaked.join())}`);      // an arrow would walk the party or turn the camera
        for (let i = 0; i < order.indexOf('settings'); i++) await page.keyboard.press('ArrowDown');
        if ((await at()) !== 'settings') throw new Error(`walking down reached ${await at()}`);
        await page.keyboard.press('Enter'); await wait(page, () => document.getElementById('drawer').dataset.path.split('/')[0] === 'settings');      // a page of sections remembers the one it had open
        if ((await at()) !== 'drawer-title') throw new Error('focus did not move to the heading');
        // Left on a page goes back to the list, with the focus on the row it came from.
        await page.evaluate(() => window.hextable.drawer.open([])); await page.focus('#tab-dice');
        await page.keyboard.press('Enter'); await wait(page, () => document.getElementById('drawer').dataset.path === 'dice');
        await page.keyboard.press('ArrowLeft'); await wait(page, () => window.hextable.drawer.arc);
        if ((await at()) !== 'dice') throw new Error(`back to the list left the focus on ${await at()}`);
        await page.focus('#tab-dm'); await page.keyboard.press('Enter'); await wait(page, () => document.getElementById('drawer').dataset.path.split('/')[0] === 'dm');
        await openMenu(page, 'dm/fight'); await page.click('#acc-bar-dm-fight'); await wait(page, () => document.getElementById('drawer').dataset.path === 'dm');      // every section shut: the bars are a list
        // In the list of bars Up and Down move between them, Right or Enter opens one, Left or Backspace shuts it with the focus on its bar.
        await page.focus('#acc-bar-dm-fight');
        await page.keyboard.press('ArrowDown'); if ((await page.evaluate(() => document.activeElement?.dataset.sec)) !== 'creatures') throw new Error('ArrowDown in the list');
        await page.keyboard.press('ArrowRight'); await wait(page, () => document.getElementById('drawer').dataset.path === 'dm/creatures');
        await page.keyboard.press('ArrowLeft'); await wait(page, () => document.getElementById('drawer').dataset.path === 'dm');
        if ((await page.evaluate(() => document.activeElement?.dataset.sec)) !== 'creatures') throw new Error('Left did not leave the focus on the row');
        await page.keyboard.press('Enter'); await wait(page, () => document.getElementById('drawer').dataset.path === 'dm/creatures');
        await page.keyboard.press('Backspace'); await wait(page, () => document.getElementById('drawer').dataset.path === 'dm');
        // With no level to go back to, the key must still not reach the game.
        await page.evaluate(() => { window.__leaked.length = 0; });
        await page.focus('#drawer-title'); await page.keyboard.press('ArrowLeft'); await page.keyboard.press('Backspace');
        if ((await page.evaluate(() => window.__leaked.length)) !== 0) throw new Error('ArrowLeft or Backspace on a screen reached the game');
        await page.keyboard.press('Escape'); await waitShown(page, '#drawer', false);
      });
      await run.do('About holds the SRD statement word for word, the licences and a place for model packs', async () => {
        await openMenu(page, 'about');
        const text = await page.$eval('#ab-srd-text', (e) => e.textContent);
        if (text !== SRD_TEXT) throw new Error(`the statement differs: ${text}`);
        const all = await page.$eval('#about', (e) => e.textContent);
        for (const want of ['Hextable contributors', 'three.js authors', 'Model packs', 'Silkscreen', 'Three.js']) if (!all.includes(want)) throw new Error(`About lacks ${want}`);
        await page.screenshot({ path: process.env.SMOKE_SHOTS ? `${process.env.SMOKE_SHOTS}/drawer-about-${phone ? 'phone' : 'wide'}.png` : '/dev/null' }).catch(() => {});
      });
      await run.do('Setup holds the preferences; the dice and animation are the Dice screen\'s', async () => {
        for (const [sec, ids] of [['display', ['set-theme', 'set-floors']], ['menu', ['set-token', 'set-motion', 'set-side']], ['dice', ['dm-dice-monsters']]]) {
          await openMenu(page, `settings/${sec}`);
          for (const id of ids) if (!(await shown(page, '#' + id))) throw new Error(`#${id} is not in Setup's ${sec}`);
        }
        await openMenu(page, 'dice');
        for (const id of ['dice-show', 'pace-pick', 'dice-auto-mine']) if (!(await shown(page, '#' + id))) throw new Error(`#${id} is not on the Dice screen`);
      });
      await run.do('M10, one accordion: with none open every bar shows its tip; one section is open at a time, the bars before it stay at the top and those after it at the bottom, and it scrolls by itself (DM tools, #2021: sections open in place, more than one may be open, and the page is the only scroller)', async () => {
        for (const leaf of ['settings', 'log']) {
          const panel = { settings: 'settings', dm: 'dm', log: 'log' }[leaf];
          const first = await page.evaluate((p) => [...document.querySelectorAll(`#${p} > .acc-sec:not([hidden])`)].map((x) => x.dataset.sec), panel);
          await openMenu(page, `${leaf}/${first[0]}`); await page.click(`#acc-bar-${leaf}-${first[0]}`); await wait(page, (l) => document.getElementById('drawer').dataset.path === l, leaf);
          const shut = await page.evaluate((p) => [...document.querySelectorAll(`#${p} > .acc-sec:not([hidden]) .acc-bar`)].map((b) => ({ sec: b.dataset.sec, h: b.getBoundingClientRect().height, tip: b.querySelector('.acc-tip').textContent.trim(), tipShown: getComputedStyle(b.querySelector('.acc-tip')).display !== 'none', open: b.getAttribute('aria-expanded') })), panel);
          if (shut.length < 2 || shut.some((b) => b.open !== 'false' || b.h < 52 || !b.tip || !b.tipShown)) throw new Error(`${leaf}, none open: ${JSON.stringify(shut)}`);
          for (const sec of first) {
            await page.click(`#acc-bar-${leaf}-${sec}`); await wait(page, (w) => document.getElementById('drawer').dataset.path === w, `${leaf}/${sec}`);
            const at = await page.evaluate(([p, want]) => {
              const body = document.getElementById('drawer-body').getBoundingClientRect(), tok = document.getElementById('btn-menu').getBoundingClientRect();
              const bars = [...document.querySelectorAll(`#${p} > .acc-sec:not([hidden]) .acc-bar`)].map((b) => { const r = b.getBoundingClientRect(); return { sec: b.dataset.sec, top: r.top, bottom: r.bottom, h: r.height, open: b.getAttribute('aria-expanded') === 'true', tip: getComputedStyle(b.querySelector('.acc-tip')).display !== 'none' }; });
              const box = document.querySelector(`#${p} > .acc-sec.open > .acc-body`), r = box?.getBoundingClientRect();
              return { bars, body: [body.top, body.bottom], tok: tok.top, box: r ? [r.top, r.bottom, r.height] : null, scrolls: box ? getComputedStyle(box).overflowY : '', bodyScroll: document.getElementById('drawer-body').scrollTop, open: bars.filter((b) => b.open).map((b) => b.sec).join(), i: bars.findIndex((b) => b.sec === want) };
            }, [panel, sec]);
            if (at.open !== sec) throw new Error(`${leaf}: ${at.open} open after a tap on ${sec}`);
            if (at.bars.some((b) => b.h < 44 || b.tip)) throw new Error(`${leaf}/${sec}: a bar is under 44 px or still shows its tip: ${JSON.stringify(at.bars)}`);
            if (at.bars.some((b) => b.top < at.body[0] - 1 || b.bottom > at.body[1] + 1 || b.bottom > at.tok + 1)) throw new Error(`${leaf}/${sec}: a bar is off the screen or under the token: ${JSON.stringify(at)}`);
            if (!at.box || at.box[2] < 120 || at.scrolls !== 'auto') throw new Error(`${leaf}/${sec}: the open section shows ${at.box?.[2]} px (scroll: ${at.scrolls})`);
            if (at.bars.slice(0, at.i + 1).some((b) => b.bottom > at.box[0] + 1) || at.bars.slice(at.i + 1).some((b) => b.top < at.box[1] - 1)) throw new Error(`${leaf}/${sec}: the bars are not above and below the open section: ${JSON.stringify(at)}`);
            if (at.bodyScroll !== 0) throw new Error(`${leaf}/${sec}: the screen scrolled`);
          }
          // the tapped bar keeps the focus; a second tap shuts the section
          const last = first.at(-1);
          if ((await page.evaluate(() => document.activeElement?.id)) !== `acc-bar-${leaf}-${last}`) throw new Error(`${leaf}: the focus left the bar`);
          await page.click(`#acc-bar-${leaf}-${last}`); await wait(page, (l) => document.getElementById('drawer').dataset.path === l, leaf);
        }
        // DM tools (#2021): with none open every bar shows its tip; a tap opens a section in place and shuts no other; a second tap shuts only that one; the page is never pinned and is the only thing that scrolls.
        {
          const dmState = () => page.evaluate(() => {
            const p = document.getElementById('dm'), bars = [...p.querySelectorAll(':scope > .acc-sec:not([hidden]) > .acc-h > .acc-bar')];
            const body = document.getElementById('drawer-body'), inner = [...p.querySelectorAll('*')].filter((e) => e.getClientRects().length && /(auto|scroll)/.test(getComputedStyle(e).overflowY) && e.scrollHeight > e.clientHeight + 1).map((e) => e.id || e.className);
            return { pin: p.classList.contains('pin'), open: bars.filter((b) => b.getAttribute('aria-expanded') === 'true').map((b) => b.dataset.sec), all: bars.map((b) => b.dataset.sec), small: bars.filter((b) => b.getBoundingClientRect().height < 44).length, bodyScrolls: /(auto|scroll)/.test(getComputedStyle(body).overflowY), inner };
          });
          await openMenu(page, 'dm/rules'); await page.click('#acc-bar-dm-rules'); await wait(page, () => document.getElementById('drawer').dataset.path === 'dm');
          for (const sec of (await dmState()).open) { await page.click(`#acc-bar-dm-${sec}`); }
          const shut = await page.evaluate(() => [...document.querySelectorAll('#dm > .acc-sec:not([hidden]) .acc-bar')].map((b) => ({ sec: b.dataset.sec, h: b.getBoundingClientRect().height, tip: b.querySelector('.acc-tip').textContent.trim(), tipShown: getComputedStyle(b.querySelector('.acc-tip')).display !== 'none', open: b.getAttribute('aria-expanded') })));
          if (shut.length < 2 || shut.some((b) => b.open !== 'false' || b.h < 52 || !b.tip || !b.tipShown)) throw new Error(`dm, none open: ${JSON.stringify(shut)}`);
          const all = shut.map((b) => b.sec);
          // #2039: Creatures and Map are the two long sections and are never open together, so the three taps are Creatures and two small ones; Map is tried after.
          if (!['creatures', 'map'].every((s) => all.includes(s))) throw new Error(`dm: no Creatures or Map section among ${all}`);
          const first = [all[0] === 'creatures' || all[0] === 'map' ? all.find((s) => s !== 'creatures' && s !== 'map') : all[0], 'creatures'];
          first.push(all.find((s) => s !== 'creatures' && s !== 'map' && !first.includes(s)));
          for (const sec of first) { await page.click(`#acc-bar-dm-${sec}`); await wait(page, (w) => document.getElementById('drawer').dataset.path === w, `dm/${sec}`); }
          let at = await dmState();
          if (at.open.join() !== first.join()) throw new Error(`dm: after three taps ${at.open} are open, not ${first}`);
          // #2098: the section last opened is kept on this device, to be open when DM tools is next built (drawer.js); shutting it forgets it.
          const lastUsed = () => page.evaluate(() => JSON.parse(localStorage.getItem('hextable.dmSection')));
          if ((await lastUsed()) !== first[2]) throw new Error(`dm: the section kept is ${await lastUsed()}, not ${first[2]}`);
          if (at.pin || at.inner.length || !at.bodyScrolls || at.small) throw new Error(`dm: the page is pinned, has an inner scroll, or a bar is under 44 px: ${JSON.stringify(at)}`);
          const gap = await page.evaluate(() => { const body = document.getElementById('drawer-body').getBoundingClientRect(); return [...document.querySelectorAll('#dm > .acc-sec.open > .acc-body')].every((b) => { const r = b.getBoundingClientRect(); return r.height > 0 && r.left >= body.left - 1 && r.right <= body.right + 1; }); });
          if (!gap) throw new Error('dm: an open section does not sit inside the page');
          // a tap on Map shuts Creatures and no other; a tap on Creatures shuts Map again
          const order = (set) => all.filter((s) => set.includes(s)).join();
          await page.click('#acc-bar-dm-map'); await wait(page, () => document.getElementById('drawer').dataset.path === 'dm/map');
          at = await dmState();
          if (at.open.join() !== order([first[0], 'map', first[2]])) throw new Error(`dm: Map opened over Creatures and left ${at.open} open`);
          await page.click(`#acc-bar-dm-${first[1]}`); await wait(page, (w) => document.getElementById('drawer').dataset.path === w, `dm/${first[1]}`);
          at = await dmState();
          if (at.open.join() !== order(first)) throw new Error(`dm: Creatures opened over Map and left ${at.open} open`);
          await page.click(`#acc-bar-dm-${first[1]}`); await page.waitForTimeout(150);
          at = await dmState();
          if (at.open.join() !== [first[0], first[2]].join()) throw new Error(`dm: a second tap on ${first[1]} left ${at.open} open`);
          if ((await lastUsed()) !== '') throw new Error(`dm: ${first[1]} was shut and ${await lastUsed()} is still kept`);
          if (!(await page.evaluate((s0) => document.getElementById('acc-bar-dm-' + s0).getAttribute('aria-expanded') === 'true', first[0]))) throw new Error('dm: shutting one section shut another');
          // the page keeps its one scroll while a section opens or shuts, and a page remembers the scroll when another place is looked at
          await page.evaluate(() => { document.getElementById('drawer-body').scrollTop = 90; });
          await openMenu(page, 'turns'); await page.click('#drawer-back'); await waitShown(page, '#menu-root'); await page.click('#tab-dm'); await wait(page, () => document.getElementById('drawer').dataset.path.split('/')[0] === 'dm');
          const kept = await page.evaluate(() => document.getElementById('drawer-body').scrollTop);
          if (Math.abs(kept - 90) > 2) throw new Error(`the page's scroll was ${kept}, not 90, after coming back`);
          at = await dmState();
          if (at.open.join() !== [first[0], first[2]].join()) throw new Error(`dm: coming back found ${at.open} open`);
        }
        // The character's page: one list with filters beside it, the sheet its last section; the status block is compact and every filter is above the token (#2020 T3).
        await openMenu(page, 'sheet');
        const look = () => page.evaluate(() => {
          const pg = document.getElementById('sheet'), tok = document.getElementById('btn-menu').getBoundingClientRect(), body = document.getElementById('drawer-body').getBoundingClientRect(), list = document.getElementById('ap-list').getBoundingClientRect();
          const filters = [...pg.querySelectorAll('#ap-rail [data-filter]:not([hidden])')].map((b) => { const r = b.getBoundingClientRect(); return { f: b.dataset.filter, top: Math.round(r.top), bottom: r.bottom, h: r.height, w: r.width, on: b.getAttribute('aria-checked') === 'true' }; });
          return { pin: pg.classList.contains('pin'), filters, list: [Math.round(list.top), list.height], tok: tok.top, body: [body.top, body.bottom], sub: getComputedStyle(document.getElementById('c-sub')).display, name: document.getElementById('c-name').getBoundingClientRect().bottom > body.top, sheetIn: !!document.querySelector('#ap-sheet > #sheet-body') };
        });
        const ch = await look();
        if (!ch.pin || !ch.sheetIn || ch.filters.filter((b) => b.on).map((b) => b.f).join() !== 'all') throw new Error(`the page is not All with the sheet in it: ${JSON.stringify(ch)}`);
        if (ch.list[1] < 120) throw new Error(`the list of the character's page shows ${ch.list[1]} px`);
        if (ch.filters.some((b) => b.h < 43.5 || b.w < 43.5 || b.top < ch.body[0] - 1 || b.bottom > ch.tok + 1)) throw new Error(`a filter of the character's page is small, off the screen or under the token: ${JSON.stringify(ch.filters)}`);
        if (ch.sub !== 'none' || !ch.name) throw new Error('the status block is not compact with the name still shown');
        // #1751: a tap on the chosen filter changes nothing
        await page.click('#ap-rail [data-filter="all"]'); await sleep(250);
        const again = await look();
        if (!again.pin || again.filters.filter((b) => b.on).map((b) => b.f).join() !== 'all' || again.list[0] !== ch.list[0]) throw new Error(`a second tap on the chosen filter changed the page: ${JSON.stringify(again)}`);
        await closeMenu(page);
      });
      await run.do('the token sits at the bottom centre, right or left as chosen, and keeps its place', async () => {
        await openMenu(page, 'settings/menu');
        for (const at of ['left', 'right']) {
          await page.selectOption('#set-token', at); await closeMenu(page); await sleep(100);
          const b = await rectOf(page, '#btn-menu');
          if (at === 'left' ? b.l > 40 : b.vw - b.r > 40) throw new Error(`the token is not at the ${at}: ${JSON.stringify(b)}`);
          if ((await page.evaluate(() => localStorage.getItem('hextable.menuToken'))) !== JSON.stringify(at)) throw new Error('the place was not stored');
          await openMenu(page, 'settings/menu');
        }
        await page.selectOption('#set-token', 'center'); await closeMenu(page); await sleep(100);
        const b = await rectOf(page, '#btn-menu');
        if (Math.abs((b.l + b.r) / 2 - b.vw / 2) > 2) throw new Error('the token did not come back to the centre');
      });
      await run.do('the panel slides by default; under "Just appear" or reduced motion nothing moves at all; changing place never slides', async () => {
        // The rectangle of the panel on every frame for a while after a tap: `open` is the menu button, `level` a row of the list.
        const frames = (what) => page.evaluate(async (w) => {
          const d = document.getElementById('drawer'), seen = [];
          const q = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round).join(','); };
          const snap = () => seen.push(d.hidden ? 'hidden' : q(d));
          if (w === 'open') document.getElementById('menu-open').click(); else document.querySelector('#menu-root [data-go="dice"]').click();
          for (let i = 0; i < 14; i++) { snap(); await new Promise((r) => requestAnimationFrame(r)); }
          return seen;
        }, what);
        const moves = (seen) => new Set(seen.filter((s) => s !== 'hidden')).size;
        let seen = await frames('open'); await sleep(900);
        if (moves(seen) < 3) throw new Error(`the panel did not slide: ${seen.slice(0, 4)}`);
        let level = await frames('level'); await sleep(300);
        if (moves(level) !== 1) throw new Error(`changing place moved the menu (R20): ${[...new Set(level)]}`);
        if ((await page.evaluate(() => document.getElementById('drawer').dataset.path)) !== 'dice') throw new Error('the row did not open its page');
        await closeMenu(page);
        await openMenu(page, 'settings/menu');
        await page.selectOption('#set-motion', 'appear');
        if ((await page.evaluate(() => localStorage.getItem('hextable.menuMotion'))) !== '"appear"') throw new Error('Just appear was not stored');
        await closeMenu(page);
        seen = await frames('open'); await sleep(200);
        if (moves(seen) !== 1 || seen[0] === 'hidden') throw new Error(`under Just appear the menu moved or came late: ${[...new Set(seen)]}`);
        level = await frames('level');
        if (moves(level) !== 1) throw new Error(`under Just appear a place moved: ${[...new Set(level)]}`);
        await closeMenu(page);
        if (await shown(page, '#drawer')) throw new Error('under Just appear the menu did not go at once');
        await openMenu(page, 'settings/menu'); await page.selectOption('#set-motion', 'slide'); await closeMenu(page);
        await page.emulateMedia({ reducedMotion: 'reduce' });
        seen = await frames('open'); await sleep(200);
        if (moves(seen) !== 1) throw new Error(`under reduced motion the menu moved: ${[...new Set(seen)]}`);
        await closeMenu(page);
        await page.emulateMedia({ reducedMotion: 'no-preference' });
      });
      if (!phone) await run.do('a wide menu is one column, its head over its page, clear of the die wherever it sits, and takes its side from Setup', async () => {
        await openMenu(page, 'settings/menu'); await sleep(900);
        const parts = await page.evaluate(() => ['drawer-head', 'drawer-body'].map((id) => { const r = document.getElementById(id).getBoundingClientRect(); return [Math.round(r.top), Math.round(r.bottom), r.width > 0]; }));
        if (!parts.every((c, i) => c[2] && (!i || c[0] >= parts[i - 1][1] - 1))) throw new Error(`the heading and the screen are not one under the other: ${JSON.stringify(parts)}`);
        // The token does not move for the column (round 6): the column leaves its strip empty, so no screen runs under it.
        const under = () => page.evaluate(() => { const t = document.getElementById('btn-menu').getBoundingClientRect(), l = document.getElementById('menu-levels').getBoundingClientRect(); return l.left < t.right && l.right > t.left && l.bottom > t.top + 1; });
        const tb = await rectOf(page, '#btn-menu');
        if (await under()) throw new Error('the column runs under the token');
        if (Math.abs(tb.l + tb.w / 2 - tb.vw / 2) > 2) throw new Error(`the token moved off the centre: ${JSON.stringify(tb)}`);
        await page.selectOption('#set-token', 'left'); await sleep(300);
        if (await under()) throw new Error('with the token at the left the column runs under it');
        await page.selectOption('#set-token', 'center'); await sleep(300);
        await page.selectOption('#set-side', 'right'); await sleep(900);
        const r = await rectOf(page, '#drawer');
        if (Math.abs(r.r - r.vw) > 2) throw new Error(`not on the right: ${JSON.stringify(r)}`);
        if ((await page.evaluate(() => localStorage.getItem('hextable.drawerSide'))) !== '"right"') throw new Error('the side was not stored');
        const b = await rectOf(page, '#btn-menu');
        if (Math.abs(b.l + b.w / 2 - b.vw / 2) > 2) throw new Error(`the token moved when the column changed side: ${JSON.stringify(b)}`);
        if (await under()) throw new Error('on the right the column runs under the token');
        await page.screenshot({ path: process.env.SMOKE_SHOTS ? `${process.env.SMOKE_SHOTS}/drawer-right-wide.png` : '/dev/null' }).catch(() => {});
        await page.selectOption('#set-side', 'left'); await sleep(900); await closeMenu(page);
      });
      await run.do('a theme chosen in Setup applies and is stored, and the token takes its colours; the look of floors is stored too', async () => {
        await openMenu(page, 'settings/display');
        const before = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
        await page.selectOption('#set-theme', 'sunlit');
        const after = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
        if (before === after || (await page.evaluate(() => localStorage.getItem('hextable.theme'))) !== '"sunlit"') throw new Error('the theme did not change');
        const face = await page.$eval('#btn-menu .tk-face', (e) => getComputedStyle(e).fill);
        if (face !== 'rgb(47, 158, 107)') throw new Error(`the Sunlit die is not green: ${face}`);
        await page.screenshot({ path: process.env.SMOKE_SHOTS ? `${process.env.SMOKE_SHOTS}/drawer-sunlit-${phone ? 'phone' : 'wide'}.png` : '/dev/null' }).catch(() => {});
        await page.selectOption('#set-floors', 'hex');
        if ((await page.evaluate(() => localStorage.getItem('hextable.floors'))) !== '"hex"') throw new Error('floors was not stored');
        await page.selectOption('#set-floors', 'rooms'); await page.selectOption('#set-theme', 'classic');
        await closeMenu(page);
      });
      await run.do('M9, Arrange: a screen under Setup; a place moves by its arrows and by a drag on its six dots, within its group; the eye hides it from the list; the characters and Setup cannot be hidden', async () => {
        const strip = () => page.evaluate(() => { const a = document.getElementById('menu-root'), was = a.dataset.pos; a.dataset.pos = 'here'; const out = ((x) => x.filter((b) => !b.hidden && b.getClientRects().length).sort((p, q) => p.getBoundingClientRect().top - q.getBoundingClientRect().top).map((b) => b.dataset.go ?? (b.dataset.id ? 'c' : b.id)).filter((k) => !['about', 'tab-help'].includes(k)))([...a.querySelectorAll('.pr, .menu-row')]); a.dataset.pos = was; return out; });       // the rows of the list, top to bottom; with a page up the list is not on the screen, so it is laid out for the read and put back
        const rows = () => page.$$eval('#arrange .arr-row', (x) => x.map((r) => r.dataset.key));
        const stored = (k) => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), k);
        await openMenu(page, 'settings/menu'); await page.click('#set-arrange'); await wait(page, () => document.getElementById('drawer').dataset.path === 'settings/arrange');
        if ((await page.textContent('#drawer-title')) !== 'Arrange the symbols' || !/Setup/.test(await page.textContent('#drawer-back'))) throw new Error(`Arrange is headed "${await page.textContent('#drawer-title')}", back "${await page.textContent('#drawer-back')}"`);
        if ((await rows()).join() !== 'chars,turns,dice,log,settings,dm') throw new Error(`the rows: ${await rows()}`);
        const caps = await page.$$eval('#arrange .arr-cap', (x) => x.map((c) => c.textContent));
        if (caps.join() !== 'Play,This game') throw new Error(`the groups: ${caps}`);
        const small = await page.$$eval('#arrange button', (bs) => bs.filter((b) => b.getBoundingClientRect().width < 44 || b.getBoundingClientRect().height < 44).map((b) => b.getAttribute('aria-label') ?? b.id));
        if (small.length) throw new Error(`under 44 px in Arrange: ${small}`);
        // the two that cannot be hidden have no eye and say why
        for (const k of ['chars', 'settings']) {
          const r = await page.$eval(`#arrange .arr-row[data-key="${k}"]`, (li) => ({ eye: !!li.querySelector('[data-eye]'), why: li.querySelector('.arr-why')?.textContent ?? '' }));
          if (r.eye || !/^Always shown: /.test(r.why)) throw new Error(`${k} can be hidden, or does not say why not: ${JSON.stringify(r)}`);
        }
        // one step down: Turns goes under Dice, in the list too, and it is stored; the focus stays on the arrow
        await page.click('#arrange .arr-row[data-key="turns"] [data-move="1"]');
        if ((await rows()).join() !== 'chars,dice,turns,log,settings,dm') throw new Error(`after a step down: ${await rows()}`);
        if ((await strip()).filter((k) => k !== 'c').join() !== 'dm,dice,turns,log,settings') throw new Error(`the list after a step: ${await strip()}`);
        if ((await stored('hextable.menuOrder')).join() !== 'chars,dice,turns,log,settings,dm') throw new Error('the order was not stored');
        if (!(await page.evaluate(() => document.activeElement?.matches('.arr-row[data-key="turns"] [data-move="1"]')))) throw new Error('the focus left the arrow');
        // the ends of a group: the last of Play cannot go down into This game, nor Setup up into Play
        if (!(await page.$eval('#arrange .arr-row[data-key="log"] [data-move="1"]', (b) => b.disabled)) || !(await page.$eval('#arrange .arr-row[data-key="settings"] [data-move="-1"]', (b) => b.disabled))) throw new Error('a place can leave its group');
        // a drag by the six dots: Log and chat to the top of its group
        const g = await rectOf(page, '#arrange .arr-row[data-key="log"] .arr-grip'), top = await rectOf(page, '#arrange .arr-row[data-key="chars"]');
        await page.evaluate(async ([x, y0, y1]) => { const h = document.querySelector('#arrange .arr-row[data-key="log"] .arr-grip');
          const fire = (t, y) => h.dispatchEvent(new PointerEvent(t, { pointerId: 5, clientX: x, clientY: y, bubbles: true, isPrimary: true }));
          fire('pointerdown', y0); for (let i = 1; i <= 6; i++) { fire('pointermove', y0 + (y1 - y0) * i / 6); await new Promise((ok) => setTimeout(ok, 20)); } fire('pointerup', y1); }, [g.l + g.w / 2, g.t + g.h / 2, top.t + 4]);
        if ((await rows()).join() !== 'log,chars,dice,turns,settings,dm') throw new Error(`after the drag: ${await rows()}`);
        if ((await strip()).filter((k) => k !== 'dm')[0] !== 'log' || (await stored('hextable.menuOrder'))[0] !== 'log') throw new Error(`the drag did not reach the list or the store: ${await strip()}`);
        // the eye: Dice leaves the list and has a row of Arrange still; DM tools is never taken from the list (the DM must not lose the way to the tools)
        await page.click('#arrange .arr-row[data-key="dice"] [data-eye]'); await page.click('#arrange .arr-row[data-key="dm"] [data-eye]');
        if ((await stored('hextable.menuHidden')).join() !== 'dice,dm') throw new Error('what is hidden was not stored');
        if ((await strip()).includes('dice') || !(await strip()).includes('dm')) throw new Error(`the list with Dice and DM tools hidden: ${await strip()}`);
        if ((await page.getAttribute('#arrange .arr-row[data-key="dice"] [data-eye]', 'aria-pressed')) !== 'true') throw new Error('the eye does not say Dice is hidden');
        await closeMenu(page); await openArc(page);
        const list = await strip();
        if (list.includes('dice') || list[0] !== 'dm' || list[1] !== 'log' || !list.includes('settings') || !list.includes('c')) throw new Error(`the list: ${list}`);
        if (await shown(page, '#tab-dice')) throw new Error('Dice is hidden in Arrange and its row is on the screen');
        await openMenu(page, 'settings/menu'); await page.click('#set-arrange'); await wait(page, () => document.getElementById('drawer').dataset.path === 'settings/arrange');
        // back goes to Setup as it was, the focus on the way in
        await page.click('#drawer-back'); await wait(page, () => document.getElementById('drawer').dataset.path === 'settings/menu');
        if ((await page.evaluate(() => document.activeElement?.id)) !== 'set-arrange') throw new Error('back did not leave the focus on Arrange the symbols');
        // Reset order puts everything back and shows everything
        await page.click('#set-arrange'); await page.click('#arr-reset');
        if ((await rows()).join() !== 'chars,turns,dice,log,settings,dm' || (await stored('hextable.menuHidden')).length) throw new Error(`after Reset order: ${await rows()}`);
        if ((await strip()).filter((k) => k !== 'c').join() !== 'dm,turns,dice,log,settings') throw new Error(`the list after Reset order: ${await strip()}`);
        await closeMenu(page);
      });
      if (!phone) await run.do('the menu is a dialog that slides over the map, which does not move; a press on the map closes it', async () => {
        const c0 = await rectOf(page, '#gl');
        await openMenu(page, 'turns'); await sleep(300);
        const c = await rectOf(page, '#gl');
        if (JSON.stringify(c) !== JSON.stringify(c0)) throw new Error(`the canvas moved for the menu: ${JSON.stringify(c0)} -> ${JSON.stringify(c)}`);
        if ((await page.getAttribute('#drawer', 'role')) !== 'dialog') throw new Error('the menu is a dialog');
        if (!(await shown(page, '#drawer-scrim'))) throw new Error('the menu does not dim the map');
        if (await page.$('#drawer-pin, #set-pin')) throw new Error('a Pin control is still there');
        await page.screenshot({ path: process.env.SMOKE_SHOTS ? `${process.env.SMOKE_SHOTS}/drawer-modal.png` : '/dev/null' }).catch(() => {});
        await closeMenu(page);
        const c2 = await rectOf(page, '#gl');
        if (c2.w !== c2.vw) throw new Error('the canvas is not full width');
      });
      await run.do('a reaction question folds the menu; after it the menu stays away until the menu button, which carries a back mark, is tapped: it returns to the same place; the die is the sheet\'s (menu.md, Decision 5)', async () => {
        await openMenu(page, 'turns');
        await page.evaluate(() => { const h = window.hextable; h.drawer.sync({ ...h.state, prompt: { waiting: true } }); });
        await waitShown(page, '#drawer', false);
        await page.evaluate(() => { const h = window.hextable; h.drawer.sync(h.state); });
        await sleep(700);
        if (await shown(page, '#drawer')) throw new Error('the menu came back by itself after the question');
        const mark = await page.evaluate(() => ({ back: document.getElementById('menu-open').classList.contains('back'), shown: !document.getElementById('menu-back').hidden, name: document.getElementById('menu-open').getAttribute('aria-label'), folded: window.hextable.drawer.folded }));
        if (!mark.back || !mark.shown || !/back to/i.test(mark.name) || mark.folded?.[0] !== 'turns') throw new Error(`the menu button does not say it brings the page back: ${JSON.stringify(mark)}`);
        await page.click('#menu-open'); await waitShown(page, '#drawer');
        if ((await page.evaluate(() => document.getElementById('drawer').dataset.path)) !== 'turns') throw new Error('the menu did not come back where it was');
        if (await page.evaluate(() => document.getElementById('menu-open').classList.contains('back'))) throw new Error('the back mark stayed after the page came back');
        await closeMenu(page);
      });
      await run.do('in a fight the tracker lists the turns in the engine\'s order, top to bottom, with initiative and the turn marked', async () => {
        await page.evaluate(async () => { document.getElementById('dm-auto').checked = false; const h = window.hextable, S = h.state, foe = Object.values(S.entities).find((e) => e.side === 'foe' && !e.hidden); const { gridOf } = await import('./shared/grid.js'); const G = gridOf(window.hextable.state.map), reach = Math.max(6, 1 + Math.min(...Object.values(window.hextable.state.entities).filter((e) => e.side === 'party' && e.hp > 0 && e.pos).map((e) => G.dist(foe.pos, e.pos)))); h.act({ type: 'startEncounter', center: foe.pos, radius: reach }); });   /* wide enough to hold the nearest hero: a fight with none in range is refused (#771) */
        await wait(page, () => !!window.hextable.state.encounter);
        await openMenu(page, 'turns'); await sleep(300);
        const got = await page.evaluate(() => [...document.querySelectorAll('#tr-list li[data-id]')].map((l) => l.dataset.id));
        const want = await state(page, (S) => S.encounter.order.map((o) => o.id));
        if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`rows ${got} are not the order ${want}`);
        const tops = await page.evaluate(() => [...document.querySelectorAll('#tr-list li')].map((l) => Math.round(l.getBoundingClientRect().top)));
        if (tops.some((t, i) => i && t <= tops[i - 1])) throw new Error('the rows are not stacked top to bottom');
        const now = await page.evaluate(() => { const l = document.querySelector('#tr-list li[aria-current="step"]'); return l?.dataset.id; });
        if (now !== await state(page, (S) => S.encounter.order[S.encounter.turn].id)) throw new Error('the current turn is not marked');
        const inits = await page.evaluate(() => [...document.querySelectorAll('#tr-list .tr-init')].map((x) => x.textContent.trim()));
        const wantInit = await state(page, (S) => S.encounter.order.map((o) => String(o.init)));
        if (JSON.stringify(inits) !== JSON.stringify(wantInit)) throw new Error(`initiative ${inits} is not ${wantInit}`);
        if ((await page.$eval('#tr-title', (e) => e.textContent)) !== 'Round 1') throw new Error('the round');
        if ((await page.$eval('#tab-turns .mr-name', (e) => e.textContent.trim())) !== 'Turns' || (await page.textContent('#drawer-title')) !== 'Turns') throw new Error('the place is not called Turns in a fight');
        if ((await page.$eval('#tab-turns .mr-sym', (e) => e.dataset.sym)) !== 'turns') throw new Error('in a fight Turns does not wear the crossed swords');
        if (!/^Round 1 · \S.*$/.test(await page.$eval('#sum-turns', (e) => e.textContent.trim()))) throw new Error(`the row of Turns does not say the round and who is up: ${await page.$eval('#sum-turns', (e) => e.textContent.trim())}`);       // menu.md, Decision 5: "Round 2 · Skeleton 2" (the chip's words, not "<name>'s turn")
        await page.screenshot({ path: process.env.SMOKE_SHOTS ? `${process.env.SMOKE_SHOTS}/drawer-turns-${phone ? 'phone' : 'wide'}.png` : '/dev/null' }).catch(() => {});
      });
      await run.do('a tap on a row selects that creature, and on a phone closes the drawer; the turn chip opens it again', async () => {
        const id = await state(page, (S) => S.encounter.order.at(-1).id);
        if (phone) await page.tap(`#tr-list li[data-id="${id}"] .tr-main`); else await page.click(`#tr-list li[data-id="${id}"] .tr-main`);
        await wait(page, (i) => window.hextable.state && document.querySelector('#c-name')?.textContent === window.hextable.state.entities[i].name, id);
        if (phone) await waitShown(page, '#drawer', false);
        else { await closeMenu(page); }
        // The fight starts at a foe with the party far off, so "The party has fallen" can be up by now (it comes when the beats are still): put it aside, it is not what this step is about.
        if (await shown(page, '#df .df-card')) { await page.click('#df [data-df="aside"]'); await waitShown(page, '#df .df-card', false); }
        await page.click('#turn-chip'); await waitShown(page, '#drawer'); await waitShown(page, '#tracker');       // menu.md, Decision 4: the turn chip took the strip's place: a tap on it opens Turns
        await closeMenu(page);
      });
      // #1963, kept for the sheet (#2020, T1b: the quick bar is gone): two forms of one weapon (Javelin, Javelin (thrown)) are told apart by a name that is whole, on a row a thumb high; the Attack section is where the quick bar's chips went.
      await run.do('an Attack row with a qualifier keeps its weapon name whole, and a row is a thumb high (#1963)', async () => {
        const turn0 = await state(page, (S) => S.encounter.turn);
        await page.evaluate(() => { const h = window.hextable, E = h.state.encounter; E.turn = E.order.findIndex((o) => o.id === 'fighter'); h.state.entities.fighter.attacks.splice(0, 1, { id: 'handaxe', name: 'Handaxe', type: 'melee', bonus: 5, damage: '1d6+3', dtype: 'slashing', reach: 5, thrown: true, range: [20, 60] }); h.select('fighter'); });      // the view's own copy of the state: Brenna has a Javelin and a Handaxe, her turn
        await panelTab(page, 'attacks');
        const rows = await page.evaluate(() => [...document.querySelectorAll('#ap-attacks .ap-row[data-row^="atk:"]')].map((b) => { const n = b.querySelector('.ap-t'), r = (e) => e.getBoundingClientRect(); return { id: b.dataset.row, name: n.textContent, cut: n.scrollWidth > n.clientWidth + 1, h: r(b).height }; }));
        const withQ = rows.filter((c) => /\((throw|melee|two-handed)\)$/.test(c.name));
        if (!withQ.length) throw new Error(`no row carries a qualifier: ${JSON.stringify(rows)}`);
        for (const c of rows) {
          if (c.cut) throw new Error(`a row's name is cut: ${JSON.stringify(c)}`);
          if (c.h < 40) throw new Error(`a row is under a thumb high: ${JSON.stringify(c)}`);
        }
        await closeMenu(page);
        await page.evaluate((t) => { window.hextable.state.encounter.turn = t; }, turn0);
        await page.screenshot({ path: process.env.SMOKE_SHOTS ? `${process.env.SMOKE_SHOTS}/drawer-quick-${phone ? 'phone' : 'wide'}.png` : '/dev/null' }).catch(() => {});
      });
      await run.do('an order made in Arrange survives a reload', async () => {
        // The fight is over before the reload (as it was when this step read the arc).
        if (await page.evaluate(() => !!window.hextable.state.encounter)) { await page.evaluate(() => window.hextable.act({ type: 'endEncounter' })); await wait(page, () => !window.hextable.state.encounter, null, 8000); }
        await page.evaluate(() => window.hextable.drawer.open('settings/arrange'));
        await page.click('#arrange .arr-row[data-key="settings"] [data-move="1"]'); await page.click('#arrange .arr-row[data-key="chars"] [data-move="1"]');
        await page.reload(); await waitShown(page, '#lobby'); await playSolo(page); await sleep(400);
        const order = await page.evaluate(() => window.hextable.drawer.order.join());
        if (order !== 'turns,chars,dice,log,dm,settings') throw new Error(`after a reload the order is ${order}`);
        await page.click('#menu-open'); await waitShown(page, '#menu-root');
        const arc = await page.$$eval('#menu-root .pr, #menu-root .menu-row', (x) => x.filter((b) => !b.hidden && b.getClientRects().length).sort((p, q) => p.getBoundingClientRect().top - q.getBoundingClientRect().top).map((b) => (b.dataset.id ? 'c' : b.dataset.go ?? b.id)).filter((k) => !['about', 'tab-help'].includes(k)));
        if (arc[0] !== 'dm' || arc[1] !== 'turns' || arc[2] !== 'c' || arc.at(-1) !== 'settings') throw new Error(`the list after a reload: ${arc}`);
        await page.keyboard.press('Escape');
        await page.evaluate(() => { localStorage.removeItem('hextable.menuOrder'); localStorage.removeItem('hextable.menuHidden'); });
      });
    } finally { await ctx.close(); }
  });
}

// What a player's tracker may show: a DM and a phone player, a fight with a creature the party cannot see taking its turn.
async function drawerTable(browser, url) {
  await scenario('the tracker at a table: a player sees what the view sent and no more', async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      let code;
      await run.do('host, join from the phone, let it in', async () => {
        await open(host, url); await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => window.hextable?.state?.entities);
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(phone, url); await phone.fill('#lobby-name', 'Smoke Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await wait(phone, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openMenu(host, 'dm'); await host.click('#dm-table button:has-text("Let in")');
        await wait(phone, () => window.hextable.state?.entities?.fighter);
        await closeMenu(host);
        const b = await freeHero(phone);
        await b.claim(); await closeMenu(phone);
        await wait(phone, () => Object.values(window.hextable.state.entities).some((e) => e.owner));
      });
      let secret;
      await run.do('a fight with an invisible creature that the party cannot see', async () => {
        // The goblin goes on a hex the engine takes it on, next to a foe (the map is random per game, and the hex at a fixed offset was refused on about 2 maps in 100, #418).
        const foe = await host.evaluate(() => { document.getElementById('dm-auto').checked = false; window.hextable.act({ type: 'setting', key: 'sight', value: 'light' }); const S = window.hextable.state; const f = Object.values(S.entities).find((e) => e.side === 'foe' && !e.hidden); return { id: f.id, pos: f.pos }; });
        const id = await spawnNear(host, 'goblin-warrior', { near: foe.id, min: 1, radius: 2 });
        await host.evaluate((i) => window.hextable.act({ type: 'condition', actor: i, condition: 'invisible' }), id);
        // The fighter joins the fight beside the foe, on a hex the engine takes a creature of its size on now that the goblin stands there (a fixed hex was occupied on about 2 maps in 100). A hosted table takes the server's seed, so this cannot be replayed with SMOKE_SEED.
        let found = await spotsFor(host, 'goblin-warrior', { near: foe.id, min: 1, radius: 1 });
        if (!found.spots.length) found = await spotsFor(host, 'goblin-warrior', { near: foe.id, min: 1, radius: 2 });
        if (!found.spots.length) throw new Error(`no hex beside the foe takes the fighter: ${found.error}`);
        const spot = found.spots[0];                                                           // a party member in the fight, or it ends at once
        await host.evaluate((at) => window.hextable.act({ type: 'place', actor: 'fighter', to: at }), spot);
        await wait(host, (p) => { const q = window.hextable.state.entities.fighter.pos; return q.q === p.q && q.r === p.r; }, spot, 5000)
          .catch(async () => { throw new Error(`the fighter was not placed beside the foe: toast "${await host.evaluate(() => document.getElementById('toast')?.textContent ?? '')}"`); });
        await host.evaluate((f) => window.hextable.act({ type: 'startEncounter', center: f.pos }), foe);
        secret = { id, name: await state(host, (S, i) => S.entities[i].name, id) };
        await wait(phone, () => !!window.hextable.state.encounter);
        if (await state(phone, (S, i) => !!S.entities[i], secret.id)) throw new Error('the phone was sent the invisible creature');
      });
      await run.do('the DM\'s tracker lists everyone in order, the invisible one too; the phone\'s lists only what it was sent', async () => {
        // #2345: on the DM's wide screen Turns opens by itself when the fight's start reaches its beat: wait for it, or a tap on the menu button races the column that covers it.
        await wait(host, () => window.hextable.drawer.standing && window.hextable.drawer.path[0] === 'turns', null, 20000);
        await openMenu(host, 'turns'); await openMenu(phone, 'turns'); await sleep(300);
        const dmRows = await host.evaluate(() => [...document.querySelectorAll('#tr-list li[data-id]')].map((l) => l.dataset.id));
        const dmOrder = await state(host, (S) => S.encounter.order.map((o) => o.id));
        if (JSON.stringify(dmRows) !== JSON.stringify(dmOrder)) throw new Error('the DM tracker is not the order');
        if (!dmRows.includes(secret.id)) throw new Error(`the DM's tracker lacks the invisible creature ${secret.id}: ${dmRows}`);
        const html = await phone.$eval('#tracker', (e) => e.innerHTML);
        if (html.includes(`data-id="${secret.id}"`)) throw new Error('the invisible creature\'s id reached the phone\'s tracker');
        const rows = await phone.evaluate(() => [...document.querySelectorAll('#tr-list li')].map((l) => ({ id: l.dataset.id ?? null, text: l.textContent.replace(/\s+/g, ' ').trim() })));
        const order = await state(phone, (S) => S.encounter.order);
        if (rows.length !== order.length) throw new Error(`the phone's tracker has ${rows.length} rows for ${order.length} turns`);
        const names = await state(phone, (S) => Object.values(S.entities).map((e) => e.name));
        if (!names.includes(secret.name)) { /* a name shared with a visible goblin is fine: the id is what is checked above */ }
        const foeNums = await phone.$$eval('#tr-list li[data-side="foe"] .tr-hp span:last-child', (x) => x.map((e) => e.textContent.trim()));
        if (foeNums.some((t) => /\d/.test(t))) throw new Error(`a number for a foe reached the phone: ${foeNums}`);
        await phone.screenshot({ path: process.env.SMOKE_SHOTS ? `${process.env.SMOKE_SHOTS}/drawer-table-phone.png` : '/dev/null' }).catch(() => {});
      });
      await run.do('when the invisible creature takes its turn the phone has one ghost row and no name', async () => {
        for (let i = 0; i < 30; i++) {
          const cur = await host.evaluate(() => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn].id ?? null; });
          if (cur === null) throw new Error('the fight ended before the invisible creature had a turn');
          if (cur === secret.id) break;
          await host.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur);
          await wait(host, () => window.hextable.waiting === 0, null, 20000);
        }
        await wait(phone, () => window.hextable.state.encounter.order.some((o) => o.someone), null, 10000);
        await sleep(400);
        const ghosts = await phone.$$eval('#tr-list li.tr-ghost', (x) => x.map((l) => ({ text: l.textContent.replace(/\s+/g, ' ').trim(), now: l.classList.contains('now'), tag: l.querySelector('button') ? 'button' : 'none' })));
        if (ghosts.length !== 1 || !/unseen/.test(ghosts[0].text) || !ghosts[0].now || ghosts[0].tag !== 'none') throw new Error(`the ghost row: ${JSON.stringify(ghosts)}`);
        const live = await phone.$eval('#drawer-live', (e) => e.textContent);
        if (!/unseen/.test(live) || live.includes(secret.name.split(' ')[0] + '\'s')) throw new Error(`the live region said: ${live}`);
      });
    } finally { await hostCtx.close(); await phoneCtx.close(); }
  });
}

// A phone on its side is 390 high: the menu must still be reachable and tappable, and the token stays on the screen.
async function drawerLandscape(browser, url) {
  await scenario('drawer at 844x390 with touch', async (run) => {
    const ctx = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
    try {
      const page = await ctx.newPage();
      run.watch(page);
      await open(page, url); await playSolo(page); await wait(page, () => window.hextable.state.entities.fighter);
      const boxOf = (sel) => page.evaluate((x) => { const r = document.querySelector(x).getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height }; }, sel);
      await run.do('the token is on the screen and at least 44 px, with the dock gone', async () => {
        const t = await boxOf('#btn-menu');
        if (t.t < 0 || t.b > 390 || t.l < 0 || t.r > 844 || t.w < 44 || t.h < 44) throw new Error(`the token is at ${JSON.stringify(t)}`);
        if (await page.$('#dock')) throw new Error('the dock is still in the page');
      });
      await run.do('the menu button opens the list in a column: every row is on the screen sideways, at least 44 px, and the column does not run under the die; a row opens its page', async () => {
        const mb = await boxOf('#menu-open');
        if (mb.w < 44 || mb.h < 44 || mb.l < 0 || mb.t < 0) throw new Error(`the menu button is at ${JSON.stringify(mb)}`);
        await page.tap('#menu-open'); await waitShown(page, '#menu-root');
        await sleep(1200);
        const syms = await page.$$eval('#menu-root .pr, #menu-root .menu-row', (x) => x.filter((e) => !e.hidden && e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return { k: e.dataset.go || e.dataset.id || e.id, t: r.top, b: r.bottom, l: r.left, r: r.right, h: r.height, w: r.width }; }));
        if (syms.length < 7) throw new Error(`rows: ${JSON.stringify(syms)}`);
        const tok = await boxOf('#btn-menu');
        for (const r of syms) {
          if (r.h < 44 || r.w < 44) throw new Error(`row ${r.k} is ${r.w} x ${r.h}`);
          if (r.l < 0 || r.r > 844) throw new Error(`row ${r.k} is off the screen: ${JSON.stringify(r)}`);
        }
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/menu-list-landscape.png` }).catch(() => {});
        await page.tap('#menu-root [data-go="turns"]'); await waitShown(page, '#tracker'); await sleep(1200);
        const dr = await boxOf('#drawer');
        if (dr.h < 300) throw new Error(`the menu is only ${dr.h} high`);
        const back = await boxOf('#drawer-back');
        if (back.h < 44 || back.w < 44) throw new Error(`the way back to the list is ${back.w} x ${back.h}`);
        const lv = await boxOf('#menu-levels');
        if (lv.l < tok.r && lv.r > tok.l && lv.b > tok.t + 1) throw new Error(`the screen runs under the token: ${JSON.stringify([lv, tok])}`);
      });
      await run.do('Settings is reached by taps, one setting changes, and closing leaves the token where it was', async () => {
        await openMenu(page, 'settings/menu');
        await page.selectOption('#set-motion', 'appear');
        if ((await page.evaluate(() => document.body.dataset.menuMotion)) !== 'appear') throw new Error('the motion setting did not take');
        await page.selectOption('#set-motion', 'slide');
        await closeMenu(page);
        await sleep(300);
        const t = await boxOf('#btn-menu');
        if (t.t < 0 || t.b > 390) throw new Error(`the token is off the screen: ${JSON.stringify(t)}`);
      });
            await page.screenshot({ path: process.env.SMOKE_SHOTS ? `${process.env.SMOKE_SHOTS}/drawer-landscape.png` : '/dev/null' }).catch(() => {});
    } finally { await ctx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=drawer.
export default async function (browser, url) {
  await drawerPass(browser, url, 'drawer at 1280x800', { viewport: { width: 1280, height: 800 } });
  await drawerPass(browser, url, 'drawer at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await drawerLandscape(browser, url);
  await drawerTable(browser, url);
}
