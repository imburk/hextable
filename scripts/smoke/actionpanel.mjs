import { placeBeside, spawnNear, sleep, scenario, wait, state, shown, waitShown, onCanvas, closeMenu, openTab, open, chip, chipPick, openMenu, openChar, panelTab, openGroup, menuStill, tapAt, playSolo } from './lib.mjs';
// ---------- the action panel (docs/specs/table-ui.md, Decision 6, task T3; moved into the Character screen by M4 of docs/specs/one-token-menu.md) ----------
// Solo as the DM at 1280x800 and at 390x844 with touch: the groups of the Character screen (Explore first with the ranking and the DM's rests in Rest), the Features group
// (a greyed row says why on screen), a pill that says how it ends, one group open at a time, a follow armed (the menu folds for the map), a fight (Reactions on another's turn, the
// question waiting, nothing covering the token or the turn line, the dock gone). Then a table: a DM and a phone player, who gets no "Lead the party" and sees Reactions on another's turn.
// The groups' own rows (Attack, Bonus, Move, Features) are driven by SMOKE_ONLY=paneltabs.
const go = (page, url) => open(page, url);
const tabOf = (page) => openGroup(page);
const rows = (page) => page.$$eval('#ap-explore [data-row]', (b) => b.map((x) => x.dataset.row));
const pick = async (page, name) => { await chip(page, `${name}`); await wait(page, () => !document.querySelector('#card').hidden); };
// The menu on the selected character's screen, and the group `id` open there.
const waitTab = async (page, id) => {
  await openChar(page);
  await wait(page, (t) => document.querySelector('#ap-body .ap-bar[aria-expanded="true"]')?.dataset.sec === t, id).catch(async (err) => {
    const at = await page.evaluate(() => ({ sel: document.getElementById('c-name')?.textContent, bars: [...document.querySelectorAll('#ap-body .ap-sec:not([hidden]) .ap-bar')].map((b) => `${b.dataset.sec}:${b.getAttribute('aria-expanded')}`), empty: document.getElementById('ap-empty')?.textContent, mode: window.hextable.mode.kind }));
    throw new Error(`${err.message.split('\n')[0]} (the page: ${JSON.stringify(at)})`);
  });
};

// The dock is gone (M4): with the menu closed nothing but the map, the note over the die (the turn line is gone, #2020) and the token is on the screen, the action rows are not drawn, a point in the free band
// above the note is the canvas, and neither the note nor the token is under anything. With the menu open the sheet stops short of the token and the token is on top.
async function clear(page, touch, fight) {
  await closeMenu(page);
  const g = await page.evaluate(() => {
    const r = (s) => { const e = document.querySelector(s); return e && !e.hidden && e.getClientRects().length ? e.getBoundingClientRect() : null; };
    const turn = r('#wait-note'), die = r('#btn-menu');
    return { top: turn ? turn.top : die ? die.top : innerHeight, line: !!document.getElementById('turnline'), card: !!document.querySelector('#card')?.getClientRects().length, dock: !!document.getElementById('dock'), turn: !!turn, h: innerHeight, w: innerWidth };
  });
  if (g.dock) throw new Error('the dock is still in the page');
  if (g.line) throw new Error('the turn line is still in the page');
  if (g.card) throw new Error('the action rows are drawn with the menu closed');
  const y = g.top / 2;
  if (g.top - 60 < 40) throw new Error(`no map left to tap: ${JSON.stringify(g)}`);
  if (!(await onCanvas(page, g.w / 2 - 120, y))) throw new Error(`the free band is not the map: ${JSON.stringify(g)}`);
  // the note and the token are not under anything
  const hit = await page.evaluate(() => { const bad = []; for (const s of ['#wait-note', '#btn-menu']) for (const el of document.querySelectorAll(s)) { if (el.hidden || !el.getClientRects().length) continue; const r = el.getBoundingClientRect(); if (r.left < 0 || r.right > innerWidth) continue; const x = r.left + 6, e = document.elementFromPoint(x, r.top + r.height / 2); if (e && !el.contains(e) && e !== el) bad.push(`${s} under ${e.id || e.className || e.tagName}`); } return bad; });
  if (hit.length) throw new Error(hit.join('; '));
}
// With the menu open on the Character screen the token has not moved and nothing is under it: the sheet and its columns leave room for it (round 6, R25).
async function tokenKept(page) {
  const at = () => page.evaluate(() => { const r = document.getElementById('btn-menu').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top)].join(','); });
  await closeMenu(page); const before = await at();
  await openChar(page); const during = await at();
  if (before !== during) throw new Error(`the token moved for the menu: ${before} then ${during}`);
  const over = await page.evaluate(() => { const t = document.getElementById('btn-menu'), r = t.getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); const d = document.getElementById('drawer').getBoundingClientRect(); const lv = document.querySelector('#menu-levels').getBoundingClientRect(); return { onTop: !!e && (t === e || t.contains(e)), levelsBottom: lv.bottom, tokenTop: r.top, wide: innerWidth >= 900, drawerRight: d.right, tokenLeft: r.left, tokenRight: r.right }; });
  if (!over.onTop) throw new Error('something is over the token with the menu open');
  if (over.levelsBottom > over.tokenTop + 1 && !(over.wide && over.drawerRight < over.tokenLeft)) throw new Error(`the menu runs under the token: ${JSON.stringify(over)}`);
}

// End turns until it is `id`'s turn.
async function walkTo(page, id) {
  for (let k = 0; k < 12 && (await state(page, (S) => S.encounter.order[S.encounter.turn].id)) !== id; k++) {
    await page.evaluate(() => { const S = window.hextable.state; window.hextable.act({ type: 'endTurn', actor: S.encounter.order[S.encounter.turn].id }); });
    await wait(page, () => window.hextable.waiting === 0, null, 15000);
  }
}

