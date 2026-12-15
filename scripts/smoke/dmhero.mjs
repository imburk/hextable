import { scenario, wait, state, open, closeMenu, openTab, waitShown, chipPick, spotsFor, passTo, calm, sleep } from './lib.mjs';

// ---------- the DM's screen and a hero a player plays (#1809) ----------
// A hosted table, a DM window and a player window. Run twice, the DM at 1280x800 with a mouse and then on a phone (390x844, touch).
// 1. The DM's first tap on the map moves nobody's hero: the default pick is a hero nobody plays, else nobody. Choosing the player's hero on purpose still works:
//    the tap asks ("<player> plays <hero>"), the same tap again moves.
// 2. On the player's turn the DM's turn line says "<hero>'s turn (<player>)" with Skip in place of End turn; Skip asks once more, then sends endTurn with skip.
//    A hero nobody plays keeps "Your turn" and End turn. The Skip button is on the main fight screen, on screen and a thumb high.
const DESK = { viewport: { width: 1280, height: 800 } }, PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }).catch(() => {}) : null);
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

      await run.do('on the player\'s turn the DM reads "<hero>\'s turn (Cal)" with Skip in place of End turn, on screen and a thumb high', async () => {
        await dm.evaluate(() => { const h = window.hextable; h.act({ type: 'startEncounter', center: h.state.entities.m1.pos, radius: 14 }); });
        await wait(dm, () => !!window.hextable.state.encounter);
        await passTo(dm, hero, { also: [pl] });
        await calm(dm);
        await wait(dm, () => /^Round \d+ · .+'s turn \(Cal\)/.test(document.getElementById('turn-text').textContent));
        const t = await dm.evaluate(() => { const b = document.getElementById('btn-end'), r = b.getBoundingClientRect(), tl = document.getElementById('turnline').getBoundingClientRect();
          return { text: document.getElementById('turn-text').textContent, btn: b.hidden ? null : b.textContent, h: r.height, w: r.width, inView: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1, line: tl.left >= -1 && tl.right <= innerWidth + 1, scroll: document.documentElement.scrollWidth > innerWidth + 1 }; });
        if (/Your turn/.test(t.text)) throw new Error(`the DM's line says ${t.text}`);
        if (!/^Skip .+'s turn$/.test(t.btn ?? '')) throw new Error(`the button says ${t.btn}`);
        if (t.h < 43 || !t.inView || !t.line || t.scroll) throw new Error(`the Skip button or the line is off the screen or too small: ${JSON.stringify(t)}`);
        await shot(dm, `dmhero-${tag}-skip`);
      });

      await run.do('Skip asks once more, then ends the turn with skip', async () => {
        const turn = await state(dm, (S) => S.encounter.turn + '/' + S.encounter.round), n = sent.length;
        await press(dm, touch, '#btn-end');
        await wait(dm, () => /Tap again$/.test(document.getElementById('btn-end').textContent));
        await sleep(300);
        if ((await state(dm, (S) => S.encounter.turn + '/' + S.encounter.round)) !== turn || sent.slice(n).some((a) => a.type === 'endTurn')) throw new Error('the first tap ended the turn');
        await shot(dm, `dmhero-${tag}-asked`);
        await press(dm, touch, '#btn-end');
        await wait(dm, (t) => !window.hextable.state.encounter || window.hextable.state.encounter.turn + '/' + window.hextable.state.encounter.round !== t, turn);
        if (!sent.slice(n).some((a) => a.type === 'endTurn' && a.skip === true && a.actor === hero)) throw new Error(`no endTurn with skip was sent: ${JSON.stringify(sent.slice(n))}`);
      });

      await run.do('a hero nobody plays keeps "Your turn" and End turn', async () => {
        await dm.evaluate((i) => window.hextable.act({ type: 'claim', entity: i, user: '' }), other[0]);
        await wait(dm, (i) => !window.hextable.state.entities[i].owner, other[0]);
        await passTo(dm, other[0]); await calm(dm);
        await wait(dm, () => /Round \d+ · Your turn$/.test(document.getElementById('turn-text').textContent));
        if ((await dm.textContent('#btn-end')) !== 'End turn') throw new Error(`the button says ${await dm.textContent('#btn-end')}`);
        await shot(dm, `dmhero-${tag}-own`);
      });
    } finally { await dmCtx.close(); await plCtx.close(); }
  });
}

export default async function (browser, url) {
  await table(browser, url, 'dmhero: the DM and a hero a player plays, the DM at 1280x800 with a mouse and the player on a phone', DESK, PHONE);
  await table(browser, url, 'dmhero: the DM and a hero a player plays, the DM on a phone with touch and the player at 1280x800', PHONE, DESK);
}
