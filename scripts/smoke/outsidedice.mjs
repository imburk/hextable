import { sleep, scenario, wait, state, shown, waitShown, open, playSolo, closeMenu, openMenu, openTab, placeBeside, chip, chipPick, passTo, closePanels } from './lib.mjs';

// ---------- outside dice: the faces of a player's own dice, typed (docs/specs/outside-dice.md, stage O3; #2239) ----------
// A DM at a desk and a player on a phone. With the rule off nothing shows. The DM turns it on; the player ticks on their sheet what they roll; they attack, type the d20, then the
// damage after the hit, and both screens show the same result marked as rolled at the table. Then the DM's second look (Accept), "Use the game's dice", a question left at the shortest wait
// until the server's clock lapses it (stage O2), and solo, with no clock.
const DESK = { viewport: { width: 1280, height: 800 } };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const shot = async (page, name) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }); };
const ARMED = 700;      // the card takes no tap for its first 600 ms
const idle = (p) => wait(p, () => window.hextable.waiting === 0 && !window.hextable.timeline.busy(), null, 20000);

// The card as it stands on this screen: inside the window, clear of the turn chip, every key and button whole and big enough for a thumb, nothing in it to scroll.
async function cardFits(page, { key = 44, words = 'the card' } = {}) {
  const got = await page.evaluate(() => {
    const r = (x) => { const b = x.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, w: b.width, h: b.height }; };
    const card = document.querySelector('#di .di-card'), body = card.querySelector('.di-body'), chip = document.getElementById('turn-chip');
    return { card: r(card), vw: innerWidth, vh: innerHeight, scrolls: body.scrollHeight - body.clientHeight, chip: chip && !chip.hidden && chip.getClientRects().length ? r(chip) : null,
      keys: [...card.querySelectorAll('.di-pad button')].map(r), buttons: [...card.querySelectorAll('.di-foot button, .di-slot')].map(r),
      send: r(card.querySelector('.di-send, [data-do="accept"]')),
      dock: ['btn-menu', 'turn-end'].map((id) => document.getElementById(id)).filter((x) => x && !x.hidden && x.getClientRects().length).map(r) };
  });
  const bad = (why) => { throw new Error(`${words} ${why}: ${JSON.stringify({ card: got.card, vw: got.vw, vh: got.vh, scrolls: got.scrolls, chip: got.chip, send: got.send })}`); };
  if (got.card.top < 0 || got.card.left < 0 || got.card.right > got.vw + 0.5 || got.card.bottom > got.vh + 0.5) bad('runs off the screen');
  if (got.chip && got.card.top < got.chip.bottom) bad('covers the turn chip');
  // A phone held upright: the dock (the die, End turn) stays in view under the card.
  if (got.vw < 900 && got.vh > 500 && got.dock.some((b) => b.top > got.vh / 2 && got.card.bottom > b.top + 0.5)) bad(`covers the dock ${JSON.stringify(got.dock)}`);
  if (got.scrolls > 1) bad('has to be scrolled');
  if (got.send.bottom > got.vh) bad('hides Send');
  if ([...got.keys, ...got.buttons].some((b) => b.h < key - 0.5 || b.w < key - 0.5)) bad(`has a button under ${key} px`);
}
// Taps `face` for every die still empty, then nothing more.
async function fill(page, face, touch) {
  const send = page.locator('#di .di-send');
  for (let i = 0; i < 40 && await send.isDisabled(); i++) await page.locator(`#di [data-face="${face}"]`)[touch ? 'tap' : 'click']();
}
const marked = (page) => page.$$eval('#log-list .lg-line', (els) => els.filter((x) => x.querySelector('.di-mark')).map((x) => ({ text: x.firstChild.textContent, mark: x.querySelector('.di-mark').textContent })));

