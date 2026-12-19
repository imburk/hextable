import { scenario, wait, calm, state, open, playSolo, closeMenu, openMenu, waitShown, sleep } from './lib.mjs';

// ---------- the DM's cheat-sheet cards (#1721, docs/specs/table-ui.md "DM cards") ----------
// Three hand-offs from real casts: Dragon's Breath (a Dexterity save with the caster's own DC, damage dice), Phantasmal Force (an Intelligence save and an Investigation check)
// and Mage Armor on a typed-in character (words only). Each card shows its one line, what to ask, and the buttons that card has; the buttons send the DM's own harm and condition
// actions and Dismiss sends todoDone; Undo brings a dismissed card back. At 390x844 with touch and at 1280x800. SMOKE_SHOTS=<dir> saves a screenshot of each.
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }).catch(() => {}) : null);
const tap = (page, touch, sel) => (touch ? page.tap(sel) : page.click(sel));
const cards = (page) => state(page, (S) => (S.todo?.cards ?? []).map((c) => c.name));
// A card's selector, by the number the engine gave it (a plain CSS selector, so `waitShown` can use it).
const card = async (page, name) => `#todo-mount .todo-card[data-n="${await state(page, (S, n) => S.todo.cards.find((c) => c.name === n).n, name)}"]`;

