// A first night (#2109). Solo, on a phone and a desk, as a first visit (`newcomer`: every other pass starts as a device that knows the game): the hint bar's four lines come one at a time and leave when done; End turn
// asks once with an Action left and a foe in reach, and the next press ends the turn; on the phone a second tap well after the old six seconds still attacks, and a tap elsewhere puts the question away; Hide tips
// holds over a reload. At a table: the host card copies an address with the code and nothing else, opening it fills Join, a bad one is refused in words, and a character the player offers shows on the DM's badge.
import { sleep, scenario, wait, waitShown, open, playSolo, newcomer, placeBeside, spawnNear, tapGuarded, calm, closeMenu, viewStill, shown } from './lib.mjs';

const shot = async (page, name) => { if (!process.env.SMOKE_SHOTS) return; await sleep(400); await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }); };
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const DESK = { viewport: { width: 1280, height: 800 } };
const tip = (page) => page.evaluate(() => { const e = document.getElementById('first-tip'); return e && !e.hidden && e.getClientRects().length ? e.firstChild.textContent : ''; });
const tipIs = (page, re) => page.waitForFunction(([s]) => { const e = document.getElementById('first-tip'), t = e && !e.hidden ? e.firstChild.textContent : ''; return s ? new RegExp(s).test(t) : !t; }, [re ? re.source : ''], { timeout: 8000 }).catch(async () => { throw new Error(`the line is "${await tip(page)}", not ${re}`); });
const turnKey = (page) => page.evaluate(() => { const E = window.hextable.state.encounter; return E ? `${E.round}/${E.turn}` : ''; });
const press = (page, touch, sel) => (touch ? page.locator(sel).tap() : page.locator(sel).click());