async function table(browser, url) {
  await scenario('outside dice: a phone types its own dice, both screens show the result', async (run) => {
    const hostCtx = await browser.newContext(DESK), phoneCtx = await browser.newContext(PHONE);
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      let code, hero, name, foe;

      await run.do('host a table; a phone joins and plays a fighter', async () => {
        await open(host, url);
        await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => window.hextable?.state?.entities);
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(phone, url);
        await phone.fill('#lobby-name', 'Phone Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await wait(phone, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(host, 'dm'); await waitShown(host, '#dm');
        await host.click('#dm-table button:has-text("Let in")');
        await waitShown(phone, '#lobby', false);
        await wait(phone, () => window.hextable.state?.entities?.fighter);
        await closeMenu(host);
        hero = 'fighter';
        name = await state(phone, (S) => S.entities.fighter.name);
        await chipPick(phone, `Play as ${name}`, 'tap');
        await wait(host, (h) => !!window.hextable.state.entities[h].owner, hero);
        foe = await host.evaluate(() => {
          document.getElementById('dm-auto').checked = false;
          return Object.values(window.hextable.state.entities).filter((e) => e.side === 'foe' && e.hp > 0 && !e.hidden && e.actions?.length)[0].id;
        });
      });

      await run.do('with the rule off, no screen says anything of dice but the DM\'s choice', async () => {
        await openMenu(host, 'dm/rules');
        await waitShown(host, '#dm-outside');
        for (const id of ['#dm-outside-wait', '#dm-outside-lapse', '#dm-outside-check']) if (await shown(host, id)) throw new Error(`${id} is offered with the rule off`);
        await openMenu(phone, 'sheet');
        await waitShown(phone, '#sheet');
        if (await phone.$('#sheet-dice')) throw new Error('the sheet offers own dice with the rule off');
        await openMenu(phone, 'log');
        if (await phone.$('#log-chips [data-kind="outside"]')) throw new Error('the log has a Rolled outside chip with the rule off');
        await closeMenu(phone);
      });

      await run.do('the DM turns it on; the phone ticks what it rolls on its sheet', async () => {
        await host.selectOption('#dm-outside', 'players');
        await wait(phone, () => window.hextable.state.settings.outsideDice === 'players');
        await waitShown(host, '#dm-outside-wait');
        await shot(host, 'dm-rules');
        // #2244: the message is tapped to reach the ticks, and the head of the character's page has a button there too.
        await wait(phone, () => /Tap here to choose your rolls/.test(document.querySelector('#toast.di-tap:not([hidden])')?.textContent ?? ''));
        await shot(phone, 'phone-told');
        await phone.locator('#toast').tap();
        await waitShown(phone, '#sheet-dice');
        const inView = () => { const r = document.querySelector('#sheet-dice')?.getBoundingClientRect(); return !!r && r.top >= 0 && r.top < innerHeight - 100; };
        await wait(phone, inView);
        await closeMenu(phone);
        await openMenu(phone, 'sheet');
        await phone.evaluate(() => { document.getElementById('ap-list').scrollTop = 0; });
        await waitShown(phone, '#c-dice');
        await shot(phone, 'phone-head');
        await phone.locator('#c-dice').tap();
        await wait(phone, inView);
        for (const k of ['attack', 'damage', 'check']) {
          await phone.locator(`#sheet-dice [data-dice-kind="${k}"]`).tap();
          await wait(phone, ([h, kind]) => window.hextable.state.entities[h].dice?.kinds.includes(kind), [hero, k]);
          await wait(phone, (kind) => document.querySelector(`#sheet-dice [data-dice-kind="${kind}"]`)?.checked, k);
        }
        await phone.locator('#sheet-dice').scrollIntoViewIfNeeded();
        await shot(phone, 'phone-sheet');
        await closeMenu(phone);
      });

      await run.do('a fight, the fighter beside a goblin, the fighter\'s turn: the turn order marks the hand-rolled hero', async () => {
        await placeBeside(host, hero, foe);
        await host.evaluate((h) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[h].pos }), hero);
        await wait(host, () => !!window.hextable.state.encounter);
        await passTo(host, hero);
        await wait(phone, (h) => { const E = window.hextable.state.encounter; return E?.order[E.turn]?.id === h; }, hero);
        await idle(phone);
        await openMenu(phone, 'turns');
        await wait(phone, () => /Rolls own dice: attacks, damage, checks/.test(document.querySelector('#tracker .tr-own')?.textContent ?? ''));
        await shot(phone, 'phone-turns');
        await closeMenu(phone);
        await idle(host);
      });

      await run.do('the attack: the phone is asked for a d20, the pad fits, the DM sees a line', async () => {
        await phone.evaluate(([h, f]) => { const e = window.hextable.state.entities[h]; window.hextable.act({ type: 'attack', actor: h, target: f, attack: e.attacks[0].id }); }, [hero, foe]);
        await waitShown(phone, '#di .di-entry', true, 15000);
        await idle(phone);
        const why = await phone.textContent('#di .di-why');
        if (!/Roll 1d20 \+ \d+\./.test(why)) throw new Error(`the question reads: ${why}`);
        if (!/The game adds \+\d+ itself/.test(await phone.textContent('#di .di-bonus'))) throw new Error('the bonus is not shown');
        // The countdown is what the server's clock says (stage O2).
        await wait(phone, () => /^\d:\d\d left$/.test(document.querySelector('#di .di-time').textContent), null, 8000);
        await cardFits(phone);
        await shot(phone, 'phone-d20');
        await waitShown(host, '#di .di-bar', true, 10000);
        await shot(host, 'desk-bar');
        if (!(await phone.locator('#di .di-send').isDisabled())) throw new Error('Send is open with no die entered');
      });

      await run.do('#2430: Look folds the question into a line; the sheet opens under it; Back brings the same question', async () => {
        await sleep(ARMED);
        await phone.locator('#di [data-do="fold"]').tap();
        await waitShown(phone, '#di .di-bar');
        await openMenu(phone, 'sheet');
        await waitShown(phone, '#sheet');
        await waitShown(phone, '#di .di-bar');
        await shot(phone, 'phone-folded');
        await closeMenu(phone);
        await phone.locator('#di [data-do="unfold"]').tap();
        await waitShown(phone, '#di .di-entry');
        if (!(await phone.evaluate(() => !!window.hextable.state.prompt))) throw new Error('folding answered the question');
        await cardFits(phone);
      });

      await run.do('a 20 and Send: the damage is asked, its dice doubled, with what the attack did', async () => {
        await sleep(ARMED);
        await phone.locator('#di [data-face="20"]').tap();
        await phone.locator('#di .di-send').tap();
        await wait(phone, () => /damage/i.test(document.querySelector('#di h2')?.textContent ?? ''), null, 15000);
        const why = await phone.textContent('#di .di-why');
        if (!/Critical hit: the dice are doubled/.test(why)) throw new Error(`the damage question reads: ${why}`);
        if (!/Hit|hit/.test(await phone.textContent('#di .di-sofar'))) throw new Error('the card does not say the attack hit');
        await idle(phone);
        await cardFits(phone);
      });

      // #2244: the DM's Undo says what it takes back, and the player whose roll goes is told.
      await run.do('the DM takes back the last roll, then the whole attack: the button says which, the phone says the DM did', async () => {
        const undo = '#di .di-bar-undo', says = (re) => wait(host, ([q, r]) => new RegExp(r).test(document.querySelector(q)?.textContent ?? ''), [undo, re], 15000);
        await says('^Take back the last roll$');
        await shot(host, 'desk-undo-roll');
        await host.click(undo);
        await wait(phone, () => /The DM took your roll back\. Enter this one again\./.test(document.querySelector('#di .di-again')?.textContent ?? ''), null, 15000);
        await shot(phone, 'phone-taken-back');
        await says('^Take back the whole attack$');
        await host.click(undo);
        await waitShown(phone, '#di', false, 15000);
        await wait(phone, () => /^The DM took your roll back/.test(document.querySelector('#toast:not([hidden])')?.textContent ?? ''), null, 15000);
        await shot(phone, 'phone-taken-whole');
        await idle(host); await idle(phone);
        for (let i = 0; i < 2; i++) { await host.evaluate(() => document.getElementById('dm-redo').click()); await idle(host); await sleep(300); }
        await wait(phone, () => /damage/i.test(document.querySelector('#di h2')?.textContent ?? ''), null, 15000);
        await idle(phone);
      });

      let typed;
      await run.do('each tap goes to the next die, one is put right, and the result is the same on both screens, marked', async () => {
        await sleep(ARMED);
        const slots = await phone.locator('#di .di-slot').count();
        if (slots < 2) throw new Error(`a critical hit asked for ${slots} die`);
        await fill(phone, 1, true);
        const sides = await phone.$$eval('#di .di-slot', (els) => els.map((x) => x.textContent));
        if (sides.some((x) => x !== '1')) throw new Error(`the taps did not go die by die: ${sides.join()}`);
        await phone.locator('#di .di-slot[data-slot="0"]').tap();
        await phone.locator('#di [data-face="3"]').tap();
        typed = 3 + (slots - 1);
        await shot(phone, 'phone-damage');
        const before = await state(host, (S, f) => S.entities[f].hp, foe);
        await host.evaluate(() => { const d = window.hextable.dice, play = d.play.bind(d); window.diSeen = []; d.play = (g) => { window.diSeen.push(...g.map((x) => ({ type: x.type, still: !!x.still, out: x.out }))); return play(g); }; });
        await phone.locator('#di .di-send').tap();
        // The dice are shown before the update is: the pictures are taken while they lie there, and the card has left them the screen.
        await wait(host, () => window.hextable.dice.busy && window.diSeen.length > 0, null, 15000);
        // Neither screen keeps a card over the dice.
        if (await host.evaluate(() => window.hextable.dice.busy && !document.getElementById('di').hidden)) throw new Error('the desk\'s card stands over the typed dice');
        await shot(host, 'desk-still-dice');
        await waitShown(phone, '#di', false, 15000);
        await shot(phone, 'phone-still-dice');
        await wait(host, ([f, hp]) => window.hextable.state.entities[f].hp < hp, [foe, before], 15000);
        const thrown = await host.evaluate(() => window.diSeen);
        const still = thrown.filter((g) => g.type === 'attack' || g.type === 'damage');
        if (still.length !== 2 || still.some((g) => !g.still || !/typed/.test(g.out ?? ''))) throw new Error(`the typed dice were not laid still with their mark: ${JSON.stringify(thrown)}`);
        await idle(host); await idle(phone);
        await openMenu(phone, 'log'); await openMenu(host, 'log');
        const damage = async (page) => (await marked(page)).filter((l) => /damage/.test(l.text));
        const [mine, desk] = [await damage(phone), await damage(host)];
        if (mine.length !== 1 || desk.length !== 1) throw new Error(`marked damage lines: phone ${JSON.stringify(mine)}, host ${JSON.stringify(desk)}`);
        if (mine[0].text !== desk[0].text) throw new Error(`the two screens differ: ${mine[0].text} / ${desk[0].text}`);
        for (const l of [mine[0], desk[0]]) if (l.mark !== 'rolled at the table, typed') throw new Error(`the mark reads: ${l.mark}`);
        const faces = await host.$$eval('#log-list .lg-line', (els) => els.filter((x) => x.querySelector('.di-mark') && /damage/.test(x.textContent)).flatMap((x) => [...x.querySelectorAll('.dg')].map((d) => Number(d.textContent))));
        if (faces.reduce((a, b) => a + b, 0) !== typed) throw new Error(`the faces on the desk are ${faces.join()} and ${typed} was typed`);
        await shot(host, 'desk-log'); await shot(phone, 'phone-log');
        await phone.locator('#log-chips [data-kind="outside"]').tap();
        await wait(phone, () => { const l = [...document.querySelectorAll('#log-list .lg-line')]; return l.length > 0 && l.every((x) => x.querySelector('.di-mark')); });
        await phone.locator('#log-chips [data-kind="outside"]').tap();
        await closeMenu(phone); await closeMenu(host);
      });

      await run.do('the DM accepts each roll: the phone waits, the desk sees the faces and accepts', async () => {
        await host.evaluate(() => window.hextable.act({ type: 'endEncounter' }));
        await wait(host, () => !window.hextable.state.encounter);
        await idle(host);
        await openMenu(host, 'dm/rules');
        await host.selectOption('#dm-outside-check', 'dm');
        await wait(phone, () => window.hextable.state.settings.outsideCheck === 'dm');
        await closeMenu(host);
        await idle(phone);
        await phone.evaluate((h) => window.hextable.act({ type: 'check', actor: h, skill: 'athletics' }), hero);
        await waitShown(phone, '#di .di-entry', true, 15000);
        await sleep(ARMED);
        await phone.locator('#di [data-face="14"]').tap();
        await phone.locator('#di .di-send').tap();
        await wait(phone, () => /Sent\. The DM is looking/.test(document.querySelector('#di .di-bar')?.textContent ?? ''), null, 10000);
        if (await phone.$('#di [data-do="game"]')) throw new Error('sent dice can still be taken back');
        await waitShown(host, '#di .di-check', true, 10000);
        if (await host.textContent('#di .di-faces b') !== '14') throw new Error('the desk does not show the face sent');
        await cardFits(host, { words: "the DM's card" });
        if (!/^Take back what was sent$/.test(await host.textContent('#di .di-undo')) || !/^Ask again/.test(await host.textContent('#di .di-row button'))) throw new Error('the DM\'s card does not offer Ask again first, or Undo says otherwise');
        await shot(host, 'desk-accept');
        await sleep(ARMED);
        await host.click('#di [data-do="accept"]');
        await waitShown(phone, '#di', false, 15000);
        await waitShown(host, '#di', false, 15000);
      });

      await run.do('"Use the game\'s dice" is one tap, and the log says it was taken', async () => {
        await idle(phone);
        await phone.evaluate((h) => window.hextable.act({ type: 'check', actor: h, skill: 'athletics' }), hero);
        await waitShown(phone, '#di .di-entry', true, 15000);
        await sleep(ARMED);
        // Where the pad stood takes the next tap for a moment after the card goes, not the map under it: looked at the instant the guard is put there.
        await phone.evaluate(() => {
          const b = document.querySelector('#di .di-pad button').getBoundingClientRect(), x = b.left + b.width / 2, y = b.top + b.height / 2;
          new MutationObserver((_, o) => { if (!document.getElementById('di-guard') || !document.getElementById('di').hidden) return; window.diUnder = document.elementFromPoint(x, y)?.id; o.disconnect(); }).observe(document.body, { childList: true, subtree: true });
        });
        await phone.locator('#di [data-do="game"]').tap();
        await waitShown(phone, '#di', false, 15000);
        await wait(phone, () => window.diUnder === 'di-guard' && !document.getElementById('di-guard'), null, 8000);
        await idle(phone); await idle(host);
        await openMenu(host, 'log');
        await wait(host, () => [...document.querySelectorAll('#log-list .di-mark')].some((x) => x.textContent === "took the game's dice"));
        await shot(host, 'desk-took');
        await closeMenu(host);
      });

      await run.do('at the shortest wait, a question nobody answers counts down on both screens and lapses to the game\'s dice', async () => {
        await openMenu(host, 'dm/rules');
        await host.selectOption('#dm-outside-wait', '30');
        await wait(phone, () => window.hextable.state.settings.outsideWait === 30);
        await closeMenu(host);
        await idle(phone);
        await phone.evaluate((h) => window.hextable.act({ type: 'check', actor: h, skill: 'athletics' }), hero);
        await waitShown(phone, '#di .di-entry', true, 15000);
        await wait(phone, () => /^0:(30|[12]\d) left$/.test(document.querySelector('#di .di-time').textContent), null, 8000);
        await wait(host, () => /^0:\d\d left$/.test(document.querySelector('#di .di-bar .di-time')?.textContent ?? ''), null, 8000);
        const first = await phone.textContent('#di .di-time');
        await wait(phone, (was) => { const now = document.querySelector('#di .di-time')?.textContent ?? ''; return now !== '' && now < was; }, first, 8000);
        await waitShown(phone, '#di', false, 45000);
        await waitShown(host, '#di', false, 15000);
        await idle(phone); await idle(host);
        await openMenu(host, 'log');
        await wait(host, (who) => [...document.querySelectorAll('#log-list .lg-line')].some((x) => x.textContent.includes(`${who}'s wait ran out: the game rolls.`)), name);
        await wait(host, () => [...document.querySelectorAll('#log-list .di-mark')].some((x) => x.textContent === "the wait ran out: the game's dice"));
        await shot(host, 'desk-lapsed');
        await closeMenu(host);
      });

      await run.do('a player who joins now reads that the table lets them roll their own dice', async () => {
        const ctx = await browser.newContext(PHONE);
        try {
          const late = await ctx.newPage();
          run.watch(late, ' (late phone)');
          await open(late, url);
          await late.fill('#lobby-name', 'Late Player'); await late.fill('#lobby-code', code); await late.click('#lobby-join');
          await wait(late, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
          await openTab(host, 'dm'); await waitShown(host, '#dm');
          await host.click('#dm-table button:has-text("Let in")');
          await waitShown(late, '#pick-dice', true, 15000);
          if (!/This table lets you roll your own dice\. Rolls you enter are marked in the log\./.test(await late.textContent('#pick-dice'))) throw new Error('the joining line reads otherwise');
          await shot(late, 'phone-join');
          await closeMenu(host);
        } finally { await ctx.close(); }
      });
    } finally { await hostCtx.close(); await phoneCtx.close(); }
  });
}

