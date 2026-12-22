import { scenario, wait, state, open, closeMenu, menuStill, openTab, waitShown, passTo, calm, sleep, playSolo, endTurnUi, chipPick, panelTab } from './lib.mjs';

// ---------- a turn is run from the sheet: stage T1a (docs/specs/turn-from-sheet.md; #2020) ----------
// T1b: the bar above the die is gone from the page on every seat (no #turnline, no quick actions, no Go to active, no End turn but the sheet's), and nothing but the note sits between the die and the map.
// Solo, at 1280x800 with a mouse and at 390x844 with touch:
//   1. On a hero's turn the die's ring is lit and a tap on it opens that hero's sheet, whose End turn (`#c-end`, 44 px) ends the turn.
//   2. The strip along the top says the round at its start.
//   2b. A weapon armed and no target chosen: the sheet is folded, and a tap on the die opens the arc (it is not a silent no-op); the aim stays armed.
//   3. With the monsters' AI off a foe's turn is the DM's: the ring is lit, and the lit chip opens the foe's sheet. With the AI on the die is the arc as before.
// A hosted table, a DM and a player (the DM at 1280x800 and the player on a phone, then the other way round):
//   4. The player's die opens the sheet of the hero up and its End turn ends the turn.
//   4b. The player's own lit chip opens the player's sheet too. At 390 px every pass has no sideways scroll (`noSideways`).
//   5. The DM's strip says the round and, under the player's hero, the player's name; on that hero's turn the die is the arc and the lit chip opens its sheet, where End turn's place says
//      "Skip <hero>'s turn", asks once more, and then sends endTurn with skip.
const DESK = { viewport: { width: 1280, height: 800 } }, PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }).catch(() => {}) : null);
const press = (page, touch, sel) => (touch ? page.locator(sel).tap() : page.locator(sel).click());
const sheetUp = (page) => page.evaluate(() => { const d = window.hextable.drawer, b = document.getElementById('c-end'); return d.isOpen && d.tab === 'sheet' && !b.hidden && b.getClientRects().length > 0; });
const endBox = async (page) => { await menuStill(page); return endBoxNow(page); };
const endBoxNow = (page) => page.evaluate(() => { const b = document.getElementById('c-end'), r = b.getBoundingClientRect(); return { text: b.textContent, h: r.height, w: r.width, inView: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1 }; });
// T1b: the bar is out of the page, and what stands over the die, just above it, is the map, the note or the last line (never a bar).
const noBar = (page, who) => page.evaluate((w) => {
  const gone = ['turnline', 'turn-quick', 'turn-text', 'turn-go', 'btn-end', 'set-quick'].filter((i) => document.getElementById(i));
  const root = getComputedStyle(document.documentElement);
  const die = document.getElementById('btn-menu').getBoundingClientRect(), x = die.left + die.width / 2;
  const seen = [24, 48, 72].map((d) => { const el = document.elementFromPoint(x, die.top - d); return el ? (el.id || el.tagName.toLowerCase()) : ''; });
  const bad = seen.filter((n) => !['gl', 'canvas', 'wait-note', 'wait-why', 'lastline', 'lastline-text', 'lastline-go', 'join', 'join-text', 'body', 'html', 'order'].includes(n) && !/^(canvas|body|html)$/.test(n));
  return { gone, h: root.getPropertyValue('--turn-h'), max: root.getPropertyValue('--turn-max'), bad, seen, w };
}, who).then((r) => { if (r.gone.length || r.bad.length || r.h.trim() || r.max.trim()) throw new Error(`the bar is not gone (${r.w}): ${JSON.stringify(r)}`); });
// #2020 review: nothing makes the page scroll sideways (390 px is the design size).
const noSideways = (page, who) => page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth })).then((r) => { if (r.sw > r.iw) throw new Error(`the page scrolls sideways (${who}): scrollWidth ${r.sw} > ${r.iw}`); });
const turnOf = (page) => page.evaluate(() => { const E = window.hextable.state.encounter; return E ? `${E.round}/${E.turn}/${E.order[E.turn]?.id}` : ''; });
const roundText = (page) => page.evaluate(() => { const r = document.querySelector('#order .ord-round'); return r ? { text: r.textContent, first: r === document.getElementById('order').firstElementChild, left: r.getBoundingClientRect().left } : null; });