async function solo(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, phone = opts.viewport.width <= 600;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = (n) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/actionpanel-${n}-${phone ? 'phone' : 'wide'}.png` }).catch(() => {}) : null);

      await run.do('exploring, the card opens on Explore: Search is in the top four, the DM has Lead the party and the rests', async () => {
        await go(page, url);
        await page.click('#lobby-solo'); await wait(page, () => window.hextable?.state?.entities);
        await pick(page, 'Brenna');
        await waitTab(page, 'explore');
        await waitShown(page, '#ap-explore');
        if (await shown(page, '#ap-spells')) throw new Error('the Cast group is open in front of Explore');
        const r = await rows(page);
        // Decision 6 (#1957): Search, Hide, Follow and Lead are the first four, in that order, in one row, each at least 44 px tall and on the screen without scrolling.
        if (JSON.stringify(r.slice(0, 4)) !== JSON.stringify(['search', 'hide', 'follow', 'lead'])) throw new Error(`the four verbs are not first: ${r}`);
        for (const want of ['check']) if (!r.includes(want)) throw new Error(`no ${want} row in ${r}`);
        const vb = await page.$$eval('#ap-explore .ap-verbs [data-row]', (bs) => bs.map((b) => { const q = b.getBoundingClientRect(); return { id: b.dataset.row, top: Math.round(q.top), h: Math.round(q.height), bottom: Math.round(q.bottom), w: Math.round(q.width) }; }));
        if (vb.length !== 4 || new Set(vb.map((b) => b.top)).size !== 1) throw new Error(`the verbs are not one row of four: ${JSON.stringify(vb)}`);
        if (vb.some((b) => b.h < 44 || b.w < 44)) throw new Error(`a verb under 44 px: ${JSON.stringify(vb)}`);
        const inH = await page.evaluate(() => innerHeight);
        if (vb.some((b) => b.bottom > inH)) throw new Error(`the verbs are below the screen (${inH}): ${JSON.stringify(vb)}`);
        for (const no of ['shortRest', 'longRest']) if (r.includes(no)) throw new Error(`${no} is in Explore: the rests are the Rest group`);
        await page.click('#ap-bar-rest'); await waitShown(page, '#ap-rest [data-row="shortRest"]'); await waitShown(page, '#ap-rest [data-row="longRest"]');
        await page.click('#ap-bar-explore'); await waitShown(page, '#ap-explore');
        const grid = await page.$$eval('#ap-explore .ap-grid [data-row]', (b) => b.length);
        // Study is a tile where a player looks (#1550): four tiles, or five when Search is the fourth, the last then as wide as the grid.
        if (grid < 1 || grid > 5) throw new Error(`${grid} large buttons under the verbs, not one to five`);
        if (!(await page.$('#ap-explore .ap-grid [data-row="study"]'))) throw new Error('Study is not a tile of Explore');
        if (grid % 2 === 1) {
          const w = await page.$$eval('#ap-explore .ap-grid', (g) => { const r = g[0].getBoundingClientRect(), l = g[0].lastElementChild.getBoundingClientRect(); return [Math.round(r.width), Math.round(l.width)]; });
          if (Math.abs(w[0] - w[1]) > 2) throw new Error(`the fifth tile is ${w[1]} px in a grid of ${w[0]}`);
        }
        const small = await page.$$eval('#ap-explore [data-row], #ap-body .ap-bar, #c-res button', (bs) => bs.filter((b) => b.getBoundingClientRect().width && b.getBoundingClientRect().height < 44).map((b) => b.textContent.trim()));
        if (small.length) throw new Error(`targets under 44 px: ${small}`);
        await tokenKept(page); await clear(page, touch, false); await shot('explore');
      });

      await run.do('a row sends what the bar button sends: Search rolls a check', async () => {
        const n = await state(page, (S) => S.timeline.length);
        await panelTab(page, 'explore');
        await page.click('#ap-explore [data-row="search"]');
        await wait(page, (k) => window.hextable.state.timeline.length > k && window.hextable.state.timeline.some((e, i) => i >= k && e.type === 'check' && e.search), n);
      });

      // Decision 6, A friend is down (#1957): the header in the bad colour with a sign, the cleric's healing armed with the friend already chosen, then Stabilise with Medicine (the engine's own `stabilize`, live).
      await run.do('a friend at 0 Hit Points while exploring: the header, Cure Wounds armed on them, Stabilise with Medicine', async () => {
        const was = await state(page, (S) => Object.values(S.entities).find((x) => x.name === 'Brenna')?.id ?? null);       // the hero this pass picked
        await closeMenu(page);
        await placeBeside(page, 'rogue', 'cleric');
        await page.evaluate(() => { const h = window.hextable; h.act({ type: 'setHp', actor: 'rogue', hp: 0 }); h.select('cleric'); });
        await wait(page, () => window.hextable.state.entities.rogue.hp === 0);
        await panelTab(page, 'explore'); await waitShown(page, '#ap-explore .ap-friend');
        const head = await page.$eval('#ap-explore .ap-friend [data-row^="down:"]', (b) => ({ t: b.textContent.replace(/\s+/g, ' ').trim(), bad: b.classList.contains('bad'), sign: !!b.querySelector('.ap-sign'), first: b.closest('.ap-friend').firstElementChild === b }));
        if (!/is dying \(0 HP\)/.test(head.t) || !head.bad || !head.sign || !head.first) throw new Error(`the friend-down header: ${JSON.stringify(head)}`);
        const order = await page.evaluate(() => { const q = (s) => document.querySelector(s)?.getBoundingClientRect().top; return [q('#ap-explore .ap-verbs'), q('#ap-explore .ap-friend'), q('#ap-explore .ap-grid')]; });
        if (!(order[0] < order[1] && order[1] <= order[2])) throw new Error(`the friend block is not between the verbs and the tiles: ${order}`);
        if (!(await shown(page, '#ap-explore .ap-friend [data-row="stabilize:rogue"]'))) throw new Error('no Stabilise row');
        const st = await page.$eval('#ap-explore [data-row="stabilize:rogue"]', (b) => ({ t: b.textContent.replace(/\s+/g, ' '), off: b.getAttribute('aria-disabled') }));
        if (!/Stabilise with Medicine \(DC 10\)/.test(st.t) || st.off !== 'false') throw new Error(`the Stabilise row: ${JSON.stringify(st)}`);
        await page.click('#ap-explore [data-row="heal:rogue:cure-wounds"]');
        await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'cure-wounds' && window.hextable.mode.picked?.[0] === 'rogue');
        await shot('friend-down');
        await page.click('#hint-cancel'); await wait(page, () => window.hextable.mode.kind === 'move');
        await page.evaluate(() => window.hextable.act({ type: 'setHp', actor: 'rogue', hp: window.hextable.state.entities.rogue.maxHp }));
        await wait(page, () => window.hextable.state.entities.rogue.hp > 0);
        await page.evaluate((id) => id && window.hextable.select(id), was);
        await closeMenu(page);
      });

      await run.do('the Heal group has a row for Second Wind with its pips and the reason it is greyed written on screen, Explore comes back', async () => {
        await panelTab(page, 'heal'); await waitTab(page, 'heal'); await waitShown(page, '#ap-heal'); await waitShown(page, '#ap-explore', false);
        await waitShown(page, '#ap-heal [data-row="feat:secondWind"], #ap-heal [data-row="feat:second-wind"]');
        if (await shown(page, '#ap-features')) throw new Error('Second Wind is in Features too: a row is in the group that is for it');
        const sw = await page.$eval('#ap-heal [data-row^="feat:"]', (b) => ({ t: b.textContent.replace(/\s+/g, ' '), off: b.getAttribute('aria-disabled'), why: b.querySelector('.ap-why')?.getBoundingClientRect().height }));
        if (!/Second Wind/.test(sw.t) || !/\d \/ \d/.test(sw.t) || !/Back on a/.test(sw.t)) throw new Error(`no pips or recharge text: ${sw.t}`);
        if (sw.off !== 'true' || !sw.why || !/full Hit Points/.test(sw.t)) throw new Error(`a greyed row does not say why on screen: ${JSON.stringify(sw)}`);
        await clear(page, touch, false);
        await panelTab(page, 'explore'); await waitTab(page, 'explore'); await waitShown(page, '#ap-spells', false);
      });

      await run.do('a condition is a pill; tapping it says how it ends, tapping again closes it', async () => {
        await page.evaluate(() => window.hextable.act({ type: 'condition', actor: 'fighter', condition: 'poisoned', on: true }));
        await openChar(page);                       // the status block (conditions) is the top of the Character screen now
        await waitShown(page, '#c-res [data-how="cond:poisoned"]');
        await page.click('#c-res [data-how="cond:poisoned"]');
        await waitShown(page, '#ap-how');
        const t = await page.$eval('#ap-how', (e) => e.textContent);
        if (!/Poisoned/.test(t) || !/Until the DM removes it/.test(t)) throw new Error(`the card does not say how it ends: ${t}`);
        if ((await page.getAttribute('#c-res [data-how="cond:poisoned"]', 'aria-expanded')) !== 'true') throw new Error('the pill is not marked open');
        await page.click('#ap-how [data-close]'); await waitShown(page, '#ap-how', false);
        await closeMenu(page);
        await page.evaluate(() => window.hextable.act({ type: 'condition', actor: 'fighter', condition: 'poisoned', on: false }));
      });

      await run.do('the groups are bars: one open at a time, with one open the others show their titles only; a second tap on the open one leaves it open (#1751)', async () => {
        await panelTab(page, 'explore');
        const bars = () => page.$$eval('#ap-body .ap-sec:not([hidden]) .ap-bar', (bs) => bs.map((b) => [b.dataset.sec, b.getAttribute('aria-expanded'), Math.round(b.getBoundingClientRect().top)]));
        const before = await bars();
        if (before.length < 3) throw new Error(`too few bars: ${JSON.stringify(before)}`);
        await page.click('#ap-bar-explore'); await sleep(250);                // a second tap: the section stays open and nothing on the page moves
        const after = await bars();
        if (JSON.stringify(after) !== JSON.stringify(before)) throw new Error(`a second tap changed the bars: ${JSON.stringify(before)} -> ${JSON.stringify(after)}`);
        if (!(await page.$eval('#ap-explore', (e) => !e.hidden && e.getClientRects().length > 0))) throw new Error('a second tap on the open bar shut the section');
        if (!(await page.evaluate(() => document.activeElement?.id === 'ap-bar-explore'))) throw new Error('the tapped bar lost the focus');
        await page.click('#ap-bar-rest'); await waitShown(page, '#ap-rest');
        await page.click('#ap-bar-explore'); await waitShown(page, '#ap-explore'); await waitShown(page, '#ap-rest', false);
        const open = await page.$$eval('#ap-body .ap-bar[aria-expanded="true"]', (b) => b.length);
        if (open !== 1) throw new Error(`${open} groups open at once`);
        const hidden = await page.$$eval('#ap-body .ap-bar[aria-expanded="false"]', (bs) => bs.filter((b) => b.offsetParent && getComputedStyle(b.querySelector('.ap-tip')).display !== 'none').map((b) => b.dataset.sec));
        if (hidden.length) throw new Error(`with one open these bars still show a tip: ${hidden}`);
        const sc = await page.evaluate(() => document.getElementById('drawer-body').scrollTop);
        await page.click('#ap-explore details.ap-more > summary');
        await wait(page, () => document.querySelector('#ap-explore details.ap-more')?.open);
        if ((await page.evaluate(() => document.getElementById('drawer-body').scrollTop)) !== sc) throw new Error('opening More scrolled the screen by itself');
        await page.click('#ap-explore details.ap-more > summary'); await wait(page, () => !document.querySelector('#ap-explore details.ap-more')?.open);
        await tokenKept(page); await shot('bars');
      });

      await run.do('Follow armed: the menu folds for the map (it is aimed there), the hint is up; Cancel puts it down and the menu stays closed', async () => {
        await panelTab(page, 'explore');
        await page.click('#ap-explore [data-row="follow"]');
        await wait(page, () => window.hextable.mode.kind === 'follow');
        await waitShown(page, '#drawer', false);
        if (await shown(page, '#ap-explore')) throw new Error('the rows are still in the way of the map');
        await waitShown(page, '#hint'); await clear(page, touch, false); await shot('armed');
        await page.click('#hint-cancel');
        await wait(page, () => window.hextable.mode.kind === 'move');
        if (await shown(page, '#drawer')) throw new Error('the menu reopened by itself');
      });

      await run.do('in a fight, on another\'s turn: Reactions is the tab, with the standing instructions', async () => {
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; window.hextable.act({ type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }); });
        await wait(page, () => !!window.hextable.state.encounter && window.hextable.waiting === 0, null, 15000);
        await closeMenu(page);
        const other = await state(page, (S) => S.encounter.order.map((o) => o.id).find((i) => S.entities[i].kind === 'pc' && i !== S.encounter.order[S.encounter.turn].id));
        await page.evaluate((i) => window.hextable.select(i), other);
        // Reactions is shown only when there is a Reaction to use (R29): this creature's group, or one line of reasons
        await openChar(page);
        await wait(page, () => !document.getElementById('ap-empty').hidden || document.querySelector('#ap-bar-reactions')?.offsetParent);
        const has = await shown(page, '#ap-bar-reactions');
        const bars = await page.$$eval('#ap-body .ap-sec:not([hidden]) .ap-bar', (b) => b.map((x) => x.dataset.sec));
        for (const no of ['attacks', 'move', 'defend', 'spells']) if (bars.includes(no)) throw new Error(`on another's turn the page offers ${no}: ${bars}`);
        if (has) {
          await waitTab(page, 'reactions'); await waitShown(page, '#ap-reactions'); await waitShown(page, '#ap-spells', false);
          await waitShown(page, '#ap-reactions [data-rx-sum]');       // #1954: the summary first; Change opens the selects in place
          await page.click('#ap-reactions [data-rx-change="open"]');
          await waitShown(page, '#ap-reactions .rx select');
          if (await page.$('#ap-reactions #sheet-reactions')) throw new Error('the sheet\'s section id is used twice');
        } else if (!/\S/.test(await page.$eval('#ap-empty', (e) => e.textContent))) throw new Error('an empty page does not say why');
        await clear(page, touch, true); await shot('reactions');
      });

      await run.do('a question waiting puts the question on the Reactions bar while the question itself is still the modal #rp', async () => {
        const who = await state(page, (S) => S.encounter.order.map((o) => o.id).find((i) => S.entities[i].kind === 'pc' && i !== S.encounter.order[S.encounter.turn].id));
        await page.evaluate((i) => { const h = window.hextable; h.state.pending = { n: 1, action: {}, ctx: {}, answers: {}, ask: { reactor: i, trigger: 'leave', options: [{ reaction: 'opportunity-attack', name: 'Opportunity Attack' }] } }; h.select(i); }, who);
        await waitShown(page, '#rp .rp-card');
        await wait(page, () => /A question is waiting/.test(document.querySelector('#ap-bar-reactions')?.textContent ?? ''));
        const t = await page.$eval('#ap-reactions', (e) => e.textContent);
        if (!/A question is waiting/.test(t)) throw new Error(`the group does not say it: ${t}`);
        await page.evaluate(() => { const h = window.hextable; h.state.pending = null; h.select(h.state.encounter.order[h.state.encounter.turn].id); });
        await wait(page, () => document.querySelector('#rp').hidden);
      });

      await run.do('on its own turn the Character screen opens on Attack with End turn; Move and the Bonus Action are there', async () => {
        // walk the order to the fighter's turn (the wizard's opens on Cast, #678, checked below)
        await walkTo(page, 'fighter');
        const me = await state(page, (S) => S.encounter.order[S.encounter.turn].id);
        await page.evaluate((i) => window.hextable.select(i), me);
        await waitTab(page, 'attacks'); await waitShown(page, '#ap-attacks'); await waitShown(page, '#c-end');
        // #2020: End turn is the sheet's
        await waitShown(page, '#ap-spells', false);
        const bars = await page.$$eval('#ap-body .ap-sec:not([hidden]) .ap-bar', (b) => b.map((x) => x.dataset.sec));
        for (const want of ['attacks', 'move']) if (!bars.includes(want)) throw new Error(`no ${want} group in ${bars}`);
        if (!(await page.$('#c-res [data-cost="bonus"]'))) throw new Error('the turn bar has no Bonus Action button');
        const un = await page.$$eval('#ap-body .ap-sec:not([hidden]) [data-row].off, #ap-body .ap-sec:not([hidden]) [data-row][aria-disabled="true"]', (b) => b.map((x) => x.dataset.row));
        if (un.length) throw new Error(`in a fight the page shows rows that cannot be used: ${un}`);
        await clear(page, touch, true); await shot('turn');
      });

      await run.do('on the wizard\'s turn (a dagger, cantrips and slots) the Character screen opens on Spells, Attack is one tap away; a group opened stays', async () => {
        await walkTo(page, 'wizard');
        await page.evaluate(() => window.hextable.select('wizard'));
        await waitTab(page, 'spells'); await waitShown(page, '#ap-spells');
        const bars = await page.$$eval('#ap-body .ap-sec:not([hidden]) .ap-bar', (b) => b.map((x) => x.dataset.sec));
        if (!bars.includes('attacks')) throw new Error(`no attacks group in ${bars}`);
        await page.click('#ap-bar-attacks'); await waitTab(page, 'attacks'); await waitShown(page, '#ap-attacks');
        await page.evaluate(() => window.hextable.select('wizard'));
        await page.waitForTimeout(300);
        if ((await page.$eval('#ap-body .ap-bar[aria-expanded="true"]', (b) => b.dataset.sec)) !== 'attacks') throw new Error('the group the player opened was taken back');
        await shot('wizard');
      });
      await run.do('the DM ends Heat Metal on one creature from its pill ("End on Goblin"); the spell goes on, and a player has no such control (#1369)', async () => {
        // A level 20 druid (Wisdom 30: DC 24) so the goblin cannot pass its Constitution save and has the Disadvantage.
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const rec = D.derive({ name: 'Fenn', class: 'druid', level: 20, abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 30, cha: 10 }, skills: [], spells: ['heat-metal'] }).record;
          h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
          return null;
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Fenn'));
        const fenn = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Fenn').id);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; });
        const gob = await spawnNear(page, 'goblin-warrior', { near: fenn, radius: 8, min: 3, sightFrom: fenn, name: 'Goblin' });
        await page.evaluate((g) => { const h = window.hextable; if (!h.state.encounter) h.act({ type: 'startEncounter', center: h.state.entities[g].pos, radius: 14 }); }, gob);
        await wait(page, () => window.hextable.state.encounter && window.hextable.waiting === 0, null, 10000);
        await walkTo(page, fenn);
        await page.evaluate(([f, g]) => window.hextable.act({ type: 'cast', actor: f, spell: 'heat-metal', slot: 2, target: g }), [fenn, gob]);
        await wait(page, (id) => (window.hextable.state.effects ?? []).some((x) => x.spell === 'heat-metal' && x.parts.some((p) => p.target === id && p.modifier && !p.ended)), gob, 10000);
        await page.evaluate((g) => window.hextable.select(g), gob);
        await openChar(page);
        const pill = '#c-res [data-how^="fx:"]';
        await waitShown(page, pill); await page.click(pill); await waitShown(page, '#ap-how');
        const btn = await page.$eval('#ap-how [data-end-on]', (b) => ({ t: b.textContent.trim(), h: b.getBoundingClientRect().height }));
        if (btn.t !== 'End on Goblin') throw new Error(`the control says "${btn.t}"`);
        if (btn.h < 43.5) throw new Error(`the control is ${btn.h}px high, under 44`);
        await shot('end-on');
        // A player's panel is built with dm false: the same card has no such control (and the engine would refuse it anyway).
        const asPlayer = await page.evaluate(async ([g]) => { const A = await import('./actionpanel.js'), S = window.hextable.state, fx = S.effects.find((x) => x.spell === 'heat-metal'); const k = A.howItEnds(S, S.entities[g], `fx:${fx.id}`, { mine: true, dm: false }); return { endOn: k.endOn, end: k.end }; }, [gob]);
        if (asPlayer.endOn) throw new Error(`a player's card offers End on: ${JSON.stringify(asPlayer)}`);
        await page.click('#ap-how [data-end-on]');
        await wait(page, (id) => { const fx = (window.hextable.state.effects ?? []).find((x) => x.spell === 'heat-metal'); return !!fx && !fx.parts.some((p) => p.target === id && p.modifier && !p.ended); }, gob, 10000);
        if (!(await state(page, () => window.hextable.state.effects.some((x) => x.spell === 'heat-metal')))) throw new Error('the spell ended with the creature\'s part');
        await closeMenu(page);
      });

    } finally { await ctx.close(); }
  });
}

