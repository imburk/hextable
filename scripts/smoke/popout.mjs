// Pop-out windows (#626, docs/specs/popout-windows.md): the turn order, the log, the dice and the sheet each in a window of its own, from their buttons; solo for the DM, and at a
// table for a player, whose pop-outs may show nothing the player's own window lacks.
import { scenario, wait, shown, waitShown, open, playSolo, openTab, freeHero, closeMenu, calm } from './lib.mjs';

// `caret: 'initial'`: by default Playwright hides the caret by setting a style on every input and leaves `style=""` behind (9 characters on each row's checkbox). The
// window that drew its rows again after the picture lost it and the other kept it, and the two read as different (#2279: 90 characters for ten rows).
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png`, caret: 'initial' }) : null);
const rows = (page) => page.$eval('#tr-list', (e) => e.innerHTML);
// What the log says, group by group and line by line, whatever each window has folded open. A line's number (`data-ln`) is each page's own.
const logged = (page) => page.$$eval('#log-list .lg-title, #log-list .lg-sub, #log-list .lg-line', (els) => els.map((e) => e.textContent));
async function sameLog(owner, pop) {
  let a = [], b = [];
  await calm(owner);
  for (let i = 0; i < 40; i++) {
    await openTab(owner, 'log/log');
    [a, b] = [await logged(owner), await logged(pop)];
    if (a.length && JSON.stringify(a) === JSON.stringify(b)) return b;
    await pop.waitForTimeout(250);
  }
  throw new Error(`the logs differ: main window ${a.length} lines, pop-out ${b.length}; only in the pop-out: ${JSON.stringify(b.filter((x) => !a.includes(x)).slice(0, 4))}`);
}
// A pop-out from its button, at a small size.
async function popFrom(ctx, run, owner, button, who) {
  const [page] = await Promise.all([ctx.waitForEvent('page'), owner.click(button)]);
  run.watch(page, who);
  await page.setViewportSize({ width: 440, height: 640 });
  return page;
}
const logButton = '#log-pops [data-pop="log"]', diceButton = '#log-pops [data-pop="dice"]';
// What a sheet says, section by section, however each window lays it out.
const sheet = (page) => page.$$eval('#sheet-body .sh-sec', (els) => els.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
async function sameSheet(owner, pop) {
  let a = [], b = [];
  await calm(owner);
  for (let i = 0; i < 40; i++) {
    [a, b] = [await sheet(owner), await sheet(pop)];
    if (a.length && JSON.stringify(a) === JSON.stringify(b)) return;
    await pop.waitForTimeout(250);
  }
  const n = a.findIndex((x, i) => x !== b[i]), at = [...(a[n] ?? '')].findIndex((c, i) => c !== b[n]?.[i]);
  throw new Error(`the sheets differ (${a.length} and ${b.length} sections), section ${n}: main window "${a[n]?.slice(Math.max(0, at - 60), at + 120)}" | pop-out "${b[n]?.slice(Math.max(0, at - 60), at + 120)}"`);
}
const throws = (page) => page.$$eval('#dice-list li', (els) => els.map((e) => e.textContent));
// The rows of both windows, once the pop-out has caught up with the owner.
async function sameRows(owner, pop) {
  let a = '', b = '';
  await calm(owner);       // the main window draws once its dice are down and its beats played; a pop-out is given the state as the update arrives
  for (let i = 0; i < 60; i++) {
    [a, b] = [await rows(owner), await rows(pop)];
    if (a.includes('data-id=') && a === b) return;
    await pop.waitForTimeout(250);
  }
  const at = [...a].findIndex((c, i) => c !== b[i]);
  const stood = await owner.evaluate(() => JSON.stringify({ waiting: window.hextable.waiting, busy: window.hextable.timeline.busy(), dice: window.hextable.dice.busy, hidden: document.querySelector('#tracker').hidden }));
  await owner.evaluate(() => dispatchEvent(new Event('resize')));       // the tracker draws again on a resize: if that mends it, the main window was the stale one
  const redrawn = await rows(owner);
  throw new Error(`the rows differ at ${at} (${a.length} and ${b.length} characters; main window redrawn ${redrawn === b ? 'agrees with' : 'still differs from'} the pop-out; ${stood}); main window: ${a.slice(Math.max(0, at - 160), at + 200)} | pop-out: ${b.slice(Math.max(0, at - 160), at + 200)}`.replace(/\s+/g, ' '));
}

export default async function (browser, url) {
  await scenario('popout: the turn order in a window of its own', async (run) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const owner = await ctx.newPage(); let pop;
      run.watch(owner, ' (main window)');

      await run.do('solo play, a fight, the Turns page', async () => {
        await open(owner, url); await playSolo(owner);
        await owner.evaluate(() => { document.querySelector('#dm-auto').checked = false; window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities.fighter.pos, radius: 30 }); });
        await wait(owner, () => window.hextable.state.encounter?.order.some((o) => o.id === 'fighter') && !window.hextable.timeline.busy(), null, 20000);
        await openTab(owner, 'turns'); await waitShown(owner, '#tr-popout');
        await shot(owner, 'popout-button');
      });

      await run.do('its button opens a window with the same rows, and none of the game', async () => {
        const [page] = await Promise.all([ctx.waitForEvent('page'), owner.click('#tr-popout')]);
        pop = page; run.watch(pop, ' (pop-out)');
        await pop.setViewportSize({ width: 420, height: 620 });
        await wait(pop, () => document.querySelector('#tr-list li[data-id]'), null, 30000);
        if (!/\/popout\.html#popout=[0-9a-f]{32}&panel=turns$/.test(pop.url())) throw new Error(`the pop-out is at ${pop.url()}`);
        const sent = (await pop.request.get(pop.url().split('#')[0])).headers()['content-security-policy'];
        if (!/script-src 'self'/.test(sent ?? '')) throw new Error(`popout.html is served without the game page's CSP: ${sent}`);
        if (await pop.evaluate(() => !!window.opener || !!window.hextable || sessionStorage.length > 0)) throw new Error('the pop-out has an opener, the game or a seat');
        const loaded = await pop.evaluate(() => performance.getEntriesByType('resource').map((r) => new URL(r.name).pathname));
        const game = loaded.filter((p) => /\/(app|transport|renderer|render-three)\.js$|\/vendor\//.test(p));
        if (game.length) throw new Error(`the pop-out loaded ${game.join(', ')}`);
        await sameRows(owner, pop);
        if (!/^Round 1$/.test(await pop.$eval('#tr-title', (e) => e.textContent))) throw new Error('the pop-out does not show the fight');
        await shot(pop, 'popout-small');
      });

      await run.do('Damage in the pop-out lands, and both show it', async () => {
        const hp = await owner.evaluate(() => window.hextable.state.entities.fighter.hp);
        await pop.fill('#tr-amt', '2');
        await pop.click('#tr-list li[data-id="fighter"] button[data-do="dmg"]');
        await wait(owner, (was) => window.hextable.state.entities.fighter.hp === was - 2, hp);
        await sameRows(owner, pop);
      });

      await run.do('Skip turn in the pop-out moves the turn on', async () => {
        const turn = await owner.evaluate(() => window.hextable.state.encounter.turn);
        await pop.click('#tr-list li.now button[data-do="skip"]');
        await wait(owner, (was) => window.hextable.state.encounter.turn !== was, turn);
        await sameRows(owner, pop);
      });

      await run.do('it takes the main window\'s theme', async () => {
        await shot(pop, 'popout-dark');
        const dark = await pop.evaluate(() => document.documentElement.style.getPropertyValue('--bg'));
        await owner.evaluate(() => { const s = document.querySelector('#set-theme'); s.value = 'sunlit'; s.onchange({ target: s }); });
        await wait(pop, (was) => document.documentElement.style.getPropertyValue('--bg') !== was, dark);
        await shot(pop, 'popout-light');
      });

      let log, dice;
      await run.do('the Log section opens a log window with the same lines, and a dice window', async () => {
        await openTab(owner, 'log/log'); await waitShown(owner, logButton);
        await shot(owner, 'popout-log-buttons');
        log = await popFrom(ctx, run, owner, logButton, ' (log)');
        await wait(log, () => document.querySelector('#log-list .lg-line'), null, 30000);
        await sameLog(owner, log);
        await shot(log, 'popout-log-light');
        await openTab(owner, 'log/log');
        dice = await popFrom(ctx, run, owner, diceButton, ' (dice)');
        await wait(dice, () => !document.querySelector('#pop-note').textContent && document.querySelector('#dice-none'), null, 30000);
      });

      await run.do('a roll is thrown in the dice window once, and written in both logs', async () => {
        const before = (await sameLog(owner, log)).length;
        const past = await throws(dice);       // #2299: opened mid-fight, it lists the rolls made before it (the initiative), written and not thrown
        if (!past.some((t) => /Initiative/.test(t)) || !(await dice.evaluate(() => document.querySelector('#dice').hidden))) throw new Error(`a dice window opened mid-fight lists ${JSON.stringify(past)}`);
        await owner.evaluate(() => window.hextable.act({ type: 'check', actor: 'fighter', skill: 'perception' }));
        await wait(dice, () => !document.querySelector('#dice').hidden, null, 10000);       // the throw itself, before it is written
        await dice.waitForTimeout(700); await shot(dice, 'popout-dice-throw');
        await wait(dice, (n) => document.querySelectorAll('#dice-list li').length > n, past.length, 30000);
        await dice.waitForTimeout(7000);       // two of the pop-out's heartbeats
        const got = await throws(dice);
        if (got.length !== past.length + 1 || !/Perception/i.test(got[0]) || got.slice(1).join() !== past.join()) throw new Error(`the dice window lists ${JSON.stringify(got)}`);
        if ((await sameLog(owner, log)).length <= before) throw new Error('the roll is not in the log');
        await shot(dice, 'popout-dice-light');
        await owner.evaluate(() => { const s = document.querySelector('#set-theme'); s.value = 'classic'; s.onchange({ target: s }); });
        await wait(log, () => document.documentElement.style.getPropertyValue('--bg') !== '');
        await dice.waitForTimeout(600);
        await shot(log, 'popout-log-dark'); await shot(dice, 'popout-dice-dark');
        await dice.close();
        await openTab(owner, 'log/log');
        const again = await popFrom(ctx, run, owner, diceButton, ' (dice again)');       // #2299: opened after the roll, it lists it, written and not thrown
        await wait(again, () => document.querySelector('#dice-list li'), null, 30000);
        const had = await throws(again);
        if (had.join() !== got.join()) throw new Error(`a dice window opened later lists ${JSON.stringify(had)}`);
        if (!(await again.evaluate(() => document.querySelector('#dice').hidden))) throw new Error('the roll was thrown again');
        await shot(again, 'popout-dice-later');
        await log.close(); await again.close();
        await openTab(owner, 'turns');
      });

      await run.do('Sheet window: the same page as the main window\'s, following the selection or pinned, and a skill tapped there is rolled', async () => {
        await owner.evaluate(() => window.hextable.select('fighter'));
        await openTab(owner, 'sheet'); await waitShown(owner, '#sheet-popout');
        const page = await popFrom(ctx, run, owner, '#sheet-popout', ' (sheet)');
        await wait(page, () => document.querySelector('#sheet-body .sh-sec'), null, 30000);
        await sameSheet(owner, page);
        const title = await page.title();
        if (!/^Hextable: Sheet, \S/.test(title)) throw new Error(`the sheet window is titled "${title}"`);
        await shot(page, 'popout-sheet-dark');
        await owner.evaluate(() => window.hextable.select('rogue'));
        await wait(page, (was) => document.title !== was, title);
        await page.click('#sheet-pin');
        await owner.evaluate(() => window.hextable.select('fighter'));
        await page.waitForTimeout(1000);
        if ((await page.title()) === title) throw new Error('a pinned sheet followed the selection');
        await page.click('#sheet-pin');
        await wait(page, (was) => document.title === was, title);
        const rolls = () => owner.evaluate(() => window.hextable.state.timeline.filter((e) => e.type === 'check').length);
        const before = await rolls();
        await page.click('#sheet-body [data-skill="athletics"]');
        await wait(owner, (n) => window.hextable.state.timeline.filter((e) => e.type === 'check').length > n, before, 20000);
        await page.click('#sheet-aim');
        await wait(owner, () => !document.querySelector('#sheet').hidden);
        await owner.evaluate(() => { const s = document.querySelector('#set-theme'); s.value = 'sunlit'; s.onchange({ target: s }); });
        await page.waitForTimeout(600); await shot(page, 'popout-sheet-light');
        await openTab(owner, 'sheet'); await shot(owner, 'popout-main-sheet');
        await page.close();
        await openTab(owner, 'turns');
      });

      await run.do('a reload of the main window wakes it', async () => {
        await owner.reload();
        await wait(pop, () => !document.querySelector('#pop-gone').hidden);
        await waitShown(owner, '#lobby', true, 20000); await playSolo(owner);
        await wait(pop, () => document.querySelector('#pop-gone').hidden, null, 20000);
      });

      await run.do('closing the main window greys it', async () => {
        await owner.close();
        await wait(pop, () => !document.querySelector('#pop-gone').hidden && document.body.classList.contains('pop-grey') && document.querySelector('#tracker').inert, null, 30000);
        await shot(pop, 'popout-gone');
      });

      await run.do('a main window opened again wakes it, and its button opens no second one (#2317)', async () => {
        const again = await ctx.newPage();
        run.watch(again, ' (main window again)');
        await open(again, url); await playSolo(again);
        await wait(pop, () => document.querySelector('#pop-gone').hidden && !document.body.classList.contains('pop-grey'), null, 20000);
        await openTab(again, 'turns'); await waitShown(again, '#tr-popout');
        await sameRows(again, pop);
        const pages = ctx.pages().length;
        await again.click('#tr-popout');
        await again.waitForTimeout(1000);
        if (ctx.pages().length !== pages) throw new Error('a second turn order window was opened beside the one left over');
        await again.close();
        await wait(pop, () => !document.querySelector('#pop-gone').hidden, null, 30000);
      });

      await run.do('its "Open the game here" leads to the game, and a pop-out address on the game page is the game', async () => {
        await pop.click('#pop-open');
        await wait(pop, () => window.hextable && document.querySelector('#lobby-solo'), null, 30000);
        if (/popout\.html/.test(pop.url())) throw new Error(`the link stayed at ${pop.url()}`);
        await pop.goto(`${url}#popout=${'0'.repeat(32)}&panel=turns`);
        await pop.reload();
        await wait(pop, () => window.hextable && document.querySelector('#lobby-solo') && !document.body.classList.contains('popout'), null, 30000);
      });
    } finally { await ctx.close(); }
  });

  await scenario('popout: a player\'s windows at a table show nothing the player\'s own window lacks', async (run) => {
    const dmCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } }), plCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const dm = await dmCtx.newPage(), pl = await plCtx.newPage();
      run.watch(dm, ' (DM)'); run.watch(pl, ' (player)');
      let turns, log, dice, hero, foe;
      await run.do('a DM hosts, a player joins and takes a hero', async () => {
        await open(dm, url); await dm.fill('#lobby-name', 'Pop DM'); await dm.click('#lobby-host');
        await wait(dm, () => document.querySelector('#dm-table code')?.textContent.length === 6, null, 20000);
        const code = await dm.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(pl, url); await pl.fill('#lobby-name', 'Pop Player'); await pl.fill('#lobby-code', code); await pl.click('#lobby-join');
        await openTab(dm, 'dm'); await dm.click('#dm-table button:has-text("Let in")');
        await waitShown(pl, '#lobby', false, 20000);
        await wait(pl, () => window.hextable.state?.entities?.fighter);
        const free = await freeHero(pl);
        hero = await pl.evaluate((n) => Object.values(window.hextable.state.entities).find((e) => e.name === n).id, free.name);
        await free.claim(); await closeMenu(pl);
        await wait(dm, (i) => !!window.hextable.state.entities[i].owner, hero);
      });

      await run.do('a foe the DM hides', async () => {
        await dm.evaluate(() => { document.querySelector('#dm-auto').checked = false; });
        foe = await dm.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.side !== 'party' && !e.object && !e.hidden)?.id);
        if (!foe) throw new Error('no foe to hide');
        await dm.evaluate((f) => window.hextable.act({ type: 'reveal', actor: f, hidden: true }), foe);
        await wait(pl, (f) => !window.hextable.state.entities[f], foe, 20000);
      });

      await run.do('the player\'s turn order, log, dice and sheet windows match the player\'s own, and the hidden foe is in none', async () => {
        await calm(pl);
        await openTab(pl, 'turns'); await waitShown(pl, '#tr-popout');
        turns = await popFrom(plCtx, run, pl, '#tr-popout', ' (player turns)');
        await wait(turns, () => document.querySelector('#tr-list li[data-id]'), null, 30000);
        await sameRows(pl, turns);
        await openTab(pl, 'log/log'); await waitShown(pl, logButton);
        log = await popFrom(plCtx, run, pl, logButton, ' (player log)');
        await wait(log, () => document.querySelector('#log-list .lg-line'), null, 30000);
        await sameLog(pl, log);
        dice = await popFrom(plCtx, run, pl, diceButton, ' (player dice)');
        await wait(dice, () => !document.querySelector('#pop-note').textContent && document.querySelector('#dice-none'), null, 30000);
        // A roll of the hidden foe's: the player is not given it, so no window of theirs throws or writes it. Then one of the player's own, which every one of them does.
        const name = await dm.evaluate((f) => window.hextable.state.entities[f].name, foe);
        await dm.evaluate((f) => window.hextable.act({ type: 'check', actor: f, skill: 'stealth' }), foe);
        await pl.evaluate((h) => window.hextable.act({ type: 'check', actor: h, skill: 'perception' }), hero);
        await wait(dice, () => document.querySelector('#dice-list li'), null, 30000);
        await dice.waitForTimeout(4000);
        const got = await throws(dice);
        if (got.length !== 1 || /Stealth/i.test(got[0])) throw new Error(`the player's dice window lists ${JSON.stringify(got)}`);
        const lines = await sameLog(pl, log);
        await sameRows(pl, turns);
        for (const [what, page] of [['turn order', turns], ['log', log], ['dice', dice]]) {
          const html = await page.evaluate(() => document.body.innerHTML);
          if (html.includes(`data-id="${foe}"`)) throw new Error(`the player's ${what} window holds the hidden foe's row`);
          if (lines.some((l) => l.includes(name) && /Stealth/i.test(l))) throw new Error('the hidden foe\'s roll is in the player\'s log');
        }
        await shot(turns, 'popout-player-turns');
        await pl.evaluate((h) => window.hextable.select(h), hero);
        await openTab(pl, 'sheet'); await waitShown(pl, '#sheet-popout');
        const page = await popFrom(plCtx, run, pl, '#sheet-popout', ' (player sheet)');
        await wait(page, () => document.querySelector('#sheet-body .sh-sec'), null, 30000);
        await sameSheet(pl, page);
        if (await page.$('#sheet-inspire, #sheet-refresh, #sheet-popout')) throw new Error('the player\'s sheet window has a control the player\'s own does not');
        await shot(page, 'popout-player-sheet');
      });

      await run.do('the player closes the main window and rejoins: the windows left behind wake (#2317)', async () => {
        await pl.close();
        await wait(turns, () => !document.querySelector('#pop-gone').hidden, null, 30000);
        const back = await plCtx.newPage();
        run.watch(back, ' (player again)');
        await open(back, url); await waitShown(back, '#lobby-rejoin', true, 20000); await back.click('#lobby-rejoin');
        await wait(back, () => window.hextable.state?.entities?.fighter, null, 30000);
        for (const page of [turns, log, dice]) await wait(page, () => document.querySelector('#pop-gone').hidden, null, 20000);
        await openTab(back, 'turns');
        await sameRows(back, turns);
      });
    } finally { await dmCtx.close(); await plCtx.close(); }
  });

  await scenario('popout: no button on a phone', async (run) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const phone = await ctx.newPage();
      run.watch(phone, ' (phone)');
      await run.do('the Turns page of a phone has no window button', async () => {
        await open(phone, url); await playSolo(phone);
        await openTab(phone, 'turns'); await waitShown(phone, '#tracker');
        if (await shown(phone, '#tr-popout')) throw new Error('a phone is offered a pop-out window');
        await shot(phone, 'popout-phone');
        await openTab(phone, 'log/log'); await waitShown(phone, '#log-list');
        if (await shown(phone, logButton) || await shown(phone, diceButton)) throw new Error('a phone is offered a log or dice window');
        await shot(phone, 'popout-phone-log');
        await openTab(phone, 'sheet'); await wait(phone, () => document.querySelector('#sheet-body .sh-sec'));
        if (await phone.$('#sheet-popout')) throw new Error('a phone is offered a sheet window');
        await shot(phone, 'popout-phone-sheet');
      });
    } finally { await ctx.close(); }
  });
}
