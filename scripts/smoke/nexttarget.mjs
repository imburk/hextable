import { sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip, viewStill } from './lib.mjs';

// ---------- "Next target": a creature that must be tapped but is off the visible map (#1765) ----------
// A level 5 wizard on her turn with Magic Missile armed (every foe in reach is lit). The view is brought in close so some lit foes are off the screen or under the hint bar:
// the hint bar then offers "Next target (n off the map)". One tap brings the next such foe to the map, the aim is as it was, and a tap on that foe is taken as a target.
// #1789: a harmful spell aimed at a spot (Fireball) lights no creature, so the foes within its reach stand for them: the same button, the same one-tap bring.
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
          const rec = D.derive({ name: 'Ria', class: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['magic-missile', 'fireball'] }).record;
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

      await run.do('Fireball (a spot, no creature lit): the foes in its reach off the map are offered too, one tap brings one in, the aim stays', async () => {
        await page.click('#hint-cancel');
        await wait(page, () => window.hextable.mode.kind === 'move');
        await chip(page, 'Ria'); await panelTab(page, 'spells');
        await page.click('#ap-spells [data-row="spell:fireball"]');
        await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'fireball');
        await closePanels(page);
        // the foes within 150 ft (30 hexes) of her, where each is drawn
        const reach = () => page.evaluate(() => {
          const h = window.hextable, S = h.state, R = h.R, me = Object.values(S.entities).find((e) => e.name === 'Ria');
          const d = (a, b) => { const dq = a.q - b.q, dr = a.r - b.r; return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2; };
          return Object.values(S.entities).filter((e) => e.side === 'foe' && e.hp > 0 && e.pos && d(e.pos, me.pos) <= 30).map((e) => {
            const p = R.screenOf(e.pos), t = p && document.elementFromPoint(p.x, p.y);
            return { id: e.id, on: !!p && p.x > 4 && p.y > 4 && p.x < innerWidth - 4 && p.y < innerHeight - 4 && t?.id === 'gl', x: p?.x, y: p?.y };
          });
        });
        let foes = [];
        for (const dist of [9, 6, 4, 3]) {
          await page.evaluate((d) => { const R = window.hextable.R; R.cam.dist = d; R.focus(Object.values(window.hextable.state.entities).find((e) => e.name === 'Ria').id, true); }, dist);
          await viewStill(page).catch(() => {}); await sleep(500);
          foes = await reach();
          if (foes.some((x) => !x.on)) break;
        }
        const offNow = foes.filter((x) => !x.on);
        if (!offNow.length) throw new Error(`no foe in Fireball's reach is off the map even close in: ${JSON.stringify(foes)}`);
        await wait(page, () => !document.getElementById('hint-next').hidden, null, 3000);
        const b = await btn();
        if (!b.shown || b.text !== `Next target (${offNow.length} off the map)`) throw new Error(`button: ${JSON.stringify(b)} for ${offNow.length} off: ${JSON.stringify(offNow)}`);
        if (touch && b.h < 44) throw new Error(`a touch target of ${b.h}px`);
        await shot('4-fireball-offered');
        await (touch ? page.locator('#hint-next').tap() : page.locator('#hint-next').click());
        await sleep(300); await viewStill(page).catch(() => {}); await sleep(500);
        const on = (await reach()).filter((x) => x.on).length;
        if (on <= foes.filter((x) => x.on).length) throw new Error(`no foe came onto the map: ${JSON.stringify(await reach())}`);
        const mode = await page.evaluate(() => ({ kind: window.hextable.mode.kind, id: window.hextable.mode.id }));
        if (mode.kind !== 'spell' || mode.id !== 'fireball') throw new Error(`the aim changed: ${JSON.stringify(mode)}`);
        await shot('5-fireball-brought');
      });

      await run.do('a different aim (cancelled) has no button', async () => {
        await page.click('#hint-cancel');
        await wait(page, () => window.hextable.mode.kind === 'move');
        await wait(page, () => document.getElementById('hint-next').hidden, null, 3000);
      });
    } finally { await ctx.close(); }
  });
}

