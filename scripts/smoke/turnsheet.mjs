import { scenario, wait, state, open, placeBeside, closeMenu, menuStill, openMenu, openTab, waitShown, passTo, calm, sleep, playSolo, endTurnUi, chipPick, panelTab } from './lib.mjs';

// ---------- a turn is run from the sheet: stage T1a (docs/specs/turn-from-sheet.md; #2020) ----------
// T1b: the bar above the die is gone from the page on every seat (no #turnline, no quick actions, no Go to active, no End turn but the sheet's), and nothing but the note sits between the die and the map.
// Solo, at 1280x800 with a mouse and at 390x844 with touch:
//   1. On a hero's turn the die's ring is lit and a tap on it opens that hero's sheet; End turn stands beside the die (`#turn-end`, 44 px; docs/specs/menu.md, Decision 3: it was the sheet's `#c-end`) and ends the turn.
//   2. The turn chip beside the menu button says the round (the order strip said it).
//   2b. A weapon armed and no target chosen: a tap on the die brings the sheet (it is not a silent no-op); the aim stays armed.
//   3. With the monsters' AI off a foe's turn is the DM's: the ring is lit, and the die opens the foe's sheet (the lit chip of the strip did). With the AI on it is not a turn the DM runs.
// A hosted table, a DM and a player (the DM at 1280x800 and the player on a phone, then the other way round):
//   4. The player's die opens the sheet of the hero up and End turn beside the die ends the turn. At 390 px every pass has no sideways scroll (`noSideways`).
//   5. The DM's chip says the round and, beside the player's hero, the player's name; on that hero's turn the DM has no End turn, and Skip turn on that hero's row of Turns
//      asks once more, and then sends endTurn with skip.
// T3 (solo, both sizes, then again at Large text): every filter is at least 44 px and clear of the die, whole on the screen or reached by its own row's scroll; exactly one is checked; Bonus Action
// shows the line of words and only rows that cost one; the list is the only thing that scrolls up and down; no filter moves when the Action is spent.
const DESK = { viewport: { width: 1280, height: 800 } }, PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }).catch(() => {}) : null);
const press = (page, touch, sel) => (touch ? page.locator(sel).tap() : page.locator(sel).click());
const sheetUp = (page) => page.evaluate(() => { const d = window.hextable.drawer, b = document.getElementById('turn-end'); return d.isOpen && d.tab === 'sheet' && d.path[0] === 'sheet' && !b.hidden && b.getClientRects().length > 0 && !document.getElementById('c-end'); });
const endBox = async (page) => { await menuStill(page); return endBoxNow(page); };
const endBoxNow = (page) => page.evaluate(() => { const b = document.getElementById('turn-end'), r = b.getBoundingClientRect(); return { text: b.textContent, h: r.height, w: r.width, inView: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1 }; });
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
const roundText = (page) => page.evaluate(() => { const c = document.getElementById('turn-chip'), r = c.querySelector('.tc-round'); return c.hidden ? null : { text: r.textContent.replace(/ \u00b7$/, ''), first: r === c.querySelector('span:not(.tc-dot)'), all: c.dataset.text, left: c.getBoundingClientRect().left, strip: !!document.getElementById('order') }; });

