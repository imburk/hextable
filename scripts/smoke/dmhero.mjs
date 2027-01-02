import { scenario, wait, state, open, closeMenu, menuStill, openTab, panelTab, waitShown, chipPick, spotsFor, passTo, calm, sleep } from './lib.mjs';

// ---------- the DM's screen and a hero a player plays (#1809) ----------
// A hosted table, a DM window and a player window. Run twice, the DM at 1280x800 with a mouse and then on a phone (390x844, touch).
// 1. The DM's first tap on the map moves nobody's hero: the default pick is a hero nobody plays, else nobody. Choosing the player's hero on purpose still works:
//    the tap asks ("<player> plays <hero>"), the same tap again moves.
// 2. On the player's turn the DM's turn chip names the player beside the hero, the DM has no End turn beside the die, and Skip turn is on that hero's row of Turns (docs/specs/menu.md, Decision 3;
//    it was in End turn's place on the sheet): it asks once more, then sends endTurn with skip. A hero nobody plays is "Your turn" on the chip and has End turn beside the die. Skip turn is on screen and a thumb high.
const DESK = { viewport: { width: 1280, height: 800 } }, PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }).catch(() => {}) : null);
// Turns, by the chip, with the DM's buttons on the rows (on a phone they fold away until Edit).
const SKIP = (hero) => `#tr-list li[data-id="${hero}"] button[data-do="skip"]`;
const turnsOf = async (page, touch, hero) => {
  if (!(await page.evaluate(() => window.hextable.drawer.isOpen && window.hextable.drawer.path[0] === 'turns'))) await press(page, touch, '#turn-chip');
  await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.path[0] === 'turns');
  await waitShown(page, '#tracker'); await calm(page);
  await page.evaluate(() => { const e = document.getElementById('tr-edit'); if (e && e.getClientRects().length && e.getAttribute('aria-pressed') !== 'true') e.click(); });
  await waitShown(page, SKIP(hero));
  // #2330: the list is rebuilt whenever a link report comes in (tracker.js render), so a locator's scrollIntoViewIfNeeded, which waits
  // some frames for the button to hold still, can find it gone. Wait for the menu to stop sliding, then find and scroll in one turn of the page.
  await menuStill(page);
  await page.evaluate((sel) => document.querySelector(sel).scrollIntoView({ block: 'nearest', inline: 'nearest' }), SKIP(hero));
};
const press = (page, touch, sel) => (touch ? page.locator(sel).tap() : page.locator(sel).click());
const places = (page) => page.evaluate(() => JSON.stringify(Object.values(window.hextable.state.entities).filter((e) => e.kind === 'pc').map((e) => [e.id, e.pos.q, e.pos.r])));
const moved = (a, b) => JSON.parse(a).filter((x, i) => JSON.parse(b)[i][1] !== x[1] || JSON.parse(b)[i][2] !== x[2]).map((x) => x[0]);
const tapHex = (page, hex) => page.evaluate((h) => window.hextable.R.onTap({ hex: h, id: null }), hex);
// The DM's page forgets whom it had selected, and picks the way it does on a new table.
const forget = async (dm) => { await dm.evaluate(() => { const h = window.hextable; h.select('nobody'); h.act({ type: 'setting', key: 'autoEngage', value: false }); }); await sleep(400); };

