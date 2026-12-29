import { sleep, scenario, wait, open, playSolo, tapAt, closePanels, closeMenu, openMenu, waitShown, panelTab, chip, selectAndMove, chipPick } from './lib.mjs';

// ---------- cancelling a spell's aim gives the turn's bars back at once (issue #1846) ----------
// At 390x844 with touch. A spell armed from the sheet folds it when it has nothing to choose (a level 9 wizard's Cone of Cold) and, since #2049, when every choice has an answer (a level 13 wizard's slot: the lowest that casts it; the die brings the sheet back over the aim); the sheet may also be folded to its handle by a drag. Where arming folded the sheet, Cancel (the hint bar's, or Escape,
// with the spot marked or not) gives it back open at Spells, and the next spell is one tap on its row. A person who shut the menu themselves (the first Escape at
// level 13) finds it shut after the cancel: they put it away. A cast that is sent leaves it shut. Once solo, once at a hosted table.
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const CASTERS = [['Ria', 9], ['Una', 13]];       // no slot to choose; a slot to choose with its answer (both fold the sheet when armed)
const WIZ = (n, l) => [n, l];

const look = (page) => page.evaluate(() => {
  const h = window.hextable, d = h.drawer, vis = (s) => { const e = document.querySelector(s); if (!e || e.hidden || !e.getClientRects().length) return false; const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; };
  return { mode: h.mode.kind, open: d.isOpen, tab: d.tab, fold: document.body.classList.contains('aim-fold'), bars: vis('#ap-spells'), spells: document.getElementById('card')?.dataset.filter === 'cast', cancel: vis('#hint-cancel') };
});
async function ways(run, page, name, level) {
  const arm = async (id) => { await panelTab(page, 'spells'); await page.tap(`#ap-spells [data-row="spell:${id}"]`); await wait(page, (i) => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === i, id); await sleep(700); };
  const mark = async () => { const pt = await page.evaluate((n) => { const h = window.hextable, e = Object.values(h.state.entities).find((x) => x.name === n); return h.R.screenOf({ q: e.pos.q + 3, r: e.pos.r }); }, name); await tapAt(page, true, pt.x, pt.y); await sleep(500); };
  const barsIn = () => wait(page, () => { const e = document.querySelector('#ap-spells'); if (!e || e.hidden || !e.getClientRects().length) return false; const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }, null, 3000).catch(() => {});
  const back = async (way) => {       // the sheet is open at Spells and one tap arms another spell
    await wait(page, () => window.hextable.mode.kind === 'move', null, 4000).catch(() => {}); await barsIn();
    const v = await look(page);
    if (v.mode !== 'move' || !v.open || v.tab !== 'sheet' || !v.bars || !v.spells || v.fold) throw new Error(`${way}: after the cancel ${JSON.stringify(v)}`);
    await page.tap('#ap-spells [data-row="spell:fireball"]');
    await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'fireball', null, 4000).catch(() => { throw new Error(`${way}: one tap on Fireball did not arm it`); });
    await sleep(300); await page.tap('#hint-cancel'); await wait(page, () => window.hextable.mode.kind === 'move');
  };
  const shut = async (way) => { await wait(page, () => window.hextable.mode.kind === 'move', null, 4000); await sleep(400); const v = await look(page); if (v.open) throw new Error(`${way}: the menu was put away and came back ${JSON.stringify(v)}`); };
  const esc = async (way) => { await page.keyboard.press('Escape'); await sleep(300); if ((await look(page)).mode === 'spell') await page.keyboard.press('Escape'); };
  await run.do('the hint bar\'s Cancel, nothing marked', async () => { await arm('cone-of-cold'); await page.tap('#hint-cancel'); await back('hint Cancel'); });
  await run.do('the hint bar\'s Cancel with the spot marked', async () => { await arm('cone-of-cold'); await mark(); if (!(await look(page)).cancel) throw new Error('no Cancel with the spot marked'); await page.tap('#hint-cancel'); await back('hint Cancel, marked'); });
  await run.do('Escape, nothing marked, and with the spot marked', async () => {
    await arm('cone-of-cold'); await esc(); await back('Escape');
    await arm('cone-of-cold'); await mark(); await esc(); await back('Escape, marked');
  });
  if (level === 13) {
    // #2049: a slot to choose has its answer (the lowest that casts it), so the sheet folds as it does for a spell with nothing to choose; the die brings it back over the aim, to change the slot.
    const die = async () => { await page.tap('#btn-menu'); await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet', null, 4000); await sleep(400); };
    await run.do('the sheet folds when armed though a slot is to choose, and the die brings it back with the aim still up', async () => {
      await arm('cone-of-cold');
      let v = await look(page); if (v.open || v.mode !== 'spell') throw new Error(`armed, the sheet did not fold ${JSON.stringify(v)}`);
      await die(); v = await look(page); if (!v.open || v.mode !== 'spell' || v.tab !== 'sheet') throw new Error(`the die did not bring the sheet back over the aim ${JSON.stringify(v)}`);
      await page.keyboard.press('Escape'); await sleep(300); await page.tap('#hint-cancel'); await shut('die, Escape, Cancel');
    });
    await run.do('Escape twice (the first puts the menu the die brought back away): it stays away', async () => { await arm('cone-of-cold'); await die(); await esc(); await shut('Escape, Escape'); });
    await run.do('the sheet folded to its handle: Cancel, and the handle tapped first', async () => {
      await arm('cone-of-cold'); await die(); await page.evaluate(() => document.getElementById('drawer-scrim').dispatchEvent(new Event('wheel'))); await sleep(400);
      if (!(await look(page)).fold) throw new Error('the sheet did not fold to its handle');
      await page.tap('#hint-cancel'); await back('Cancel with the sheet folded');
      await arm('cone-of-cold'); await die(); await page.evaluate(() => document.getElementById('drawer-scrim').dispatchEvent(new Event('wheel'))); await sleep(400);
      await page.tap('#drawer-handle'); await sleep(400);
      if ((await look(page)).fold || !(await look(page)).bars) throw new Error('a tap on the handle did not bring the sheet back');
      await page.tap('#hint-cancel'); await back('Cancel after the handle');
    });
  }
  await run.do('a cast that is sent leaves the menu shut', async () => {
    await arm('cone-of-cold'); await mark(); await mark(); await wait(page, () => window.hextable.mode.kind === 'move', null, 8000);
    await wait(page, () => !window.hextable.timeline.busy(), null, 20000);
    if ((await look(page)).open) throw new Error(`the sheet came back after a sent cast: ${JSON.stringify(await look(page))}`);
  });
}
const meadow = (page, n, l) => page.evaluate(async ([name, level]) => {
  const D = await import('./shared/derive.js'), h = window.hextable, o = {}, N = 14;
  for (let q = -N; q <= N; q++) for (let r = Math.max(-N, -q - N); r <= Math.min(N, -q + N); r++) o[`${q},${r}`] = { t: 'grass' };
  const { newMap } = await import('./shared/map.js');
  await h.act({ type: 'loadMap', map: newMap({ id: 'meadow', name: 'Meadow', starts: [{ q: 0, r: 0 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] }) });
  h.act({ type: 'addCharacter', record: D.derive({ name, class: 'wizard', level, abilities: { str: 8, dex: 14, con: 14, int: 20, wis: 12, cha: 10 }, skills: [], spells: ['fire-bolt', 'fireball', 'cone-of-cold'] }).record, at: { q: 0, r: 0, z: 0 } });
}, [n, l]);

export default async function cancelaim(browser, url) {
  for (const [name, level] of CASTERS) {
    await scenario(`cancelling an aim at 390x844 with touch: a level ${level} wizard`, async (run) => {
      const ctx = await browser.newContext(PHONE);
      try {
        const page = await ctx.newPage(); run.watch(page);
        await run.do(`a level ${level} wizard in an open meadow, selected`, async () => {
          await open(page, url); await playSolo(page); await meadow(page, name, level);
          await wait(page, (n) => Object.values(window.hextable.state.entities).some((e) => e.name === n), name);
          await closePanels(page); await chip(page, name);
        });
        await ways(run, page, name, level);
      } finally { await ctx.close(); }
    });
  }
  // #2290: a phone's aiming card is short: the cover list is behind one tap, and the sheet leaves a strip of map above it.
  await scenario('the aiming card at 390x844 with touch: cover behind one tap', async (run) => {
    const ctx = await browser.newContext(PHONE);
    try {
      const page = await ctx.newPage(); run.watch(page);
      await run.do('a wizard, and three skeletons in a row', async () => {
        await open(page, url); await playSolo(page); await meadow(page, 'Ria', 9);
        await page.evaluate(() => { for (const q of [2, 3, 4]) window.hextable.act({ type: 'spawn', monster: 'skeleton', at: { q, r: 0, z: 0 } }); });
        await wait(page, () => Object.values(window.hextable.state.entities).filter((e) => /^Skeleton/.test(e.name)).length >= 3);
        await closePanels(page); await chip(page, 'Ria');
      });
      await run.do('Fire Bolt armed says the spell and what to tap; Cover opens the list and shuts it', async () => {
        await panelTab(page, 'spells'); await page.tap('#ap-spells [data-row="spell:fire-bolt"]'); await wait(page, () => window.hextable.mode.id === 'fire-bolt'); await sleep(700);
        const said = () => page.textContent('#hint-text');
        if (/cover/.test(await said())) throw new Error(`the cover is listed unasked: ${await said()}`);
        await page.tap('#hint-cover'); await wait(page, () => /half cover/.test(document.querySelector('#hint-text').textContent), null, 3000);
        await page.tap('#hint-cover'); await wait(page, () => !/cover/.test(document.querySelector('#hint-text').textContent), null, 3000);
        await page.tap('#hint-cancel'); await wait(page, () => window.hextable.mode.kind === 'move' && document.getElementById('hint-cover').hidden);
      });
    } finally { await ctx.close(); }
  });
  await scenario('cancelling an aim on a phone at a hosted table', async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } }), phoneCtx = await browser.newContext(PHONE);
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      const [name, level] = WIZ('Ria', 9); let code;
      await run.do('host a table with a wizard on an open meadow; the phone joins and plays her', async () => {
        await open(host, url); await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await meadow(host, name, level);
        await wait(host, (n) => Object.values(window.hextable.state.entities).some((e) => e.name === n), name);
        await open(phone, url); await phone.fill('#lobby-name', 'Smoke Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await wait(phone, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openMenu(host, 'dm'); await waitShown(host, '#dm'); await host.click('#dm-table button:has-text("Let in")');
        await waitShown(phone, '#lobby', false); await wait(phone, () => window.hextable.state?.entities?.fighter);
        await closeMenu(host);
        await wait(phone, (n) => Object.values(window.hextable.state.entities).some((e) => e.name === n), name);
        await chipPick(phone, `Play as ${name}`);
        await wait(phone, (n) => Object.values(window.hextable.state.entities).some((e) => e.name === n && e.owner), name);
        await chip(phone, name);
      });
      await ways(run, phone, name, level);
    } finally { await hostCtx.close(); await phoneCtx.close(); }
  });
}
