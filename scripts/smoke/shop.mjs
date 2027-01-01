// The storefront (docs/specs/shops.md, P5; #2120): the DM on a desk and a player on a phone with touch, at a hosted table.
import { scenario, wait, state, waitShown, open, closeMenu, openTab, openMenu, openFold, freeHero, selectAndMove, settle, sleep, onCanvas, panelTab } from './lib.mjs';

const MARKET = {
  format: 'hextable-market', v: 1, id: 'smoke-goods', name: 'Smoke goods', version: 1,
  lists: [{ id: 'standard', name: 'Standard goods', lines: [{ id: 'longsword', item: 'longsword' }, { id: 'chain-mail', item: 'chain-mail' }, { id: 'rope', name: 'Rope', price: '1 GP', kind: 'gear' }] }],
  stores: [{ id: 'outfitter', name: 'Outfitter', blurb: 'Rope and steel, sold by the quay.', lists: ['standard'], special: [{ id: 'spyglass', name: 'Smoke Spyglass', price: '1,000 GP', kind: 'valuable', qty: 1, hidden: true }] }],
  loot: [{ id: 'strongbox', name: 'A strongbox', lines: [{ id: 'dagger', item: 'dagger', qty: 2 }], coins: { gp: 40, sp: 5 } }],
};

async function shop(browser, url) {
  await scenario('shop: the DM on a desk, a player on a phone', async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      const tap = (sel) => phone.locator(sel).tap({ timeout: 10000 }), click = (sel) => host.locator(sel).click({ timeout: 10000 });
      const says = (page, sel, want) => wait(page, ([s, w]) => (document.querySelector(s)?.textContent ?? '').includes(w), [sel, want], 10000);
      const enabled = (page, sel) => wait(page, (s) => { const b = document.querySelector(s); return !!b && !b.disabled; }, sel, 10000);
      const act = (a) => host.evaluate((x) => { window.hextable.act(x); }, a);
      const cp = (page, id) => state(page, (S, i) => { const c = S.entities[i].coins ?? {}; return (c.cp ?? 0) + 10 * (c.sp ?? 0) + 50 * (c.ep ?? 0) + 100 * (c.gp ?? 0) + 1000 * (c.pp ?? 0); }, id);
      // The purse is waited for in copper pieces, on the page that spends: which coins make it up is the engine's business.
      const purse = (id, want) => wait(phone, ([i, w]) => { const c = window.hextable.state.entities[i].coins ?? {}; return (c.cp ?? 0) + 10 * (c.sp ?? 0) + 50 * (c.ep ?? 0) + 100 * (c.gp ?? 0) + 1000 * (c.pp ?? 0) === w; }, [id, want], 10000);
      const secret = () => phone.evaluate(() => /Spyglass/i.test(document.documentElement.innerHTML) || /spyglass/i.test(JSON.stringify(window.hextable.state)));
      const small = (page) => page.evaluate(() => [...document.querySelectorAll('#shop button, #shop select, #shop input:not([type=checkbox])')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.width < 43.5 || r.height < 43.5); }).map((b) => b.textContent || b.id));
      // #2125: the shop areas a page draws: how many corners their lines have, and each name with whether it is dashed.
      const drawnAreas = (page) => page.evaluate(() => ({ line: window.hextable.R.areaLine.n, names: [...document.querySelectorAll('.area-name')].map((e) => `${e.textContent}${e.classList.contains('dashed') ? ' (dashed)' : ''}`) }));
      const shot = async (page, n) => { if (process.env.SMOKE_SHOTS) { await sleep(900); await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/shop-${n}.png` }); } };
      let me, helper;

      await run.do('host a table, and the phone sits down with a character', async () => {
        await open(host, url); await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(phone, url); await phone.fill('#lobby-name', 'Smoke Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await openTab(host, 'dm'); await waitShown(host, '#dm'); await host.click('#dm-table button:has-text("Let in")');
        await waitShown(phone, '#lobby', false); await wait(phone, () => window.hextable.state?.entities?.fighter);
        await closeMenu(host);
        const b = await freeHero(phone); me = b.id; await b.claim('tap'); await closeMenu(phone);
        await wait(phone, (i) => !!window.hextable.state.entities[i].owner, me);
        helper = await state(host, (S, i) => Object.values(S.entities).find((e) => e.kind === 'pc' && e.side === 'party' && e.id !== i && !e.owner).id, me);
      });

      await run.do('the DM imports a market, opens a store and a strongbox, and gives coins; the phone is told of neither', async () => {
        const hexes = await state(host, (S) => Object.values(S.entities).filter((e) => e.side === 'party').map((e) => `${e.pos.q},${e.pos.r}`));
        await act({ type: 'mapEdit', ops: [{ op: 'areas', areas: [{ id: 'quay', name: 'The quay', level: 'ground', hexes: [...new Set(hexes)] }] }] });
        await wait(host, () => window.hextable.state.map.areas?.length === 1);
        await act({ type: 'market', add: MARKET }); await wait(host, () => window.hextable.state.markets?.length === 1);
        await act({ type: 'openShop', kind: 'store', market: 'smoke-goods', template: 'outfitter', at: { area: 'quay' } }); await wait(host, () => window.hextable.state.shops?.length === 1);
        await act({ type: 'openShop', kind: 'loot', market: 'smoke-goods', template: 'strongbox' }); await wait(host, () => window.hextable.state.shops?.length === 2);
        for (const id of [me, helper]) await act({ type: 'give', actor: id, coins: { gp: 10 } });
        await purse(me, 1000); await wait(phone, (i) => window.hextable.state.entities[i].coins?.gp === 10, helper);
        const s = await state(phone, (S) => S.shops ?? []);
        if (s.length || await phone.locator('[data-shop]').count()) throw new Error(`the phone was sent a shop nobody has shown it: ${JSON.stringify(s)}`);
        // #2125: its area is outlined for the DM alone, dashed.
        await wait(host, () => document.querySelector('.area-name')?.textContent === 'Outfitter');
        const h = await drawnAreas(host), p = await drawnAreas(phone);
        if (!h.line || h.names.join() !== 'Outfitter (dashed)') throw new Error(`the DM's outline: ${JSON.stringify(h)}`);
        if (p.line || p.names.length || await phone.evaluate(() => /quay/i.test(JSON.stringify([window.hextable.state.map, window.hextable.state.shops])))) throw new Error(`the phone has the area of a store not shown: ${JSON.stringify(p)}`);
        await shot(host, 'area-dashed-desk');
      });

      await run.do('the store is shown: a toast on the phone opens it, with a purse and prices, and no trace of the hidden special', async () => {
        // #2200: the DM's card of a store nobody has seen says so and shows it from there.
        await openMenu(host); await click('[data-shop="s1"]'); await waitShown(host, '#shop'); await click('[data-sh="showall"]');
        await wait(host, () => !document.querySelector('[data-sh="showall"]')); await click('[data-sh="close"]'); await waitShown(host, '#shop', false);
        await waitShown(phone, '#shop-toast', true, 10000); await tap('#shop-look'); await waitShown(phone, '#shop');
        await says(phone, '#sh-coins', '10 GP'); await says(phone, '[data-line="rope"]', '1 GP');
        if ((await phone.locator('#shop [data-line]').count()) !== 3) throw new Error('the shelf does not hold the three goods that were sent');
        if (await secret()) throw new Error("the hidden special is in the player's page or state");
        const s = await small(phone); if (s.length) throw new Error(`smaller than a finger: ${s.join(', ')}`);
      });

      await run.do('its area is on the phone\'s map under the store\'s name: out of it Buy is grey in the engine\'s words, in it Buy wakes, and hidden again it is gone (#2125)', async () => {
        const hero = await state(phone, (S, i) => S.entities[i].name, me), look = async () => { await openMenu(phone); await tap('[data-shop]'); await waitShown(phone, '#shop'); await tap('[data-line="rope"]'); };
        await says(phone, '.sh-place', 'You are in the Outfitter.');
        await tap('[data-sh="pan"]'); await waitShown(phone, '#shop', false);
        for (const page of [phone, host]) { await wait(page, () => { const e = document.querySelector('.area-name'); return e?.textContent === 'Outfitter' && !e.classList.contains('dashed'); }); if (!(await drawnAreas(page)).line) throw new Error('a name with no outline'); }
        await shot(phone, 'area-phone'); await shot(host, 'area-desk');
        await selectAndMove(phone, true, me, hero);
        await wait(phone, (i) => !window.hextable.state.shops[0].here.includes(i), me); await shot(phone, 'area-outside-phone');
        await look(); await says(phone, '.sh-place', "Walk into the Outfitter's area to trade."); await says(phone, '#sh-why', `${hero} is not at the Outfitter.`);
        if (!await phone.locator('[data-sh="go"]').isDisabled()) throw new Error('Buy is open outside the area');
        await shot(phone, 'walk-in-phone');
        await tap('[data-sh="pan"]'); await waitShown(phone, '#shop', false); await settle(phone, me);
        const to = await phone.evaluate((i) => { const S = window.hextable.state, taken = new Set(Object.values(S.entities).filter((e) => e.pos && e.id !== i).map((e) => `${e.pos.q},${e.pos.r}`)), k = S.shops[0].area.hexes.find((x) => !taken.has(x)); if (!k) return null; const [q, r] = k.split(',').map(Number); return window.hextable.R.screenOf({ q, r, z: S.entities[i].pos.z }); }, me);
        if (!to || !await onCanvas(phone, to.x, to.y)) throw new Error(`no free place of the area to tap: ${JSON.stringify(to)}`);
        await phone.touchscreen.tap(to.x, to.y); await wait(phone, (i) => window.hextable.state.shops[0].here.includes(i), me);
        await look(); await says(phone, '.sh-place', 'You are in the Outfitter.'); await enabled(phone, '[data-sh="go"]');
        await act({ type: 'showShop', shop: 's1', to: 'none' }); await waitShown(phone, '#shop', false); await wait(phone, () => !document.querySelector('.area-name') && window.hextable.R.areaLine.n === 0);
        await wait(host, () => document.querySelector('.area-name')?.classList.contains('dashed'));
        await act({ type: 'showShop', shop: 's1', to: 'all' }); await waitShown(phone, '#shop-toast', true, 10000); await tap('#shop-look'); await waitShown(phone, '#shop');
      });

      await run.do('the player buys, and is refused what is too dear in the engine\'s words', async () => {
        await tap('[data-line="rope"]'); await enabled(phone, '[data-sh="go"]'); await tap('[data-sh="go"]'); await purse(me, 900);
        await wait(phone, (i) => window.hextable.state.entities[i].gear?.includes('Rope'), me);
        await tap('[data-line="longsword"]'); await says(phone, '#sh-why', 'has 9 GP; Longsword costs 15 GP.');
        if (!await phone.locator('[data-sh="go"]').isDisabled()) throw new Error('Buy is not grey for something too dear');
      });

      await run.do('and sells it back at the engine\'s price', async () => {
        await tap('[data-sh="selling"]'); await says(phone, '[data-line="Rope"]', '5 SP'); await tap('[data-line="Rope"]'); await says(phone, '[data-sh="go"]', 'Sell for 5 SP');
        await enabled(phone, '[data-sh="go"]'); await tap('[data-sh="go"]'); await purse(me, 950);
        await wait(phone, (i) => !window.hextable.state.entities[i].gear?.includes('Rope'), me);
        await tap('[data-sh="buying"]');
      });

      await run.do('it changes coins beside the purse, into silver and back to the fewest, and the purse is worth the same (#2417)', async () => {
        await tap('[data-sh="change"]'); await says(phone, '.sh-change .xc-says', 'It takes 10 GP to make 1 PP.');
        if (!await phone.locator('.sh-change [data-xc="go"]').isDisabled()) throw new Error('Change is open with nothing to give');
        await phone.selectOption('#sh-xc-to', 'sp'); await phone.fill('#sh-xc-n', '7'); await says(phone, '.sh-change .xc-says', '7 GP become 70 SP');
        const tight = await small(phone); if (tight.length) throw new Error(`smaller than a thumb: ${tight.join(', ')}`);
        await shot(phone, 'change-phone');
        await tap('.sh-change [data-xc="go"]'); await says(phone, '#sh-coins', '2 GP 75 SP'); await purse(me, 950); await waitShown(phone, '.sh-change', false);
        await tap('[data-sh="change"]'); await says(phone, '.sh-change .xc-few', 'Fewest coins would make 9 GP 5 SP.'); await tap('.sh-change [data-xc="fewest"]');
        await says(phone, '#sh-coins', '9 GP 5 SP'); await purse(me, 950); await waitShown(phone, '.sh-change', false);
      });

      await run.do('the DM changes a hero\'s coins from Give, with no shop (#2417)', async () => {
        await openMenu(host, ['dm', 'creatures']); await openFold(host, 'give'); await host.evaluate((i) => window.hextable.select(i), helper);
        await click('#dm-give [data-mode="coins"]'); await click('#gv-xc-open'); await says(host, '#gv-change .xc-says', '10 GP become 1 PP');
        await host.locator('#gv-change [data-xc="go"]').scrollIntoViewIfNeeded(); await shot(host, 'change-give-desk');
        await click('#gv-change [data-xc="go"]'); await wait(host, (i) => window.hextable.state.entities[i].coins?.pp === 1, helper); await waitShown(host, '#gv-change .xc', false);
        if (await cp(host, helper) !== 1000) throw new Error('the purse is not worth what it was');
        await closeMenu(host);
        await act({ type: 'exchange', actor: helper, from: 'pp', n: 1, to: 'gp' }); await wait(host, (i) => window.hextable.state.entities[i].coins?.gp === 10, helper);
      });

      await run.do('it buys the longsword with help: a hero the DM plays pledges, and the buyer pays the rest', async () => {
        await tap('[data-line="longsword"]'); await enabled(phone, '[data-sh="help"]'); await tap('[data-sh="help"]'); await waitShown(phone, '.sh-joint', true, 10000);
        if (!await phone.locator('[data-sh="pay"]').isDisabled()) throw new Error('Pay is open while the buyer is short');
        await openMenu(host); await click('[data-shop="s1"]'); await waitShown(host, '.sh-joint');
        await host.selectOption('#sh-who', helper); await host.fill('[data-pledge="gp"]', '6'); await enabled(host, '[data-sh="pledge"]'); await click('[data-sh="pledge"]');
        await says(phone, '.sh-joint', 'puts in 6 GP'); await enabled(phone, '[data-sh="pay"]'); await tap('[data-sh="pay"]');
        await purse(me, 50); await wait(phone, () => !window.hextable.state.shops[0].joint.length);
        if (await cp(host, helper) !== 400) throw new Error('the helper did not pay 6 GP');
      });

      await run.do('a request to haggle reaches the DM, who sets a price, and the phone sees it', async () => {
        await click('[data-sh="close"]'); await waitShown(host, '#shop', false);
        await tap('[data-line="chain-mail"]'); await tap('[data-sh="ask"]');
        await waitShown(host, '#shop-toast', true, 10000); await says(host, '#shop-says', 'asks to haggle over Chain Mail'); await click('#shop-look'); await waitShown(host, '.sh-hag');
        if (await host.locator('#sh-who').inputValue() !== me) throw new Error('the storefront did not open on the one who asked');
        // #2435: a haggle that fails (no roll reaches 40) is still said, with no button to ask, after the phone loads its page again.
        await host.fill('#sh-dc', '40'); await click('[data-hag="roll"]'); await says(phone, '.sh-failed', 'Haggling failed: the price stands. No new try until Day');
        await phone.reload(); await wait(phone, () => window.hextable?.state?.shops?.length === 1 && document.getElementById('lobby').hidden, null, 20000);
        await openMenu(phone); await tap('[data-shop]'); await waitShown(phone, '#shop'); await tap('[data-line="chain-mail"]');
        await says(phone, '.sh-failed', 'Haggling failed: the price stands. No new try until Day');
        if (await phone.locator('[data-sh="ask"]').count()) throw new Error('a page loaded again offers to haggle during the wait');
        await host.fill('#sh-price', '2 SP'); await click('[data-hag="set"]');
        await says(phone, '[data-line="chain-mail"] .sh-price', '2 SP'); await enabled(phone, '[data-sh="go"]'); await tap('[data-sh="go"]'); await purse(me, 30);
      });

      await run.do('the hidden special is marked for the DM, unknown to the phone, and on its shelf once revealed', async () => {
        await click('[data-line="spyglass"]'); await says(host, '[data-line="spyglass"]', 'Hidden from players'); await says(host, '.sh-detail', 'Hidden from players');
        if (await secret()) throw new Error("the hidden special is in the player's page or state");
        await click('[data-sh="flip"]'); await says(phone, '[data-line="spyglass"]', '1,000 GP');
        await wait(host, () => !/Hidden from players/.test(document.querySelector('[data-line="spyglass"]').textContent));
      });

      await run.do('a strongbox is shown and taken from: some of the coins, and a dagger', async () => {
        await tap('.sh-detail [data-sh="back"]'); await tap('[data-sh="close"]'); await waitShown(phone, '#shop', false);
        await act({ type: 'showShop', shop: 's2', to: 'all' }); await waitShown(phone, '#shop-toast', true, 10000); await tap('#shop-look');
        await tap('[data-line="$coins"]'); await phone.fill('#sh-c-gp', '30'); await phone.fill('#sh-c-sp', '0'); await says(phone, '[data-sh="go"]', 'Take 30 GP');
        await tap('[data-sh="go"]'); await purse(me, 3030);
        await tap('[data-line="dagger"]'); await enabled(phone, '[data-sh="go"]'); await tap('[data-sh="go"]'); await wait(phone, (i) => window.hextable.state.entities[i].gear?.includes('Dagger'), me);
        await says(phone, '[data-line="$coins"]', '10 GP 5 SP');
        // #2200: what has just been taken can be readied from its line.
        await says(phone, '[data-sh="ready"]', 'Ready the Dagger'); await sleep(600); await shot(phone, 'ready-phone'); await tap('[data-sh="ready"]');
        await wait(phone, (i) => window.hextable.state.entities[i].sheet.weapons.includes('dagger'), me);
        await wait(phone, () => !document.querySelector('[data-sh="ready"]'));
        await tap('.sh-detail [data-sh="back"]'); await tap('[data-sh="close"]');
        // #2200: the purse is on the sheet too.
        await panelTab(phone, 'sheet'); await says(phone, '#sheet-coins', 'Coins: 30 GP'); await closeMenu(phone);
      });

      await run.do('the log has one line for each trade', async () => {
        await openTab(phone, 'log');
        await wait(phone, () => /takes Dagger from a strongbox\./.test(document.querySelector('#log-list').textContent));
        const t = await phone.evaluate(() => document.querySelector('#log-list').textContent);
        for (const w of ['buys Rope at the Outfitter for 1 GP', 'changes 7 GP into 70 SP', 'changes 10 GP into 1 PP', 'sells Rope to the Outfitter for 5 SP', 'pledges 6 GP towards Longsword', 'buys Longsword at the Outfitter for 15 GP', 'takes 30 GP from a strongbox']) if (!t.includes(w)) throw new Error(`the log does not say "${w}"`);
        if (/receives (Rope|Longsword|Chain Mail|Dagger)/.test(t)) throw new Error('the log says a trade twice');
      });

      await run.do('the DM\'s own controls: a market from a file, a store opened from it hidden, shown by two taps, and closed after asking (#2123)', async () => {
        const has = (n) => wait(phone, (k) => window.hextable.state.shops.length === k, n, 10000), before = await state(phone, (S) => S.shops.length);
        const press = async (sel) => { await host.waitForTimeout(600); await click(sel); };       // a tap within half a second of the last is the second half of a double tap
        await click('.sh-detail [data-sh="back"]'); await click('[data-sh="close"]'); await waitShown(host, '#shop', false);       // his storefront is still open from the steps above
        await openMenu(host, ['dm', 'scenes']); await waitShown(host, '#dm-shops');
        const file = (doc) => host.setInputFiles('#sd-file', { name: 'goods.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)) });
        await file({ ...MARKET, id: 'desk-goods', stores: [{ id: 'smithy', name: 'Smithy', lists: ['nowhere'] }] }); await says(host, '.sd-said.bad', 'nowhere');
        await file({ ...MARKET, id: 'desk-goods', name: 'Desk goods', stores: [{ id: 'smithy', name: 'Smithy', lists: ['standard'] }] }); await wait(host, () => window.hextable.state.markets.length === 2);
        await press('[data-sd="open"]:text-is("Smithy")'); await wait(host, () => window.hextable.state.shops.length === 3);
        const row = '[data-shop-row="s3"]'; await says(host, row, 'Hidden from players'); await press(`${row} [data-sd="show"]`); await waitShown(host, `${row} [data-sd="all"]`);
        if (await state(phone, (S) => S.shops.length) !== before) throw new Error('a player was sent a shop before it was shown');
        await press(`${row} [data-sd="all"]`); await has(before + 1); await press(`${row} [data-sd="hide"]`); await has(before);
      });

      await run.do('its Edit panel: a price and a count, something added and kept hidden until a second tap, a line taken off, and a place on the map (#2123)', async () => {
        const press = async (sel) => { await host.waitForTimeout(600); await click(sel); }, row = '[data-shop-row="s3"]', name = 'Smoke Lantern';
        // What the phone is told of the Smithy's shelf. Named as data, not as code to build in the page: the page's own policy refuses that once the wait has to look a second time.
        const shelf = (want) => wait(phone, (w) => { const l = window.hextable.state.shops.find((x) => x.name === 'Smithy')?.lines; return !!l && (w.count === undefined || l.length === w.count) && (w.line === undefined || l.some((x) => x.id === w.line && x.price === w.price && x.qty === w.qty)) && (w.named === undefined || l.some((x) => x.name === w.named)) && (w.gone === undefined || !l.some((x) => x.id === w.gone)); }, want, 10000);
        const told = () => phone.evaluate((n) => JSON.stringify(window.hextable.state).includes(n), name);
        await press(`${row} [data-sd="show"]`); await press(`${row} [data-sd="all"]`); await shelf({ count: 3 });
        await press(`${row} [data-sd="edit"]`); await press('[data-sd="line"][data-id="rope"]');
        await host.fill('[data-f="line:price"]', 'cheap'); await press('[data-sd="save"]'); await says(host, '.sd-bad', 'A price reads like');
        await host.fill('[data-f="line:price"]', '2 GP'); await host.fill('[data-f="line:qty"]', '4'); await press('[data-sd="save"]'); await shelf({ line: 'rope', price: 200, qty: 4 });
        await press('[data-sd="adding"]'); await host.fill('[data-f="add:q"]', name); await press('[data-sd="pick"]:not([data-id])'); await host.fill('[data-f="add:price"]', '5 GP'); await press('[data-sd="add"]');
        await says(host, '.sd-lines li:first-child', name); await says(host, '.sd-lines li:first-child', 'Hidden from players');
        await press('.sd-lines li:first-child [data-sd="line"]'); await press('[data-sd="flip"]'); await waitShown(host, '[data-sd="sure"]');
        if (await told()) throw new Error('a player was told of a hidden line before the second tap');
        await press('[data-sd="sure"]'); await shelf({ named: name });
        await press('[data-sd="line"][data-id="longsword"]'); await press('[data-sd="off"]'); await waitShown(host, '[data-off="longsword"]'); await shelf({ gone: 'longsword' });
        await press('[data-sd="tab"][data-id="place"]'); await host.selectOption('[data-f="at"]', 'quay'); await press('[data-sd="place"]'); await wait(host, () => window.hextable.state.shops[2].at?.area === 'quay');
        if (await host.locator(`${row} > .note`).count()) throw new Error('the card still says the store has no place');
        await press(`${row} [data-sd="close"]`); await press(`${row} [data-sd="closeYes"]`); await wait(host, () => window.hextable.state.shops.length === 2);
      });
    } finally { await phoneCtx.close(); await hostCtx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=shop.
export default async function (browser, url) {
  await shop(browser, url);
}