async function solo(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide';
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); run.watch(page);
      let hero, foe;
      await run.do('a fight begins on a hero\'s turn: the ring is lit, the chip says the round, End turn stands beside the die, and the die is the hero\'s sheet', async () => {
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
        if (!r || !/^Round \d+$/.test(r.text) || !r.first || r.strip || !/^Round \d+ \u00b7 Your turn: /.test(r.all)) throw new Error(`the chip does not start with the round, or the strip is back: ${JSON.stringify(r)}`);
        await press(page, touch, '#btn-menu');
        await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet');
        if (!(await sheetUp(page))) throw new Error('the die did not open the sheet, or End turn is not beside the die');
        if ((await page.evaluate(() => window.hextable.state.entities && document.getElementById('c-name').textContent)) !== (await state(page, (S, h) => S.entities[h].name, hero))) throw new Error('the sheet is not the hero\'s');
        const b = await endBox(page);
        if (b.text !== 'End turn' || b.h < 43 || !b.inView) throw new Error(`End turn is not whole and a thumb high: ${JSON.stringify(b)}`);
        await shot(page, `turnsheet-${tag}-sheet`);
        await noSideways(page, `solo ${tag}`);
      });

      // #2020 review: an aim armed from the sheet with no target chosen folds it; the die must not be a dead tap then (it opened the arc before), and the aim is not put away by it.
      await run.do('a weapon armed with no target chosen: the die brings the sheet and does not do nothing; the aim stays armed', async () => {
        await panelTab(page, 'attacks');
        const row = page.locator('#ap-attacks [data-row^="atk:"]:not([aria-disabled="true"])').first();
        await (touch ? row.tap() : row.click());
        await wait(page, () => window.hextable.mode.kind === 'attack');
        await wait(page, () => !window.hextable.drawer.isOpen);
        await press(page, touch, '#btn-menu');
        await wait(page, () => window.hextable.drawer.isOpen);
        const at = await page.evaluate(() => ({ tab: window.hextable.drawer.tab, path: window.hextable.drawer.path.join('/'), kind: window.hextable.mode.kind }));
        if (at.path !== 'sheet' || at.kind !== 'attack') throw new Error(`with an aim armed the die did not bring the sheet, or put the aim away: ${JSON.stringify(at)}`);
        await page.evaluate(() => window.hextable.drawer.close(false));
        await wait(page, () => !window.hextable.drawer.isOpen);
        await press(page, touch, '#hint-cancel');
        await wait(page, () => window.hextable.mode.kind === 'move');
        await calm(page);
      });

      await run.do('End turn beside the die ends the turn', async () => {
        const was = await turnOf(page);
        await endTurnUi(page, touch);
        await wait(page, (t) => { const E = window.hextable.state.encounter; return !E || `${E.round}/${E.turn}/${E.order[E.turn]?.id}` !== t; }, was);
      });

      await run.do('a foe the AI plays is not a turn this person runs: the ring is not lit by it and no End turn stands beside the die', async () => {
        await page.evaluate(() => { document.getElementById('dm-auto').checked = true; document.getElementById('dm-auto').dispatchEvent(new Event('change')); });
        const home = await page.evaluate(() => window.hextable.home), cur = await state(page, (S) => S.entities[S.encounter.order[S.encounter.turn].id].side);
        if (cur === 'foe' && home !== 'arc') throw new Error(`a foe the AI plays: the die is ${home}`);
        const both = await page.evaluate(() => ({ home: window.hextable.home, end: !document.getElementById('turn-end').hidden }));
        if ((both.home === 'sheet') !== both.end) throw new Error(`End turn beside the die and the rule disagree: ${JSON.stringify(both)}`);
        await calm(page, 30000);
      });

      await run.do('with the AI off a foe\'s turn is the DM\'s: the ring is lit and the die opens the foe\'s sheet', async () => {
        await closeMenu(page);
        await page.evaluate(() => { const c = document.getElementById('dm-auto'); c.checked = false; c.dispatchEvent(new Event('change')); });
        await passTo(page, foe, { timeout: 30000 }); await calm(page, 30000);
        await wait(page, () => document.getElementById('btn-menu').classList.contains('turn'));
        if ((await page.evaluate(() => window.hextable.home)) !== 'sheet') throw new Error('a foe the DM plays by hand: the die is not its sheet');
        await closeMenu(page);
        await page.evaluate((h) => window.hextable.select(h), hero);
        await press(page, touch, '#btn-menu');
        await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet');
        const at = await state(page, (S) => S.encounter.order[S.encounter.turn].id), shown = await page.evaluate(() => window.hextable.state.entities && document.getElementById('c-name').textContent);
        if (!(await sheetUp(page)) || shown !== (await state(page, (S, i) => S.entities[i].name, at))) throw new Error(`the die did not open the sheet of ${at}: ${shown}`);
        await shot(page, `turnsheet-${tag}-foe`);
        await endTurnUi(page, touch);
        await wait(page, (c) => { const E = window.hextable.state.encounter; return !E || E.order[E.turn]?.id !== c; }, at);
      });
    } finally { await ctx.close(); }
  });
}