async function solo(browser, url, label, opts) {
  await scenario(`firststeps: ${label}, a first solo game`, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts); await newcomer(ctx);
    try {
      const page = await ctx.newPage(); run.watch(page);
      let hero, foe;
      await run.do('the first line says how to walk, clear of the controls; a walk brings the second', async () => {
        await open(page, url); await playSolo(page); await calm(page);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; });
        await tipIs(page, /^Tap the ground to walk/);
        const over = await page.evaluate(() => { const r = (e) => e.getBoundingClientRect(), a = r(document.getElementById('hint')); return ['menu-open', 'btn-menu', 'cam-party'].filter((id) => { const e = document.getElementById(id), b = r(e); return b.width && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top; }); });
        if (over.length) throw new Error(`the hint bar covers ${over}`);
        if (await shown(page, '#hint-cancel')) throw new Error('a line to read has a Cancel');
        await shot(page, `${label}-1-walk`);
        hero = await page.evaluate(() => { const h = window.hextable; return Object.values(h.state.entities).find((e) => e.kind === 'pc').id; });
        await page.evaluate(async (id) => {
          const h = window.hextable, S = h.state, e = S.entities[id], { moveOptions } = await import('./shared/engine.js'), o = [...moveOptions(S, e)].find(([, v]) => v.canStop && v.cost >= 5 && v.cost <= 10), [q, r] = o[0].split(',').map(Number);
          h.act({ type: 'move', actor: id, to: { q, r } });
        }, hero);
        await tipIs(page, /^Something moves in the ruins, .*Walk that way\.$/); await shot(page, `${label}-2-meet`);
      });
      await run.do('a fight: the third line on my turn, under what a tap would do', async () => {
        foe = await spawnNear(page, 'ogre', { near: hero });
        await page.evaluate((f) => { const h = window.hextable; if (!h.state.encounter) h.act({ type: 'startEncounter', center: h.state.entities[f].pos }); }, foe); await calm(page);
        hero = await heroTurn(page); await placeBeside(page, hero, foe); await calm(page); await closeMenu(page);
        await page.evaluate((i) => window.hextable.select(i), hero);
        await tipIs(page, /^Your turn: move, then act, then End turn\.$/); await viewStill(page); await shot(page, `${label}-3-turn`);
      });
      if (touch) await run.do('"tap again to attack" waits: a tap elsewhere clears it, and a second tap after the old six seconds attacks', async () => {
        const hits = () => page.evaluate((h) => window.hextable.state.timeline.filter((x) => x.type === 'attack' && x.actor === h).length, hero), before = await hits();
        const asks = () => page.evaluate(() => /tap again to attack$/.test(document.getElementById('hint-text').textContent));
        await tapGuarded(page, touch, foe); await wait(page, () => /tap again to attack$/.test(document.getElementById('hint-text').textContent));
        await page.locator('#menu-open').tap(); await closeMenu(page);
        if (await asks()) throw new Error('a tap on the menu left the question standing');
        await tapGuarded(page, touch, foe); await wait(page, () => /tap again to attack$/.test(document.getElementById('hint-text').textContent));
        if (await hits() !== before) throw new Error('a first tap attacked');
        await sleep(8000);
        if (!(await asks())) throw new Error('the question went by itself');
        if (!(await page.evaluate(() => document.querySelectorAll('.label.keymark').length))) throw new Error('the foe has no ring');
        await shot(page, `${label}-4-tap-again`);
        await tapGuarded(page, touch, foe);
        await page.waitForFunction(([h, n]) => window.hextable.state.timeline.filter((x) => x.type === 'attack' && x.actor === h).length > n, [hero, before], { timeout: 8000 });
        await calm(page);
        await page.evaluate(() => { const h = window.hextable; h.act({ type: 'setHp', actor: Object.values(h.state.entities).find((e) => e.tpl === 'ogre').id, hp: 68 }); });
      });
      await run.do('End turn asks once with the Action left and a foe in reach; the next press ends the turn, and the line goes', async () => {
        for (let i = 0; i < 30 && !(await page.evaluate((h) => { const S = window.hextable.state, E = S.encounter; return E.order[E.turn].id === h && E.budget.action; }, hero)); i++) { await page.evaluate(() => { const h = window.hextable, E = h.state.encounter; h.act({ type: 'endTurn', actor: E.order[E.turn].id }); }); await calm(page); }
        await page.evaluate((i) => window.hextable.select(i), hero); await waitShown(page, '#turn-end');
        const was = await turnKey(page); await press(page, touch, '#turn-end'); await sleep(700);
        if (await turnKey(page) !== was) throw new Error('the turn ended without a word');
        const said = await page.textContent('#toast'); if (!/still has an Action, and can hit Ogre.*Tap End turn again/.test(said)) throw new Error(`it said "${said}"`);
        await shot(page, `${label}-5-end-asks`);
        await press(page, touch, '#turn-end'); await page.waitForFunction((k) => { const E = window.hextable.state.encounter; return !E || `${E.round}/${E.turn}` !== k; }, was, { timeout: 8000 });
        // #2139: the next hero's turn of the first fight has its own line, so none is expected gone here
        if (/Tap End turn again/.test(await page.evaluate(() => { const t = document.getElementById('toast'); return t.hidden ? '' : t.textContent; }))) throw new Error('the question outlived its turn');
      });
      await run.do('after the fight the last line; Hide tips ends them, over a reload too', async () => {
        await calm(page);
        // #2443: a fight with nothing defeated leaves no rewards line, so a foe is downed first for there to be rewards to wait for.
        await page.evaluate(() => { const h = window.hextable; h.act({ type: 'setHp', actor: h.state.encounter.order.map((o) => h.state.entities[o.id]).find((e) => e?.side === 'foe' && e.hp > 0).id, hp: 0 }); }); await calm(page);
        await page.evaluate(() => { const h = window.hextable; if (h.state.encounter) h.act({ type: 'endEncounter' }); }); await calm(page);
        await waitShown(page, '#cc-chip'); if (await tip(page)) throw new Error('a line stands while the rewards wait, over their button');
        await press(page, touch, '#cc-chip'); await waitShown(page, '#cc [data-cc="publish"]'); await press(page, touch, '#cc [data-cc="publish"]'); await calm(page);
        if (await shown(page, '#cc [data-cc="continue"]')) await press(page, touch, '#cc [data-cc="continue"]');
        await tipIs(page, /^The fight is over\. Tap the die to see your hero/); await shot(page, `${label}-6-after`);
        await press(page, touch, '#tips-hide'); await tipIs(page, null);
        await page.reload(); await wait(page, () => window.hextable?.state?.entities || !document.getElementById('lobby').hidden, null, 15000);
        if (!(await page.evaluate(() => window.hextable?.state?.entities))) await playSolo(page);
        await calm(page); if (await tip(page)) throw new Error('a hidden line came back');
      });
    } finally { await ctx.close(); }
  });
}
// Ends the foes' turns until a hero is up (a hero's turn that passes has done the third line); returns that hero.
async function heroTurn(page) {
  for (let i = 0; i < 30; i++) {
    const cur = await page.evaluate(() => { const S = window.hextable.state, o = S.encounter.order[S.encounter.turn]; return { id: o.id, side: S.entities[o.id].side }; });
    if (cur.side === 'party') return cur.id;
    await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur.id); await calm(page);
  }
  throw new Error('it never became a hero\'s turn');
}