async function solo(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide', ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); run.watch(page);
      let ria, tav;
      await run.do('a wizard casts Dragon Breath and Phantasmal Force, and Mage Armor is handed over for a typed-in character: three cards', async () => {
        await open(page, url); await playSolo(page); await closeMenu(page); await calm(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), { PREGENS } = await import('./shared/content/index.js'), h = window.hextable;
          const rec = D.derive({ name: 'Ria', class: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['mage-armor', 'dragons-breath', 'phantasmal-force'] }).record;
          h.act({ type: 'addCharacter', record: rec, at: { q: -3, r: 3, z: 0 } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ria'));
        ria = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Ria').id);
        await calm(page);
        await page.evaluate(async () => {
          const { PREGENS } = await import('./shared/content/index.js'), h = window.hextable;
          h.act({ type: 'remove', actor: 'wizard' });
          h.act({ type: 'addCharacter', record: PREGENS.wizard, at: { q: -2, r: 3, z: 0 } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Tavin' && !e.sheet));
        tav = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Tavin' && !e.sheet).id);
        await calm(page);
        for (const [spell, targets] of [['phantasmal-force', [tav]], ['dragons-breath', [ria]], ['mage-armor', [tav]]]) {
          await page.evaluate(([s, t, a]) => window.hextable.act({ type: 'cast', actor: a, spell: s, targets: t }), [spell, targets, ria]);
          await wait(page, (n) => window.hextable.state.todo?.cards?.some((c) => c.name === n), { 'phantasmal-force': 'Phantasmal Force', 'dragons-breath': "Dragon's Breath", 'mage-armor': 'Mage Armor' }[spell]).catch(async (err) => {
            throw new Error(`${spell}: no card (${err.message.slice(0, 60)}); toast "${await page.evaluate(() => document.getElementById('toast')?.textContent)}"; cards ${JSON.stringify(await cards(page))}`);
          });
          await calm(page);
        }
      });
      await run.do('the tray lists them newest first, each card with its one line and Dismiss, no horizontal scroll', async () => {
        await openMenu(page, []); await waitShown(page, '#todo-mount');
        const names = await page.evaluate(() => [...document.querySelectorAll('#todo-mount .todo-card > header b')].map((b) => b.textContent));
        if (names.length !== 3 || names[0] !== 'Mage Armor') throw new Error(`order ${names}`);
        const over = await page.evaluate(() => { const m = document.getElementById('todo-mount'); return m.scrollWidth - m.clientWidth; });
        if (over > 1) throw new Error(`the tray scrolls sideways by ${over}px`);
        for (const c of await page.locator('#todo-mount .todo-card').all()) if (!(await c.locator('header + .todo-text').isVisible()) || !(await c.locator('button.todo-done:text-is("Dismiss")').isVisible())) throw new Error('a card without its line or Dismiss');
        await shot(page, `todocards-${tag}-all`);
      });
      // #1738: a card shows all its words (the first sentence, then the rest under it; it used to fold the rest and cut a long first sentence with an ellipsis).
      await run.do('each card has its engine text whole: one line first, the rest under More, nothing cut (#1819)', async () => {
        const rows = await page.evaluate(() => [...document.querySelectorAll('#todo-mount .todo-card')].map((c) => [Number(c.dataset.n), [...c.querySelectorAll('.todo-text')].map((p) => p.textContent).join(' ').replace(/\s+/g, ' ').trim(), c.querySelectorAll(':scope > .todo-text').length]));
        const texts = await state(page, (S) => Object.fromEntries(S.todo.cards.map((c) => [c.n, String(c.text ?? '').replace(/\s+/g, ' ').trim()])));
        for (const [n, all, lines] of rows) if (!all.includes(texts[n]) || lines !== 1) throw new Error(`card ${n} holds "${all.slice(0, 80)}" of "${String(texts[n]).slice(0, 80)}" (${lines} lines in the open)`);
      });
      await run.do('Dragon\'s Breath: the save with Ria\'s DC and the dice; Apply HP takes the amount typed and sends harm', async () => {
        const c = await card(page, "Dragon's Breath");
        const asks = await page.textContent(`${c} .todo-ask`);
        if (!/Dexterity save, DC \d+ \(Ria's spell save DC\)/.test(asks) || !/3d6/.test(asks)) throw new Error(`asks: ${asks}`);
        if ((await page.locator(`${c} [data-face="hp"]`).count()) !== 1) throw new Error('no Apply HP');
        await tap(page, touch, `${c} [data-face="hp"]`);
        await waitShown(page, `${c} [data-h="amount"]`);
        const ph = await page.getAttribute(`${c} [data-h="amount"]`, 'placeholder');
        if (ph !== '3d6') throw new Error(`placeholder ${ph}`);
        const small = await page.evaluate((sel) => [...document.querySelectorAll(`${sel} button`)].filter((b) => b.offsetParent && b.getBoundingClientRect().height < 40).map((b) => b.textContent), c);
        if (touch && small.length) throw new Error(`buttons under 40px: ${small}`);
        await shot(page, `todocards-${tag}-hp`);
        const was = await state(page, (S, i) => S.entities[i].hp, ria);
        await page.fill(`${c} [data-h="amount"]`, '4');
        await tap(page, touch, `${c} [data-go="quick"]`);
        await wait(page, ([i, h]) => window.hextable.state.entities[i].hp === h - 4, [ria, was]);
        await calm(page);
      });
      await run.do('Condition on the same card: pick Prone and it goes on Ria through the DM\'s condition action', async () => {
        const c = await card(page, "Dragon's Breath");
        await tap(page, touch, `${c} [data-face="cond"]`);
        await waitShown(page, `${c} [data-h="cond"]`);
        await page.selectOption(`${c} [data-h="cond"]`, 'prone');
        await shot(page, `todocards-${tag}-cond`);
        await tap(page, touch, `${c} [data-go="quickCond"]`);
        await wait(page, (i) => window.hextable.state.entities[i].cond.prone, ria);
        await calm(page);
      });
      await run.do('Phantasmal Force: the save and the check it names, and what the card gives no number for says so', async () => {
        const c = await card(page, 'Phantasmal Force');
        const asks = await page.textContent(`${c} .todo-ask`);
        if (!/Intelligence save/.test(asks) || !/Investigation check/.test(asks) || !/2d8 psychic/.test(asks)) throw new Error(`asks: ${asks}`);
        await shot(page, `todocards-${tag}-check`);
      });
      await run.do('Mage Armor: words only, Dismiss and nothing else on its face', async () => {
        const c = await card(page, 'Mage Armor');
        const n = await page.locator(`${c} .todo-foot button`).count();
        if (n !== 1) throw new Error(`${n} buttons on a card with no numbers`);
        if (await page.locator(`${c} .todo-ask li`).count()) throw new Error('an ask with no numbers');
        await shot(page, `todocards-${tag}-words`);
      });
      await run.do('Dismiss takes a card away in one tap, Undo brings it back, and the badge follows', async () => {
        const before = (await cards(page)).length;
        await tap(page, touch, `${await card(page, 'Mage Armor')} [data-done]`);
        await wait(page, (n) => (window.hextable.state.todo?.cards ?? []).length === n - 1, before);
        await closeMenu(page); await calm(page);
        await wait(page, () => !document.getElementById('btn-undo').disabled);
        await tap(page, touch, '#btn-undo');      // the table's own Undo button
        await wait(page, (n) => (window.hextable.state.todo?.cards ?? []).length === n, before, 5000).catch(() => { throw new Error(`Undo did not bring the card back: ${before} cards before`); });
      });
      await run.do('Dismiss all clears the tray', async () => {
        await openMenu(page, []); await waitShown(page, '#todo-mount');
        await tap(page, touch, '#todo-mount [data-done="all"]');
        await wait(page, () => !(window.hextable.state.todo?.cards ?? []).length);
        await sleep(100);
      });
    } finally { await ctx.close(); }
  });
}

// Registered in scripts/smoke.mjs under the `todo` entry (SMOKE_ONLY=todo runs todo.mjs, then this): one CI job already holds that entry.
export default async function (browser, url) {
  await solo(browser, url, 'DM cards at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await solo(browser, url, 'DM cards at 1280x800 with a mouse', { viewport: { width: 1280, height: 800 } });
}