// #2020 T3: what the filters and the list are like now. A filter off the edge of its row is scrolled to first (the row's own scroll), then has to be whole and not under the die.
const filtersNow = (page) => page.evaluate(() => {
  const rail = document.getElementById('ap-rail'), list = document.getElementById('ap-list'), die = document.getElementById('btn-menu').getBoundingClientRect();
  const all = [...rail.querySelectorAll('[data-filter]')].filter((b) => !b.hidden);
  const bad = [];
  for (const b of all) {
    b.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const r = b.getBoundingClientRect(), mid = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    const whole = r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1;
    const underDie = r.left < die.right && r.right > die.left && r.top < die.bottom && r.bottom > die.top;
    if (!whole || underDie || r.height < 43.5 || r.width < 43.5 || !(mid === b || b.contains(mid) || mid?.closest('.ap-fwrap') === b.closest('.ap-fwrap'))) bad.push({ f: b.dataset.filter, whole, underDie, w: r.width, h: r.height });
  }
  for (const row of rail.querySelectorAll('.ap-fr')) row.scrollLeft = 0;
  rail.scrollTop = 0;
  const scrolls = (el) => el.scrollHeight > el.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(el).overflowY);
  const others = [...document.querySelectorAll('#drawer, #drawer *')].filter((el) => el !== list && !el.contains(list) && !list.contains(el) && el.getClientRects().length && scrolls(el)).map((el) => el.id || el.className);
  const outer = [document.getElementById('sheet'), document.getElementById('drawer-body')].filter(scrolls).map((el) => el.id);
  return { n: all.length, checked: all.filter((b) => b.getAttribute('aria-checked') === 'true').map((b) => b.dataset.filter), bad, others, outer, list: Math.round(list.clientHeight) };
});
const places = (page) => page.evaluate(() => [...document.querySelectorAll('#ap-rail [data-filter]:not([hidden])')].map((b) => `${b.dataset.filter}@${b.offsetLeft},${b.offsetTop},${b.offsetWidth}`).join(' '));
async function filters(browser, url, label, opts, large, token) {
  await scenario(label, async (run) => {
    const land = opts.viewport.height <= 500, tag = `${land ? 'landscape' : opts.hasTouch ? 'phone' : 'wide'}${large ? '-large' : ''}${token ? `-token-${token}` : ''}`, touch = !!opts.hasTouch;
    // Where a computer's screen is too short for one filter to a line (Large text, the die at the bottom left, a phone on its side) the rail scrolls by itself (its own scroll), and nothing else does.
    const odd = (others) => others.filter((i) => !(((large && !touch) || token === 'left' || land) && i === 'ap-rail')).length > 0;
    const ctx = await browser.newContext(opts);
    try {
      if (large) await ctx.addInitScript(() => { try { localStorage.setItem('hextable.uiSize', '"large"'); } catch { /* storage unavailable */ } });
      if (token) await ctx.addInitScript((t) => { try { localStorage.setItem('hextable.menuToken', JSON.stringify(t)); } catch { /* storage unavailable */ } }, token);
      const page = await ctx.newPage(); run.watch(page);
      let hero;
      await run.do('the cleric\'s turn: the filters are 44 px and clear of the die, one is checked, and only the list scrolls up and down', async () => {
        await open(page, url); await playSolo(page); await closeMenu(page); await calm(page);
        if (large && (await page.evaluate(() => document.body.dataset.ui)) !== 'large') throw new Error('Large text is not on');
        hero = await state(page, (S) => Object.values(S.entities).find((e) => e.kind === 'pc' && e.id === 'cleric')?.id);
        await page.evaluate(() => { const h = window.hextable; h.act({ type: 'startEncounter', center: h.state.entities.m1.pos, radius: 14 }); });
        await wait(page, () => !!window.hextable.state.encounter);
        await passTo(page, hero); await calm(page); await closeMenu(page);
        await press(page, touch, '#btn-menu');
        await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet');
        await menuStill(page);
        const f = await filtersNow(page);
        if (f.checked.join() !== 'all' || f.bad.length || odd(f.others) || f.outer.length || f.list < 100) throw new Error(`the filters: ${JSON.stringify(f)}`);
        if (token && (await page.evaluate(() => document.body.dataset.token)) !== token) throw new Error('the die is not where it was asked');
        await noSideways(page, tag);
        await shot(page, `turnsheet-${tag}-all`);
      });
      await run.do('Bonus Action: it alone is checked, the line says so, and every row costs a Bonus Action; Show all comes back', async () => {
        const unchosen = await places(page);
        await press(page, touch, '#ap-rail [data-filter="bonus"]');
        await wait(page, () => document.querySelector('#ap-rail [data-filter="bonus"]').getAttribute('aria-checked') === 'true');
        if ((await places(page)) !== unchosen) throw new Error(`choosing a filter moved one: ${unchosen} / ${await places(page)}`);
        const at = await page.evaluate(() => ({ line: document.querySelector('#ap-show span').textContent, chips: [...document.querySelectorAll('#ap-list [data-row]')].filter((r) => r.getClientRects().length).map((r) => r.querySelector('.ap-chip')?.textContent ?? '') }));
        const f = await filtersNow(page);
        if (f.checked.join() !== 'bonus' || f.bad.length || odd(f.others) || f.outer.length) throw new Error(`under Bonus: ${JSON.stringify(f)}`);
        if (!/^Showing: Bonus Action \(\d+\)$/.test(at.line) || !at.chips.length || at.chips.some((c) => !/Bonus/.test(c))) throw new Error(`under Bonus: ${JSON.stringify(at)}`);
        await shot(page, `turnsheet-${tag}-bonus`);
        await press(page, touch, '#ap-rail [data-filter="bonus"]');       // the chosen one: nothing changes
        if ((await filtersNow(page)).checked.join() !== 'bonus') throw new Error('a second tap on the chosen filter changed it');
        await press(page, touch, '#ap-show [data-showall]');
        await wait(page, () => document.querySelector('#ap-rail [data-filter="all"]').getAttribute('aria-checked') === 'true' && document.getElementById('ap-show').hidden);
      });
      await run.do('an action is spent: Action says so and no filter has moved', async () => {
        const was = await places(page);
        await page.evaluate((h) => window.hextable.act({ type: 'dodge', actor: h }), hero);
        await wait(page, () => /spent/.test(document.querySelector('#ap-rail [data-filter="action"]')?.textContent ?? ''));
        await menuStill(page);
        const now = await places(page);
        if (now !== was) throw new Error(`a filter moved: ${was} / ${now}`);
        await shot(page, `turnsheet-${tag}-spent`);
      });
      await run.do('a move and an attack are made: the second lines change and no filter has moved or changed its width', async () => {
        await page.evaluate((h) => window.hextable.act({ type: 'endTurn', actor: h }), hero);
        await passTo(page, hero, { timeout: 30000 }); await calm(page, 30000);
        if (!(await page.evaluate(() => window.hextable.drawer.isOpen))) { await press(page, touch, '#btn-menu'); await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet'); }
        await page.evaluate((h) => window.hextable.select(h), hero); await menuStill(page);
        const was = await places(page), feet = () => page.evaluate(() => document.querySelector('#ap-rail [data-filter="move"] .ap-fs').textContent);
        const before = await feet();
        await page.evaluate((h) => { const x = window.hextable, at = x.state.entities[h].pos, left = x.state.encounter.budget.move; for (const [q, r] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]]) { if (x.state.encounter.budget.move < left) break; x.act({ type: 'move', actor: h, to: { q: at.q + q, r: at.r + r, z: at.z } }); } }, hero);
        await wait(page, (t) => document.querySelector('#ap-rail [data-filter="move"] .ap-fs').textContent !== t, before);
        await calm(page, 30000); await menuStill(page);
        if ((await places(page)) !== was) throw new Error(`a move moved a filter: ${was} / ${await places(page)}`);
        const foe = await state(page, (S) => S.encounter.order.map((o) => o.id).find((i) => S.entities[i].side === 'foe' && S.entities[i].hp > 0));
        await placeBeside(page, hero, foe);
        await page.evaluate(([h, f]) => window.hextable.act({ type: 'attack', actor: h, target: f, attack: window.hextable.state.entities[h].attacks[0].id }), [hero, foe]);
        await wait(page, () => /spent/.test(document.querySelector('#ap-rail [data-filter="action"]').textContent));
        await calm(page, 30000); await menuStill(page);
        if ((await places(page)) !== was) throw new Error(`an attack moved a filter: ${was} / ${await places(page)}`);
      });
    } finally { await ctx.close(); }
  });
}

