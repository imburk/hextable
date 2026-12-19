import { mkdirSync } from 'node:fs';
import { sleep, spawnNear, spotsFor, scenario, wait, state, shown, waitShown, open, playSolo, closePanels, panelTab, paneOf, openMenu, openChar, settle, tapAt, onCanvas, chip } from './lib.mjs';

// ---------- the action groups: Attack, Heal, Move, Defend, Features and the turn bar's Bonus Action (docs/specs/table-ui.md, Decision 6, task T4a; M4 of docs/specs/one-token-menu.md) ----------
// In a fight only what can be used now is shown (R29): a greyed row is not drawn, so where this pass used to read a greyed row's reason it now checks the row is gone (and, out of a fight,
// the other pass, actionpanel, keeps the greyed rows with their reasons).
// Solo as the DM at 1280x800 and at 390x844 with touch. Exploring: Second Wind is in Heal. In a fight: the fighter's
// Attacks (a row arms, Cancel puts it down), Move (the speed left, Dash spends it, a greyed row writes its reason on screen and a tap on it only
// shows the toast), Bonus (Second Wind, then the reason there is no Bonus Action left), Features (pips); a rogue with no Bonus Action to
// offer; a cleric's Bonus spell and the spell tab; another's turn (greyed with the reason); a monster's `actions` and a flyer's Higher/Lower, selected by the DM.
// In the compact height no row may be cut through the middle.
const idle = (page) => wait(page, () => window.hextable.waiting === 0, null, 20000);
const cur = (page) => state(page, (S) => S.encounter.order[S.encounter.turn].id);
const turnOf = async (page, id) => {
  for (let k = 0; k < 30 && (await cur(page)) !== id; k++) { await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), await cur(page)); await idle(page); }
  if ((await cur(page)) !== id) throw new Error(`it never became ${id}'s turn`);
};
const select = async (page, id) => { await page.evaluate((i) => window.hextable.select(i), id); await wait(page, (i) => !document.querySelector('#card').hidden && document.querySelector('#c-name').textContent === window.hextable.state.entities[i].name, id, 20000); };
// No row of the open pane is cut through the middle by the pane's bottom edge with no way to bring it into view. M10: the open section's pane scrolls between the
// pinned bars, so a row at its fold may be cut; then the pane must be one that scrolls far enough to show that row whole.
const whole = async (page, pane) => {
  const cut = await page.$eval(pane, (el) => { const b = el.getBoundingClientRect(), scrolls = /auto|scroll/.test(getComputedStyle(el).overflowY), room = el.scrollHeight - el.clientHeight - el.scrollTop;
    return [...el.querySelectorAll('.ap-row')].filter((r) => { const q = r.getBoundingClientRect(); return q.height && q.top < b.bottom - 1 && q.bottom > b.bottom + 1 && !(scrolls && room >= q.bottom - b.bottom - 1); }).map((r) => r.dataset.row); });
  if (cut.length) throw new Error(`rows cut through the middle at the bottom of ${pane}, out of reach: ${cut}`);
};
// Every greyed row of the pane writes its reason on screen, where it can be read (not only in a title).
const reasons = (page, pane) => page.$$eval(`${pane} [aria-disabled="true"]`, (rows) => rows.map((r) => { const w = r.querySelector('.ap-why'); const q = w?.getBoundingClientRect(); return { row: r.dataset.row, why: w?.textContent.trim() ?? '', seen: !!q && q.width > 0 && q.height > 0 }; }));
const visit = async (page, tab) => { await panelTab(page, tab); await whole(page, paneOf(tab)); };
const sec = (page, id) => wait(page, (t) => document.querySelector('#ap-body .ap-bar[aria-expanded="true"]')?.dataset.sec === t, id, 20000).catch(async (err) => {
  const at = await page.evaluate(() => ({ sel: document.getElementById('c-name')?.textContent, open: document.querySelector('#ap-body .ap-bar[aria-expanded="true"]')?.dataset.sec ?? null, bars: [...document.querySelectorAll('#ap-body .ap-sec:not([hidden])')].map((x) => `${x.dataset.sec}:${x.querySelector('.ap-tip').textContent}`), empty: document.getElementById('ap-empty')?.textContent, path: document.getElementById('drawer').dataset.path }));
  throw new Error(`${err.message.split('\n')[0]} (the page: ${JSON.stringify(at)})`);
});
const gone = async (page, row) => { if (await page.$(`#ap-body .ap-sec:not([hidden]) [data-row="${row}"]`)) throw new Error(`${row} is still offered`); };
const text = (page, sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, ' ').trim());