// Solo: the one at the device is the DM and the only one asked. No clock.
async function solo(browser, url, label, opts, shots) {
  await scenario(label, async (run) => {
    const ctx = await browser.newContext(opts), touch = !!opts.hasTouch;
    try {
      const page = await ctx.newPage();
      run.watch(page);
      await run.do('a solo game turns own dice on: off or on, and no wait is asked', async () => {
        await open(page, url); await playSolo(page);
        await openMenu(page, 'dm/rules');
        await waitShown(page, '#dm-outside');
        const choices = await page.$$eval('#dm-outside option', (els) => els.map((x) => x.value));
        if (choices.join() !== 'off,everyone') throw new Error(`solo is offered ${choices.join()}`);
        await page.selectOption('#dm-outside', 'everyone');
        await wait(page, () => window.hextable.state.settings.outsideDice === 'everyone');
        if (await shown(page, '#dm-outside-wait')) throw new Error('solo is asked how long to wait');
        await closePanels(page);
      });
      await run.do('tick checks on the fighter\'s sheet, make one, type it', async () => {
        const name = await state(page, (S) => S.entities.fighter.name);
        await chip(page, name);
        await openMenu(page, 'sheet');
        await waitShown(page, '#sheet-dice');
        await page.locator('#sheet-dice [data-dice-kind="check"]')[touch ? 'tap' : 'click']();
        await wait(page, () => window.hextable.state.entities.fighter.dice?.kinds.includes('check'));
        await closeMenu(page); await idle(page);
        await page.evaluate(() => window.hextable.act({ type: 'check', actor: 'fighter', skill: 'athletics' }));
        await waitShown(page, '#di .di-entry', true, 15000);
        if (await page.textContent('#di .di-time') !== '') throw new Error('solo draws a countdown');
        await cardFits(page);
        await shot(page, shots);
        await sleep(ARMED);
        if (touch) { await page.locator('#di [data-face="17"]').tap(); await page.locator('#di .di-send').tap(); }
        else { await page.keyboard.press('1'); await page.keyboard.press('7'); await page.keyboard.press('Enter'); await page.keyboard.press('Enter'); }
        await waitShown(page, '#di', false, 15000);
        await idle(page);
        await openMenu(page, 'log');
        await wait(page, () => [...document.querySelectorAll('#log-list .lg-line')].some((x) => x.querySelector('.di-mark')?.textContent === 'rolled at the table, typed' && x.querySelector('.dg')?.textContent === '17'));
        await closeMenu(page);
      });
      // A solo table applies an answer at once, so the damage card opens from inside the tap that sent the attack's d20: it has to open fresh.
      await run.do('solo, a chain: an attack typed, then its damage card with every button, typed too', async () => {
        await openMenu(page, 'sheet');
        await waitShown(page, '#sheet-dice');
        for (const k of ['attack', 'damage']) await page.locator(`#sheet-dice [data-dice-kind="${k}"]`)[touch ? 'tap' : 'click']();
        await wait(page, () => ['attack', 'damage'].every((k) => window.hextable.state.entities.fighter.dice.kinds.includes(k)));
        await closeMenu(page);
        const foe = await page.evaluate(() => {
          document.getElementById('dm-auto').checked = false;
          return Object.values(window.hextable.state.entities).find((e) => e.side === 'foe' && e.hp > 0 && !e.hidden && e.actions?.length).id;
        });
        await placeBeside(page, 'fighter', foe);
        await page.evaluate(() => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities.fighter.pos }));
        await wait(page, () => !!window.hextable.state.encounter);
        await passTo(page, 'fighter');
        await idle(page);
        await page.evaluate((f) => window.hextable.act({ type: 'attack', actor: 'fighter', target: f, attack: window.hextable.state.entities.fighter.attacks[0].id }), foe);
        await waitShown(page, '#di .di-entry', true, 15000);
        await idle(page);
        await sleep(ARMED);
        if (touch) { await page.locator('#di [data-face="20"]').tap(); await page.locator('#di .di-send').tap(); }
        else { await page.keyboard.press('2'); await page.keyboard.press('0'); await page.keyboard.press('Enter'); }
        await wait(page, () => /damage/i.test(document.querySelector('#di h2')?.textContent ?? ''), null, 15000);
        const shutNow = await page.$$eval('#di .di-pad button, #di [data-do="game"]', (els) => els.filter((b) => b.disabled).length);
        if (shutNow || (await page.textContent('#di .di-send')) !== 'Send') throw new Error(`the damage card opened sent: ${shutNow} buttons shut, "${await page.textContent('#di .di-send')}"`);
        await sleep(ARMED);
        await fill(page, 2, touch);
        await page.locator('#di .di-send')[touch ? 'tap' : 'click']();
        await waitShown(page, '#di', false, 15000);
      });
    } finally { await ctx.close(); }
  });
}

export default async function (browser, url) {
  await table(browser, url);
  await solo(browser, url, 'outside dice: solo at a desk, typed on the keyboard, no clock', DESK, 'solo-desk');
  await solo(browser, url, 'outside dice: solo on a phone', PHONE, 'solo-phone');
}