// ---------- #1799: Next target for every aim whose target is a creature ----------
// A level 5 cleric (Bless, a light crossbow) on her turn. A weapon armed from the attack row lights the foes in reach; Bless lights the friends in reach (the next friend, not a foe). Both are
// offered "Next target" when one is off the map or under a button, the first tap brings it in, and the aim is as it was. Cancel and the sheet do not hide the hint bar's button when it shows.
export async function nextTargetAims(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-nexttarget-${n}.png` }); };
      const lit = () => page.evaluate(() => {
        const h = window.hextable, R = h.R, hl = (R.inner ?? R).hl, S = h.state;
        return [...new Set([...(hl.targets ?? []), ...(hl.allies ?? [])])].sort().map((id) => {
          const p = R.screenOf(S.entities[id].pos), t = p && document.elementFromPoint(p.x, p.y);
          return { id, on: !!p && p.x > 4 && p.y > 4 && p.x < innerWidth - 4 && p.y < innerHeight - 4 && t?.id === 'gl', x: p?.x, y: p?.y };
        });
      });
      const btn = () => page.evaluate(() => { const b = document.getElementById('hint-next'); return { shown: !b.hidden && b.getClientRects().length > 0, text: b.textContent, h: b.getBoundingClientRect().height }; });
      const closeIn = async (id, mustOff) => {       // as close as it takes: some lit creatures, not all, are out of reach of a finger
        let off = [];
        for (const dist of [9, 6, 4, 3]) {
          await page.evaluate(([d, i]) => { const R = window.hextable.R; R.cam.dist = d; R.focus(i, true); }, [dist, id]);
          await viewStill(page).catch(() => {}); await sleep(500);
          off = (await lit()).filter((x) => !x.on);
          if (off.length) break;
        }
        if (mustOff && !off.length) throw new Error(`nobody lit is off the map even close in: ${JSON.stringify(await lit())}`);
        return off;
      };
      const offered = async (off, tag) => {
        await wait(page, () => !document.getElementById('hint-next').hidden, null, 3000);
        const b = await btn();
        if (!b.shown || b.text !== `Next target (${off.length} off the map)`) throw new Error(`button: ${JSON.stringify(b)} for ${off.length} off: ${JSON.stringify(off)}`);
        if (touch && b.h < 44) throw new Error(`a touch target of ${b.h}px`);
        await shot(`${tag}-offered`);
      };
      const bring = async (off, kind, id, tag) => {
        const first = off[0].id;
        await (touch ? page.locator('#hint-next').tap() : page.locator('#hint-next').click());
        await sleep(300); await viewStill(page).catch(() => {}); await sleep(500);
        const me = (await lit()).find((x) => x.id === first);
        if (!me?.on) throw new Error(`${first} is still off the map after Next target: ${JSON.stringify(me)}`);
        const mode = await page.evaluate(() => ({ kind: window.hextable.mode.kind, id: window.hextable.mode.id }));
        if (mode.kind !== kind || mode.id !== id) throw new Error(`the aim changed: ${JSON.stringify(mode)}`);
        await shot(`${tag}-brought`);
      };
      let cleric;

      await run.do('a level 5 cleric on her turn in a fight', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const rec = D.derive({ name: 'Tam', class: 'cleric', level: 5, subclass: 'life', abilities: { str: 12, dex: 14, con: 14, int: 10, wis: 17, cha: 10 }, skills: ['insight', 'medicine'], weapons: ['light-crossbow'], spells: ['bless', 'sacred-flame'] }).record;
          h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Tam'));
        cleric = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Tam').id);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; const S = window.hextable.state; const foe = Object.values(S.entities).find((e) => e.side === 'foe' && e.hp > 0); window.hextable.act({ type: 'startEncounter', center: foe.pos, radius: 14 }); });
        await wait(page, () => window.hextable.state.encounter, null, 8000);
        await wait(page, () => window.hextable.waiting === 0, null, 20000);
        for (let i = 0; i < 30; i++) {
          const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
          if (cur === cleric) break;
          await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
          await wait(page, () => window.hextable.waiting === 0, null, 20000);
        }
        await wait(page, (i) => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id === i; }, cleric, 20000);
        await closePanels(page);
      });

      await run.do('a weapon armed from the attack row: a foe in reach is off the map, Next target is offered and brings it in, the aim stays', async () => {
        await chip(page, 'Tam');
        await panelTab(page, 'attacks');
        await page.click('#ap-attacks [data-row^="atk:"]');
        await wait(page, () => window.hextable.mode.kind === 'attack');
        const id = await page.evaluate(() => window.hextable.mode.id);
        await closePanels(page);
        const off = await closeIn(cleric, true);
        await offered(off, '6-weapon');
        await bring(off, 'attack', id, '7-weapon');
      });

      await run.do('Bless armed: friends in reach are lit; one off the map is offered and brought in, the aim stays', async () => {
        await page.click('#hint-cancel');
        await wait(page, () => window.hextable.mode.kind === 'move');
        await chip(page, 'Tam'); await panelTab(page, 'spells');
        await page.click('#ap-spells [data-row="spell:bless"]');
        await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'bless');
        await closePanels(page);
        const off = await closeIn(cleric, true);
        await offered(off, '8-bless');
        await bring(off, 'spell', 'bless', '9-bless');
      });

      await run.do('Cancel ends the aim and the button goes', async () => {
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
  await nextTargetAims(browser, url, 'Next target for a weapon and Bless at 1280x800', { viewport: { width: 1280, height: 800 } });
  await nextTargetAims(browser, url, 'Next target for a weapon and Bless at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
