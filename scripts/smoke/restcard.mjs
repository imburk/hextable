import { sleep, scenario, wait, state, waitShown, shown, open, chip, chipPick, openMenu, panelTab, openChar, closeMenu, closePanels, menuStill, calm } from './lib.mjs';

// ---------- the rest card (#1225, N8 of the playability review) ----------
// The DM's Short Rest from the d20 menu's Rest group (and the DM tools' button) opens a card of its own over the map, at the form where each hero's Hit Point Dice are
// spent, not the DM tools' monster list a thousand pixels above it. Solo as the DM at 1280x800 and at 390x844 with touch.
// A level 1 Cleric, for the window a Long Rest opens (#2127).
const LYR = { name: 'Lyr', class: 'cleric', level: 1, abilities: { str: 14, dex: 12, con: 14, int: 10, wis: 16, cha: 8 }, skills: ['insight', 'religion'], choices: { 'divine-order': 'protector' }, spells: ['guidance', 'sacred-flame', 'thaumaturgy', 'bless', 'command', 'healing-word', 'guiding-bolt'] };
// A level 3 Wizard, for copying a spell into the book (#2284).
const WREN = { name: 'Wren', class: 'wizard', level: 3, subclass: 'evoker', abilities: { str: 8, dex: 12, con: 14, int: 16, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['light', 'mending', 'message', 'sleep'], book: ['alarm', 'sleep', 'jump', 'grease', 'shield', 'magic-missile'].map((id) => ({ id, at: 1 })) };
const label0 = (o) => (o.hasTouch ? 'phone' : 'desk');
async function check(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      await open(page, url);
      await page.click('#lobby-solo'); await wait(page, () => window.hextable?.state?.entities);
      const hero = await state(page, (S) => Object.values(S.entities).find((e) => e.side === 'party' && e.kind === 'pc' && e.hitDie && (e.hd ?? 0) > 0)?.id);
      if (!hero) throw new Error('no hero with Hit Point Dice');
      await page.evaluate((id) => window.hextable.act({ type: 'setHp', actor: id, hp: 1 }), hero);
      await wait(page, (id) => window.hextable.state.entities[id].hp === 1, hero);
      const name = await state(page, (S, id) => S.entities[id].name, hero);
      await run.do('#2058: Long rest and Short rest have their own row on DM tools\' first screen, no screen opened', async () => {
        await page.evaluate(() => window.hextable.drawer.open('dm'));
        await waitShown(page, '#dm-rests #dm-rest'); await waitShown(page, '#dm-rests #dm-short-rest'); await menuStill(page);
        const g = await page.evaluate(() => { const r = document.getElementById('dm-rest').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: innerHeight }; });
        if (g.bottom > g.h || g.top < 0) throw new Error(`Long rest needs a scroll: ${JSON.stringify(g)}`);
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/restcard-dmtools-${label0(opts)}.png` });
        await closePanels(page);
      });
      await run.do('Short rest in the Rest group opens the card at the form, with the menu folded', async () => {
        await chip(page, name); await wait(page, () => !document.querySelector('#card').hidden);
        await panelTab(page, 'rest');
        await page.click('#ap-rest [data-row="shortRest"]');
        await waitShown(page, '#dm-short-box'); await waitShown(page, `#sr-${hero}`);
        await waitShown(page, '#drawer', false).catch(() => { throw new Error('the menu is still open behind the rest card'); });
        const g = await page.evaluate((id) => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const c = r('#dm-short-box'), i = r(`#sr-${id}`), go = r('#dm-short-go');
          return { top: c.top, bottom: c.bottom, left: c.left, right: c.right, h: innerHeight, w: innerWidth, inputIn: i.top >= c.top && i.bottom <= c.bottom, goIn: go.bottom <= c.bottom + 1 && go.top >= c.top, goH: go.height }; }, hero);
        if (g.top < 0 || g.bottom > g.h || g.left < 0 || g.right > g.w) throw new Error(`the card is off the screen: ${JSON.stringify(g)}`);
        if (!g.inputIn || g.goH < 44) throw new Error(`the form is not on the card: ${JSON.stringify(g)}`);
        if (!(await page.evaluate((id) => document.elementFromPoint(...(() => { const r = document.getElementById(`sr-${id}`).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })())?.id === `sr-${id}`, hero))) throw new Error('something covers the Hit Dice field');
      });
      await run.do('spending a die takes the rest and heals the hero; the card closes', async () => {
        await page.fill(`#sr-${hero}`, '1');
        await page.click('#dm-short-go');
        await wait(page, (id) => window.hextable.state.entities[id].hp > 1, hero, 25000);
        await waitShown(page, '#dm-short-box', false);
      });
      await run.do('the card closes by its x, and a long rest is on it', async () => {
        await closeMenu(page); await openChar(page); await panelTab(page, 'rest');
        await page.click('#ap-rest [data-row="shortRest"]'); await waitShown(page, '#dm-short-box'); await waitShown(page, '#dm-rest-card-long');
        await page.click('#dm-short-box .rest-x'); await waitShown(page, '#dm-short-box', false);
      });
      // #1255: solo, the DM as everyone opens the rest and spends the hero's dice one at a time from the chip and the Rest group; the DM closes it.
      await run.do('an open rest: the chip, the Rest group row, a die at a time with its result, the chip gives way to the menu, Close the rest', async () => {
        await page.evaluate((id) => window.hextable.act({ type: 'setHp', actor: id, hp: 1 }), hero);
        await wait(page, (id) => window.hextable.state.entities[id].hp === 1, hero);
        await page.evaluate(() => document.querySelector('#dm-short-rest').click()); await waitShown(page, '#dm-short-box');
        await page.check('#sr-open'); await page.click('#dm-short-go');
        await wait(page, () => !!window.hextable.state.restOpen, null, 25000);
        await waitShown(page, '#dm-short-box', false);
        await waitShown(page, '#rest-chip');
        const tap = (sel) => (opts.hasTouch ? page.tap(sel) : page.click(sel));
        // The chip opens the first of those with a die left (the hero spent its only one above).
        const spender = await page.evaluate(() => document.getElementById('rest-chip').dataset.who.split(' ')[0]);
        await page.evaluate((id) => window.hextable.act({ type: 'setHp', actor: id, hp: 1 }), spender);
        await wait(page, (id) => window.hextable.state.entities[id].hp === 1, spender);
        await tap('#rest-chip');
        await waitShown(page, '#drawer'); await waitShown(page, '#ap-rest [data-row="spendHitDie"]');
        if (await shown(page, '#rest-chip')) throw new Error('the chip stays over the menu');
        const label = (await page.textContent('#ap-rest [data-row="spendHitDie"]')).replace(/\s+/g, ' ').trim();
        if (!/Spend a Hit Die \(d\d+/.test(label) || !/HP 1\/\d+/.test(label)) throw new Error(`the row says ${label}`);
        const dice = await state(page, (S, id) => S.entities[id].hd, spender);
        await tap('#ap-rest [data-row="spendHitDie"]');
        await wait(page, ([id, d]) => window.hextable.state.entities[id].hd === d - 1 && window.hextable.state.entities[id].hp > 1, [spender, dice], 25000);
        await wait(page, () => /rolled \d+.*regains \d+ Hit Points/.test(document.getElementById('toast').textContent));
        // The row stays while a die is left, and says it can't when none is (the hero above had one).
        const left = await state(page, (S, id) => S.entities[id].hd, spender);
        if (left > 0 && !(await shown(page, '#ap-rest [data-row="spendHitDie"]'))) throw new Error('the row is gone after a roll with dice left');
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/restcard-open-${label0(opts)}.png` });
        await closeMenu(page);
        await page.evaluate(() => window.hextable.act({ type: 'closeRest' }));
        await wait(page, () => !window.hextable.state.restOpen);
        await waitShown(page, '#rest-chip', false);
        await openChar(page); await panelTab(page, 'rest');
        if (await shown(page, '#ap-rest [data-row="spendHitDie"]')) throw new Error('the row stays after the rest closes');
      });
      // C12: a multiclass hero has Hit Point Dice of two sizes; the card has a field for each, and the rest spends the sizes chosen.
      await run.do('a two-size hero: a field per die size, largest first, and the rest spends those sizes', async () => {
        const sheet = { name: 'Multi Mara', classes: [{ class: 'fighter', level: 3, subclass: 'champion' }, { class: 'rogue', level: 2 }], abilities: { str: 14, dex: 15, con: 14, int: 10, wis: 10, cha: 8 }, skills: ['athletics', 'perception', 'stealth'], choices: { 'fighting-style': 'defense' }, armour: 'chain-mail', shield: true, weapons: ['longsword'] };
        await page.evaluate((sh) => window.hextable.act({ type: 'setSheet', sheet: sh }), sheet);
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Multi Mara'));
        const id = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Multi Mara').id);
        await page.evaluate((i) => window.hextable.act({ type: 'setHp', actor: i, hp: 1 }), id);
        await wait(page, (i) => window.hextable.state.entities[i].hp === 1, id);
        const by = await state(page, (S, i) => S.entities[i].hdBy, id);
        if (!by || by[10] !== 3 || by[8] !== 2) throw new Error(`the hero's dice are ${JSON.stringify(by)}`);
        await closeMenu(page).catch(() => {});
        await page.evaluate(() => document.querySelector('#dm-short-rest').click()); await waitShown(page, '#dm-short-box');
        await waitShown(page, `#sr-${id}-10`); await waitShown(page, `#sr-${id}-8`);
        if (await page.$(`#sr-${id}`)) throw new Error('a plain count field stays beside the size fields');
        const tx = await page.evaluate((i) => [...document.querySelectorAll(`#sr-${i}-10, #sr-${i}-8`)].map((f) => f.parentElement.textContent.trim()), id);
        if (tx[0] !== 'd10 (3 left)' || tx[1] !== 'd8 (2 left)') throw new Error(`the labels say ${JSON.stringify(tx)}`);
        const g = await page.evaluate((i) => { const c = document.querySelector('#dm-short-box').getBoundingClientRect(); return [`#sr-${i}-10`, `#sr-${i}-8`].map((q) => { const r = document.querySelector(q).getBoundingClientRect(); return r.left >= c.left && r.right <= c.right && r.width > 0; }); }, id);
        if (!g[0] || !g[1]) throw new Error('a size field is outside the card');
        if (await page.isChecked('#sr-open')) await page.uncheck('#sr-open');
        await page.fill(`#sr-${id}-10`, '9'); // clamps to the 3 left
        await page.fill(`#sr-${id}-10`, '1'); await page.fill(`#sr-${id}-8`, '2');
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/restcard-sizes-${label0(opts)}.png` });
        await page.click('#dm-short-go');
        await wait(page, (i) => { const e = window.hextable.state.entities[i]; return e.hdBy[10] === 2 && e.hdBy[8] === 0; }, id, 25000);
        await waitShown(page, '#dm-short-box', false);
      });
    } finally { await ctx.close(); }
  });
}
// #1255: a hosted table. The DM opens the rest (ticked by default, a hero has a player); the player's phone gets the chip, spends dice from the Rest group, and loses both
// when the DM closes the rest. The DM's card names who may still spend.
async function table(browser, url) {
  await scenario('rest card at a table: the player spends their own Hit Point Dice', async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      let hero;
      await run.do('host a table, the phone joins and plays a hero, hurt', async () => {
        await open(host, url); await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => window.hextable?.state?.entities);
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(phone, url); await phone.fill('#lobby-name', 'Phone Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await wait(phone, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openMenu(host, 'dm'); await waitShown(host, '#dm');
        await host.click('#dm-table button:has-text("Let in")');
        await waitShown(phone, '#lobby', false);
        await wait(phone, () => window.hextable.state?.entities?.fighter);
        await closeMenu(host);
        await chipPick(phone, 'Play as', 'tap');
        await wait(host, () => Object.values(window.hextable.state.entities).some((e) => e.owner));
        hero = await host.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.owner).id);
        await host.evaluate((id) => window.hextable.act({ type: 'setHp', actor: id, hp: 1 }), hero);
        await wait(phone, (id) => window.hextable.state.entities[id]?.hp === 1, hero);
        if (await shown(phone, '#rest-chip')) throw new Error('a chip with no rest open');
      });
      await run.do('the DM opens the rest from the card, ticked by default; the player gets the chip, not the DM', async () => {
        await host.evaluate(() => document.querySelector('#dm-short-rest').click()); await waitShown(host, '#dm-short-box');
        if (!(await host.isChecked('#sr-open'))) throw new Error('"Let players spend their own Hit Point Dice" is not ticked');
        if (!(await host.isDisabled(`#sr-${hero}`))) throw new Error("the player's hero has a field for the DM");
        await host.click('#dm-short-go');
        await wait(phone, () => !!window.hextable.state.restOpen?.ids?.length, null, 25000);
        await waitShown(phone, '#rest-chip');
        if (process.env.SMOKE_SHOTS) { await sleep(400); await phone.screenshot({ path: `${process.env.SMOKE_SHOTS}/restcard-chip-phone.png` }); }
        if (await shown(host, '#rest-chip')) throw new Error('the DM at a table has the chip');
      });
      await run.do('the chip opens the Rest group; a tap spends one die and says the roll; the row stays; the chip gives way to the menu', async () => {
        await phone.tap('#rest-chip');
        await waitShown(phone, '#drawer'); await waitShown(phone, '#ap-rest [data-row="spendHitDie"]');
        if (await shown(phone, '#rest-chip')) throw new Error('the chip stays over the menu');
        const dice = await state(phone, (S, id) => S.entities[id].hd, hero);
        await phone.tap('#ap-rest [data-row="spendHitDie"]');
        await wait(phone, ([id, d]) => window.hextable.state.entities[id].hd === d - 1 && window.hextable.state.entities[id].hp > 1, [hero, dice], 25000);
        await wait(phone, () => /rolled \d+.*regains \d+ Hit Points/.test(document.getElementById('toast').textContent));
        if (!(await shown(phone, '#ap-rest [data-row="spendHitDie"]'))) throw new Error('no second die offered');
        const r = await phone.evaluate(() => { const b = document.querySelector('#ap-rest [data-row="spendHitDie"]').getBoundingClientRect(); return { w: b.width, h: b.height, vw: innerWidth }; });
        if (r.h < 44 || r.w > r.vw) throw new Error(`the row is ${JSON.stringify(r)}`);
        if (process.env.SMOKE_SHOTS) await phone.screenshot({ path: `${process.env.SMOKE_SHOTS}/restcard-table-phone.png` });
      });
      await run.do('the DM sees the player\'s dice change on the card and closes the rest; the chip and the row go', async () => {
        await host.evaluate(() => document.querySelector('#dm-short-rest').click()); await waitShown(host, '#sr-open-now');
        if (!/still able|Still able|nobody/i.test(await host.textContent('#sr-open-now'))) throw new Error('the card does not say who may spend');
        await host.click('#dm-close-rest');
        await wait(phone, () => !window.hextable.state.restOpen, null, 25000);
        await waitShown(phone, '#rest-chip', false);
        await waitShown(phone, '#ap-rest [data-row="spendHitDie"]', false);
      });
      // #2127 (docs/specs/spells-on-the-sheet.md, Decision 3): a Long Rest opens a window to change spells, for the player who has the character.
      await run.do('after a Long Rest the player\'s Cleric has a line that says so; the sheet\'s list is live; a spell given up needs another; Done changes it, the log says it, and the list is read only', async () => {
        await closeMenu(phone); await closeMenu(host);
        await host.evaluate((sheet) => window.hextable.act({ type: 'setSheet', sheet }), LYR);
        const lyr = await (await wait(phone, () => Object.values(window.hextable.state.entities).find((e) => e.name === 'Lyr')?.id, null, 15000)).jsonValue();
        await host.evaluate(([id, h]) => { const x = window.hextable.state.entities[h]; window.hextable.act({ type: 'claim', entity: id, user: x.owner, userName: x.ownerName }); }, [lyr, hero]);
        await wait(phone, (id) => !!window.hextable.state.entities[id].owner, lyr, 15000);
        await host.evaluate(() => window.hextable.act({ type: 'rest' }));
        await wait(phone, (id) => window.hextable.state.entities[id].respell?.after === 'long', lyr, 25000);
        await calm(phone);
        await phone.evaluate((id) => window.hextable.select(id), lyr); await openChar(phone); await waitShown(phone, '#c-level .lu-spells');
        const line = await phone.textContent('#c-level .lu-spells'), h = await phone.$eval('#c-level .lu-spells', (b) => b.getBoundingClientRect().height);
        if (line !== 'After your Long Rest you may change your prepared spells.' || h < 44) throw new Error(`the line says "${line}" and is ${h} px high`);
        await phone.tap('#c-level .lu-spells'); await waitShown(phone, '#cs-spell-done');
        const seen = await phone.evaluate(() => { const top = document.querySelector('#cs-spells .sp-bar').getBoundingClientRect().bottom + 34, end = document.getElementById('cs-spell-done').getBoundingClientRect().top - 4, i = document.querySelector('#cs-spells .ibtn').getBoundingClientRect(); return { rows: [...document.querySelectorAll('#cs-spells .sp-row')].filter((x) => { const r = x.getBoundingClientRect(); return r.top >= top && r.bottom <= end; }).length, ends: [...document.querySelectorAll('#cs-spells .sp-row')].slice(0, 3).map((x) => Math.round(end - x.getBoundingClientRect().bottom)), w: i.width, h: i.height }; });
        if (seen.rows < 2 || seen.w < 43.5 || seen.h < 43.5) throw new Error(`the opened list: ${JSON.stringify(seen)}`);
        if (process.env.SMOKE_SHOTS) await phone.screenshot({ path: `${process.env.SMOKE_SHOTS}/restcard-spells-open-phone.png` });
        await host.evaluate((id) => { window.hextable.select(id); window.hextable.act({ type: 'setHp', actor: id, hp: 9 }); }, lyr);
        const tapIn = async (id) => { await phone.$eval(`#cs-spell-class-cleric-${id}`, (e) => { const l = document.getElementById('ap-list'), a = l.getBoundingClientRect(); l.scrollTop += e.getBoundingClientRect().top - a.top - a.height / 2; }); await phone.tap(`#cs-spell-class-cleric-${id}`); };
        await tapIn('command');
        await wait(phone, () => { const b = document.getElementById('cs-spell-done'); return b.disabled && b.textContent === 'Choose 1 more first'; });
        await tapIn('sanctuary');
        await wait(phone, () => !document.getElementById('cs-spell-done').disabled);
        // The DM gives her a ring and opens her Level up meanwhile: her taps stay, and the level-up takes the spells she then chooses.
        await host.evaluate((id) => window.hextable.act({ type: 'give', actor: id, item: 'ring-of-protection' }), lyr);
        await wait(phone, (id) => JSON.stringify(window.hextable.state.entities[id].sheet).includes('ring-of-protection'), lyr, 15000);
        if (!(await phone.evaluate(() => document.querySelector('#cs-spell-class-cleric-sanctuary').getAttribute('aria-checked') === 'true' && document.querySelector('#cs-spell-class-cleric-command .box').classList.contains('gone')))) throw new Error('what was tapped is gone after the DM gave an item');
        await host.evaluate(() => window.hextable.drawer.open('dm')); await wait(host, () => !document.getElementById('qb-levelup').disabled); await host.evaluate(() => document.getElementById('qb-levelup').click()); await waitShown(host, '#qb');
        const g = await phone.evaluate(() => { const r = document.getElementById('cs-spell-done').getBoundingClientRect(), b = document.querySelector('#cs-spells .sp-bar').getBoundingClientRect(); return { h: r.height, top: r.top, bottom: r.bottom, vh: innerHeight, bar: b.top, over: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.id }; });
        if (g.h < 44 || g.bottom > g.vh || g.over !== 'cs-spell-done' || g.bar < 0) throw new Error(`Done or the bar is not on the screen: ${JSON.stringify(g)}`);
        if (process.env.SMOKE_SHOTS) await phone.screenshot({ path: `${process.env.SMOKE_SHOTS}/restcard-spells-phone.png` });
        await phone.tap('#cs-spell-done');
        await wait(phone, (id) => { const e = window.hextable.state.entities[id]; return !e.respell && e.sheet.spells.includes('sanctuary') && !e.sheet.spells.includes('command'); }, lyr, 15000);
        await waitShown(phone, '#cs-spell-done', false); await waitShown(phone, '#cs-spells.still');
        if (await phone.$('#c-level .lu-spells')) throw new Error('the line stays after Done');
        await wait(host, () => /spells were changed meanwhile/.test(document.getElementById('toast').textContent), null, 15000);
        await host.click('#qb-save'); await wait(host, (id) => { const e = window.hextable.state.entities[id]; return e.level === 2 && e.sheet.spells.includes('sanctuary'); }, lyr, 15000);
        await waitShown(host, '#qb', false);
        await host.evaluate(() => window.hextable.drawer.open('log/log'));
        await wait(host, () => [...document.querySelectorAll('#log-list .lg-line')].some((l) => /^Lyr changes spells after a Long Rest: Sanctuary in place of Command\./.test(l.textContent)));
      });
      // #2284 (spells-on-the-sheet.md, SS5): a player asks to copy a found spell into the spellbook, the DM allows it on the to-do card.
      await run.do('the player\'s Wizard asks to copy a spell from the sheet; the DM allows it on the card; the gold and the hours go and the spell is in the book', async () => {
        await closeMenu(phone); await closeMenu(host);
        await host.evaluate((sheet) => window.hextable.act({ type: 'setSheet', sheet }), { ...WREN, items: [{ id: 'i1', item: 'spell-scroll', spell: 'mage-armor' }] });
        const wren = await (await wait(phone, () => Object.values(window.hextable.state.entities).find((e) => e.name === 'Wren')?.id, null, 15000)).jsonValue();
        await host.evaluate(([id, h]) => { const x = window.hextable.state.entities[h]; window.hextable.act({ type: 'claim', entity: id, user: x.owner, userName: x.ownerName }); window.hextable.act({ type: 'give', actor: id, coins: { gp: 120 } }); }, [wren, hero]);
        await wait(phone, (id) => !!window.hextable.state.entities[id].owner && window.hextable.state.entities[id].coins?.gp === 120, wren, 15000);
        await calm(phone);
        await phone.evaluate((id) => window.hextable.select(id), wren); await openChar(phone); await panelTab(phone, 'sheet');
        const show = (sel) => phone.$eval(sel, (e) => { const l = document.getElementById('ap-list'), a = l.getBoundingClientRect(); l.scrollTop += e.getBoundingClientRect().top - a.top - a.height / 3; });
        await waitShown(phone, '#cs-copy-open'); await show('#cs-copy-open'); await phone.tap('#cs-copy-open');
        // #2336: a held scroll's spell is first and ticked; the DM reads what Allow uses and risks beside it, on a PC and at a phone's size, and refuses.
        await show('#cs-copy-spell');
        const first = await phone.$eval('#cs-copy-spell', (x) => x.options[1].textContent);
        if (first !== 'Mage Armor (lvl 1): 2 hours, 50 GP · Spell Scroll held') throw new Error(`the first row says "${first}"`);
        await phone.selectOption('#cs-copy-spell', 'mage-armor');
        if (!(await phone.isChecked('#cs-copy-scroll'))) throw new Error('the scroll is not ticked');
        await show('#cs-copy-go'); await phone.tap('#cs-copy-go'); await waitShown(phone, '#cs-copy-waits');
        await openMenu(host, []);
        for (const [w, h] of [[1280, 800], [390, 844]]) {
          await host.setViewportSize({ width: w, height: h });
          await waitShown(host, '#todo-mount .todo-card .sp-risk', true, 15000); await menuStill(host);
          await host.$eval('#todo-mount .todo-card .sp-copy', (e) => e.scrollIntoView({ block: 'center' }));
          const c = await host.$$eval('#todo-mount .todo-card .sp-copy > *, #todo-mount .todo-card .sp-tick', (l) => l.map((x) => { const r = x.getBoundingClientRect(); return { left: r.left, right: r.right, w: innerWidth }; }));
          if (c.some((r) => r.left < 0 || r.right > r.w)) throw new Error(`the card does not fit at ${w}: ${JSON.stringify(c)}`);
          const said = await host.textContent('#todo-mount .todo-card .sp-copy');
          if (!/Allow uses Wren's Spell Scroll of Mage Armor: an Arcana check against DC 11\. The scroll is destroyed either way.*Do not charge the gold.*Take no time/.test(said)) throw new Error(`the card says "${said}"`);
          if (process.env.SMOKE_SHOTS) await host.screenshot({ path: `${process.env.SMOKE_SHOTS}/restcard-copy-scroll-${w}.png` });
        }
        await host.setViewportSize({ width: 1280, height: 800 });
        await host.locator('#todo-mount .todo-card .sp-copy button', { hasText: 'Refuse' }).click();
        await waitShown(phone, '#cs-copy-waits', false); await closeMenu(host);
        await show('#cs-copy-spell'); await phone.selectOption('#cs-copy-spell', 'misty-step');
        const row = await phone.$eval('#cs-copy-spell', (x) => x.options[x.selectedIndex].textContent);
        if (row !== 'Misty Step (lvl 2): 4 hours, 100 GP') throw new Error(`the row says "${row}"`);
        const g = await phone.$$eval('#cs-copy button, #cs-copy select, #cs-copy .sp-tick', (l) => l.map((x) => { const r = x.getBoundingClientRect(); return { h: r.height, left: r.left, right: r.right, w: innerWidth }; }));
        if (g.some((r) => r.h < 43.5 || r.left < 0 || r.right > r.w)) throw new Error(`the picker does not fit: ${JSON.stringify(g)}`);
        await show('#cs-copy-go');
        if (process.env.SMOKE_SHOTS) await phone.screenshot({ path: `${process.env.SMOKE_SHOTS}/restcard-copy-phone.png` });
        await phone.tap('#cs-copy-go');
        await waitShown(phone, '#cs-copy-waits');
        await openMenu(host, []);
        await waitShown(host, '#todo-mount .todo-card .sp-copy button.primary', true, 15000); await menuStill(host);
        if (process.env.SMOKE_SHOTS) await host.screenshot({ path: `${process.env.SMOKE_SHOTS}/restcard-copy-card-desk.png` });
        const clock = await state(host, (S) => S.clock);
        await host.click('#todo-mount .todo-card .sp-copy button.primary');
        await wait(phone, ([id, t]) => { const S = window.hextable.state, e = S.entities[id]; return e.coins?.gp === 20 && S.clock === t + 240 && e.sheet.book.some((x) => x.id === 'misty-step' && x.copied) && !e.sheet.copying; }, [wren, clock], 25000);
        await waitShown(phone, '#cs-copy-waits', false);
        await waitShown(host, '#todo-mount .todo-card .sp-copy', false);
      });
    } finally { await hostCtx.close(); await phoneCtx.close(); }
  });
}
export default async function (browser, url) {
  await check(browser, url, 'rest card at 1280x800', { viewport: { width: 1280, height: 800 } });
  await check(browser, url, 'rest card at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await table(browser, url);
}