// #1893: out of a fight the Reactions bar is on the Character screen; Shield is set to Always from it, at the text size `size` ('normal' or 'large'). Its own scenario so that Large text costs one short run.
async function freeReactions(browser, url, label, opts, size) {
  await scenario(label, async (run) => {
    const phone = opts.viewport.width <= 600;
    const ctx = await browser.newContext(opts);
    try {
      await ctx.addInitScript((z) => { try { localStorage.setItem('hextable.uiSize', JSON.stringify(z)); } catch { /* none */ } }, size);
      const page = await ctx.newPage();
      run.watch(page);
      const shot = (n) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/actionpanel-${n}-${phone ? 'phone' : 'wide'}.png` }).catch(() => {}) : null);
      await open(page, url); await playSolo(page);
      // #1893: out of a fight, where a player sets these up, the Reactions bar is on the Character screen (last of the free bars): Shield to Always in the open menu, a tap on the bar and a choice, no scroll of the sheet,
      // and the answer is still there when a fight starts. A hero with nothing else is as before: Opportunity Attack is a reaction for any creature that can strike, so the bar is for every attacker.
      await run.do('out of a fight Shield is set to Always from the Reactions bar: the bar is last, the choice is on screen without scrolling the sheet, and it holds when a fight starts (#1893)', async () => {
        await page.evaluate(() => { const h = window.hextable; document.getElementById('dm-auto').checked = false; h.act({ type: 'setting', key: 'autoEngage', value: false }); if (h.state.encounter) h.act({ type: 'endEncounter' }); });      // free play again, and no fight starts by itself while the step runs
        await wait(page, () => !window.hextable.state.encounter && window.hextable.waiting === 0, null, 15000);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const rec = D.derive({ name: 'Ria', class: 'wizard', level: 3, abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['shield'] }).record;
          h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ria'));
        const ria = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Ria').id);
        if (await state(page, (S) => !!S.encounter)) throw new Error('a fight is on: the step is for free play');
        await page.evaluate((i) => window.hextable.select(i), ria);
        await openChar(page);                                                                        // tap 1: the menu
        await waitShown(page, '#ap-bar-reactions');
        const order = await page.$$eval('#ap-body .ap-sec:not([hidden]) .ap-bar', (b) => b.map((x) => { const r = x.getBoundingClientRect(); return [x.dataset.sec, Math.round(r.top), Math.round(r.left)]; }).sort((p, q) => p[1] - q[1] || p[2] - q[2]).map((x) => x[0]));      // as drawn: the open section is pinned, the bars after it are below it
        if (order[0] !== 'explore' || order[order.length - 1] !== 'sheet' || order[order.length - 2] !== 'reactions') throw new Error(`Reactions is not the last bar before the sheet: ${order}`);
        const sc0 = await page.evaluate(() => document.getElementById('drawer-body').scrollTop);
        await page.click('#ap-bar-reactions');                                                       // tap 2: the bar
        await waitShown(page, '#ap-reactions [data-rx-sum]');                                       // #1954: the summary; tap 3: Change
        await page.click('#ap-reactions [data-rx-change="open"]');
        await waitShown(page, '#ap-reactions select[data-rx-set="shield"]');
        await shot(`reactions-free-${size}`);
        // the select is really there: its middle is the select itself (not under the dock or a bar) and it lies inside the screen, at every text size (#1893, round 2)
        const at = await page.$eval('#ap-reactions select[data-rx-set="shield"]', (el) => { const r = el.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y); return { left: Math.round(r.left), right: Math.round(r.right), top: Math.round(r.top), bottom: Math.round(r.bottom), w: innerWidth, h: innerHeight, hit: !!hit && (hit === el || el.contains(hit)), what: hit ? (hit.id || hit.className || hit.tagName) : null }; });
        if (!at.hit || at.top < 0 || at.bottom > at.h || at.left < 0 || at.right > at.w) throw new Error(`the Shield choice is not visible and tappable: ${JSON.stringify(at)}`);
        await page.selectOption('#ap-reactions select[data-rx-set="shield"]', 'always');            // tap 4: the choice
        await wait(page, (i) => window.hextable.state.entities[i].reactions?.shield === 'always' || window.hextable.state.reactions?.[i]?.shield === 'always', ria);
        if ((await page.evaluate(() => document.getElementById('drawer-body').scrollTop)) !== sc0) throw new Error('the sheet scrolled to reach the choice');
        await closeMenu(page);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; window.hextable.act({ type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }); });
        await wait(page, () => !!window.hextable.state.encounter && window.hextable.waiting === 0, null, 15000);
        const held = await state(page, (S, i) => S.entities[i].reactions?.shield ?? S.reactions?.[i]?.shield, ria);
        if (held !== 'always') throw new Error(`the setting did not hold into the fight: ${held}`);
      });

    } finally { await ctx.close(); }
  });
}

// A table: a DM and a phone player.
async function table(browser, url) {
  await scenario('a table: a player has no Lead the party, sees Reactions on another\'s turn and Explore first', async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      await run.do('host a table, the phone joins and plays Brenna', async () => {
        await go(host, url); await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => window.hextable?.state?.entities);
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await go(phone, url); await phone.fill('#lobby-name', 'Phone Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await wait(phone, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(host, 'dm'); await waitShown(host, '#dm');
        await host.click('#dm-table button:has-text("Let in")');
        await waitShown(phone, '#lobby', false);
        await wait(phone, () => window.hextable.state?.entities?.fighter);
        await closeMenu(host);
        await phone.evaluate(() => { const R = window.hextable.R; R.cam.x += 60; R.cam.z += 60; R.cam.goal = null; });       // #1731: the camera is somewhere else when the hero is taken
        await waitShown(phone, '#menu-pick');       // #1731: the list of heroes nobody plays, taken with its own two taps (the arc's chip is another way, pickChar)
        const one = '#pick-list button[data-pick]';
        await phone.locator(one).first().tap(); await phone.locator(one).first().tap();
        await wait(host, () => Object.values(window.hextable.state.entities).some((e) => e.owner));
        await closeMenu(phone);
      });
      await run.do('#1731: the camera goes to the hero the player took', async () => {
        await wait(phone, () => {
          const h = window.hextable, e = Object.values(h.state.entities).find((x) => x.owner && x.pos), p = e && h.R.screenOf(e.pos);
          return !!p && p.x > 0 && p.y > 0 && p.x < innerWidth && p.y < innerHeight;
        }, null, 10000);
      });
      await run.do('the player\'s Explore has Follow and Search, Lead the party (formations, #304) and no rests', async () => {
        await waitTab(phone, 'explore');
        const r = await rows(phone);
        if (!r.includes('follow') || !r.includes('search')) throw new Error(`rows ${r}`);
        if (!r.includes('lead')) throw new Error(`a player is not offered lead: ${r}`);
        for (const no of ['shortRest', 'longRest']) if (r.includes(no)) throw new Error(`a player is offered ${no}`);
        await clear(phone, true, false);
        await host.evaluate(() => { const h = window.hextable; const e = Object.values(h.state.entities).find((x) => x.owner); h.select(e.id); });
        await pick(host, (await host.evaluate(() => Object.values(window.hextable.state.entities).find((x) => x.owner).name)));
        await waitTab(host, 'explore');
        if (!(await rows(host)).includes('lead')) throw new Error('the DM is not offered Lead the party');
      });
      await run.do('in a fight the player is on another\'s turn: Reactions, and nothing covers the chips or the strip', async () => {
        await host.evaluate(() => { document.getElementById('dm-auto').checked = false; window.hextable.act({ type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }); });
        await wait(phone, () => !!window.hextable.state.encounter && window.hextable.waiting === 0, null, 15000);
        for (let k = 0; k < 14; k++) {
          const mineNow = await state(phone, (S) => { const c = S.entities[S.encounter.order[S.encounter.turn].id]; return !!c.owner; });
          if (!mineNow) break;
          await host.evaluate(() => { const S = window.hextable.state; window.hextable.act({ type: 'endTurn', actor: S.encounter.order[S.encounter.turn].id }); });
          await wait(host, () => window.hextable.waiting === 0, null, 15000);
        }
        await waitTab(phone, 'reactions'); await waitShown(phone, '#ap-reactions');
        await clear(phone, true, true);
      });
      await run.do('on its turn the phone is given Attacks and End turn', async () => {
        for (let k = 0; k < 14; k++) {
          const mineNow = await state(phone, (S) => !!S.entities[S.encounter.order[S.encounter.turn].id].owner);
          if (mineNow) break;
          await host.evaluate(() => { const S = window.hextable.state; window.hextable.act({ type: 'endTurn', actor: S.encounter.order[S.encounter.turn].id }); });
          await wait(host, () => window.hextable.waiting === 0, null, 15000);
          await sleep(100);
        }
        await waitTab(phone, 'attacks'); await waitShown(phone, '#c-end'); await waitShown(phone, '#ap-attacks');
        await clear(phone, true, true);
      });
    } finally { await hostCtx.close(); await phoneCtx.close(); }
  });
}

// A tap on a hex of the map: the camera is put over it first, and the tap lands where the renderer says the hex is.
function hexTapper(page, touch) {
  return async (h) => {
    await page.evaluate(async (t) => {
      const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t);
      R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22;
    }, h);
    await sleep(600);
    const pt = await page.evaluate((t) => window.hextable.R.screenOf(t), h);
    if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`hex ${JSON.stringify(h)} is not where a tap can reach it: ${JSON.stringify(pt)}`);
    await tapAt(page, touch, pt.x, pt.y);
  };
}

// A tap on a lit object's hex (#1550, DEBT T303 (4); app.js `lightFor` in the map tap): Light armed, a tap on the object within Touch chooses it, the same tap again gives it back to the caster, a tap
// on bare ground changes nothing. Cast from a Wizard (Ria) beside a chest, as objectaim.mjs does for Knock.
async function lit(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      let pos;
      const tapHex = hexTapper(page, touch);
      await run.do('a wizard with Light and a chest one hex off', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const rec = D.derive({ name: 'Ria', class: 'wizard', level: 3, abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['light'] }).record;
          h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ria'));
        pos = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Ria').pos);
        await page.evaluate((p) => {
          const h = window.hextable, level = h.state.map.levels[0].id;
          h.act({ type: 'mapEdit', ops: [{ op: 'object', object: { id: 'lamp-chest', def: 'chest', level, at: { q: p.q + 1, r: p.r }, state: 'locked' } }] });
        }, pos);
        await wait(page, () => window.hextable.state.map.objects.some((o) => o.id === 'lamp-chest'));
        await closeMenu(page);
        await pick(page, 'Ria');
      });
      await run.do('Light armed: a tap on the bare ground changes nothing, a tap on the chest chooses it, the same tap gives it back', async () => {
        await panelTab(page, 'spells');
        await page.click('#ap-spells [data-row="spell:light"]');
        await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'light');
        await closeMenu(page);
        await wait(page, () => window.hextable.mode.kind === 'spell', null, 3000);
        await tapHex({ q: pos.q - 2, r: pos.r });
        if (await page.evaluate(() => { const o = window.hextable.mode.object; return o && o !== 'self'; })) throw new Error('a tap on bare ground chose an object');
        await tapHex({ q: pos.q + 1, r: pos.r });
        await wait(page, () => window.hextable.mode.object === 'lamp-chest');
        await tapHex({ q: pos.q + 1, r: pos.r });
        await wait(page, () => { const o = window.hextable.mode.object; return !o || o === 'self'; });       // the refresh puts an unchosen light back on the caster ('self')
      });
    } finally { await ctx.close(); }
  });
}

// #1562 (DEBT T313 (1)): the Items tab's Light scroll with an object in reach. The row tap arms it (the row is `aimed`, no special case in app.js), a tap on the object chooses it, the die casts it: the object
// carries the light, the scroll is spent and the reader carries none. Knock from a scroll is `knockItem` below.
async function litItem(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const tapHex = hexTapper(page, touch);
      let pos;
      await run.do('a wizard with a Light scroll and a chest one hex off', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const h = window.hextable;
          h.act({ type: 'setSheet', sheet: { name: 'Ria', class: 'wizard', level: 3, subclass: 'evoker', abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['light'], items: [{ id: 'sc', item: 'spell-scroll', spell: 'light' }] } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ria'));
        await page.evaluate(() => { const h = window.hextable; h.act({ type: 'place', actor: Object.values(h.state.entities).find((e) => e.name === 'Ria').id, to: { q: -4, r: 3 } }); });
        await wait(page, () => Object.values(window.hextable.state.entities).find((e) => e.name === 'Ria').pos.q === -4);
        pos = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Ria').pos);
        await page.evaluate((p) => {
          const h = window.hextable, level = h.state.map.levels[0].id;
          h.act({ type: 'mapEdit', ops: [{ op: 'object', object: { id: 'lamp-chest', def: 'chest', level, at: { q: p.q + 1, r: p.r }, state: 'locked' } }] });
        }, pos);
        await wait(page, () => window.hextable.state.map.objects.some((o) => o.id === 'lamp-chest'));
        await closeMenu(page);
        await pick(page, 'Ria');
      });
      await run.do('the scroll row arms Light (nothing is sent), a tap on the chest chooses it and the die waits', async () => {
        await panelTab(page, 'items');
        await page.click('#ap-items [data-row="item:sc:0"]');
        await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'light' && !!window.hextable.mode.item);
        if (await page.evaluate(() => window.hextable.state.effects?.some((fx) => fx.spell === 'light'))) throw new Error('the row sent the Light at once');
        await closeMenu(page);
        await wait(page, () => window.hextable.mode.kind === 'spell', null, 3000);
        await tapHex({ q: pos.q + 1, r: pos.r });
        await wait(page, () => window.hextable.mode.object === 'lamp-chest');
        await wait(page, () => document.getElementById('btn-menu').classList.contains('waiting'));
      });
      await run.do('the die casts it: the chest carries the light, the scroll is spent, the reader has none', async () => {
        await sleep(500);
        await page.click('#btn-menu');
        await wait(page, () => window.hextable.state.effects?.some((fx) => fx.spell === 'light' && fx.terrain?.object === 'lamp-chest'), null, 15000);
        const r = await state(page, (S) => { const e = Object.values(S.entities).find((x) => x.name === 'Ria'); return { carries: !!e.light, scroll: (e.sheet.items ?? []).some((i) => i.id === 'sc') }; });
        if (r.carries) throw new Error('the reader carries the light');
        if (r.scroll) throw new Error('the scroll is not spent');
      });
    } finally { await ctx.close(); }
  });
}

// #1569 (DEBT T313 (3)): the Items tab's Knock scroll aimed at a locked door. The row tap arms Knock (nothing is sent), a tap on the door chooses it (`cast.object`), the die casts it: the door is no longer locked
// once the beat has played and the scroll is spent.
async function knockItem(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const tapHex = hexTapper(page, touch);
      const doorState = () => state(page, (S) => S.map.objects.find((o) => o.id === 'knock-door')?.state);
      let pos;
      await run.do('a wizard with a Knock scroll and a locked door two hexes off', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const h = window.hextable;
          h.act({ type: 'setSheet', sheet: { name: 'Ria', class: 'wizard', level: 3, subclass: 'evoker', abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['light'], items: [{ id: 'sk', item: 'spell-scroll', spell: 'knock' }] } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ria'));
        await page.evaluate(() => { const h = window.hextable; h.act({ type: 'place', actor: Object.values(h.state.entities).find((e) => e.name === 'Ria').id, to: { q: -4, r: 3 } }); });
        await wait(page, () => Object.values(window.hextable.state.entities).find((e) => e.name === 'Ria').pos.q === -4);
        pos = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Ria').pos);
        await page.evaluate((p) => {
          const h = window.hextable, level = h.state.map.levels[0].id;
          h.act({ type: 'mapEdit', ops: [{ op: 'object', object: { id: 'knock-door', def: 'door-wooden', level, at: { q: p.q + 2, r: p.r }, edge: 0, state: 'locked' } }] });
        }, pos);
        await wait(page, () => window.hextable.state.map.objects.some((o) => o.id === 'knock-door'));
        await closeMenu(page);
        await pick(page, 'Ria');
      });
      await run.do('the scroll row arms Knock (nothing is sent), a tap on the door chooses it and the die waits', async () => {
        await panelTab(page, 'items');
        await page.click('#ap-items [data-row="item:sk:0"]');
        await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'knock' && !!window.hextable.mode.item);
        if ((await doorState()) !== 'locked') throw new Error('the row changed the door');
        await closeMenu(page);
        await wait(page, () => window.hextable.mode.kind === 'spell', null, 3000);
        await tapHex({ q: pos.q + 2, r: pos.r });
        await wait(page, () => window.hextable.mode.object === 'knock-door');
        await wait(page, () => document.getElementById('btn-menu').classList.contains('waiting'));
      });
      await run.do('the die casts it: the door is not locked after the beat, the scroll is spent', async () => {
        await sleep(500);
        await page.click('#btn-menu');
        await wait(page, () => window.hextable.state.map.objects.find((o) => o.id === 'knock-door')?.state !== 'locked', null, 15000);
        await wait(page, () => !window.hextable.timeline.busy(), null, 15000);
        const s = await doorState();
        if (s !== 'closed') throw new Error(`the door is ${s}`);
        const gone = await state(page, (S) => !(Object.values(S.entities).find((x) => x.name === 'Ria').sheet.items ?? []).some((i) => i.id === 'sk'));
        if (!gone) throw new Error('the scroll is not spent');
      });
    } finally { await ctx.close(); }
  });
}

// The Aura row (#1574, DEBT T321): a wizard casts Detect Magic beside a creature with a Ring of Protection, the row appears beside Search and Study, a tap on it sends the Magic action (no die), and the reading is in the log.
async function auraRow(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      await run.do('a wizard (Ria) with Detect Magic cast, a fighter beside her carrying a Ring of Protection', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const rec = D.derive({ name: 'Ria', class: 'wizard', level: 3, abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['detect-magic'] }).record;
          h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ria'));
        await page.evaluate(() => window.hextable.act({ type: 'give', actor: 'fighter', item: 'ring-of-protection' }));       // a creature beside her wears the magic: a party creature is one the party knows of
        await wait(page, () => window.hextable.state.timeline.some((e) => e.type === 'gear' && e.pack === 'ring-of-protection'));
        await closeMenu(page);
        await pick(page, 'Ria');
        await panelTab(page, 'explore'); await waitShown(page, '#ap-explore');
        if ((await rows(page)).includes('aura')) throw new Error('the Aura row is offered before Detect Magic runs');
      });
      await run.do('the cast puts the Aura row beside Study; a tap sends the Magic action, rolls no die and the reading reaches the log', async () => {
        await page.evaluate(() => { const h = window.hextable, ria = Object.values(h.state.entities).find((e) => e.name === 'Ria'); h.act({ type: 'cast', actor: ria.id, spell: 'detect-magic', slot: 1 }); });
        await wait(page, () => window.hextable.state.effects?.some((x) => x.spell === 'detect-magic'));
        await wait(page, () => !window.hextable.timeline.busy());
        await panelTab(page, 'explore'); await waitShown(page, '#ap-explore [data-row="aura"]');
        const r = await rows(page);
        if (r.indexOf('aura') !== r.indexOf('study') + 1) throw new Error(`Aura does not follow Study: ${r}`);
        const small = await page.$$eval('#ap-explore [data-row="aura"]', (bs) => bs.filter((b) => b.getBoundingClientRect().height < 44).length);
        if (small) throw new Error('the Aura row is under 44 px');
        const off = await page.$eval('#ap-explore [data-row="aura"]', (b) => (b.getAttribute('aria-disabled') === 'true' ? b.textContent.replace(/\s+/g, ' ') : ''));
        if (off) throw new Error(`the Aura row is greyed with a ring in reach: ${off}`);
        const n = await state(page, (S) => S.timeline.length);
        await page.click('#ap-explore [data-row="aura"]');
        await wait(page, (k) => window.hextable.state.timeline.length > k, n);
        await wait(page, () => !window.hextable.timeline.busy());
        const evs = await state(page, (S, k) => S.timeline.slice(k).map((e) => e.type), n);
        if (evs.includes('check')) throw new Error(`the Magic action rolled a check: ${evs}`);
        await openTab(page, 'log');
        const log = () => page.evaluate(() => [...document.querySelectorAll('#log-list .lg-line')].map((l) => l.textContent).join('\n'));
        await wait(page, () => /Ring of Protection/.test([...document.querySelectorAll('#log-list .lg-line')].map((l) => l.textContent).join('\n')), null, 8000).catch(async () => { throw new Error(`no reading in the log: ${(await log()).slice(-300)}`); });
        await closeMenu(page);
      });
    } finally { await ctx.close(); }
  });
}

// #1731: dragging the dimmed map folds the sheet. A cleric arms Cure Wounds (a slot to choose, so the sheet stays up on her spells, #750): on a phone a drag on the dimmed map folds the sheet to its handle
// with the map clear and the hint's Cancel in reach, a tap on the handle opens it again, Cancel leaves it up as it was; on the wide screen (a column) a drag folds nothing. The two search boxes have their ids.
async function aimFold(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const phone = opts.viewport.width <= 600;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const box = (sel) => page.evaluate((q) => { const r = document.querySelector(q)?.getBoundingClientRect(); return r ? { top: r.top, bottom: r.bottom, h: r.height } : null; }, sel);
      await run.do('a level 5 cleric, selected, with her spells open', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const rec = D.derive({ name: 'Cle', class: 'cleric', level: 5, subclass: 'life', abilities: { str: 10, dex: 12, con: 14, int: 10, wis: 16, cha: 10 }, skills: ['insight', 'medicine'], weapons: ['mace'] }).record;
          h.act({ type: 'addCharacter', record: rec, at: { q: 0, r: 0, z: 0 } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Cle'));
        await page.evaluate(() => window.hextable.select(Object.values(window.hextable.state.entities).find((e) => e.name === 'Cle').id));
        await panelTab(page, 'spells');
        if (!(await page.locator('#spell-search').count())) throw new Error('the spell finder has no id');
        if (!(await page.locator('#dm-monster-search').count())) throw new Error('the DM\'s monster search has no id');
      });
      await run.do('Cure Wounds armed: the hint is up, Cancel is under no panel', async () => {
        await page.click('#ap-spells [data-row="spell:cure-wounds"]');
        await waitShown(page, '#hint-cancel', true);
        await wait(page, () => /tap a target/.test(document.getElementById('hint-text').textContent));
        await sleep(500);
        const at = await page.evaluate(() => { const r = document.getElementById('hint-cancel').getBoundingClientRect(), e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return e?.id; });
        if (at !== 'hint-cancel') throw new Error(`Cancel is covered by ${at}`);
      });
      const drag = () => page.evaluate(() => {       // a finger drawn across the dimmed map: pointer events on the scrim, which sits over the map
        const sc = document.getElementById('drawer-scrim'), r = sc.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + 20;
        const fire = (type, dx) => sc.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: 'touch', clientX: x + dx, clientY: y, isPrimary: true }));
        fire('pointerdown', 0); fire('pointermove', 8); fire('pointermove', 40); fire('pointerup', 40);
      });
      if (phone) {
        await run.do('on a phone the sheet stays up at its choices until the dimmed map is dragged; then it is folded to its handle, the scrim is gone, and the map is clear', async () => {
          const up = await box('#drawer');
          if (up.h < 400 || (await page.evaluate(() => document.body.classList.contains('aim-fold')))) throw new Error(`the sheet is not up at its choices: ${JSON.stringify(up)}`);
          await drag();
          await wait(page, () => document.body.classList.contains('aim-fold'));
          const d = await box('#drawer');
          if (!d || d.h > 60) throw new Error(`the sheet is not folded: ${JSON.stringify(d)}`);
          if (await shown(page, '#drawer-scrim')) throw new Error('the scrim still dims the map');
        });
        await run.do('a tap on the handle opens the sheet again; Cancel keeps it up as it was and ends the aim', async () => {
          await page.tap('#drawer-handle');
          await wait(page, () => !document.body.classList.contains('aim-fold'));
          await sleep(500);
          const d = await box('#drawer'), hint = await box('#hint');
          if (d.h < 400) throw new Error(`the sheet did not open: ${JSON.stringify(d)}`);
          if (hint && d.top < hint.bottom) throw new Error(`the sheet rises over the hint: ${JSON.stringify({ d, hint })}`);
          await page.tap('#hint-cancel');
          await wait(page, () => window.hextable.mode.kind === undefined || window.hextable.mode.kind === 'move');
          await sleep(300);
          if (!(await page.evaluate(() => window.hextable.drawer.isOpen)) || (await box('#drawer')).h < 400) throw new Error('the sheet is not back as it was');
        });
      } else {
        await run.do('on the wide screen a drag folds nothing', async () => {
          if (await shown(page, '#drawer-scrim')) await drag();
          await sleep(200);
          if (await page.evaluate(() => document.body.classList.contains('aim-fold'))) throw new Error('a column folded');
          await page.click('#hint-cancel');
        });
      }
    } finally { await ctx.close(); }
  });
}

export default async function (browser, url) {
  await auraRow(browser, url, 'the Aura row of a running Detect Magic at 1280x800', { viewport: { width: 1280, height: 800 } });
  await auraRow(browser, url, 'the Aura row of a running Detect Magic at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await lit(browser, url, 'a tap on a lit object at 1280x800', { viewport: { width: 1280, height: 800 } });
  await lit(browser, url, 'a tap on a lit object at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await litItem(browser, url, 'a Light scroll on an object at 1280x800', { viewport: { width: 1280, height: 800 } });
  await litItem(browser, url, 'a Light scroll on an object at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await knockItem(browser, url, 'a Knock scroll on a locked door at 1280x800', { viewport: { width: 1280, height: 800 } });
  await knockItem(browser, url, 'a Knock scroll on a locked door at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await solo(browser, url, 'action panel at 1280x800', { viewport: { width: 1280, height: 800 } });
  await solo(browser, url, 'action panel at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await freeReactions(browser, url, 'free Reactions bar at 1280x800', { viewport: { width: 1280, height: 800 } }, 'normal');
  await freeReactions(browser, url, 'free Reactions bar at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, 'normal');
  await freeReactions(browser, url, 'free Reactions bar at 390x844 with touch, Large text', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, 'large');
  await table(browser, url);
  await aimFold(browser, url, 'a drag on the map folds the sheet at 1280x800', { viewport: { width: 1280, height: 800 } });
  await aimFold(browser, url, 'a drag on the map folds the sheet at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
