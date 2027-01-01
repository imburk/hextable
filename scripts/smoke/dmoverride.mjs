import { scenario, wait, state, shown, open, playSolo, closeMenu, waitShown, menuStill, spotsFor, calm } from './lib.mjs';

// ---------- the DM override (#1733) ----------
// One block at the top of DM tools: a creature, an amount, Heal, Damage, Full HP, Move, Skip turn, Undo, and (only while something waits) the answer for a
// player's question and the close of a legendary pause. It is reached by the die and the DM tools symbol: two taps, counted here. Run at 1280x800 with a mouse and
// at 390x844 with touch. Everything is read from `window.hextable.state`.
const press = (page, touch, sel) => (touch ? page.locator(sel).tap() : page.locator(sel).click());
const hp = (page, id) => state(page, (S, i) => S.entities[i].hp, id);
const box = (page, id) => page.evaluate((i) => { const r = document.getElementById(i).getBoundingClientRect(), w = innerWidth, h = innerHeight; return { w: r.width, h: r.height, inView: r.left >= -1 && r.right <= w + 1 && r.top >= -1 && r.bottom <= h + 1 }; }, id);
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }) : null);

async function solo(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide', ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); run.watch(page);
      await run.do('two taps reach the block: the menu button, then DM tools; it is on screen, with every control at least 44 px', async () => {
        await open(page, url); await playSolo(page); await closeMenu(page);
        await press(page, touch, '#menu-open'); await waitShown(page, '#menu-root'); await menuStill(page);
        await press(page, touch, '#menu-root [data-go="dm"]');
        await waitShown(page, '#dm-override'); await menuStill(page);
        for (const id of ['dmo-who', 'dmo-amt', 'dmo-heal', 'dmo-dmg', 'dmo-full', 'dmo-move', 'dmo-skip', 'dmo-undo']) {
          const b = await box(page, id);
          if (b.h < 44 || b.w < 40) throw new Error(`${id} is ${Math.round(b.w)}x${Math.round(b.h)}`);
          if (!b.inView) throw new Error(`${id} is off the screen`);
        }
        if (await shown(page, '#dmo-window')) throw new Error('the legendary pause button shows with no pause');
        if ((await page.locator('#dmo-who option').count()) < 5) throw new Error('the list holds fewer than the party and a foe');
        await shot(page, `dmoverride-${tag}`);
      });
      let max = 0;
      await run.do('choose the fighter in the list, type 4, Damage takes 4, Undo (in the block) puts it back, Heal and Full HP work', async () => {
        await page.selectOption('#dmo-who', 'fighter');
        await wait(page, () => document.getElementById('dmo-who').value === 'fighter');
        await wait(page, () => !document.getElementById('dmo-heal').disabled);
        max = await state(page, (S) => S.entities.fighter.maxHp);
        await page.fill('#dmo-amt', '4');
        await press(page, touch, '#dmo-dmg');
        await wait(page, (m) => window.hextable.state.entities.fighter.hp === m - 4, max);
        await wait(page, () => !document.getElementById('dmo-undo').disabled);
        await press(page, touch, '#dmo-undo');
        await wait(page, (m) => window.hextable.state.entities.fighter.hp === m, max);
        await press(page, touch, '#dmo-dmg'); await wait(page, (m) => window.hextable.state.entities.fighter.hp === m - 4, max);
        await press(page, touch, '#dmo-dmg'); await wait(page, (m) => window.hextable.state.entities.fighter.hp === m - 8, max);
        await press(page, touch, '#dmo-heal'); await wait(page, (m) => window.hextable.state.entities.fighter.hp === m - 4, max);
        await press(page, touch, '#dmo-full'); await wait(page, (m) => window.hextable.state.entities.fighter.hp === m, max);
      });
      await run.do('Damage with no amount says so and changes nothing', async () => {
        await page.fill('#dmo-amt', '');
        await press(page, touch, '#dmo-dmg');
        await wait(page, () => /amount/i.test(document.getElementById('toast').textContent) && !document.getElementById('toast').hidden);
        if ((await hp(page, 'fighter')) !== max) throw new Error('hit points changed');
      });
      await run.do('Move closes the menu and the next tap on the map puts the creature there', async () => {
        const { spots } = await spotsFor(page, 'goblin-warrior', { near: 'fighter', min: 2, radius: 5 });
        if (!spots.length) throw new Error('no free hex near the fighter');
        const from = await state(page, (S) => S.entities.fighter.pos);
        await press(page, touch, '#dmo-move');
        await waitShown(page, '#drawer', false);
        await wait(page, () => window.hextable.mode.kind === 'place');
        // #2202: a refused place (another creature's hex) leaves placing on, so the next tap places and does not walk
        const taken = await state(page, (S) => Object.values(S.entities).find((e) => e.id !== 'fighter' && e.pos && !e.dead).pos);
        await page.evaluate((hex) => window.hextable.R.onTap({ hex, id: null }), taken);
        await wait(page, () => /occupied/i.test(document.getElementById('toast').textContent) && !document.getElementById('toast').hidden);
        if ((await page.evaluate(() => window.hextable.mode.kind)) !== 'place') throw new Error('a refused place put the Move down');
        await page.evaluate((hex) => window.hextable.R.onTap({ hex, id: null }), spots[0]);
        await wait(page, (f) => { const p = window.hextable.state.entities.fighter.pos; return p.q !== f.q || p.r !== f.r; }, from);
        await wait(page, () => window.hextable.mode.kind === 'move');
        if (!(await state(page, (S) => S.timeline.some((e) => e.type === 'placed' && e.id === 'fighter')))) throw new Error('it walked instead of being placed');
      });
      await run.do('Skip turn is off outside a fight; in one it names the creature and ends its turn', async () => {
        await open(page, url); await playSolo(page); await closeMenu(page);
        await press(page, touch, '#menu-open'); await waitShown(page, '#menu-root'); await menuStill(page);
        await press(page, touch, '#menu-root [data-go="dm"]'); await waitShown(page, '#dm-override'); await menuStill(page);
        if (!(await page.locator('#dmo-skip').isDisabled())) throw new Error('Skip turn is enabled with no fight');
        await page.evaluate(() => { const h = window.hextable; h.act({ type: 'setting', key: 'autoEngage', value: false }); });
        await page.evaluate(() => { const h = window.hextable; h.act({ type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }); });
        await wait(page, () => !!window.hextable.state.encounter);
        await calm(page);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; });
        await wait(page, () => !document.getElementById('dmo-skip').disabled && /^Skip .+'s turn$/.test(document.getElementById('dmo-skip').textContent));
        const before = await state(page, (S) => JSON.stringify([S.encounter.round, S.encounter.turn]));
        await press(page, touch, '#dmo-skip');
        await wait(page, (b) => JSON.stringify([window.hextable.state.encounter?.round, window.hextable.state.encounter?.turn]) !== b, before);
      });
      await run.do('a waiting question folds the menu away and is answered on the DM\'s own card, which stays at hand (no second button for it in the block)', async () => {
        await page.evaluate(() => window.hextable.act({ type: 'endEncounter' }));
        await calm(page);
        const { spots, error } = await spotsFor(page, 'adult-green-dragon', { near: 'fighter', min: 3, radius: 8 });
        if (!spots.length) throw new Error(`no hex takes a dragon: ${error}`);
        await page.evaluate((at) => window.hextable.act({ type: 'spawn', monster: 'adult-green-dragon', at, name: 'Verdigris' }), spots[0]);
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Verdigris'));
        const dragon = await page.evaluate(async () => {
          const h = window.hextable, { RESISTANCE } = await import('./shared/reactions.js');
          const d = Object.values(h.state.entities).find((e) => e.name === 'Verdigris');
          h.act({ type: 'reactions', actor: d.id, set: { [RESISTANCE]: 'ask' } });
          return d.id;
        });
        await page.evaluate((id) => window.hextable.act({ type: 'save', who: id, ability: 'wis', dc: 30, condition: 'paralyzed' }), dragon);
        await wait(page, () => !!window.hextable.state.pending);
        await waitShown(page, '#drawer', false);
        await waitShown(page, '#rp .rp-no');
        const b = await box(page, 'rp');
        await shot(page, `dmoverride-${tag}-question`);
        await page.waitForTimeout(900);      // the card arms a moment after it comes up (reactionprompt.js ARM_MS)
        await press(page, touch, '#rp .rp-no');
        await wait(page, () => !window.hextable.state.pending);
        if (b.h < 44) throw new Error('the card has no height');
      });
    } finally { await ctx.close(); }
  });
}