async function tabs(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const tap = (sel) => (touch ? page.locator(sel).tap() : page.click(sel));
      let fly = null, round1 = null;

      await run.do('exploring, a hurt fighter has Second Wind in Heal, live; at full Hit Points it is greyed with the reason', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; });
        await closePanels(page); await chip(page, 'Brenna');
        await page.evaluate(() => window.hextable.act({ type: 'setHp', actor: 'fighter', hp: 3 }));
        await wait(page, () => window.hextable.state.entities.fighter.hp === 3);
        await panelTab(page, 'heal');
        await waitShown(page, '#ap-heal [data-row="feat:second-wind"]');
        if ((await page.getAttribute('#ap-heal [data-row="feat:second-wind"]', 'aria-disabled')) !== 'false') throw new Error('Second Wind is greyed with hit points missing');
        if (await shown(page, '#ap-explore [data-row="heal:second-wind"]')) throw new Error('the old shortcut is still in Explore');
        await page.evaluate(() => window.hextable.act({ type: 'setHp', actor: 'fighter', hp: 12 }));
        await wait(page, () => window.hextable.state.entities.fighter.hp === 12);
        await wait(page, () => /full Hit Points/.test(document.querySelector('#ap-heal [data-row="feat:second-wind"]')?.textContent ?? ''));
      });

      await run.do('a fight, the fighter\'s turn: Attack opens first with her longsword as a row, and no row is greyed', async () => {
        // The flying sword goes on a hex the engine takes it on, near (2, -2) and inside the arena: the map is random per game, and a tree or water there refuses the spawn
        // ("A creature can't stand there."), which left no sword and this step waiting for it (#418). The sword must exist, or the step fails with the game's words.
        fly = await spawnNear(page, 'animated-flying-sword', { near: { q: 2, r: -2 }, min: 0, radius: 4, within: { center: { q: 0, r: 0 }, radius: 8 } });
        await page.evaluate(() => window.hextable.act({ type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }));
        await wait(page, () => !!window.hextable.state.encounter, null, 20000); await idle(page);
        await turnOf(page, 'fighter'); await select(page, 'fighter');
        await openChar(page); await sec(page, 'attacks');
        await waitShown(page, '#ap-attacks', true, 15000);
        const t = await text(page, '#ap-attacks [data-row="atk:longsword"]');
        if (!/Longsword/.test(t) || !/to hit/.test(t) || !/reach 5 ft/.test(t) || !/Action/.test(t)) throw new Error(`the attack row says too little: ${t}`);
        if (await shown(page, '#ap-spells')) throw new Error('the Spells tab is showing in front of the Attacks');
        await whole(page, '#ap-attacks');
        const grey = await page.$$eval('#ap-body .ap-sec:not([hidden]) [aria-disabled="true"]', (b) => b.map((x) => x.dataset.row));
        if (grey.length) throw new Error(`in a fight the page shows rows that cannot be used: ${grey}`);
      });

      await run.do('tapping an attack row arms it and the menu folds for the map (both sizes), the hint says so, the row is armed when the menu is opened again, Cancel puts it down', async () => {
        await tap('#ap-attacks [data-row="atk:longsword"]');
        await wait(page, () => window.hextable.mode.kind === 'attack' && window.hextable.mode.id === 'longsword');
        await waitShown(page, '#drawer', false);
        await waitShown(page, '#hint');
        if (!/Longsword: /.test(await text(page, '#hint-text'))) throw new Error('no hint');
        await openChar(page);
        if (!(await page.$eval('#ap-attacks [data-row="atk:longsword"]', (b) => b.classList.contains('armed')))) throw new Error('the row does not show as armed');
        await closePanels(page);
        await page.click('#hint-cancel');
        await wait(page, () => window.hextable.mode.kind === 'move');
        if (await shown(page, '#drawer')) throw new Error('the menu reopened by itself');
        await openChar(page);
        if (await page.$eval('#ap-attacks [data-row="atk:longsword"]', (b) => b.classList.contains('armed'))) throw new Error('the row still shows as armed');
      });

      // #717 (docs/specs/one-token-menu.md, "#717 build notes"): a fight action in two taps. On my turn the turn line carries up to three quick actions, the panel's own rows.
      await run.do('quick actions: on her turn the turn line offers the longsword first; one tap arms it with the menu left closed, a second puts it down; Setup turns them off', async () => {
        await closePanels(page);
        await waitShown(page, '#turn-quick');
        const look = () => page.evaluate(() => { const tk = document.getElementById('btn-menu').getBoundingClientRect(), tl = document.getElementById('turnline').getBoundingClientRect();
          return { rows: [...document.querySelectorAll('#turn-quick .tq')].map((b) => { const r = b.getBoundingClientRect(); return { id: b.dataset.quick, name: b.getAttribute('aria-label'), on: b.getAttribute('aria-pressed'), h: r.height, l: r.left, r: r.right }; }), vw: innerWidth, overToken: tl.bottom > tk.top + 1, end: !document.getElementById('btn-end').hidden }; });
        const q = await look(); q.rows = q.rows.filter((r) => r.id !== 'quick-more');      // #1807: the "+N more" button is not one of the three
        // #1815: the order is hers for the fight; only a foe out of melee reach (read when the turn started) puts her thrown javelin ahead of the longsword
        const afar = await page.evaluate(async () => { const A = await import('./actionpanel.js'), S = window.hextable.state; return A.noFoeInReach(S, S.entities.fighter); });
        const sword = q.rows.find((r) => r.id === 'atk:longsword');
        if (q.rows.length < 1 || q.rows.length > 3 || !sword || !/^Longsword, /.test(sword.name) || q.rows[0].id !== (afar ? 'atk:javelin-thrown' : 'atk:longsword') || (afar && !/^Javelin \(thrown\), /.test(q.rows[0].name))) throw new Error(`the quick actions: ${JSON.stringify(q.rows)}`);
        if (q.rows.some((r) => r.h < 44 || r.l < 0 || r.r > q.vw) || q.overToken || !q.end) throw new Error(`they do not fit, cover the token, or End turn is gone: ${JSON.stringify(q)}`);
        await tap('#turn-quick [data-quick="atk:longsword"]');
        await wait(page, () => window.hextable.mode.kind === 'attack' && window.hextable.mode.id === 'longsword');
        if (await shown(page, '#drawer')) throw new Error('the menu opened');
        if (!/Longsword: /.test(await text(page, '#hint-text'))) throw new Error('no hint for the armed attack');
        const armed = await look(); armed.rows = armed.rows.filter((r) => r.id !== 'quick-more');
        if (armed.rows.find((r) => r.id === 'atk:longsword').on !== 'true' || armed.rows.map((r) => r.id).join() !== q.rows.map((r) => r.id).join()) throw new Error(`armed, the row moved or is not marked: ${JSON.stringify(armed.rows)}`);
        await tap('#turn-quick [data-quick="atk:longsword"]');
        await wait(page, () => window.hextable.mode.kind === 'move');
        await openMenu(page, 'settings/menu'); await page.locator('#set-quick').scrollIntoViewIfNeeded(); await page.uncheck('#set-quick'); await closePanels(page);
        if (await shown(page, '#turn-quick')) throw new Error('turned off in Setup, the quick actions still show');
        if (!(await shown(page, '#btn-end'))) throw new Error('End turn went with them');
        await openMenu(page, 'settings/menu'); await page.locator('#set-quick').scrollIntoViewIfNeeded(); await page.check('#set-quick'); await closePanels(page);
        await waitShown(page, '#turn-quick');
      });

      await run.do('Move and Defend: the speed left is on the turn bar, Dash spends the action, and then what needs the action is not shown at all', async () => {
        await visit(page, 'move');
        for (const id of ['dash', 'disengage']) if (!(await page.$(`#ap-move [data-row="${id}"]`))) throw new Error(`no ${id} row in Move`);
        if (!/Speed left 30 ft/.test(await text(page, '#ap-move .ap-speed'))) throw new Error(`no speed meter: ${await text(page, '#ap-move')}`);
        await visit(page, 'defend');
        for (const id of ['dodge', 'search']) if (!(await page.$(`#ap-defend [data-row="${id}"]`))) throw new Error(`no ${id} row in Defend and hide`);
        await panelTab(page, 'move');
        await tap('#ap-move [data-row="dash"]');
        await wait(page, () => window.hextable.state.encounter.budget.dashes === 1 && window.hextable.state.encounter.budget.action === 0); await idle(page);
        await wait(page, () => /Move 60 ft/.test(document.querySelector('#c-res')?.textContent ?? ''));
        for (const g of ['attacks', 'defend']) if (await page.$(`#ap-body .ap-sec:not([hidden]) #ap-bar-${g}`)) throw new Error(`${g} is shown with the action spent`);
        // Move may stay for a leap (#813, #821): it needs movement, not the action; nothing else is left in it.
        const left = await page.$$eval('#ap-body .ap-sec:not([hidden]) [data-row]', (l) => l.map((x) => x.dataset.row).filter((id) => ['dash', 'disengage', 'leap', 'leap-jump', 'fly', 'fly-up', 'fly-down', 'fly-to'].includes(id)));
        if (left.some((id) => id !== 'leap' && id !== 'leap-jump')) throw new Error(`move rows with the action spent: ${left.join(', ')}`);
        for (const row of ['dodge', 'dash', 'disengage', 'hide', 'search']) await gone(page, row);
        // a tap on a greyed row cannot happen, but the engine still refuses the action if it is sent
        const n = await state(page, (S) => S.timeline.length);
        await page.evaluate(() => window.hextable.act({ type: 'dodge', actor: 'fighter' }));
        await waitShown(page, '#toast');
        if (!/already used an action/.test(await text(page, '#toast'))) throw new Error('the engine did not refuse Dodge with its reason');
        await sleep(300);
        if ((await state(page, (S) => S.timeline.length)) !== n) throw new Error('a refused action sent something');
      });

      await run.do('Bonus Action (the turn bar): Second Wind is there with its pips, tapping it heals; then no Bonus Action is left and the screen says why', async () => {
        await page.evaluate(() => window.hextable.act({ type: 'setHp', actor: 'fighter', hp: 4 }));
        await wait(page, () => window.hextable.state.entities.fighter.hp === 4);
        await openChar(page);
        if (await shown(page, '#ap-bar-features')) throw new Error('Second Wind is in Features as well as Heal');
        await visit(page, 'heal');
        const t = await text(page, '#ap-heal [data-row="feat:second-wind"]');
        if (!/2 \/ 2/.test(t) || !/Back on a Long Rest \(1 back on a Short Rest\)/.test(t) || !/Bonus/.test(t)) throw new Error(`pips or recharge text missing: ${t}`);
        await visit(page, 'bonus');
        await waitShown(page, '#ap-cost [data-row="feat:second-wind"]');
        if ((await page.getAttribute('#ap-cost [data-row="feat:second-wind"]', 'aria-disabled')) !== 'false') throw new Error('Second Wind is greyed with hit points missing and a Bonus Action to spend');
        if (!/Costs your Bonus Action/.test(await text(page, '#ap-bar-cost'))) throw new Error('the screen does not say what it holds');
        const left = await state(page, (S) => S.entities.fighter.uses['second-wind']);
        await tap('#ap-cost [data-row="feat:second-wind"]');
        await wait(page, (n) => window.hextable.state.entities.fighter.uses['second-wind'] === n - 1 && window.hextable.state.entities.fighter.hp > 4, left); await idle(page);
        await wait(page, () => /No Bonus Action/.test(document.querySelector('#ap-cost')?.textContent ?? ''));
        if (await page.$('#ap-cost [data-row]')) throw new Error('rows that cannot be used are shown on the Bonus Action screen');
        await gone(page, 'feat:second-wind');
        await wait(page, () => document.querySelector('#c-res [data-cost="bonus"]')?.classList.contains('spent'));
        await whole(page, '#ap-cost');
      });

      await run.do('a rogue with nothing that costs a Bonus Action: the Bonus Action screen says so', async () => {
        await turnOf(page, 'rogue'); await select(page, 'rogue');
        await visit(page, 'bonus');
        if (!/Nothing you can do now costs your Bonus Action/.test(await text(page, '#ap-cost'))) throw new Error(`the screen says: ${await text(page, '#ap-cost')}`);
        await visit(page, 'move'); await visit(page, 'attacks');
      });

      await run.do('a cleric: Healing Word is on the Bonus Action screen and in Heal, Cast holds her spells, arming a spell works from any', async () => {
        await turnOf(page, 'cleric'); await select(page, 'cleric');
        await visit(page, 'bonus');
        await waitShown(page, '#ap-cost [data-row="spell:healing-word"]');
        await tap('#ap-cost [data-row="spell:healing-word"]');
        await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'healing-word');
        await waitShown(page, '#hint'); await page.click('#hint-cancel');
        await wait(page, () => window.hextable.mode.kind === 'move');
        await visit(page, 'heal'); await waitShown(page, '#ap-heal [data-row="spell:healing-word"]');
        await panelTab(page, 'spells');
        if (!/Sacred Flame/.test(await text(page, '#ap-spells'))) throw new Error('the spell tab does not list her spells');
        if (!/^Cast/.test(await text(page, '#ap-bar-spells'))) throw new Error('the spells group is not labelled Cast');
        if (await page.$('#ap-tabs, #ap-all, #actions, #dock')) throw new Error('the old tabs or the dock are still in the page');
      });

      await run.do('Cast: the slot strip stays whatever the sort, the sort is remembered, the filters combine (in a fight only the spells that can be cast now are in the list)', async () => {
        await visit(page, 'spells');
        const rows = () => page.$$eval('#ap-spells [data-row]', (b) => b.map((x) => x.dataset.row.replace(/^spell:/, '')));
        const all = await rows();          // what can be cast now: the rest is not drawn
        if (all.length < 2 || !all.includes('healing-word')) throw new Error(`the cleric's castable spells: ${all}`);
        const CANTRIP = ['sacred-flame'], HEALING = ['cure-wounds', 'healing-word'], BONUS = ['healing-word'];
        const want = (f) => all.filter(f);
        const strip = async (why) => {
          const r = await page.$eval('#ap-spells .ap-slots', (el) => { const q = el.getBoundingClientRect(), p = el.closest("#ap-spells").getBoundingClientRect(); return { txt: el.textContent.replace(/\s+/g, ' ').trim(), inside: q.height > 0 && q.top >= p.top - 1 && q.bottom <= p.bottom + 1 }; });
          if (!/Level 1/.test(r.txt) || !/2 of 2/.test(r.txt) || !r.inside) throw new Error(`the slot strip (${why}): ${JSON.stringify(r)}`);
        };
        // The sort lives in the "Sort and filter" sheet (#ap-sortfilter opens it); open it when it is shut.
        const openSheet = async () => { if (!(await page.$('#ap-spells .ap-sheet'))) { await tap('#ap-spells #ap-sortfilter'); await waitShown(page, '#ap-spells .ap-sheet'); } };
        await strip('level sort');
        await openSheet();
        for (const sort of ['name', 'school', 'time', 'level']) { await page.selectOption('#ap-spells [data-sort]', sort); await wait(page, (v) => document.querySelector('#ap-spells [data-sort]')?.value === v, sort); await strip(`${sort} sort`); }
        await page.selectOption('#ap-spells [data-sort]', 'name');
        await wait(page, () => localStorage.getItem('hextable.spellSort') === '"name"');
        if ((await rows()).join() !== [...all].sort().join()) throw new Error(`by name: ${await rows()}`);
        await tap('#ap-spells .ap-sf-end [data-filters]'); await wait(page, () => !document.querySelector('#ap-spells .ap-sheet'));      // Done: on a phone the open sheet would cover the tab bar
        await visit(page, 'move'); await visit(page, 'spells'); await openSheet();
        if ((await page.$eval('#ap-spells [data-sort]', (x) => x.value)) !== 'name') throw new Error('the sort was not kept');
        await page.selectOption('#ap-spells [data-sort]', 'level');
        await waitShown(page, '#ap-spells .ap-filters');
        const nC = want((r) => CANTRIP.includes(r)).length;
        await tap('#ap-spells [data-f="level:cantrip"]'); await wait(page, (n) => document.querySelectorAll('#ap-spells [data-row]').length === n, nC);
        if ((await rows()).join() !== want((r) => CANTRIP.includes(r)).join()) throw new Error(`Cantrips: ${await rows()}`);
        await tap('#ap-spells [data-f="level:cantrip"]'); await tap('#ap-spells [data-f="level:prepared"]');
        await wait(page, (n) => document.querySelectorAll('#ap-spells [data-row]').length === n, want((r) => !CANTRIP.includes(r)).length);
        await tap('#ap-spells [data-f="kind:healing"]');
        await wait(page, (n) => document.querySelectorAll('#ap-spells [data-row]').length === n, want((r) => HEALING.includes(r)).length);
        if ((await rows()).sort().join() !== want((r) => HEALING.includes(r)).sort().join()) throw new Error(`Prepared and Healing: ${await rows()}`);
        await tap('#ap-spells [data-f="cast:Bonus"]'); await wait(page, (n) => document.querySelectorAll('#ap-spells [data-row]').length === n, want((r) => BONUS.includes(r)).length);
        if ((await rows()).join() !== want((r) => BONUS.includes(r)).join()) throw new Error(`Prepared, Healing and Bonus: ${await rows()}`);
        await tap('#ap-spells [data-f="can"]');
        await wait(page, () => /^Sort and filter \(4\)$/.test(document.querySelector('#ap-spells #ap-sortfilter').textContent.trim()));
        await tap('#ap-spells [data-clear]'); await wait(page, (n) => document.querySelectorAll('#ap-spells [data-row]').length === n, all.length);
        await tap('#ap-spells .ap-sf-end [data-filters]'); await wait(page, () => !document.querySelector('#ap-spells .ap-sheet'));
        await whole(page, '#ap-spells');
      });

      await run.do('a spell armed from Cast folds the menu on both sizes, and Cancel puts it down and gives the menu back at Cast (#1846)', async () => {
        await visit(page, 'spells');
        await tap('#ap-spells [data-row="spell:sacred-flame"]');
        await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'sacred-flame');
        await waitShown(page, '#drawer', false);
        await waitShown(page, '#hint'); await page.click('#hint-cancel');
        await wait(page, () => window.hextable.mode.kind === 'move');
        await waitShown(page, '#drawer'); await waitShown(page, '#ap-spells [data-row="spell:sacred-flame"]');       // #1846: arming folded it, so the next spell is one tap away (it was left closed before)
        await page.screenshot({ path: `/tmp/t4b/spells-${touch ? 'phone' : 'desktop'}.png` });
      });

      // #1807: the quick bar says when more exist ("+N more" opens the Cast list), and once the action is spent it leads with what is still usable (a bonus action), not with spells it cannot cast.
      await run.do('quick bar: a caster with more than three rows gets "+N more" that opens Cast; with the action spent it leads with a bonus spell', async () => {
        await closePanels(page); await waitShown(page, '#turn-quick');
        const bar = () => page.$$eval('#turn-quick .tq', (l) => l.map((b) => ({ id: b.dataset.quick, name: b.getAttribute('aria-label'), h: b.getBoundingClientRect().height, r: b.getBoundingClientRect().right })).concat([{ vw: innerWidth }]));
        const b0 = await bar(), vw = b0.pop().vw, more = b0.find((r) => r.id === 'quick-more');
        round1 = b0.filter((r) => r.id !== 'quick-more').map((r) => r.id);      // #1815
        if (!more || !/^\+\d+ more/.test(more.name) || b0.length !== 4) throw new Error(`no "+N more" after three rows: ${JSON.stringify(b0)}`);
        if (b0.some((r) => r.h < 44 || r.r > vw)) throw new Error(`the bar does not fit: ${JSON.stringify(b0)}`);
        await tap('#turn-quick [data-quick="quick-more"]');
        await waitShown(page, '#ap-spells'); await sec(page, 'spells');
        await closePanels(page);
        await page.evaluate(() => window.hextable.act({ type: 'dodge', actor: 'cleric' }));
        await wait(page, () => window.hextable.state.encounter.budget.action === 0); await idle(page);
        await wait(page, () => document.querySelector('#turn-quick .tq')?.dataset.quick?.startsWith('spell:'));
        const b1 = await bar(); b1.pop();
        if (!/^spell:(healing-word|shield-of-faith)$/.test(b1[0].id) || b1.some((r) => /sacred-flame|cure-wounds|atk:/.test(r.id))) throw new Error(`with the action spent the bar is: ${JSON.stringify(b1)}`);
        await page.screenshot({ path: `/tmp/t4b/quick-spent-${touch ? 'phone' : 'desktop'}.png` });
      });

      // #1815: the bar keeps the creature's own order for the whole fight: in the next round, with the Action back, the same three buttons stand in the same places (what was used last does not jump to the front).
      await run.do('quick bar: in round 2 the cleric\'s buttons are the same, in the same order, as in round 1', async () => {
        await page.evaluate(() => window.hextable.act({ type: 'endTurn', actor: 'cleric' })); await idle(page);
        await turnOf(page, 'cleric');
        await wait(page, () => window.hextable.state.encounter.round >= 2 && window.hextable.state.encounter.budget.action > 0);
        await select(page, 'cleric'); await closePanels(page); await waitShown(page, '#turn-quick'); await idle(page);
        const ids = await page.$$eval('#turn-quick .tq', (l) => l.map((b) => b.dataset.quick).filter((i) => i !== 'quick-more'));
        if (!round1 || ids.join() !== round1.join()) throw new Error(`round 1 was ${round1}, round 2 is ${ids}`);
      });

      await run.do('on another\'s turn nothing that needs your turn is shown: no Features, Attack or Move, and Reactions comes first', async () => {
        await select(page, 'fighter');
        await openChar(page);
        await wait(page, () => !document.querySelector('#ap-body .ap-sec:not([hidden]) #ap-bar-attacks') && !document.querySelector('#ap-body .ap-sec:not([hidden]) #ap-bar-features'));
        for (const g of ['attacks', 'move', 'defend', 'features', 'heal', 'spells']) if (await shown(page, `#ap-bar-${g}`)) throw new Error(`${g} is shown on another's turn`);
        const first = await page.$$eval('#ap-body .ap-sec:not([hidden])', (l) => l.sort((a, b) => a.style.order - b.style.order).map((x) => x.dataset.sec));
        if (first.length && first[0] !== 'reactions' && first[0] !== 'items') throw new Error(`the groups on another's turn: ${first}`);
        if (!first.length && !/\S/.test(await page.$eval('#ap-empty', (e) => e.textContent))) throw new Error('an empty page does not say why');
      });

      await run.do('the DM selects a monster on its turn: its actions are under Attacks, and a tap arms or sends', async () => {
        const foe = await state(page, (S) => S.encounter.order.map((o) => o.id).find((i) => S.entities[i].side === 'foe' && S.entities[i].actions?.length && S.entities[i].tpl !== 'animated-flying-sword'));
        await turnOf(page, foe); await select(page, foe);
        await openChar(page); await sec(page, 'attacks');
        await waitShown(page, '#ap-attacks');
        const names = await state(page, (S, i) => S.entities[i].actions.map((a) => a.id), foe);
        const have = await page.$$eval('#ap-attacks [data-row]', (b) => b.map((x) => x.dataset.row));
        // the actions that can be used now, in the monster's own order (one that is spent or recharging is not drawn)
        if (!have.length || have.some((x) => !names.includes(x.replace(/^act:/, ''))) || have.map((x) => names.indexOf(x.replace(/^act:/, ''))).some((v, k, a) => k && v < a[k - 1])) throw new Error(`the actions ${names} are not the rows ${have}`);
        await whole(page, '#ap-attacks');
        const first = have.find((x) => !/multiattack/i.test(x));
        await tap(`#ap-attacks [data-row="${first}"]`);
        await wait(page, () => ['action'].includes(window.hextable.mode.kind) || window.hextable.mode.kind === 'move');
        if ((await state(page, () => window.hextable.mode.kind)) === 'action') { await waitShown(page, '#hint'); await page.click('#hint-cancel'); await wait(page, () => window.hextable.mode.kind === 'move'); }
        await closePanels(page);
      });

      await run.do('a flyer: Higher and Lower in Move change the height the next move ends at (Lower is not drawn while it is on the ground)', async () => {
        await turnOf(page, fly); await select(page, fly);
        await visit(page, 'move');
        await waitShown(page, '#ap-move [data-row="fly-up"]');
        if (await page.$('#ap-move [data-row="fly-down"]')) throw new Error('Lower is offered on the ground');
        const before = await text(page, '#ap-move [data-row="fly-up"]');
        await tap('#ap-move [data-row="fly-up"]');
        await wait(page, (b) => document.querySelector('#ap-move [data-row="fly-up"]')?.textContent.replace(/\s+/g, ' ').trim() !== b, before);
        if (!/Fly at 10 ft/.test(await text(page, '#ap-move [data-row="fly-up"]')) || !/Lower/.test(await text(page, '#ap-move [data-row="fly-down"]'))) throw new Error(`fly rows: ${await text(page, '#ap-move')}`);
        await tap('#ap-move [data-row="fly-down"]');
        await wait(page, () => !document.querySelector('#ap-move [data-row="fly-down"]'));
      });

      // The Shield button (#453). Brenna is made again from a sheet (a Shield and a Greatsword), so the engine has the action to offer.
      await run.do('Shield: a Greatsword beside a Shield is refused; the Shield button puts it away (the action), next turn the Greatsword swings and the AC shown is lower; Take up Shield brings it back', async () => {
        const dir = process.env.SMOKE_SHOTS ? `${process.env.SMOKE_SHOTS}/` : null, size = touch ? 'phone' : 'desktop';
        const shot = (n) => (dir ? page.screenshot({ path: `${dir}shield-${n}-${size}.png` }) : null);
        const A = { str: 16, dex: 14, con: 14, int: 10, wis: 8, cha: 8 };
        await page.evaluate((a) => window.hextable.act({ type: 'setSheet', actor: 'fighter', sheet: { name: 'Brenna', class: 'fighter', level: 5, subclass: 'champion', abilities: a, skills: ['athletics', 'perception'],
          choices: { 'fighting-style': 'defense' }, armour: 'chain-mail', shield: true, weapons: ['greatsword'] } }), A);
        await wait(page, () => window.hextable.state.entities.fighter.sheet?.weapons?.[0] === 'greatsword'); await idle(page);
        const foe = await spawnNear(page, 'goblin-warrior', { near: 'fighter', min: 1, radius: 1 });      // a free hex beside Brenna (spotsFor measures with the grid's own distance)
        await page.evaluate((f) => window.hextable.act({ type: 'setHp', actor: f, hp: 500 }), foe); await idle(page);
        await turnOf(page, 'fighter'); await select(page, 'fighter');
        if ((await page.evaluate(async (f) => { const { gridOf } = await import('./shared/grid.js'), S = window.hextable.state; return gridOf(S.map).dist(S.entities[f].pos, S.entities.fighter.pos); }, foe)) !== 1) throw new Error('the goblin is not beside Brenna');
        const ac0 = await state(page, (S) => S.entities.fighter.ac);
        const swing = () => page.evaluate((f) => window.hextable.act({ type: 'attack', actor: 'fighter', target: f, attack: 'greatsword' }), foe);
        await swing(); await waitShown(page, '#toast');
        if (!/Two-Handed/.test(await text(page, '#toast'))) throw new Error(`the Greatsword with a Shield in hand was not refused with the engine's words: ${await text(page, '#toast')}`);
        await panelTab(page, 'defend');
        const row = '#ap-defend [data-row="shield"]';
        await waitShown(page, row);
        if (!/Put Shield away/.test(await text(page, row)) || !/Action/.test(await text(page, row))) throw new Error(`the Shield row says: ${await text(page, row)}`);
        const small = await page.$eval(row, (b) => b.getBoundingClientRect().height);
        if (small < 44) throw new Error(`the Shield row is ${small} px tall`);
        await shot('in-hand');
        await tap(row).catch((e) => { throw new Error(e.message.split('\n').slice(0, 12).join(' / ')); });
        await wait(page, () => window.hextable.state.entities.fighter.sheet.shieldStowed === true && window.hextable.state.encounter.budget.action === 0); await idle(page);
        const ac1 = await state(page, (S) => S.entities.fighter.ac);
        if (ac1 !== ac0 - 2) throw new Error(`AC ${ac0} before, ${ac1} with the Shield away`);
        await wait(page, (n) => document.querySelector('#c-ac')?.textContent === `AC ${n}`, ac1);
        if ((await page.evaluate(() => window.hextable.describe({ type: 'shield', id: 'fighter', on: false }))) !== 'Brenna puts away their Shield.') throw new Error('the log has no plain line for putting the Shield away');
        await wait(page, () => !document.querySelector('#ap-defend [data-row="shield"]'));          // the action is spent: the row is not drawn
        await shot('away');
        await page.evaluate(() => window.hextable.act({ type: 'endTurn', actor: 'fighter' })); await idle(page);
        await turnOf(page, 'fighter'); await select(page, 'fighter');
        const n0 = await state(page, (S) => S.timeline.length);
        await swing();
        await wait(page, (n) => window.hextable.state.encounter.budget.action === 0 && window.hextable.state.timeline.length > n, n0, 8000);
        await page.evaluate(() => window.hextable.act({ type: 'endTurn', actor: 'fighter' })); await idle(page);
        await turnOf(page, 'fighter'); await select(page, 'fighter');
        await waitShown(page, '#toast', false, 10000);
        await panelTab(page, 'defend'); await page.locator(row).scrollIntoViewIfNeeded({ timeout: 4000 }).catch(async (e) => { throw new Error(`no row: ${e.message.split('\\n').slice(0, 6).join(' / ')}; tabs ${JSON.stringify(await page.evaluate(() => [document.querySelector('#ap-move')?.hidden, document.querySelector('#ap-move')?.textContent.slice(0, 200)]))}`); }); await tap(row).catch((e) => { throw new Error(e.message.split('\n').slice(0, 12).join(' / ')); });
        await wait(page, () => window.hextable.state.entities.fighter.sheet.shieldStowed === undefined); await idle(page);
        if ((await state(page, (S) => S.entities.fighter.ac)) !== ac0) throw new Error('the Shield is up and the AC is not back');
        if ((await page.evaluate(() => window.hextable.describe({ type: 'shield', id: 'fighter', on: true }))) !== 'Brenna takes up their Shield.') throw new Error('the log has no plain line for taking the Shield up');
      });
    } finally { await ctx.close(); }
  });
}