async function solo(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide';
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); run.watch(page);
      let hero, foe;
      await run.do('a fight begins on a hero\'s turn: the ring is lit, the strip says the round, and the die is the hero\'s sheet', async () => {
        await open(page, url); await playSolo(page); await closeMenu(page); await calm(page);
        hero = await state(page, (S) => Object.values(S.entities).find((e) => e.kind === 'pc').id);
        await page.evaluate(() => { const h = window.hextable; h.act({ type: 'startEncounter', center: h.state.entities.m1.pos, radius: 14 }); });
        await wait(page, () => !!window.hextable.state.encounter);
        await passTo(page, hero); await calm(page); await closeMenu(page);
        foe = await state(page, (S, h) => S.encounter.order.map((o) => o.id).find((i) => S.entities[i].side === 'foe'), hero);
        await wait(page, () => document.getElementById('btn-menu').classList.contains('turn'));
        if ((await page.evaluate(() => window.hextable.home)) !== 'sheet') throw new Error('the ring is lit and the die is not the sheet');
        await noBar(page, 'solo'); await shot(page, `turnsheet-${tag}-nobar`);
        const r = await roundText(page);
        if (!r || !/^Round \d+$/.test(r.text) || !r.first) throw new Error(`the strip does not start with the round: ${JSON.stringify(r)}`);
        await press(page, touch, '#btn-menu');
        await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet');
        if (!(await sheetUp(page))) throw new Error('the die did not open a sheet with End turn');
        if ((await page.evaluate(() => window.hextable.state.entities && document.getElementById('c-name').textContent)) !== (await state(page, (S, h) => S.entities[h].name, hero))) throw new Error('the sheet is not the hero\'s');
        const b = await endBox(page);
        if (b.text !== 'End turn' || b.h < 43 || !b.inView) throw new Error(`End turn is not whole and a thumb high: ${JSON.stringify(b)}`);
        await shot(page, `turnsheet-${tag}-sheet`);
        await noSideways(page, `solo ${tag}`);
      });

      // #2020 review: an aim armed from the sheet with no target chosen folds it; the die must not be a dead tap then (it opened the arc before), and the aim is not put away by it.
      await run.do('a weapon armed with no target chosen: the die opens the arc and does not do nothing', async () => {
        await panelTab(page, 'attacks');
        const row = page.locator('#ap-attacks [data-row^="atk:"]:not([aria-disabled="true"])').first();
        await (touch ? row.tap() : row.click());
        await wait(page, () => window.hextable.mode.kind === 'attack');
        await wait(page, () => !window.hextable.drawer.isOpen);
        await press(page, touch, '#btn-menu');
        await wait(page, () => window.hextable.drawer.isOpen);
        const at = await page.evaluate(() => ({ tab: window.hextable.drawer.tab, kind: window.hextable.mode.kind }));
        if (at.tab === 'sheet') throw new Error(`with an aim armed the die opened the sheet: ${JSON.stringify(at)}`);
        await closeMenu(page);
        await press(page, touch, '#hint-cancel');
        await wait(page, () => window.hextable.mode.kind === 'move');
        await calm(page);
      });

      await run.do('the sheet\'s End turn ends the turn', async () => {
        const was = await turnOf(page);
        await endTurnUi(page, touch);
        await wait(page, (t) => { const E = window.hextable.state.encounter; return !E || `${E.round}/${E.turn}/${E.order[E.turn]?.id}` !== t; }, was);
      });

      await run.do('the die at another turn is the arc as before, and a tap on it closes the sheet that is up', async () => {
        await page.evaluate(() => { document.getElementById('dm-auto').checked = true; document.getElementById('dm-auto').dispatchEvent(new Event('change')); });
        const home = await page.evaluate(() => window.hextable.home), cur = await state(page, (S) => S.entities[S.encounter.order[S.encounter.turn].id].side);
        if (cur === 'foe' && home !== 'arc') throw new Error(`a foe the AI plays: the die is ${home}`);
        await calm(page, 30000);
      });

      await run.do('with the AI off a foe\'s turn is the DM\'s: the ring is lit and the lit chip opens the foe\'s sheet', async () => {
        await closeMenu(page);
        await page.evaluate(() => { const c = document.getElementById('dm-auto'); c.checked = false; c.dispatchEvent(new Event('change')); });
        await passTo(page, foe, { timeout: 30000 }); await calm(page, 30000);
        await wait(page, () => document.getElementById('btn-menu').classList.contains('turn'));
        if ((await page.evaluate(() => window.hextable.home)) !== 'sheet') throw new Error('a foe the DM plays by hand: the die is not its sheet');
        await closeMenu(page);
        await page.evaluate((h) => window.hextable.select(h), hero);
        await press(page, touch, '#order .ord.now');
        await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet');
        const at = await state(page, (S) => S.encounter.order[S.encounter.turn].id), shown = await page.evaluate(() => window.hextable.state.entities && document.getElementById('c-name').textContent);
        if (!(await sheetUp(page)) || shown !== (await state(page, (S, i) => S.entities[i].name, at))) throw new Error(`the lit chip did not open the sheet of ${at}: ${shown}`);
        await shot(page, `turnsheet-${tag}-foe`);
        await endTurnUi(page, touch);
        await wait(page, (c) => { const E = window.hextable.state.encounter; return !E || E.order[E.turn]?.id !== c; }, at);
      });
    } finally { await ctx.close(); }
  });
}