// #2419: the phone's drawers, in a browser of its own: where the fight is started, what floats, where chat stays, Give by name, and a dead selection.
// Its own context, because the passes above leave a saved solo game with a fight's rewards to settle, and with those waiting DM tools opens at them, not at its top (#2293, app.js showWaiting).
async function drawers(browser, url) {
  await scenario('DM on a phone: the drawers (#2419)', async (run) => {
    const touch = true, ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const page = await ctx.newPage(); run.watch(page);
      await run.do('phone: Call for initiative heads DM tools; floating buttons leave an open page; chat keeps its place; Give names a hero; no dead creature in the override', async () => {
        await open(page, url); await playSolo(page); await closeMenu(page);
        const hidden = (ids) => page.evaluate((l) => l.filter((i) => getComputedStyle(document.getElementById(i)).visibility !== 'hidden' && !document.getElementById(i).hidden), ids);
        const left = () => page.evaluate(() => Math.round(document.getElementById('chat-open').getBoundingClientRect().left));
        // Chat stays put while Undo and Redo come and go.
        await page.evaluate(() => window.hextable.act({ type: 'setHp', actor: 'rogue', hp: 1 }));
        await waitShown(page, '#btn-undo'); const at = await left();
        await waitShown(page, '#btn-undo', false, 15000);
        if ((await left()) !== at) throw new Error(`chat moved from ${at} to ${await left()} when Undo left`);
        // The sheet: its die stays, the other buttons go, and they come back.
        await press(page, touch, '#btn-menu'); await waitShown(page, '#drawer'); await menuStill(page);
        if ((await hidden(['chat-open'])).length) throw new Error('chat floats over the sheet');
        if (!(await hidden(['btn-menu'])).length) throw new Error('the die left the sheet');
        await press(page, touch, '#btn-menu'); await waitShown(page, '#drawer', false);
        if (!(await hidden(['chat-open'])).length) throw new Error('chat did not come back');
        // A dead creature selected: the override's box shows a living one and the selection stays.
        const dead = await page.evaluate(() => { const h = window.hextable, f = Object.values(h.state.entities).find((e) => e.side === 'foe'); h.act({ type: 'setHp', actor: f.id, hp: 0 }); h.act({ type: 'setHp', actor: 'rogue', hp: 5 }); return f.id; });
        await calm(page);
        await press(page, touch, '#menu-open'); await waitShown(page, '#menu-root'); await menuStill(page);
        await press(page, touch, '#menu-root [data-go="dm"]'); await waitShown(page, '#dm-override'); await menuStill(page);
        await page.selectOption('#dmo-who', dead);
        await closeMenu(page);
        await press(page, touch, '#menu-open'); await waitShown(page, '#menu-root'); await menuStill(page);
        await press(page, touch, '#menu-root [data-go="dm"]'); await waitShown(page, '#dm-override'); await menuStill(page);
        if (await state(page, (S) => S.entities[document.getElementById('dmo-who').value]?.dead)) throw new Error('the override opened on a dead creature');
        // Starting a fight: on the screen without a swipe, one button, with the monsters' switch.
        for (const id of ['dm-start', 'dm-auto']) if (!(await box(page, id)).inView) throw new Error(`#${id} needs a swipe`);
        if (await shown(page, '#dm-end')) throw new Error('End the fight shows with no fight');
        const up = await hidden(['turn-end', 'chat-open']);
        if (up.length) throw new Error(`floating over DM tools: ${up}`);
        if (!(await hidden(['btn-menu'])).length) throw new Error('the die left its strip under the page');
        // Give names a hero, whoever is selected.
        await page.evaluate(() => window.hextable.drawer.open('dm/creatures')); await menuStill(page);
        await page.locator('#dm-sec-creatures .fold-bar', { hasText: 'Give item' }).tap();
        await page.selectOption('#gv-to', 'hero:cleric');
        await page.fill('#gv-q', 'Silver bell');
        await page.locator('#gv-go').tap();
        await wait(page, () => JSON.stringify(window.hextable.state.entities.cleric).includes('Silver bell'));
        await closeMenu(page);
        if (!(await hidden(['chat-open'])).length) throw new Error('chat did not come back after the page');
        await press(page, touch, '#menu-open'); await waitShown(page, '#menu-root'); await menuStill(page);
        await press(page, touch, '#menu-root [data-go="dm"]'); await waitShown(page, '#dm-override'); await menuStill(page);
        await page.evaluate(() => { const h = window.hextable, e = h.state.entities.rogue; document.getElementById('dm-auto').checked = false; h.act({ type: 'setting', key: 'autoEngage', value: false }); h.act({ type: 'startEncounter', center: e.pos, radius: 8 }); });
        await waitShown(page, '#dm-end'); if (await shown(page, '#dm-start')) throw new Error('Call for initiative still shows in a fight');
      });
    } finally { await ctx.close(); }
  });
}

// Registered in scripts/smoke.mjs after `undobar` (SMOKE_ONLY=undobar runs both), so it runs in that pass's CI job without a new entry in smoke.yml.
export default async function (browser, url) {
  await solo(browser, url, 'DM override at 1280x800 with a mouse', { viewport: { width: 1280, height: 800 } });
  await solo(browser, url, 'DM override at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await drawers(browser, url);
}