// T4: Setup's "Open my sheet when my turn starts" (off by default). Off, a turn of mine opens nothing and the die's hint is said once on the device; ticked, the sheet of the creature up opens by itself.
async function byItself(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); run.watch(page);
      const tag = opts.hasTouch ? 'phone' : 'wide';
      await run.do('the setting is off: a turn of mine opens nothing, and the device has been told what the die does', async () => {
        await open(page, url); await playSolo(page); await closeMenu(page); await calm(page);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; const h = window.hextable; h.act({ type: 'startEncounter', center: h.state.entities.m1.pos, radius: 14 }); });
        await wait(page, () => !!window.hextable.state.encounter);
        await passTo(page, 'cleric'); await calm(page); await sleep(300);
        const at = await page.evaluate(() => ({ open: window.hextable.drawer.isOpen, told: localStorage.getItem('hextable.turnTold'), ticked: document.getElementById('set-turnsheet').checked }));
        if (at.open || at.told !== 'true' || at.ticked) throw new Error(`with the setting off: ${JSON.stringify(at)}`);
      });
      await run.do('ticked in Setup, the next turn of mine opens that creature\'s sheet by itself', async () => {
        await openMenu(page, 'settings/menu');
        await page.check('#set-turnsheet');
        await closeMenu(page);
        await passTo(page, 'fighter'); await calm(page);
        await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet' && document.getElementById('c-name').textContent === window.hextable.state.entities.fighter.name && !document.getElementById('turn-end').hidden);
        await shot(page, `turnsheet-${tag}-byitself`);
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

      await run.do('on the player\'s turn the player\'s die is the hero\'s sheet and End turn stands beside the die', async () => {
        await passTo(dm, hero, { also: [pl] }); await calm(dm); await calm(pl); await closeMenu(pl);
        await wait(pl, () => document.getElementById('btn-menu').classList.contains('turn'));
        if ((await pl.evaluate(() => window.hextable.home)) !== 'sheet') throw new Error('the player\'s die is not the sheet');
        await noBar(pl, 'player'); await shot(pl, `turnsheet-${ptouch ? 'phone' : 'wide'}-player-nobar`);
        await press(pl, ptouch, '#btn-menu');
        await wait(pl, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet');
        if (!(await sheetUp(pl))) throw new Error('the player\'s die did not open the sheet, or End turn is not beside the die');
        const b = await endBox(pl);
        if (b.text !== 'End turn' || b.h < 43 || !b.inView) throw new Error(`the player's End turn: ${JSON.stringify(b)}`);
        await shot(pl, `turnsheet-${ptouch ? 'phone' : 'wide'}-player`);
        await closeMenu(pl);
        if (ptouch) await noSideways(pl, 'player');
      });

      // #2020 review: a player's own lit chip is their sheet, as the die is (the DM's lit chip is covered below).
      await run.do('the player\'s chip says "Your turn" and opens Turns; the die brings the sheet back', async () => {
        const c = await roundText(pl);
        if (!c || !/^Round \d+ \u00b7 Your turn: /.test(c.all)) throw new Error(`the player's chip: ${JSON.stringify(c)}`);
        await press(pl, ptouch, '#turn-chip');
        await wait(pl, () => window.hextable.drawer.isOpen && window.hextable.drawer.path[0] === 'turns');
        await press(pl, ptouch, '#btn-menu');
        await wait(pl, () => window.hextable.drawer.isOpen && window.hextable.drawer.path[0] === 'sheet');
        if (!(await sheetUp(pl))) throw new Error('the die did not bring the sheet over Turns');
        await closeMenu(pl);
      });

      await run.do('the DM\'s chip says the round and the player\'s name beside the hero; on that turn the DM\'s ring is not lit and no End turn stands beside the DM\'s die', async () => {
        await calm(dm); await noBar(dm, 'DM');
        const r = await roundText(dm);
        if (!r || !/^Round \d+$/.test(r.text) || r.strip) throw new Error(`the DM's chip has no round, or the strip is back: ${JSON.stringify(r)}`);
        if (!/^Round \d+ \u00b7 .+ \(Cal\)$/.test(r.all)) throw new Error(`the DM's chip does not name Cal: ${JSON.stringify(r)}`);
        if ((await dm.evaluate(() => window.hextable.home)) !== 'arc') throw new Error('on another player\'s turn the turn is said to be the DM\'s');
        if (await dm.evaluate(() => document.getElementById('btn-menu').classList.contains('turn') || !document.getElementById('turn-end').hidden)) throw new Error('the DM\'s ring is lit, or End turn stands beside the DM\'s die, on a player\'s turn');
        await shot(dm, `turnsheet-${tag}-dmstrip`);
        if (touch) await noSideways(dm, 'DM');
      });

      await run.do('the chip opens Turns, where Skip turn on the hero\'s row asks once more and then skips', async () => {
        const skip = `#tr-list li[data-id="${hero}"] button[data-do="skip"]`;
        // #2345: on the DM's wide screen Turns opened by itself when the fight started and stands over the chip; on a phone the chip opens it.
        if (touch) await press(dm, touch, '#turn-chip');
        else if (!(await dm.evaluate(() => window.hextable.drawer.standing))) throw new Error('Turns did not open by itself on the DM\'s wide screen');
        await wait(dm, () => window.hextable.drawer.isOpen && window.hextable.drawer.path[0] === 'turns');
        await waitShown(dm, '#tracker'); await menuStill(dm);
        await dm.evaluate(() => { const e = document.getElementById('tr-edit'); if (e && e.getClientRects().length && e.getAttribute('aria-pressed') !== 'true') e.click(); });      // on a phone the DM's buttons fold away until Edit
        await waitShown(dm, skip);
        // Scrolled and measured in one go: each link report (one every 15 s) rebuilds the DM's rows, so a button held from an earlier step may be gone.
        const b = await dm.evaluate((sel) => { const e = document.querySelector(sel); e.scrollIntoViewIfNeeded(); const r = e.getBoundingClientRect(); return{ text: e.textContent, h: r.height, inView: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1 }; }, skip);
        if (b.text !== 'Skip turn' || b.h < 43 || !b.inView) throw new Error(`Skip is not whole and a thumb high: ${JSON.stringify(b)}`);
        await dm.waitForFunction(() => !window.hextable.timeline.busy());
        const turn = await turnOf(dm), n = sent.length;
        await press(dm, touch, skip);
        await wait(dm, (sel) => /^Tap again to skip$/.test(document.querySelector(sel)?.textContent ?? ''), skip);
        await sleep(300);
        if ((await turnOf(dm)) !== turn || sent.slice(n).some((a) => a.type === 'endTurn')) throw new Error('the first tap ended the turn');
        await shot(dm, `turnsheet-${tag}-skip`);
        await press(dm, touch, skip);
        await wait(dm, (t) => { const E = window.hextable.state.encounter; return !E || `${E.round}/${E.turn}/${E.order[E.turn]?.id}` !== t; }, turn);
        if (!sent.slice(n).some((a) => a.type === 'endTurn' && a.skip === true && a.actor === hero)) throw new Error(`no endTurn with skip was sent: ${JSON.stringify(sent.slice(n))}`);
      });
    } finally { await dmCtx.close(); await plCtx.close(); }
  });
}

export default async function (browser, url) {
  await solo(browser, url, 'turnsheet: solo at 1280x800 with a mouse', DESK);
  await solo(browser, url, 'turnsheet: solo at 390x844 with touch', PHONE);
  await byItself(browser, url, 'turnsheet: the sheet opens by itself, at 1280x800', DESK);
  await byItself(browser, url, 'turnsheet: the sheet opens by itself, at 390x844 with touch', PHONE);
  for (const large of [false, true]) {
    await filters(browser, url, `turnsheet: the filters at 1280x800${large ? ', Large text' : ''}`, DESK, large);
    await filters(browser, url, `turnsheet: the filters at 390x844 with touch${large ? ', Large text' : ''}`, PHONE, large);
  }
  await filters(browser, url, 'turnsheet: the filters at 1280x800 with the die at the bottom left', DESK, false, 'left');
  await filters(browser, url, 'turnsheet: the filters on a phone on its side, 844x390', { viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true }, false);
  await table(browser, url, 'turnsheet: the DM and a player, the DM at 1280x800 and the player on a phone', DESK, PHONE);
  await table(browser, url, 'turnsheet: the DM and a player, the DM on a phone and the player at 1280x800', PHONE, DESK);
}
