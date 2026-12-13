import { scenario, wait, state, waitShown, open, closeMenu, openTab, openMenu, openFold, calm } from './lib.mjs';

// ---------- the DM's Ask for a roll (#1226) ----------
// A hosted table with a DM window and a player window, run twice (the DM at 1280x800 with a mouse, then the DM on a phone, 390x844 with touch). The DM opens DM tools,
// Ask for a roll; the creature selected is the one asked; "All the party" with a DC no one can make, Disadvantage and damage and Prone on a failure sends one save and every
// party creature fails it; then a Stealth check is asked of the selected creature. The player has no such screen. Everything is read from `window.hextable.state` and the log.
const DESK = { viewport: { width: 1280, height: 800 } }, PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const press = (page, touch, sel) => (touch ? page.locator(sel).tap() : page.locator(sel).click());
const tick = async (page, touch, sel) => { await page.locator(sel).scrollIntoViewIfNeeded(); await press(page, touch, sel); };

async function table(browser, url, label, dmOpts, plOpts) {
  await scenario(label, async (run) => {
    const touch = !!dmOpts.hasTouch;
    const dmCtx = await browser.newContext(dmOpts), plCtx = await browser.newContext(plOpts);
    try {
      const dm = await dmCtx.newPage(), pl = await plCtx.newPage();
      run.watch(dm, ' (dm)'); run.watch(pl, ' (player)');
      let party = [];

      await run.do('the DM hosts a table and a player is let in', async () => {
        await open(dm, url); await dm.fill('#lobby-name', 'Ask DM'); await dm.click('#lobby-host');
        await wait(dm, () => window.hextable?.state?.entities);
        await wait(dm, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await dm.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(pl, url); await pl.fill('#lobby-name', 'Ask Player'); await pl.fill('#lobby-code', code); await pl.click('#lobby-join');
        await wait(pl, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(dm, 'dm'); await waitShown(dm, '#dm');
        await dm.locator('#dm-table button:has-text("Let in")').click();
        await waitShown(pl, '#lobby', false);
        await wait(pl, () => window.hextable.state?.entities?.fighter);
        await closeMenu(dm);
        party = await state(dm, (S) => Object.values(S.entities).filter((e) => e.side === 'party' && !e.dead).map((e) => e.id));
        if (party.length < 2) throw new Error(`the party is ${party.length}`);
      });

      await run.do('the selected creature is the one asked; the form is on the Creatures screen and its line says what it will do', async () => {
        await dm.evaluate((i) => window.hextable.select(i), party[0]);
        await openMenu(dm, 'dm/creatures'); await openFold(dm, 'askroll');
        await waitShown(dm, '#dm-askroll');
        const on = await dm.evaluate(() => [...document.querySelectorAll('#ar-whos input:checked')].map((i) => i.dataset.who));
        if (on.join() !== party[0]) throw new Error(`asked: ${JSON.stringify(on)}`);
        const says = await dm.textContent('#ar-says');
        if (!/DC 15 Dexterity saving throw/.test(says)) throw new Error(says);
        const small = await dm.evaluate(() => [...document.querySelectorAll('#dm-askroll button, #dm-askroll .ar-who, #dm-askroll .ar-opt')].filter((b) => b.getBoundingClientRect().height < 43).length);
        if (small) throw new Error(`${small} targets under 44 px`);
        if (await dm.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) throw new Error('the page scrolls sideways');
        if (process.env.SMOKE_SHOTS) await dm.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-askroll-1.png` });
      });

      await run.do('all the party, DC 40 with Disadvantage, 1d4 damage and Prone: one tap, and every one of them fails it', async () => {
        const hp0 = await state(dm, (S, ids) => ids.map((i) => S.entities[i].hp), party);
        await tick(dm, touch, '#dm-askroll [data-ar="all-party"]');
        await dm.locator('#ar-dc').fill('40');
        await tick(dm, touch, '#dm-askroll .ar-opt:has-text("Disadvantage")');
        await tick(dm, touch, '#ar-damage');
        await dm.locator('#ar-dice').fill('1d4');
        await tick(dm, touch, '#ar-cond');
        await dm.selectOption('#ar-condition', 'prone');
        const says = await dm.textContent('#ar-says');
        if (!/DC 40 Dexterity saving throw with Disadvantage/.test(says) || !/1d4 fire damage/.test(says) || !/prone/.test(says)) throw new Error(says);
        const t0 = await dm.evaluate(() => performance.now());
        await tick(dm, touch, '#ar-go');
        await wait(dm, (ids) => ids.every((i) => window.hextable.state.entities[i].cond?.prone), party);
        const hp1 = await state(dm, (S, ids) => ids.map((i) => S.entities[i].hp), party);
        if (!hp1.every((h, i) => h < hp0[i])) throw new Error(`hp ${hp0} -> ${hp1}`);
        // The state is read at once, but the beats play at the pace `wait`: a save, damage and Prone for each of the party (timeline.js: an update's beats are scaled to at most LIMIT = 3 s,
        // and a table sends one update per creature that saves, so several can queue; #1630: 8 s was not enough twice). Wait for the thing itself, the Prone beat of each of them
        // played since the tap, then for the timeline to be idle, with a bound from the count: 3 s an update, doubled for a Death Save beat, and 10 s of slack for a slow runner.
        await wait(dm, ([ids, t]) => window.hextable.played.filter((e) => e.type === 'cond' && e.t > t).length >= ids.length, [party, t0], 6000 * party.length + 10000);
        await calm(dm, 6000 * party.length + 10000);
      });

      await run.do('a Stealth check is asked of the selected creature, and the check is rolled', async () => {
        await dm.evaluate((i) => window.hextable.select(i), party[1]);
        await tick(dm, touch, '#dm-askroll .ar-opt:has-text("Check")');
        await tick(dm, touch, '#dm-askroll [data-ar="none"]');
        await tick(dm, touch, `#ar-whos input[data-who="${party[1]}"]`);
        await dm.selectOption('#ar-skill', 'stealth');
        await dm.locator('#ar-dc').fill('12');
        const n0 = await dm.evaluate(() => window.hextable.played.filter((e) => e.type === 'check').length);
        await tick(dm, touch, '#ar-go');
        await wait(dm, (n) => window.hextable.played.filter((e) => e.type === 'check').length > n, n0);
      });

      await run.do('the player has no such screen', async () => {
        const has = await pl.evaluate(() => ({ tab: !!document.getElementById('tab-dm') && !document.getElementById('tab-dm').hidden, shown: !!document.querySelector('#dm-askroll')?.getClientRects().length }));
        if (has.tab || has.shown) throw new Error(`the player sees it: ${JSON.stringify(has)}`);
      });
    } finally { await dmCtx.close(); await plCtx.close(); }
  });
}

export default async function (browser, url) {
  await table(browser, url, 'askroll: the DM asks for a roll, at 1280x800 with a mouse and the player on a phone', DESK, PHONE);
  await table(browser, url, 'askroll: the DM asks for a roll on a phone with touch and the player at 1280x800', PHONE, DESK);
}