async function table(browser, url, label, dmOpts, plOpts) {
  await scenario(label, async (run) => {
    const touch = !!dmOpts.hasTouch, tag = touch ? 'phone' : 'wide';
    const dmCtx = await browser.newContext(dmOpts), plCtx = await browser.newContext(plOpts);
    try {
      const dm = await dmCtx.newPage(), pl = await plCtx.newPage();
      run.watch(dm, ' (DM)'); run.watch(pl, ' (player)');
      const sent = [];
      dm.on('websocket', (ws) => ws.on('framesent', (f) => { try { const m = JSON.parse(String(f.payload)); if (m.t === 'act') sent.push(m.action); } catch { /* not JSON */ } }));
      let hero, other;

      await run.do('the DM hosts, a player joins and plays the first hero', async () => {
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
        other = await state(dm, (S, h) => Object.values(S.entities).filter((e) => e.kind === 'pc' && e.id !== h).map((e) => e.id), hero);
        await chipPick(pl, `Play as ${first}`, plOpts.hasTouch ? 'tap' : 'click');
        await wait(dm, (h) => !!window.hextable.state.entities[h].owner, hero);
      });

      await run.do('the DM\'s first tap moves a hero nobody plays, never the player\'s', async () => {
        await calm(dm); await forget(dm);
        const free = await state(dm, (S) => Object.values(S.entities).find((e) => e.kind === 'pc' && !e.owner).id);
        const { spots } = await spotsFor(dm, 'goblin-warrior', { near: free, min: 2, radius: 5 });
        if (!spots.length) throw new Error('no free hex near the hero');
        const before = await places(dm);
        await tapHex(dm, spots[0]);
        // #2455: two spaces off, the first tap names whom it would move and shows the way; the same space again walks.
        await wait(dm, () => /ft by the way drawn/.test(document.getElementById('toast').textContent));
        await sleep(400);
        if (moved(before, await places(dm)).length) throw new Error('the first tap of a long walk moved a hero');
        await tapHex(dm, spots[0]);
        await wait(dm, (b) => window.hextable.state && JSON.stringify(Object.values(window.hextable.state.entities).filter((e) => e.kind === 'pc').map((e) => [e.id, e.pos.q, e.pos.r])) !== b, before);
        const who = moved(before, await places(dm));
        if (who.includes(hero) || who.length !== 1) throw new Error(`the first tap moved ${who.join(', ')}; the player's hero is ${hero}`);
      });

      await run.do('with every hero played by someone, the DM\'s tap moves nobody', async () => {
        for (const id of other) await dm.evaluate((i) => window.hextable.act({ type: 'claim', entity: i, user: 'someone-else', userName: 'Ana' }), id);
        await wait(dm, (o) => o.every((i) => !!window.hextable.state.entities[i].owner), other);
        await forget(dm);
        const { spots } = await spotsFor(dm, 'goblin-warrior', { near: other[0], min: 2, radius: 5 });
        const before = await places(dm), n = sent.length;
        await tapHex(dm, spots[0]); await sleep(900);
        if (moved(before, await places(dm)).length || sent.slice(n).some((a) => a.type === 'move')) throw new Error('a tap with nobody chosen moved a hero');
      });

      await run.do('chosen on purpose, the player\'s hero asks first: "Cal plays ...", and the same tap again moves it', async () => {
        await dm.evaluate((h) => window.hextable.select(h), hero);
        const { spots } = await spotsFor(dm, 'goblin-warrior', { near: hero, min: 2, radius: 5 });
        const before = await places(dm), n = sent.length;
        await tapHex(dm, spots[0]);
        await wait(dm, () => /Cal plays .+\. Tap again to move them\./.test(document.getElementById('toast').textContent) && !document.getElementById('toast').hidden);
        await sleep(400);
        if (moved(before, await places(dm)).length || sent.slice(n).some((a) => a.type === 'move')) throw new Error('the first tap moved the hero');
        await tapHex(dm, spots[0]);
        await wait(dm, (h) => { const e = window.hextable.state.entities[h]; return !!e; }, hero);
        await wait(dm, ([b, h]) => { const e = window.hextable.state.entities[h], p = JSON.parse(b).find((x) => x[0] === h); return e.pos.q !== p[1] || e.pos.r !== p[2]; }, [before, hero]);
      });

      await run.do('on the player\'s turn the DM\'s chip reads "<hero> (Cal)", there is no End turn beside the DM\'s die, and Skip turn is on the hero\'s row of Turns, on screen and a thumb high', async () => {
        await dm.evaluate(() => { const h = window.hextable; h.act({ type: 'startEncounter', center: h.state.entities.m1.pos, radius: 14 }); });
        await wait(dm, () => !!window.hextable.state.encounter);
        await passTo(dm, hero, { also: [pl] });
        await calm(dm);
        await wait(dm, () => /^Round \d+ \u00b7 .+ \(Cal\)$/.test(document.getElementById('turn-chip').dataset.text ?? ''));
        const lit = await dm.evaluate(() => { const c = document.getElementById('turn-chip'); return { mine: c.classList.contains('mine'), text: c.dataset.text, end: !document.getElementById('turn-end').hidden, line: !!document.getElementById('turnline'), strip: !!document.getElementById('order'), sheetEnd: !!document.getElementById('c-end') }; });
        if (lit.mine || lit.end || lit.line || lit.strip || lit.sheetEnd) throw new Error(`the DM's chip says the turn is the DM's on the player's turn, End turn stands beside the DM's die, or an old part is back: ${JSON.stringify(lit)}`);
        // #2249: a foe the DM taps on the player's turn gets no attack button.
        const some = await state(dm, (S) => Object.values(S.entities).find((e) => e.side === 'foe' && !e.dead && !e.hidden && S.encounter.order.some((o) => o.id === e.id)).id);
        await dm.evaluate((f) => window.hextable.R.onTap({ hex: window.hextable.state.entities[f].pos, id: f, along: [f] }), some);
        await sleep(500);
        const offered = await dm.evaluate(() => (document.getElementById('hint-tap').getClientRects().length ? document.getElementById('hint-tap').textContent : ''));
        if (/Attack it/.test(offered)) throw new Error(`a button for a player's hero: ${offered}`);
        await turnsOf(dm, touch, hero);
        const t = await dm.evaluate((sel) => { const b = document.querySelector(sel), r = b.getBoundingClientRect();
          return { btn: b.textContent, h: r.height, w: r.width, inView: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1, scroll: document.documentElement.scrollWidth > innerWidth + 1 }; }, SKIP(hero));
        if (t.btn !== 'Skip turn') throw new Error(`the button says ${t.btn}`);
        if (t.h < 43 || !t.inView || t.scroll) throw new Error(`the Skip button is off the screen or too small: ${JSON.stringify(t)}`);
        await shot(dm, `dmhero-${tag}-skip`);
      });

      await run.do('Skip asks once more, then ends the turn with skip', async () => {
        const turn = await state(dm, (S) => S.encounter.turn + '/' + S.encounter.round), n = sent.length;
        await dm.waitForFunction(() => !window.hextable.timeline.busy());
        await press(dm, touch, SKIP(hero));
        await wait(dm, (sel) => /^Tap again to skip$/.test(document.querySelector(sel)?.textContent ?? ''), SKIP(hero));
        await sleep(300);
        if ((await state(dm, (S) => S.encounter.turn + '/' + S.encounter.round)) !== turn || sent.slice(n).some((a) => a.type === 'endTurn')) throw new Error('the first tap ended the turn');
        // No screenshot here: the question lapses after SKIP_ASK_MS (app.js), and a picture on a slow runner eats that time. Likely why this step timed out on 24 Dec and 2 Jan: about 9 s had gone by at the second tap.
        await press(dm, touch, SKIP(hero));
        await wait(dm, (t) => !window.hextable.state.encounter || window.hextable.state.encounter.turn + '/' + window.hextable.state.encounter.round !== t, turn);
        if (!sent.slice(n).some((a) => a.type === 'endTurn' && a.skip === true && a.actor === hero)) throw new Error(`no endTurn with skip was sent: ${JSON.stringify(sent.slice(n))}`);
        await closeMenu(dm);
      });

      await run.do('a hero nobody plays keeps "Your turn" and End turn, beside the die', async () => {
        await dm.evaluate((i) => window.hextable.act({ type: 'claim', entity: i, user: '' }), other[0]);
        await wait(dm, (i) => !window.hextable.state.entities[i].owner, other[0]);
        await passTo(dm, other[0]); await calm(dm);
        await wait(dm, () => { const c = document.getElementById('turn-chip'); return c.classList.contains('mine') && /^Round \d+ \u00b7 Your turn: /.test(c.dataset.text ?? ''); });
        if (await dm.evaluate(() => window.hextable.home) !== 'sheet') throw new Error('the DM\'s die is not the sheet of a hero nobody plays');
        await closeMenu(dm);
        await wait(dm, () => document.getElementById('turn-end').getClientRects().length > 0);
        if ((await dm.textContent('#turn-end')) !== 'End turn') throw new Error(`the button says ${await dm.textContent('#turn-end')}`);
        await press(dm, touch, '#btn-menu');
        await wait(dm, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet');
        if ((await dm.textContent('#c-name')).trim() !== (await state(dm, (S, i) => S.entities[i].name, other[0]))) throw new Error('the die did not open the sheet of the hero up');
        await shot(dm, `dmhero-${tag}-own`);
      });

      // #2161: a level 5 fighter the DM runs. The first attack's update put the weapon down, and on this screen a tap on a foe only selects it (#1227).
      await run.do('Extra Attack: the DM\'s armed javelin stays armed after the first attack, says one is left, and the next tap on the foe makes it', async () => {
        await closeMenu(dm);
        await dm.evaluate(() => window.hextable.act({ type: 'endEncounter' }));
        await wait(dm, () => !window.hextable.state.encounter);
        const foe = await state(dm, (S) => Object.values(S.entities).find((e) => e.side === 'foe' && !e.dead).id);
        const { spots } = await spotsFor(dm, 'goblin-warrior', { near: foe, min: 2, radius: 5 });
        await dm.evaluate(async (at) => {
          const { derive } = await import('./shared/derive.js');
          const rec = derive({ name: 'Extra', class: 'fighter', level: 5, subclass: 'champion', abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 10 }, skills: ['athletics', 'perception'], weapons: ['javelin'] }).record;
          window.hextable.act({ type: 'addCharacter', record: rec, at: { ...at, z: 0 } });
        }, spots[0]);
        await wait(dm, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Extra'));
        const me = await state(dm, (S) => Object.values(S.entities).find((e) => e.name === 'Extra').id);
        await dm.evaluate((i) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[i].pos, radius: 14 }), me);
        await wait(dm, () => !!window.hextable.state.encounter);
        await passTo(dm, me, { also: [pl] });
        await calm(dm); await closeMenu(dm);
        const atk = await state(dm, (S, i) => S.entities[i].attacks.find((a) => a.type === 'ranged').id, me);
        await dm.evaluate((i) => window.hextable.select(i), me);
        await panelTab(dm, 'attacks');
        await press(dm, touch, `#ap-body .ap-sec:not([hidden]) [data-row="atk:${atk}"]`);
        await wait(dm, (a) => window.hextable.mode.kind === 'attack' && window.hextable.mode.id === a, atk);
        const strike = () => dm.evaluate((f) => window.hextable.R.onTap({ hex: window.hextable.state.entities[f].pos, id: f }), foe);
        await closeMenu(dm);
        await dm.waitForFunction(() => !window.hextable.timeline.busy());
        await strike();
        await wait(dm, () => window.hextable.state.encounter.budget.attacks?.length === 1);
        await calm(dm);
        await wait(dm, (a) => window.hextable.mode.kind === 'attack' && window.hextable.mode.id === a, atk);
        await wait(dm, () => /1 attack left\. /.test(document.body.textContent));
        await shot(dm, `dmhero-${tag}-extra`);
        if (await state(dm, (S, f) => !!S.entities[f].dead, foe)) return;       // a critical hit felled it: the aim stood, which is what is asked
        await strike();
        await wait(dm, () => !window.hextable.state.encounter.budget.attacks?.length);
        await wait(dm, () => window.hextable.mode.kind !== 'attack');
      });

      // #2198: a hero only a sword arms, run by the DM: a tap on a foe out of reach keeps the hero selected and says why; the same foe tapped again selects it.
      await run.do('out of reach: the DM\'s unplayed hero stays selected and is told why; the second tap on the foe selects it', async () => {
        await closeMenu(dm);
        await dm.evaluate(() => window.hextable.act({ type: 'endEncounter' }));
        await wait(dm, () => !window.hextable.state.encounter);
        const foe = await state(dm, (S) => Object.values(S.entities).find((e) => e.side === 'foe' && !e.dead).id);
        const { spots } = await spotsFor(dm, 'goblin-warrior', { near: foe, min: 3, radius: 6 });
        await dm.evaluate(async (at) => {
          const { derive } = await import('./shared/derive.js');
          const rec = derive({ name: 'Near', class: 'fighter', level: 1, abilities: { str: 16, dex: 14, con: 14, int: 10, wis: 12, cha: 10 }, skills: ['athletics', 'perception'], weapons: ['longsword'] }).record;
          window.hextable.act({ type: 'addCharacter', record: rec, at: { ...at, z: 0 } });
        }, spots[0]);
        await wait(dm, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Near'));
        const me = await state(dm, (S) => Object.values(S.entities).find((e) => e.name === 'Near').id);
        await dm.evaluate((i) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[i].pos, radius: 14 }), me);
        await wait(dm, () => !!window.hextable.state.encounter);
        await passTo(dm, me, { also: [pl] });
        await calm(dm); await closeMenu(dm);
        await dm.evaluate((i) => window.hextable.select(i), me);
        await dm.waitForFunction(() => !window.hextable.timeline.busy());
        const tapFoe = () => dm.evaluate((f) => window.hextable.R.onTap({ hex: window.hextable.state.entities[f].pos, id: f, along: [f] }), foe);
        const picked = () => dm.evaluate(() => window.hextable.R.inner?.hl?.selected ?? window.hextable.R.hl?.selected);
        await tapFoe();
        await wait(dm, () => /is \d+ ft away\. Move closer.*Tap it again to select it\./.test(document.getElementById('toast').textContent) && !document.getElementById('toast').hidden);
        if ((await picked()) !== me) throw new Error(`the first tap selected ${await picked()}`);
        await shot(dm, `dmhero-${tag}-far`);
        await tapFoe();
        await wait(dm, ([f]) => (window.hextable.R.inner?.hl?.selected ?? window.hextable.R.hl?.selected) === f, [foe]);
        // #2249: selected, the far foe has the button greyed, with why in the line beside it.
        await wait(dm, () => { const b = document.getElementById('hint-tap'); return !!b.getClientRects().length && b.disabled && b.textContent === "Attack it (Near's turn)" && /^Near's turn\. .+ is selected\. .+ is \d+ ft away\. Move closer/.test(document.getElementById('hint-text').textContent); });
        await shot(dm, `dmhero-${tag}-greyed`);
      });

      // #2249: the DM's tap on a foe selects it; on the turn of a hero nobody plays the bar says whose turn it is and its button makes the attack that was meant.
      await run.do('#2249: a foe tapped on an unplayed hero\'s turn: "Attack it with Longsword" makes that attack, asking first on a touch screen', async () => {
        await closeMenu(dm);
        await dm.evaluate(() => window.hextable.act({ type: 'endEncounter' }));
        await wait(dm, () => !window.hextable.state.encounter);
        const old = await state(dm, (S) => Object.values(S.entities).find((e) => e.side === 'foe' && !e.dead).id);
        const open = await spotsFor(dm, 'goblin-warrior', { near: old, min: 2, radius: 6 });
        await dm.evaluate(async (at) => {
          const { derive } = await import('./shared/derive.js');
          const rec = derive({ name: 'Blade', class: 'fighter', level: 5, subclass: 'champion', abilities: { str: 16, dex: 14, con: 16, int: 10, wis: 12, cha: 10 }, skills: ['athletics', 'perception'], weapons: ['longsword'] }).record;
          window.hextable.act({ type: 'addCharacter', record: rec, at: { ...at, z: 0 } });
        }, open.spots[0]);
        await wait(dm, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Blade'));
        const me = await state(dm, (S) => Object.values(S.entities).find((e) => e.name === 'Blade').id);
        const by = await spotsFor(dm, 'bandit-captain', { near: me, min: 1, radius: 1 });
        await dm.evaluate((at) => window.hextable.act({ type: 'spawn', monster: 'bandit-captain', at, name: 'Butt' }), by.spots[0]);
        await wait(dm, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Butt'));
        const foe = await state(dm, (S) => Object.values(S.entities).find((e) => e.name === 'Butt').id);
        await dm.evaluate((i) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[i].pos, radius: 14 }), me);
        await wait(dm, () => !!window.hextable.state.encounter);
        await passTo(dm, me, { also: [pl] });
        await calm(dm); await closeMenu(dm);
        await dm.evaluate((i) => window.hextable.select(i), me);
        await dm.waitForFunction(() => !window.hextable.timeline.busy());
        const n = sent.length, attacks = () => sent.slice(n).filter((a) => a.type === 'attack');
        await dm.evaluate((f) => window.hextable.R.onTap({ hex: window.hextable.state.entities[f].pos, id: f, along: [f] }), foe);
        await wait(dm, () => { const b = document.getElementById('hint-tap'); return !!b.getClientRects().length && !b.disabled && /^Attack it with Longsword( \(two hands\))? \(Blade's turn\)$/.test(b.textContent) && document.getElementById('hint-text').textContent === "Blade's turn. Butt is selected."; });
        await wait(dm, () => /^Blade's turn\. Butt, \d+ of \d+ Hit Points\./.test(document.getElementById('token-says').textContent));
        await shot(dm, `dmhero-${tag}-offer`);
        await sleep(600);
        await press(dm, touch, '#hint-tap');
        if (touch) {
          await wait(dm, () => /Longsword( \(two hands\))? at Butt: tap again to attack/.test(document.getElementById('hint-text').textContent) && !!document.getElementById('hint-tap').getClientRects().length);
          if (attacks().length) throw new Error('the first tap attacked');
          await shot(dm, `dmhero-${tag}-asked-attack`);
          await sleep(400);
          await press(dm, touch, '#hint-tap');
        }
        await wait(dm, () => window.hextable.state.encounter?.budget.attacks?.length === 1);
        const got = attacks();
        if (got.length !== 1 || got[0].actor !== me || got[0].target !== foe) throw new Error(`sent ${JSON.stringify(got)}`);
      });

      // #2418: in a fight the whole figure of the hero whose turn it is is the hero, its head over the floor behind it too: a tap there walked her off, and a step costs movement. (Out of a fight #1913 stands: scripts/smoke/drawer.mjs.)
      await run.do('#2418: on a hero\'s turn a tap on its head, over the floor of the space behind it, never walks it, at four turns of the view', async () => {
        const me = await state(dm, (S) => Object.values(S.entities).find((e) => e.name === 'Blade').id);       // nobody plays it, so a tap by the DM would walk it unasked
        await passTo(dm, me, { also: [pl] });
        await calm(dm); await closeMenu(dm);
        let tried = 0;
        for (const yaw of [0.5, 1.0, 2.1, 3.6]) {
          await dm.evaluate(([i, y]) => { const h = window.hextable; h.select(i); const c = (h.R.inner ?? h.R).cam; c.yaw = y; c.dist = 22; c.goal = null; c.distGoal = null; h.R.focus(i, true); }, [me, yaw]);
          await sleep(700);
          const spot = await dm.evaluate((i) => {
            const h = window.hextable, R = h.R, e = h.state.entities[i], b = R.bodyOf(i); if (!b) return null;
            for (const t of [0.9, 0.8, 0.7]) {
              const x = b.x + t * (b.head.x - b.x), y = b.y + t * (b.head.y - b.y), hit = R.hitAt(x, y, 'touch');
              if (hit?.id === i && hit.ground && (hit.ground.q !== e.pos.q || hit.ground.r !== e.pos.r) && document.elementFromPoint(x, y)?.tagName === 'CANVAS') return { x, y, ground: hit.ground };
            }
            return null;
          }, me);
          if (!spot) continue;
          const at = await state(dm, (S, i) => JSON.stringify(S.entities[i].pos), me), n = sent.length;
          if (touch) await dm.touchscreen.tap(spot.x, spot.y); else await dm.mouse.click(spot.x, spot.y);
          await sleep(900);
          if (sent.slice(n).some((a) => a.type === 'move') || await state(dm, (S, i) => JSON.stringify(S.entities[i].pos), me) !== at) throw new Error(`a tap on its head at yaw ${yaw} walked it: ${JSON.stringify(spot)}`);
          tried++; await closeMenu(dm); await calm(dm);
        }
        if (!tried) throw new Error('no turn of the view drew its head over another space: the check is too weak');
      });

      // #2418: a foe the DM runs by hand (auto-play off), with a hero still selected: a tap on a hero offers the foe's attack, and nothing says a tap would move anyone else.
      await run.do('#2418: a foe run by hand, a hero tapped: "Attack it with ..." names the foe\'s turn and makes that attack', async () => {
        await closeMenu(dm);
        await dm.evaluate(() => window.hextable.act({ type: 'endEncounter' }));
        await wait(dm, () => !window.hextable.state.encounter);
        await dm.evaluate(() => { document.querySelector('#host-card [data-hc="close"]')?.click(); const c = document.getElementById('dm-auto'); c.checked = false; c.dispatchEvent(new Event('change')); });
        const me = await state(dm, (S) => Object.values(S.entities).find((e) => e.name === 'Blade').id);
        const by = await spotsFor(dm, 'goblin-warrior', { near: me, min: 1, radius: 1 });
        await dm.evaluate((at) => window.hextable.act({ type: 'spawn', monster: 'goblin-warrior', at, name: 'Hand' }), by.spots[0]);
        await wait(dm, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Hand'));
        const foe = await state(dm, (S) => Object.values(S.entities).find((e) => e.name === 'Hand').id);
        await dm.evaluate((i) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[i].pos, radius: 14 }), me);
        await wait(dm, () => !!window.hextable.state.encounter);
        await passTo(dm, foe, { also: [pl] });
        await calm(dm); await closeMenu(dm);
        await dm.evaluate((i) => window.hextable.select(i), hero);
        await dm.waitForFunction(() => !window.hextable.timeline.busy());
        const n = sent.length;
        await dm.evaluate((h) => window.hextable.R.onTap({ hex: window.hextable.state.entities[h].pos, id: h, along: [h] }), me);
        await wait(dm, () => { const b = document.getElementById('hint-tap'); return !!b.getClientRects().length && !b.disabled && b.textContent === "Attack it with Scimitar (Hand's turn)" && document.getElementById('hint-text').textContent === "Hand's turn. Blade is selected."; });
        if (await dm.evaluate(() => { const t = document.getElementById('toast'); return !t.hidden && /to move/.test(t.textContent); })) throw new Error('the toast speaks of moving');
        await shot(dm, `dmhero-${tag}-foe-offer`);
        await sleep(600);
        await press(dm, touch, '#hint-tap');
        await sleep(1200);
        const got = sent.slice(n).filter((a) => a.type === 'attack' || a.type === 'act');
        if (got.length !== 1 || got[0].actor !== foe || got[0].target !== me || sent.slice(n).some((a) => a.type === 'move')) throw new Error(`sent ${JSON.stringify(sent.slice(n))}`);
      });
    } finally { await dmCtx.close(); await plCtx.close(); }
  });
}

export default async function (browser, url) {
  await table(browser, url, 'dmhero: the DM and a hero a player plays, the DM at 1280x800 with a mouse and the player on a phone', DESK, PHONE);
  await table(browser, url, 'dmhero: the DM and a hero a player plays, the DM on a phone with touch and the player at 1280x800', PHONE, DESK);
}