// ---------- the martial classes' choices in the panel (docs/specs/table-ui.md, "The martial classes in the action panel", #294) ----------
// A level 14 barbarian, a level 14 rogue, a level 15 monk and a level 13 fighter in a fight, solo as the DM. Brutal Strike (greyed until Reckless Attack, then
// chosen on a card, the attack armed with it and sent), Intimidating Presence's list of creatures, Cunning Strike's dice and its limit, the Focus Point rows,
// Self-Restoration's choice when the turn ends with two conditions, the standing instructions that are not Reactions, and the log's words for a reroll and a
// floored d20. Screenshots are left in /tmp/martial-screens. It runs at 1280x800 here and at 390x844 with touch from classes.mjs, so each file stays inside the time of its pass.
export async function martial(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, size = touch ? 'phone' : 'desktop';
    mkdirSync('/tmp/martial-screens', { recursive: true });
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const tap = (sel) => (touch ? page.locator(sel).tap() : page.click(sel));
      const shot = (n) => page.screenshot({ path: `/tmp/martial-screens/${size}-${n}.png` });
      const ids = {};
      const ev = (fn, a) => page.evaluate(fn, a);
      const sinceTl = () => state(page, (S) => S.timeline.length);
      const newest = (n) => state(page, (S, k) => S.timeline.slice(k), n);
      const card = async (why) => {                                        // the card is open, whole on screen, and its buttons are large enough to touch
        await waitShown(page, '#cp .cp-card');
        const box = await page.$eval('#cp .cp-card', (x) => { const r = x.getBoundingClientRect(); return [r.left, r.right, r.top, r.bottom, innerWidth, innerHeight]; });
        if (box[0] < 0 || box[1] > box[4] || box[2] < 0 || box[3] > box[5]) throw new Error(`the card does not fit (${why}): ${JSON.stringify(box)}`);
        const small = await page.$$eval('#cp button', (b) => b.filter((x) => x.getBoundingClientRect().height < 40).map((x) => x.textContent));
        if (small.length) throw new Error(`a button is too small to touch (${why}): ${small}`);
      };
      // Tap a creature. The renderer picks the first pawn the ray through the tap meets, so a party member standing between the camera and the target
      // takes the tap (the app then sets the mode back to Move and the attack never goes). The tap is let through to the app only when the renderer
      // says it is this creature; a tap that lands on another pawn is dropped and the view is turned until the target is in the clear. The check that
      // the attack was sent stays with the step.
      const tapCreature = async (target) => {
        await ev((t) => { const R = window.hextable.R; window.__tap = R.onTap; window.__hits = []; R.onTap = (h) => { window.__hits.push(h.id ?? null); if (h.id === t) window.__tap(h); }; }, target);
        try {
          const turns = [0, Math.PI / 3, -Math.PI / 3, Math.PI / 2, -Math.PI / 2, (2 * Math.PI) / 3, (-2 * Math.PI) / 3, Math.PI];
          for (let k = 0; k < turns.length; k++) {
            if (k > 0) await ev(([t, turn]) => { const R = window.hextable.R; R.focus(t, true); R.face((window.__yaw0 ??= R.cameraAngles().yaw) + turn, true); }, [target, turns[k]]);
            await settle(page, target);
            const pt = await ev((i) => window.hextable.R.screenOf(window.hextable.state.entities[i].pos), target);
            if (!pt || pt.x < 5 || pt.y < 5 || !(await onCanvas(page, pt.x, pt.y))) continue;      // off screen or under a panel: another view
            await ev(() => { window.__hits = []; });
            await tapAt(page, touch, pt.x, pt.y);
            await wait(page, () => window.__hits.length > 0, null, 3000).catch(() => {});
            if ((await ev(() => window.__hits)).includes(target)) return;
          }
          throw new Error(`no view of the map puts ${target} where a tap reaches it (taps landed on ${JSON.stringify(await ev(() => window.__hits))})`);
        } finally { await ev(() => { window.hextable.R.onTap = window.__tap; delete window.__yaw0; }); }
      };
      // A goblin next to `who`, in the fight, on the free hex around it that shows furthest from it on the screen (one behind its pawn cannot be tapped); returns its id.
      const goblins = [];                                   // the goblins foeBeside made, so a full ring can be cleared of them
      const foeBeside = async (who) => {
        await settle(page, who);
        // The hexes round `who` that take a goblin, asked of the engine: the party stands side by side on a random map, so a fixed ring can have no free hex.
        // If none, the goblins made earlier are cleared and it asks again.
        let { spots, error } = await spotsFor(page, 'goblin-warrior', { near: who, min: 1, radius: 1 });
        if (!spots.length && goblins.length) {
          for (const g of goblins.splice(0)) if (await state(page, (S, i) => !!S.entities[i], g)) await ev((i) => window.hextable.act({ type: 'remove', actor: i }), g);
          await idle(page);
          ({ spots, error } = await spotsFor(page, 'goblin-warrior', { near: who, min: 1, radius: 1 }));
        }
        // Still none (a tree, water and the party round it): the character is placed on a free hex of the map that has a free neighbour, asked of the engine.
        if (!spots.length) {
          const { spots: far } = await spotsFor(page, 'goblin-warrior', { near: who, min: 2, radius: 8 });
          for (const h of far) {
            await ev(([i, to]) => window.hextable.act({ type: 'place', actor: i, to }), [who, h]);
            await idle(page);
            ({ spots, error } = await spotsFor(page, 'goblin-warrior', { near: who, min: 1, radius: 1 }));
            if (spots.length) break;
          }
        }
        if (!spots.length) throw new Error(`no free hex beside the character: ${error}`);
        // The one that shows furthest from it on the screen (one behind its pawn cannot be tapped) goes first.
        const around = await ev(([i, at]) => {
          const h = window.hextable, e = h.state.entities[i], me = h.R.screenOf(e.pos);
          return at.map((a) => { const p = h.R.screenOf({ ...a, z: e.pos.z }); return { a, d: p ? Math.hypot(p.x - me.x, p.y - me.y) - (p.y > innerHeight * 0.55 ? 1000 : 0) - (p.y < 120 ? 1000 : 0) : -9999 }; }).sort((x, y) => y.d - x.d).map((x) => x.a);
        }, [who, spots]);
        const before = await state(page, (S) => Object.keys(S.entities));
        await ev((a) => window.hextable.act({ type: 'spawn', monster: 'goblin-warrior', at: a }), around[0]);
        await idle(page);
        const made = await state(page, (S, b) => Object.keys(S.entities).filter((k) => !b.includes(k)), before);
        if (!made.length) throw new Error(`the goblin was not made at ${JSON.stringify(around[0])}: toast "${await page.evaluate(() => document.getElementById('toast')?.textContent ?? '')}"`);
        goblins.push(made[0]);
        await ev((i) => window.hextable.act({ type: 'setHp', actor: i, hp: window.hextable.state.entities[i].maxHp }), made[0]);
        return made[0];
      };
      const isIn = async (fighter) => state(page, (S, i) => !!S.encounter && S.encounter.order.some((o) => o.id === i), fighter);

      await run.do('four martial characters join the party and a fight starts', async () => {
        await open(page, url); await playSolo(page);
        await ev(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          document.getElementById('dm-auto').checked = false;
          const A = { str: 18, dex: 16, con: 14, int: 10, wis: 14, cha: 10 };
          const sheets = [
            { name: 'Ur', class: 'barbarian', level: 14, subclass: 'berserker', abilities: A, skills: ['athletics', 'survival', 'perception'], weapons: ['greataxe', 'shortbow'], choices: {}, spells: [] },
            { name: 'Sly', class: 'rogue', level: 14, subclass: 'thief', abilities: A, skills: ['stealth', 'perception', 'acrobatics', 'deception'], expertise: ['stealth', 'perception', 'acrobatics', 'deception'], weapons: ['rapier', 'shortbow'], gear: ["Poisoner's Kit"], choices: {}, spells: [] },
            { name: 'Lo', class: 'monk', level: 15, subclass: 'open-hand', abilities: { ...A, str: 10 }, skills: ['acrobatics', 'insight'], weapons: ['quarterstaff'], choices: {}, spells: [] },
            { name: 'Fi', class: 'fighter', level: 13, subclass: 'champion', abilities: A, skills: ['athletics', 'perception'], weapons: ['longsword'], choices: {}, spells: [] },
          ];
          const spots = [{ q: -3, r: 4 }, { q: -2, r: 4 }, { q: -1, r: 4 }, { q: 0, r: 4 }, { q: -4, r: 5 }, { q: -3, r: 5 }, { q: -2, r: 5 }, { q: -1, r: 5 }, { q: 0, r: 5 }, { q: 1, r: 4 }, { q: -4, r: 4 }];
          const nap = (ms) => new Promise((r) => setTimeout(r, ms));
          for (const s of sheets) {
            const r = D.derive(s); if (!r.record) throw new Error(JSON.stringify(D.validate(s)));
            for (const at of spots) {
              if (Object.values(h.state.entities).some((e) => e.pos && e.pos.q === at.q && e.pos.r === at.r)) continue;
              h.act({ type: 'addCharacter', record: r.record, at: { ...at, z: 0 } }); await nap(300);
              if (Object.values(h.state.entities).some((e) => e.name === s.name)) break;
            }
          }
        });
        for (const n of ['Ur', 'Sly', 'Lo', 'Fi']) {
          await wait(page, (nm) => Object.values(window.hextable.state.entities).some((e) => e.name === nm), n);
          ids[n] = await state(page, (S, nm) => Object.values(S.entities).find((e) => e.name === nm).id, n);
        }
        await ev(() => window.hextable.act({ type: 'startEncounter', center: { q: -2, r: 4 }, radius: 8 }));
        await wait(page, () => !!window.hextable.state.encounter, null, 20000); await idle(page);
        for (const n of Object.keys(ids)) if (!(await isIn(ids[n]))) throw new Error(`${n} is not in the fight`);
      });

      await run.do('Brutal Strike: its row is not shown until Reckless Attack (R29: a row that cannot be used is not drawn), and the engine still refuses it', async () => {
        await turnOf(page, ids.Ur); await select(page, ids.Ur);
        await visit(page, 'attacks');
        const rows = await page.$$eval('#ap-attacks [data-row]', (b) => b.map((x) => x.dataset.row));
        if (rows.includes('strike:greataxe') || !rows.includes('atk:greataxe') || !rows.includes('atk:shortbow')) throw new Error(`attack rows: ${rows}`);
        const grey = await page.$$eval('#ap-attacks [aria-disabled="true"]', (b) => b.map((x) => x.dataset.row));
        if (grey.length) throw new Error(`greyed rows are drawn in a fight: ${grey}`);
        await shot('1-brutal-hidden');
        const n = await sinceTl();
        await closePanels(page);
        await ev((u) => window.hextable.act({ type: 'attack', actor: u, target: u, attack: 'greataxe', brutal: 'hamstring-blow' }), ids.Ur);
        await sleep(300);
        if ((await sinceTl()) !== n || (await shown(page, '#cp .cp-card'))) throw new Error('a refused action opened a card or sent something');
      });

      await run.do('Brutal Strike: after Reckless Attack the card offers the four options, the attack is armed with the one chosen and sent with it', async () => {
        await ev((u) => window.hextable.act({ type: 'feature', actor: u, feature: 'reckless-attack' }), ids.Ur); await idle(page);
        await wait(page, (u) => window.hextable.state.encounter.flags[`reckless-attack:${u}`], ids.Ur);
        const foe = await foeBeside(ids.Ur);
        await visit(page, 'attacks');
        await tap('#ap-attacks [data-row="strike:greataxe"]'); await card('Brutal Strike');
        const opts4 = await page.$$eval('#cp [data-brutal]', (b) => b.map((x) => x.dataset.brutal));
        if (opts4.join() !== 'forceful-blow,hamstring-blow,staggering-blow,sundering-blow') throw new Error(`options: ${opts4}`);
        await shot('2-brutal-card');
        await tap('#cp [data-brutal="hamstring-blow"]');
        await wait(page, () => document.querySelector('#cp [data-brutal="hamstring-blow"]')?.getAttribute('aria-pressed') === 'true');
        await tap('#cp-use'); await waitShown(page, '#cp', false);
        await wait(page, () => window.hextable.mode.kind === 'attack' && window.hextable.mode.extra?.brutal === 'hamstring-blow');
        await waitShown(page, '#hint');
        if (!/with Hamstring Blow/.test(await text(page, '#hint'))) throw new Error(`the hint: ${await text(page, '#hint')}`);
        await waitShown(page, '#drawer', false);          // the attack is aimed on the map: the menu is folded
        await shot('3-brutal-armed');
        const n = await sinceTl();
        await tapCreature(foe);
        await wait(page, (i) => window.hextable.state.encounter.flags[`brutal:${i}`] === true, ids.Ur, 20000); await idle(page);
        const types = (await newest(n)).map((e) => e.type);
        if (!types.includes('attack')) throw new Error(`no attack: ${types}`);
        if ((await state(page, () => window.hextable.mode.kind)) !== 'move') throw new Error('the attack stays armed');
      });

      await run.do('Intimidating Presence: a card lists the creatures within 30 ft, "All foes" picks them, and the use goes out to them', async () => {
        await select(page, ids.Ur); await foeBeside(ids.Ur);          // the goblin struck above may be down
        await visit(page, 'features');
        await tap('#ap-features [data-row="feat:intimidating-presence"]'); await card('Intimidating Presence');
        await tap('#cp-foes');
        await wait(page, () => document.querySelectorAll('#cp [data-pick]:checked').length >= 1);
        await shot('4-intimidating');
        const picked = await page.$$eval('#cp [data-pick]:checked', (b) => b.map((x) => x.dataset.pick));
        const n = await sinceTl();
        await tap('#cp-use'); await waitShown(page, '#cp', false);
        await wait(page, (u) => window.hextable.state.entities[u].uses['intimidating-presence'] === 0, ids.Ur, 20000); await idle(page);
        const saves = (await newest(n)).filter((e) => e.type === 'save').map((e) => e.id);
        if (!picked.every((i) => saves.includes(i))) throw new Error(`picked ${picked}, saves ${saves}`);
      });

      await run.do('Cunning Strike: the card shows the dice, stops at two effects, greys the gear and hiding it lacks, and the attack goes with the picks', async () => {
        await ev((u) => window.hextable.act({ type: 'endTurn', actor: u }), ids.Ur); await idle(page);
        await turnOf(page, ids.Sly); await select(page, ids.Sly);
        const foe = await foeBeside(ids.Sly);
        await visit(page, 'attacks');
        await waitShown(page, '#ap-attacks [data-row="strike:rapier"]');
        await shot('5-rogue-attacks');
        await tap('#ap-attacks [data-row="strike:rapier"]'); await card('Cunning Strike');
        await tap('#cp [data-cunning="poison"] input'); await tap('#cp [data-cunning="trip"] input');
        await wait(page, () => /2 of 7 dice spent/.test(document.querySelector('#cp .cp-card').textContent));
        const off = await page.$$eval('#cp .cp-opt.off', (b) => b.map((x) => `${x.dataset.cunning}: ${x.textContent.replace(/\s+/g, ' ').trim()}`));
        if (!off.some((x) => /^withdraw: .*Only 2 effects an attack/.test(x)) || !off.some((x) => /^stealth-attack: .*made while hidden/.test(x))) throw new Error(`greyed options: ${off}`);
        await shot('6-cunning-card');
        await tap('#cp-use'); await waitShown(page, '#cp', false);
        await wait(page, () => (window.hextable.mode.extra?.cunning ?? []).join() === 'poison,trip');
        const n = await sinceTl();
        await tapCreature(foe);
        try { await wait(page, (k) => window.hextable.state.timeline.slice(k).some((e) => e.type === 'attack'), n, 12000); }
        catch (err) { await shot('fail'); throw new Error(`no attack was sent (toast: "${await page.$eval('#toast', (x) => x.textContent).catch(() => '')}", mode: ${JSON.stringify(await state(page, () => window.hextable.mode))}, turn: ${await cur(page)}): ${err.message.split('\n')[0]}`); }
        await idle(page);
      });

      await run.do('the monk: the Focus Point rows say what they spend, and a turn that ends with two conditions asks which Self-Restoration ends', async () => {
        await ev((u) => window.hextable.act({ type: 'endTurn', actor: u }), ids.Sly); await idle(page);
        await turnOf(page, ids.Lo); await select(page, ids.Lo);
        await visit(page, 'features');
        const t = await text(page, '#ap-features [data-row="feat:patient-defense"]');
        if (!/Spend 1 Focus Point: Disengage and Dodge/.test(t)) throw new Error(`Patient Defense: ${t}`);
        if (!/Disengage and Dash/.test(await text(page, '#ap-features [data-row="feat:step-of-the-wind"]'))) throw new Error('Step of the Wind');
        await shot('7-monk-features');
        for (const c of ['charmed', 'frightened']) {
          await ev(([u, k]) => window.hextable.act({ type: 'condition', actor: u, condition: k, on: true }), [ids.Lo, c]); await idle(page);
          await wait(page, ([u, k]) => window.hextable.state.entities[u].cond[k], [ids.Lo, c]);
        }
        const n = await sinceTl();
        await closePanels(page);
        await tap('#btn-end'); await card('Self-Restoration');
        const conds = await page.$$eval('#cp [data-cure]', (b) => b.map((x) => x.dataset.cure));
        if (!conds.includes('charmed') || !conds.includes('frightened') || conds.some((c) => !['charmed', 'frightened', 'poisoned'].includes(c))) throw new Error(`conditions offered: ${conds}`);
        await shot('8-cure-card');
        await tap('#cp [data-cure="frightened"]'); await waitShown(page, '#cp', false);
        await wait(page, (u) => !window.hextable.state.entities[u].cond.frightened, ids.Lo, 20000); await idle(page);
        if (!(await state(page, (S, u) => !!S.entities[u].cond.charmed, ids.Lo))) throw new Error('both ended');
        const types = (await newest(n)).map((e) => e.type);
        if (types.includes('manual')) throw new Error(`the DM was handed the choice: ${types}`);
      });

      await run.do('another\'s turn: the fighter\'s Reactions tab lists Indomitable apart from the Reactions, and setting it is sent', async () => {
        if ((await cur(page)) === ids.Fi) { await ev((u) => window.hextable.act({ type: 'endTurn', actor: u }), ids.Fi); await idle(page); }          // the Reactions tab is for another's turn
        await select(page, ids.Fi);
        await panelTab(page, 'reactions');
        await waitShown(page, '#ap-reactions [data-rx-group="free"]');
        const g = await text(page, '#ap-reactions [data-rx-group="free"]');
        if (!/not Reactions/.test(g) || !/does nothing until you set it to Always/.test(g) || !/Indomitable/.test(g)) throw new Error(`the free group: ${g}`);
        if (await page.$('#ap-reactions .rx:not(.rx-free) [data-rx-set="indomitable"]')) throw new Error('Indomitable is listed among the Reactions');
        await shot('9-reactions-free');
        await page.selectOption('#ap-rx-indomitable', 'always');
        await wait(page, (u) => window.hextable.state.entities[u].reactions?.indomitable === 'always', ids.Fi);
        await wait(page, () => /Spends a use when it applies/.test(document.querySelector('#ap-reactions [data-rx-group="free"]')?.textContent ?? ''));
        await panelTab(page, 'features');
        if (!/Standing instruction: Always/.test(await text(page, '#ap-features [data-row="feat:indomitable"]'))) throw new Error('the Features row does not say what it is set to');
      });

      await run.do('the log says a save was rolled again and a d20 was floored', async () => {
        const words = await page.evaluate((u) => {
          const h = window.hextable;
          return [
            h.describe({ type: 'save', id: u, abil: 'wis', dc: 16, roll: 15, total: 17, success: true, reroll: { name: 'Indomitable', was: 3, add: 13 } }),
            h.describe({ type: 'check', id: u, ability: 'dex', skill: 'stealth', roll: 10, total: 18, floor: { name: 'Reliable Talent', value: 10, was: 4 } }),
          ];
        }, ids.Fi);
        if (!/Indomitable: rolled again, the first roll was 3 and \+13 is added/.test(words[0])) throw new Error(`save: ${words[0]}`);
        if (!/Reliable Talent: the d20 showed 4 and counts as 10/.test(words[1])) throw new Error(`check: ${words[1]}`);
      });
    } finally { await ctx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=paneltabs.
export default async function (browser, url) {
  await tabs(browser, url, 'action panel tabs at 1280x800', { viewport: { width: 1280, height: 800 } });
  await tabs(browser, url, 'action panel tabs at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await martial(browser, url, 'martial classes in the action panel at 1280x800', { viewport: { width: 1280, height: 800 } });
}
