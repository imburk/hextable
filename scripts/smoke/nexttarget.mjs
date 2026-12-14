import { sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip, viewStill } from './lib.mjs';

// ---------- "Next target": a creature that must be tapped but is off the visible map (#1765) ----------
// A level 5 wizard on her turn with Magic Missile armed (every foe in reach is lit). The view is brought in close so some lit foes are off the screen or under the hint bar:
// the hint bar then offers "Next target (n off the map)". One tap brings the next such foe to the map, the aim is as it was, and a tap on that foe is taken as a target.
export async function nextTarget(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-nexttarget-${n}.png` }); };
      // Which lit creatures can be tapped now, by what is under their screen point (the page's own question, asked the way a finger would).
      const lit = () => page.evaluate(() => {
        const h = window.hextable, R = h.R, hl = (R.inner ?? R).hl, S = h.state;
        return [...new Set([...(hl.targets ?? []), ...(hl.allies ?? [])])].sort().map((id) => {
          const p = R.screenOf(S.entities[id].pos), t = p && document.elementFromPoint(p.x, p.y);
          return { id, name: S.entities[id].name, on: !!p && p.x > 4 && p.y > 4 && p.x < innerWidth - 4 && p.y < innerHeight - 4 && t?.id === 'gl', x: p?.x, y: p?.y };
        });
      });
      const btn = () => page.evaluate(() => { const b = document.getElementById('hint-next'); return { shown: !b.hidden && b.getClientRects().length > 0, text: b.textContent, h: b.getBoundingClientRect().height }; });
      let ria;

      await run.do('a level 5 wizard on her turn in a fight, Magic Missile armed', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const rec = D.derive({ name: 'Ria', class: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['magic-missile'] }).record;
          h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ria'));
        ria = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Ria').id);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; const S = window.hextable.state; const foe = Object.values(S.entities).find((e) => e.side === 'foe' && e.hp > 0); window.hextable.act({ type: 'startEncounter', center: foe.pos, radius: 14 }); });
        await wait(page, () => window.hextable.state.encounter, null, 8000);
        await wait(page, () => window.hextable.waiting === 0, null, 20000);
        for (let i = 0; i < 30; i++) {
          const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
          if (cur === ria) break;
          await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
          await wait(page, () => window.hextable.waiting === 0, null, 20000);
        }
        await wait(page, (i) => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id === i; }, ria, 20000);
        await closePanels(page);
        await chip(page, 'Ria');
        await panelTab(page, 'spells');
        await page.click('#ap-spells [data-row="spell:magic-missile"]');
        await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'magic-missile');
        await closePanels(page);
      });

      let off = [];
      await run.do('the view close in on her: a lit foe is off the map, and the hint bar offers Next target with the count', async () => {
        for (const dist of [9, 6, 4, 3]) {       // as close as it takes: some lit foes, not all, are out of reach of a finger
          await page.evaluate((d) => { const R = window.hextable.R; R.cam.dist = d; R.focus(Object.values(window.hextable.state.entities).find((e) => e.name === 'Ria').id, true); }, dist);
          await viewStill(page).catch(() => {}); await sleep(500);
          const l = await lit();
          if (l.length < 2) throw new Error(`fewer than two foes are lit for Magic Missile: ${JSON.stringify(l)}`);
          off = l.filter((x) => !x.on);
          if (off.length) break;
        }
        if (!off.length) throw new Error('no lit foe is off the map even close in: the scenario cannot show the control');
        await wait(page, () => !document.getElementById('hint-next').hidden, null, 3000);
        const b = await btn();
        if (!b.shown || b.text !== `Next target (${off.length} off the map)`) throw new Error(`button: ${JSON.stringify(b)} for ${off.length} off: ${JSON.stringify(off)}`);
        if (touch && b.h < 44) throw new Error(`a touch target of ${b.h}px`);
        await shot('1-offered');
      });

      await run.do('a tap on it brings the first off-map foe to the map; the aim is as it was; a tap on that foe picks it', async () => {
        const first = off[0].id;
        await (touch ? page.locator('#hint-next').tap() : page.locator('#hint-next').click());
        await sleep(300); await viewStill(page).catch(() => {}); await sleep(500);
        const l = await lit(), me = l.find((x) => x.id === first);
        if (!me?.on) throw new Error(`${first} is still off the map after Next target: ${JSON.stringify(me)}`);
        const mode = await page.evaluate(() => ({ kind: window.hextable.mode.kind, id: window.hextable.mode.id }));
        if (mode.kind !== 'spell' || mode.id !== 'magic-missile') throw new Error(`the aim changed: ${JSON.stringify(mode)}`);
        await shot('2-brought');
        await tapAt(page, touch, me.x, me.y - 6);
        await wait(page, (id) => (window.hextable.mode.picked ?? []).includes(id), first, 5000);
      });

      await run.do('a second tap goes on to the next foe off the map (not the one it just brought)', async () => {
        const l0 = await lit(), first = off[0].id, n0 = await btn();
        const offNow = l0.filter((x) => !x.on).map((x) => x.id);
        if (!offNow.length) { if (n0.shown) throw new Error(`nobody is off the map and the button shows: ${JSON.stringify(n0)}`); return; }
        if (!n0.shown || n0.text !== `Next target (${offNow.length} off the map)`) throw new Error(`${offNow.length} off the map, the button: ${JSON.stringify(n0)}`);
        const ids = l0.map((x) => x.id), at = ids.indexOf(first), want = ids.map((_, k) => ids[(at + 1 + k) % ids.length]).find((id) => offNow.includes(id));
        await (touch ? page.locator('#hint-next').tap() : page.locator('#hint-next').click());
        await sleep(300); await viewStill(page).catch(() => {}); await sleep(500);
        const me = (await lit()).find((x) => x.id === want);
        if (!me?.on) throw new Error(`${want} (the next off the map after ${first}) is not on the map: ${JSON.stringify(me)}`);
        await shot('3-second');
      });

      await run.do('a different aim (cancelled) has no button', async () => {
        await page.click('#hint-cancel');
        await wait(page, () => window.hextable.mode.kind === 'move');
        await wait(page, () => document.getElementById('hint-next').hidden, null, 3000);
      });
    } finally { await ctx.close(); }
  });
}

export default async function (browser, url) {
  await nextTarget(browser, url, 'Next target at 1280x800', { viewport: { width: 1280, height: 800 } });
  await nextTarget(browser, url, 'Next target at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