async function table(browser, url) {
  await scenario('firststeps: an invite link fills Join, and an offered character is on the DM\'s badge', async (run) => {
    const hostCtx = await browser.newContext(DESK), phoneCtx = await browser.newContext(PHONE);
    try {
      await hostCtx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(url).origin });
      const dm = await hostCtx.newPage(), pl = await phoneCtx.newPage(); run.watch(dm, ' (dm)'); run.watch(pl, ' (player)');
      let link, code;
      await run.do('the host card copies the address with the code alone, and the code by itself', async () => {
        await open(dm, `${url}?stillms=9000#x`); await dm.fill('#lobby-name', 'Smoke DM'); await dm.click('#lobby-host'); await waitShown(dm, '#host-code');
        code = await dm.textContent('#host-code'); await shot(dm, 'desk-host-card');
        await dm.click('[data-hc="link"]'); await wait(dm, () => document.querySelector('[data-hc="link"]').textContent === 'Copied'); link = await dm.evaluate(() => navigator.clipboard.readText());
        if (link !== `${new URL(url).origin}/?join=${code}`) throw new Error(`the link is ${link}`);
        await dm.click('[data-hc="copy"]'); await wait(dm, () => document.querySelector('[data-hc="copy"]').textContent === 'Copied');
        if (await dm.evaluate(() => navigator.clipboard.readText()) !== code) throw new Error('the code alone is not copied');
      });
      await run.do('a bad code in an address is refused in words and never put in the page', async () => {
        await open(pl, `${url}?join=%3Cimg%20src%3Dx%3E`);
        await wait(pl, () => /no table code we can read/.test(document.getElementById('lobby-msg').textContent));
        const s = await pl.evaluate(() => ({ code: document.getElementById('lobby-code').value, img: document.querySelectorAll('#lobby img:not([src="./frontpage.png"])').length, at: location.search })); if (s.code || s.img || s.at) throw new Error(JSON.stringify(s));
        await shot(pl, 'phone-bad-link');
      });
      await run.do('the link opens Join with the code filled in; the player asks and is let in', async () => {
        await pl.goto(link); await waitShown(pl, '#lobby-code');
        const s = await pl.evaluate(() => ({ code: document.getElementById('lobby-code').value, msg: document.getElementById('lobby-msg').textContent, at: location.search })); if (s.code !== code || !s.msg.includes(`table ${code}`) || s.at) throw new Error(JSON.stringify(s));
        await shot(pl, 'phone-invited');
        await pl.fill('#lobby-name', 'Ana'); await pl.locator('#lobby-join').tap(); await dm.locator('.host-in').click(); await wait(pl, () => window.hextable?.state?.entities);
      });
      await run.do('the player offers a character: the DM\'s badge goes up by one, and Read opens the offer', async () => {
        await dm.evaluate(() => document.querySelector('[data-hc="close"]').click());
        const n = () => dm.evaluate(() => { const b = document.getElementById('menu-badge'); return b.hidden ? 0 : Number(b.textContent); }), was = await n();
        await pl.evaluate(async () => { const { PREGEN_SHEETS } = await import('./shared/content/index.js'); window.hextable.act({ type: 'offer', sheet: { ...structuredClone(PREGEN_SHEETS.wizard), name: 'Wim' } }); });
        await dm.waitForFunction((k) => { const b = document.getElementById('menu-badge'); return !b.hidden && Number(b.textContent) === k + 1; }, was, { timeout: 8000 });
        await dm.click('#menu-open'); await waitShown(dm, '[data-wait^="offer:"]'); await shot(dm, 'desk-offer-waiting');
        if (!/Ana offers a character: Wim, level \d+ Wizard/.test(await dm.textContent('#waiting-list'))) throw new Error(await dm.textContent('#waiting-list'));
        await dm.click('[data-wait^="offer:"]');
        await wait(dm, () => { const r = document.querySelector('#dm-table .offer'), b = r?.getBoundingClientRect(); return !!b && b.height > 0 && b.top >= 0 && b.top < innerHeight && r.querySelector('details').open; }); await shot(dm, 'desk-offer-open');
      });
      await run.do('a link to another table, opened in a window with a seat: the seat is said, Join asks once more, and the example adventure\'s button steps aside', async () => {
        await pl.goto(`${url}?join=ZZZZZZ`); await waitShown(pl, '#lobby-code');
        const seen = () => pl.evaluate(() => ({ msg: document.getElementById('lobby-msg').textContent, join: document.getElementById('lobby-join').textContent, mill: !document.getElementById('mill-play').hidden, seat: JSON.parse(sessionStorage.getItem('hextable.session') ?? 'null')?.code }));
        let s = await seen(); if (!s.msg.includes(`You have a seat at table ${code}. Joining leaves it`) || s.mill || s.seat !== code) throw new Error(JSON.stringify(s));
        await pl.locator('#lobby-join').tap(); s = await seen(); if (s.join !== 'Tap again to join' || s.seat !== code) throw new Error(`one tap: ${JSON.stringify(s)}`);
        await shot(pl, 'phone-held-seat');
        await pl.goto(url); await wait(pl, () => window.hextable?.state?.entities, null, 15000);
      });
    } finally { await hostCtx.close(); await phoneCtx.close(); }
  });
}

export default async function firststeps(browser, url) {
  await solo(browser, url, 'phone', PHONE);
  await solo(browser, url, 'desk', DESK);
  await table(browser, url);
}