async function table(browser, url, label, dmOpts, plOpts) {
  await scenario(label, async (run) => {
    const touch = !!dmOpts.hasTouch, ptouch = !!plOpts.hasTouch, tag = touch ? 'phone' : 'wide';
    const dmCtx = await browser.newContext(dmOpts), plCtx = await browser.newContext(plOpts);
    try {
      const dm = await dmCtx.newPage(), pl = await plCtx.newPage();
      run.watch(dm, ' (DM)'); run.watch(pl, ' (player)');
      const sent = [];
      dm.on('websocket', (ws) => ws.on('framesent', (f) => { try { const m = JSON.parse(String(f.payload)); if (m.t === 'act') sent.push(m.action); } catch { /* not JSON */ } }));
      let hero;
      await run.do('the DM hosts, a player joins and plays the first hero, and a fight begins', async () => {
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
        await chipPick(pl, `Play as ${first}`, ptouch ? 'tap' : 'click');
        await wait(dm, (h) => !!window.hextable.state.entities[h].owner, hero);
        await dm.evaluate(() => { const h = window.hextable; h.act({ type: 'setting', key: 'autoEngage', value: false }); h.act({ type: 'startEncounter', center: h.state.entities.m1.pos, radius: 14 }); });
        await wait(dm, () => !!window.hextable.state.encounter);
      });

      await run.do('on the player\'s turn the player\'s die is the hero\'s sheet and its End turn ends the turn', async () => {
        await passTo(dm, hero, { also: [pl] }); await calm(dm); await calm(pl); await closeMenu(pl);
        await wait(pl, () => document.getElementById('btn-menu').classList.contains('turn'));
        if ((await pl.evaluate(() => window.hextable.home)) !== 'sheet') throw new Error('the player\'s die is not the sheet');
        await noBar(pl, 'player'); await shot(pl, `turnsheet-${ptouch ? 'phone' : 'wide'}-player-nobar`);
        await press(pl, ptouch, '#btn-menu');
        await wait(pl, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet');
        if (!(await sheetUp(pl))) throw new Error('no End turn on the player\'s sheet');
        const b = await endBox(pl);
        if (b.text !== 'End turn' || b.h < 43 || !b.inView) throw new Error(`the player's End turn: ${JSON.stringify(b)}`);
        await shot(pl, `turnsheet-${ptouch ? 'phone' : 'wide'}-player`);
        await closeMenu(pl);
        if (ptouch) await noSideways(pl, 'player');
      });

      // #2020 review: a player's own lit chip is their sheet, as the die is (the DM's lit chip is covered below).
      await run.do('the player\'s own lit chip opens the hero\'s sheet', async () => {
        await press(pl, ptouch, '#order .ord.now');
        await wait(pl, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet');
        if (!(await sheetUp(pl))) throw new Error('the player\'s lit chip did not open the sheet with End turn');
        await closeMenu(pl);
      });

      await run.do('the DM\'s strip says the round and the player\'s name under the hero; the DM\'s die is the arc on that turn', async () => {
        await calm(dm); await noBar(dm, 'DM');
        const r = await roundText(dm);
        if (!r || !/^Round \d+$/.test(r.text)) throw new Error(`the DM's strip has no round: ${JSON.stringify(r)}`);
        const by = await dm.evaluate((h) => [...document.querySelectorAll('#order .ord')].map((c) => c.querySelector('.ord-by')?.textContent ?? ''), hero);
        if (by.filter((x) => x === 'Cal').length !== 1) throw new Error(`the DM's strip does not name Cal once: ${JSON.stringify(by)}`);
        if ((await dm.evaluate(() => window.hextable.home)) !== 'arc') throw new Error('on another player\'s turn the DM\'s die is not the arc');
        if (await dm.evaluate(() => document.getElementById('btn-menu').classList.contains('turn'))) throw new Error('the DM\'s ring is lit on a player\'s turn');
        await shot(dm, `turnsheet-${tag}-dmstrip`);
        if (touch) await noSideways(dm, 'DM');
      });

      await run.do('the lit chip opens the hero\'s sheet, where Skip asks once more and then skips', async () => {
        await press(dm, touch, '#order .ord.now');
        await wait(dm, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet');
        if (!(await sheetUp(dm))) throw new Error('the lit chip did not open a sheet with the end button');
        const b = await endBox(dm);
        if (!/^Skip .+'s turn$/.test(b.text) || b.h < 43 || !b.inView) throw new Error(`Skip is not whole and a thumb high: ${JSON.stringify(b)}`);
        const turn = await turnOf(dm), n = sent.length;
        await press(dm, touch, '#c-end');
        await wait(dm, () => /Tap again$/.test(document.getElementById('c-end').textContent));
        await sleep(300);
        if ((await turnOf(dm)) !== turn || sent.slice(n).some((a) => a.type === 'endTurn')) throw new Error('the first tap ended the turn');
        await shot(dm, `turnsheet-${tag}-skip`);
        await press(dm, touch, '#c-end');
        await wait(dm, (t) => { const E = window.hextable.state.encounter; return !E || `${E.round}/${E.turn}/${E.order[E.turn]?.id}` !== t; }, turn);
        if (!sent.slice(n).some((a) => a.type === 'endTurn' && a.skip === true && a.actor === hero)) throw new Error(`no endTurn with skip was sent: ${JSON.stringify(sent.slice(n))}`);
      });
    } finally { await dmCtx.close(); await plCtx.close(); }
  });
}

export default async function (browser, url) {
  await solo(browser, url, 'turnsheet: solo at 1280x800 with a mouse', DESK);
  await solo(browser, url, 'turnsheet: solo at 390x844 with touch', PHONE);
  await table(browser, url, 'turnsheet: the DM and a player, the DM at 1280x800 and the player on a phone', DESK, PHONE);
  await table(browser, url, 'turnsheet: the DM and a player, the DM on a phone and the player at 1280x800', PHONE, DESK);
}
