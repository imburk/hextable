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
      const lit = () => page.evaluate((w) => {
        const whole = eval(w), h = window.hextable, R = h.R, hl = (R.inner ?? R).hl, S = h.state;
        return [...new Set([...(hl.targets ?? []), ...(hl.allies ?? [])])].sort().map((id) => {
          const p = R.screenOf(S.entities[id].pos);
          return { id, name: S.entities[id].name, on: whole(id), x: p?.x, y: p?.y };       // #1823: a creature is on the map where its body is whole there, as Next target counts it
        });
      }, WHOLE);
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
        const reach = () => page.evaluate((w) => {
          const whole = eval(w), h = window.hextable, S = h.state, R = h.R, me = Object.values(S.entities).find((e) => e.name === 'Ria');
          const d = (a, b) => { const dq = a.q - b.q, dr = a.r - b.r; return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2; };
          return Object.values(S.entities).filter((e) => e.side === 'foe' && e.hp > 0 && e.pos && d(e.pos, me.pos) <= 30).map((e) => {
            const p = R.screenOf(e.pos);
            return { id: e.id, on: whole(e.id), x: p?.x, y: p?.y };
          });
        }, WHOLE);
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
      const lit = () => page.evaluate((w) => {
        const whole = eval(w), h = window.hextable, R = h.R, hl = (R.inner ?? R).hl, S = h.state;
        return [...new Set([...(hl.targets ?? []), ...(hl.allies ?? [])])].sort().map((id) => {
          const p = R.screenOf(S.entities[id].pos);
          return { id, on: whole(id), x: p?.x, y: p?.y };
        });
      }, CORNER);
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

// ---------- #1823: the turn of a hero on a phone, "Next target" for a creature cut by the edge, and a tap on a foe over a friend ----------
// Five heroes stand in a line (the four ready-made ones and a wizard, Ria, at the end), three goblins flush against its end by her and two wolves 35 and 40 ft from her. A fight is begun and it comes to Ria's turn.
// Where a creature "is whole" is asked the way a finger would: its body (foot, head, a finger's width each side) is inside the window (6 px in, the page's own margin) and the page under its foot, its head and its middle is the map.
// The menu button and the turn chip (menu.md) are small controls in the corner of the map: a creature partly under one is still tapped on the rest of it (#1799: a small box hides only what is
// under it), so `CORNER` lets a point lie under them while another is on the map. Every other box over the map, and the edge of the window, still counts.
const bodyAsk = (small) => `(id) => {
  const R = window.hextable.R, b = R.bodyOf(id); if (!b) return false;
  const r = b.r, x0 = Math.min(b.x, b.head.x) - r, x1 = Math.max(b.x, b.head.x) + r, y0 = Math.min(b.y, b.head.y), y1 = Math.max(b.y, b.head.y);
  const at = (x, y) => document.elementFromPoint(x, y), on = ([x, y]) => at(x, y)?.id === 'gl', under = ([x, y]) => ${small ? `!!at(x, y)?.closest('${small}')` : 'false'};
  const die = document.getElementById('btn-menu'), floor = die && !die.hidden && die.getClientRects().length ? die.getBoundingClientRect().top - 6 : innerHeight - 6;       // the page counts the die's row as the strip along the bottom
  const pts = [[b.x, b.y + 6], [b.head.x, b.head.y - 6], [(b.x + b.head.x) / 2, (b.y + b.head.y) / 2]];       // 6 px past the foot and the head, the page's own margin round the bars
  return x0 >= 6 && x1 <= innerWidth - 6 && y0 >= 6 && y1 <= Math.min(innerHeight - 6, floor) && pts.some(on) && pts.every((p) => on(p) || under(p));
}`;
const WHOLE = bodyAsk(''), CORNER = bodyAsk('#menu-open, #turn-chip');
const wholeOf = (page, ids) => page.evaluate(([w, list]) => { const f = eval(w); return list.map((id) => [id, f(id)]); }, [WHOLE, ids]);
async function lineUp(page, { flush = 3, far = 2, farAt = 5 } = {}) {
  await open(page, page.__url); await playSolo(page);
  await page.evaluate(async () => {
    const D = await import('./shared/derive.js'), h = window.hextable;
    const rec = D.derive({ name: 'Ria', class: 'wizard', level: 3, abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: ['arcana', 'history'], weapons: ['dagger'], spells: ['magic-missile', 'fireball'] }).record;
    h.act({ type: 'addCharacter', record: rec, at: { q: -9, r: 6, z: 0 } });
    document.getElementById('dm-auto').checked = false;
  });
  await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ria'));
  await page.evaluate(() => { const h = window.hextable; for (const e of Object.values(h.state.entities)) if (e.side === 'foe') h.act({ type: 'remove', actor: e.id }); });
  await wait(page, () => !Object.values(window.hextable.state.entities).some((e) => e.side === 'foe'));
  await page.evaluate(({ flush, far }) => {
    const h = window.hextable, pcs = Object.values(h.state.entities).filter((e) => e.kind === 'pc');
    pcs.forEach((e, i) => h.act({ type: 'place', actor: e.id, to: { q: -6 + i, r: 0 } }));
  }, { flush, far });
  await sleep(500);
  // The valley is a different one each run: a foe goes to the nearest hex to the one meant that the engine would take it on.
  await page.evaluate(async ({ flush, far, farAt }) => {
    const h = window.hextable, sp = await import('./shared/engine.js'), G = (await import('./shared/grid.js')).gridOf(h.state.map);
    const want = [];
    for (let i = 0; i < flush; i++) want.push(['goblin-warrior', { q: -3 + i, r: -1 }]);
    for (let i = 0; i < far; i++) want.push(['wolf', { q: farAt + i, r: -1 }]);
    for (const [monster, at] of want) {
      const rings = G.range({ ...at, z: 0 }, 2).sort((a, b) => G.dist(a, at) - G.dist(b, at));
      const to = rings.find((c) => sp.apply(structuredClone(h.state), { type: 'spawn', monster, at: { q: c.q, r: c.r, z: 0 } }, { role: 'dm', userId: 'dm' }).ok);
      if (!to) throw new Error(`no place for a ${monster} near ${JSON.stringify(at)}`);
      h.act({ type: 'spawn', monster, at: { q: to.q, r: to.r, z: 0 } });
      await new Promise((r) => setTimeout(r, 150));
    }
  }, { flush, far, farAt });
  await wait(page, (n) => Object.values(window.hextable.state.entities).filter((e) => e.side === 'foe').length === n, flush + far);
  await viewStill(page).catch(() => {}); await sleep(300);
}
// The fight is begun and the turns are ended (the foes' by the table) until it is `name`'s. The renderer's `frame` and `focus` are wrapped to say how it was asked (window.__frames, __looks). Returns the zoom before the fight (a wide screen: after the fight's opening look).
async function toTurn(page, name) {
  await page.evaluate(() => {
    const I = window.hextable.R.inner ?? window.hextable.R, f = I.frame.bind(I), g = I.focus.bind(I); window.__frames = []; window.__looks = [];
    I.frame = (ids, rect, o) => { const dist = I.cam.dist, got = f(ids, rect, o); window.__frames.push({ ids, o: { ...o }, got }); window.__looks.push({ kind: 'frame', id: ids[0], got, dist, refit: !!o?.refit }); return got; };
    I.focus = (id, snap) => { window.__looks.push({ kind: 'focus', id, dist: I.cam.dist }); return g(id, snap); };
  });
  const dist0 = await page.evaluate(() => (window.hextable.R.inner ?? window.hextable.R).cam.dist);
  await page.evaluate(() => window.hextable.act({ type: 'startEncounter', center: { q: -2, r: 0, z: 0 } }));
  await wait(page, () => window.hextable.state.encounter, null, 8000);
  await sleep(1200);
  // #2249: at a fight's start a wide screen with the DM's seat (solo too) takes in the fight's creatures (app.js `lookAtFight`). That one look is not a turn's: what is watched on a wide screen, the zoom too, is from after it.
  let after = null;
  if (page.viewportSize().width > 600) {
    // The fight's update, and with it that look, waits for the initiative dice to land (app.js `received`), though `state.encounter` is there at once: wait for the look
    // itself. Otherwise a machine that draws quickly is "still" before the dice are down, the list is emptied, and the fight's look is counted as the turn's.
    await wait(page, () => window.__frames.length, null, 20000);
    await viewStill(page).catch(() => {});
    after = await page.evaluate(() => { window.__frames.length = 0; window.__looks.length = 0; return (window.hextable.R.inner ?? window.hextable.R).cam.dist; });
  }
  for (let i = 0; i < 30; i++) {
    const cur = await page.evaluate(() => { const S = window.hextable.state, id = S.encounter?.order[S.encounter.turn]?.id; return { id, name: S.entities[id]?.name }; });
    if (cur.name === name) break;
    await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur.id);
    await wait(page, () => window.hextable.waiting === 0, null, 20000);
    await sleep(300);
  }
  await wait(page, () => window.hextable.waiting === 0, null, 20000);
  await sleep(300);
  return after ?? dist0;
}
const camOf = (page) => page.evaluate(() => { const c = (window.hextable.R.inner ?? window.hextable.R).cam; return { x: c.x, z: c.z, dist: c.dist, goal: !!c.goal, distGoal: c.distGoal ?? null }; });
const foeIds = (page) => page.evaluate(() => Object.values(window.hextable.state.entities).filter((e) => e.side === 'foe' && e.hp > 0).map((e) => e.id));

export async function phoneTurn(browser, url, label, opts, { reduced = false } = {}) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, phone = opts.viewport.width <= 600;
    const ctx = await browser.newContext({ ...opts, ...(reduced ? { reducedMotion: 'reduce' } : {}) });
    try {
      const page = await ctx.newPage(); page.__url = url;
      run.watch(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-turnframe-${reduced ? 'reduced-' : ''}${n}.png` }); };
      let dist0;
      await run.do('five heroes in a line, three foes flush against them and two wolves 40 ft off; it comes to the wizard\'s turn', async () => {
        await lineUp(page);
        dist0 = await toTurn(page, 'Ria');
        await viewStill(page).catch(() => {}); await sleep(300);
        await shot('1-turn');
      });
      await run.do(phone ? 'at the start of her turn every foe and the hero are whole on the map, the camera pulled back and not in' : 'on a wide screen the turn looks at the hero as it always did: no framing, the zoom as it was', async () => {
        const ids = await foeIds(page), ria = await state(page, (S) => S.encounter.order[S.encounter.turn].id);
        const whole = await wholeOf(page, [...ids, ria]);
        const cam = await camOf(page), calls = await page.evaluate(() => window.__frames);
        if (phone) {
          const cut = whole.filter(([, ok]) => !ok);
          if (cut.length) throw new Error(`not whole on the map at the start of the turn: ${JSON.stringify(cut)} camera ${JSON.stringify(cam)}`);
          if (!(cam.dist > dist0 && cam.dist <= 48)) throw new Error(`the camera did not pull back within the zoom: ${dist0} -> ${cam.dist}`);
          const last = calls.filter((c) => !c.o?.refit).at(-1);       // #1837: the hint bar growing asks the same look again (`refit`): the look the turn began with is the last that was not
          if (!last?.got || last.ids[0] !== ria) throw new Error(`the renderer was not asked to frame the hero: ${JSON.stringify(calls)}`);
          if (!!last.o.snap !== reduced) throw new Error(`snap should be ${reduced} (reduced motion): ${JSON.stringify(last.o)}`);
          if (cam.goal || cam.distGoal !== null) throw new Error(`the camera is still moving: ${JSON.stringify(cam)}`);
        } else {
          if (calls.length) throw new Error(`a wide screen was framed: ${JSON.stringify(calls)}`);
          if (Math.abs(cam.dist - dist0) > 1e-6) throw new Error(`the zoom changed on a wide screen: ${dist0} -> ${cam.dist}`);
        }
      });
      if (phone && !reduced) {
        await run.do('a pan of the player\'s while the camera is still easing to the framing is not fought; nor is a zoom after it', async () => {
          // her turn is ended, and the foes', until it is another hero's: the framing starts, and the finger goes down in the middle of it
          await page.evaluate(() => { window.__frames.length = 0; });
          const cur = await state(page, (S) => S.encounter.order[S.encounter.turn].id);
          await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
          for (let i = 0; i < 60; i++) {
            const st = await page.evaluate(() => { const S = window.hextable.state, id = S.encounter?.order[S.encounter.turn]?.id; return { kind: S.entities[id]?.kind, frames: window.__frames.length }; });
            if (st.kind === 'pc' && st.frames) break;
            if (st.kind === 'npc' && (await page.evaluate(() => window.hextable.waiting === 0))) await page.evaluate(() => { const S = window.hextable.state; window.hextable.act({ type: 'endTurn', actor: S.encounter.order[S.encounter.turn].id }); });
            await sleep(100);
          }
          if (!(await page.evaluate(() => window.__frames.length))) throw new Error('no hero\'s turn came back with a framing');
          const before = await camOf(page);
          await page.mouse.move(200, 400); await page.mouse.down(); await page.mouse.move(150, 420, { steps: 4 }); await page.mouse.move(120, 440, { steps: 4 });
          const mid = await camOf(page);
          if (mid.goal || mid.distGoal !== null) throw new Error(`the framing went on easing under the player's finger: ${JSON.stringify({ before, mid })}`);
          await page.mouse.up();
          await sleep(900);
          const after = await camOf(page);
          if (Math.abs(after.x - mid.x) > 1e-6 || Math.abs(after.z - mid.z) > 1e-6 || Math.abs(after.dist - mid.dist) > 1e-6) throw new Error(`the camera moved on after the player let go: ${JSON.stringify({ mid, after })}`);
          await page.evaluate(() => (window.hextable.R.inner ?? window.hextable.R).zoom(0.8));
          const z0 = await camOf(page); await sleep(700); const z1 = await camOf(page);
          if (Math.abs(z0.dist - z1.dist) > 1e-6 || !(z1.dist < after.dist)) throw new Error(`a zoom of the player's did not stay: ${JSON.stringify({ after, z0, z1 })}`);
        });
      }
    } finally { await ctx.close(); }
  });
}

// #1837: a phone turn with more foes than the six the framing tried first (three goblins flush against the line and five wolves 15 to 35 ft beyond them), and the hint bar of an armed spell grown over the map.
// The hero and all eight foes are whole (they fit at the farthest zoom a player may have, and the framing used to take the six nearest only); then a tall hint bar lays over the top of the map and the same turn is framed again in what is left.
export async function phoneTurnMany(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); page.__url = url;
      run.watch(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/phone-many-${n}.png` }); };
      let ria;
      await run.do('five heroes in a line, eight foes ahead of them; it comes to the wizard\'s turn', async () => {
        await lineUp(page, { flush: 3, far: 5, farAt: 1 });
        await toTurn(page, 'Ria');
        await viewStill(page).catch(() => {}); await sleep(300);
        ria = await state(page, (S) => S.encounter.order[S.encounter.turn].id);
        await shot('1-turn');
      });
      const nearest = () => page.evaluate(([w, who]) => {
        const f = eval(w), h = window.hextable, S = h.state, e = S.entities[who], R = h.R.inner ?? h.R;
        const foes = Object.values(S.entities).filter((x) => x.side === 'foe' && x.hp > 0 && x.pos).map((x) => ({ id: x.id, name: x.name, d: Math.hypot(x.pos.q - e.pos.q, x.pos.r - e.pos.r), whole: f(x.id) })).sort((a, b) => a.d - b.d);
        return { hero: f(who), foes, dist: R.cam.dist };
      }, [WHOLE, ria]);
      const check = async (what, all = true) => {
        const v = await nearest();
        if (!v.hero) throw new Error(`${what}: the hero is cut: ${JSON.stringify(v)}`);
        const cut = v.foes.filter((x, i) => !x.whole && (all || i < 3));
        if (cut.length) throw new Error(`${what}: ${cut.length} of ${v.foes.length} foes are cut by the edge though they fit at the zoom a player may have (camera ${v.dist} of 48): ${JSON.stringify(v.foes)}`);
        return v;
      };
      await run.do('at the start of the turn the hero and all eight foes are whole on the map', async () => { await check('turn start'); });
      await run.do('a tall hint bar over the top of the map: the turn is framed again in what is left, and the hero and the three nearest foes are not under the bar', async () => {
        await page.evaluate(() => { document.getElementById('hint').hidden = false; document.getElementById('hint-text').textContent = 'Magic Missile: tap up to 3 targets, then the die. ' + 'Goblin Warrior 1: half cover, Goblin Warrior 2: three-quarters cover, Goblin Warrior 3: half cover. '.repeat(9); });
        await viewStill(page).catch(() => {}); await sleep(600);
        await shot('2-tall-hint');
        const bar = await page.evaluate(() => document.getElementById('hint').getBoundingClientRect().bottom);
        if (!(bar > 300)) throw new Error(`the hint bar is not tall: ${bar}`);
        await check('tall hint', false);       // the clear part is a third of the screen now: the hero and the foes beside it, the farthest let go
      });
    } finally { await ctx.close(); }
  });
}

// #1837 (3): an armed Fire Bolt with a goblin in range behind a wall says so, in the engine's words ("There is a wall between"), not "nobody within 120 ft"; a tap on the goblin says it too.
export async function spellBehindWall(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); run.watch(page);
      let goblin;
      await run.do('a level 5 wizard with Fire Bolt and a goblin three hexes off with a wall between them', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const rec = D.derive({ name: 'Ria', class: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['fire-bolt', 'magic-missile'] }).record;
          h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
          document.getElementById('dm-auto').checked = false;
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ria'));
        await page.evaluate(() => { const h = window.hextable; for (const e of Object.values(h.state.entities)) if (e.side === 'foe') h.act({ type: 'remove', actor: e.id }); });
        await wait(page, () => !Object.values(window.hextable.state.entities).some((e) => e.side === 'foe'));
        goblin = await page.evaluate(async () => {
          const h = window.hextable, sp = await import('./shared/engine.js'), G = (await import('./shared/grid.js')).gridOf(h.state.map), ria = Object.values(h.state.entities).find((e) => e.name === 'Ria');
          const want = { q: ria.pos.q + 3, r: ria.pos.r - 1 };
          const rings = G.range({ ...want, z: 0 }, 2).sort((a, b) => G.dist(a, want) - G.dist(b, want));
          const to = rings.find((c) => G.dist(c, ria.pos) >= 3 && sp.apply(structuredClone(h.state), { type: 'spawn', monster: 'goblin-warrior', at: { q: c.q, r: c.r, z: 0 } }, { role: 'dm', userId: 'dm' }).ok);
          if (!to) throw new Error('no place for a goblin near the wizard');
          h.act({ type: 'spawn', monster: 'goblin-warrior', at: { q: to.q, r: to.r, z: 0 } });
          await new Promise((r) => setTimeout(r, 200));
          const g = Object.values(h.state.entities).find((e) => e.side === 'foe'), p = G.center(ria.pos), c = G.center(g.pos), m = [(p[0] + c[0]) / 2, (p[1] + c[1]) / 2], len = Math.hypot(c[0] - p[0], c[1] - p[1]) || 1, n = [-(c[1] - p[1]) / len, (c[0] - p[0]) / len];
          h.act({ type: 'mapEdit', ops: [{ op: 'wall', wall: { id: 'bolt-wall', kind: 'wall', level: h.state.map.levels[0].id, a: [m[0] + n[0] * 40, m[1] + n[1] * 40], b: [m[0] - n[0] * 40, m[1] - n[1] * 40] } }] });
          return g.id;
        });
        await wait(page, () => window.hextable.state.map.walls.some((w) => w.id === 'bolt-wall'));
      });
      await run.do('Fire Bolt armed: the bar names the wall, not "nobody within 120 ft"', async () => {
        await closePanels(page); await chip(page, 'Ria'); await panelTab(page, 'spells');
        await page.click('#ap-spells [data-row="spell:fire-bolt"]');
        await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'fire-bolt');
        await closePanels(page); await viewStill(page).catch(() => {});
        await wait(page, () => /wall between/i.test(document.getElementById('hint-text').textContent), null, 5000).catch(async () => { throw new Error(`the bar says: ${await page.textContent('#hint-text')}`); });
        const t = await page.textContent('#hint-text');
        if (/nobody within/.test(t)) throw new Error(`the bar still says: ${t}`);
      });
      await run.do('a tap on the goblin says why it cannot be reached', async () => {
        const at = await page.evaluate((id) => { const b = window.hextable.R.bodyOf(id); return b ? { x: b.x, y: (b.y + b.head.y) / 2 } : null; }, goblin);
        if (!at) throw new Error('the goblin has no body on the screen');
        await tapAt(page, touch, at.x, at.y);
        await wait(page, () => { const t = document.getElementById('toast'); return !t.hidden && /wall between/i.test(t.textContent); }, null, 5000).catch(async () => { throw new Error(`the toast says: ${await page.textContent('#toast')}`); });
      });
    } finally { await ctx.close(); }
  });
}

// With the hero and the foes already in view nothing moves: the camera is on the hero as it always was.
export async function phoneTurnNoChange(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); page.__url = url;
      run.watch(page);
      await run.do('three foes flush against the line, none farther: it comes to the wizard\'s turn', async () => {
        await lineUp(page, { flush: 3, far: 0 });
        await toTurn(page, 'Ria');
        await viewStill(page).catch(() => {});
      });
      await run.do('everything is whole already: no camera is framed, the zoom is as it was and the camera is on the hero', async () => {
        const ids = await foeIds(page), ria = await state(page, (S) => S.encounter.order[S.encounter.turn].id);
        const whole = await wholeOf(page, [...ids, ria]);
        if (whole.some(([, ok]) => !ok)) throw new Error(`the scenario is not one with everything in view: ${JSON.stringify(whole)}`);
        const looks = (await page.evaluate(() => window.__looks)).filter((l) => l.id === ria && !l.refit),       // #1837: a refit (the hint bar grew) is not a look the turn began with
          last = looks.at(-1), cam = await camOf(page);
        if (last?.kind !== 'focus' || looks.some((l) => l.kind === 'frame' && l.got)) throw new Error(`a camera was framed though all was in view (the last look at her was not the plain one): ${JSON.stringify(looks)}`);
        if (Math.abs(cam.dist - last.dist) > 1e-6) throw new Error(`the zoom changed: ${last.dist} -> ${cam.dist}`);
        const at = await page.evaluate((id) => { const a = (window.hextable.R.inner ?? window.hextable.R).actors.get(id); return { x: a.x, z: a.z }; }, ria);
        if (Math.hypot(cam.x - at.x, cam.z - at.z) > 0.05) throw new Error(`the camera is not on the hero: ${JSON.stringify({ cam, at })}`);
      });
    } finally { await ctx.close(); }
  });
}

// Finding 2: foes on the edge are counted, and one is brought where a finger can take it. Finding 3: a tap where a foe's picture and a friend's overlap is the foe's.
export async function edgeAndOverlap(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); page.__url = url;
      run.watch(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-edge-${n}.png` }); };
      const litNow = () => page.evaluate(([w]) => { const f = eval(w), h = window.hextable, hl = (h.R.inner ?? h.R).hl; return [...new Set([...(hl.targets ?? []), ...(hl.allies ?? [])])].sort().map((id) => ({ id, whole: f(id) })); }, [WHOLE]);
      const arm = async (row) => {
        const spell = row.startsWith('spell:');
        await chip(page, 'Ria'); await panelTab(page, spell ? 'spells' : 'attacks');
        await page.click(`#ap-${spell ? 'spells' : 'attacks'} [data-row="${row}"]`);
        await wait(page, (k) => window.hextable.mode.kind === k, spell ? 'spell' : 'attack');
        await closePanels(page);
      };
      await run.do('five heroes in a line, three foes flush, two wolves 40 ft off; the wizard\'s turn with Magic Missile armed', async () => {
        await lineUp(page);
        await toTurn(page, 'Ria');
        await arm('spell:magic-missile');
        await viewStill(page).catch(() => {}); await sleep(300);
      });
      let off;
      await run.do('the view slid so that the goblins sit on the edge: Next target counts every one cut by it, not only those whose feet are off the screen', async () => {
        // the look-at point moved along the screen's left until the goblins are on the edge, the middle one half off it
        await page.evaluate(() => {
          const h = window.hextable, I = h.R.inner ?? h.R, S = h.state, g = Object.values(S.entities).filter((e) => e.name.startsWith('Goblin Warrior')), ax = I.screenAxes();
          I.cam.goal = null; I.cam.distGoal = null;
          for (let i = 0; i < 600; i++) { const ps = g.map((e) => I.screenOf(e.pos)); if (ps.every((p) => p && p.x < 24)) break; I.cam.x += ax.right[0] * 0.15; I.cam.z += ax.right[1] * 0.15; }
        });
        await viewStill(page).catch(() => {}); await sleep(600);
        // #1896: a goblin whose edge is within a pixel or two of the page's 6 px margin is a tie between two measures taken a moment apart (the button's own timer, 400 ms; the test's, now). Slide on a hair at a time until no lit creature
        // is that close to a side of the map, so the count is the same however a frame lands; the goblins stay on the edge (the next check says they are cut with their feet on the screen).
        const slack = () => page.evaluate(() => {
          const h = window.hextable, I = h.R.inner ?? h.R, hl = I.hl, die = document.getElementById('btn-menu'), floor = die && !die.hidden && die.getClientRects().length ? die.getBoundingClientRect().top - 6 : innerHeight - 6;
          return Math.min(...[...new Set([...(hl.targets ?? []), ...(hl.allies ?? [])])].map((id) => { const b = I.bodyOf(id); if (!b) return 99; const r = b.r, x0 = Math.min(b.x, b.head.x) - r, x1 = Math.max(b.x, b.head.x) + r, y0 = Math.min(b.y, b.head.y), y1 = Math.max(b.y, b.head.y);
            return Math.min(Math.abs(x0 - 6), Math.abs(x1 - (innerWidth - 6)), Math.abs(y0 - 6), Math.abs(y1 - Math.min(innerHeight - 6, floor))); }));
        });
        for (let i = 0; i < 12 && (await slack()) < 4; i++) {
          await page.evaluate(() => { const I = window.hextable.R.inner ?? window.hextable.R, ax = I.screenAxes(); I.cam.x += ax.right[0] * 0.03; I.cam.z += ax.right[1] * 0.03; });
          await sleep(100);
        }
        await viewStill(page).catch(() => {}); await sleep(600);
        // the button follows the view on a timer: read the two together until they have stood still and agree, and only then call it a fault (what both say is in the message)
        let l, b, prev = '';
        for (let i = 0; i < 12; i++) {
          l = await litNow(); off = l.filter((x) => !x.whole);
          b = await page.evaluate(() => { const e = document.getElementById('hint-next'); return e.hidden ? '' : e.textContent; });
          const now = JSON.stringify(l) + b;
          if (now === prev && b === `Next target (${off.length} off the map)`) break;
          prev = now; await sleep(500);
        }
        const pointOff = await page.evaluate(() => { const h = window.hextable; return Object.values(h.state.entities).filter((e) => e.side === 'foe').filter((e) => { const p = h.R.screenOf(e.pos); return !p || p.x < 4 || p.y < 4 || p.x > innerWidth - 4 || p.y > innerHeight - 4; }).length; });
        if (off.length <= pointOff) throw new Error(`the scenario has no foe cut by the edge with its feet on the screen: ${off.length} not whole, ${pointOff} with feet off: ${JSON.stringify(l)}`);
        if (b !== `Next target (${off.length} off the map)`) throw new Error(`the button says "${b}" with ${off.length} not whole, after standing still: ${JSON.stringify(l)} slack ${await slack()}`);
        await shot('1-counted');
      });
      await run.do('a tap on it brings one where it is whole, clear of the hint bar, and a tap on its body picks it', async () => {
        const first = off[0].id;
        await (touch ? page.locator('#hint-next').tap() : page.locator('#hint-next').click());
        await sleep(300); await viewStill(page).catch(() => {}); await sleep(400);
        const me = (await litNow()).find((x) => x.id === first);
        if (!me?.whole) throw new Error(`${first} is not whole after Next target: ${JSON.stringify(await litNow())}`);
        // #2372: where on its body. Another creature's name can be drawn across it, and a tap there is that creature's (#1881), so the finger goes to a point of the body the map gives to this one: the middle first, then up and down it.
        const pt = await page.evaluate((id) => { const I = window.hextable.R.inner ?? window.hextable.R, b = I.bodyOf(id), hb = document.getElementById('hint').getBoundingClientRect(), more = { hintBottom: hb.bottom, top: Math.min(b.y, b.head.y) };
          for (const t of [0.5, 0.35, 0.65, 0.2, 0.8]) for (const dx of [0, -0.5, 0.5]) {
            const x = b.x + (b.head.x - b.x) * t + dx * b.r, y = b.y + (b.head.y - b.y) * t, hit = I.hitAt(x, y, 'touch');
            if (hit.id === id && !(hit.named ?? []).some((n) => n.exact && n.id !== id) && document.elementFromPoint(x, y)?.id === 'gl') return { x, y, ...more };
          }
          return more; }, first);
        if (pt.top < pt.hintBottom) throw new Error(`it is brought under the hint bar: ${JSON.stringify(pt)}`);
        if (pt.x === undefined) throw new Error(`no point of ${first}'s body is its own: other creatures or their names cover it`);
        await shot('2-brought');
        await tapAt(page, touch, pt.x, pt.y);
        await wait(page, (id) => (window.hextable.mode.picked ?? []).includes(id), first, 5000);
      });
      await run.do('where the ray meets a friend and a lit foe\'s body is under the same finger, the tap is the foe\'s', async () => {
        await page.click('#hint-cancel'); await wait(page, () => window.hextable.mode.kind === 'move');
        await arm('spell:magic-missile');
        let found = null;
        for (const [dist, pitch] of [[30, 0.95], [22, 0.95], [22, 0.7], [16, 0.95], [16, 0.6], [30, 0.6], [12, 0.8]]) {
          await page.evaluate(async ([d, p]) => {
            const h = window.hextable, I = h.R.inner ?? h.R, S = h.state, G = (await import('./shared/grid.js')).gridOf(S.map), g = Object.values(S.entities).find((e) => e.name === 'Goblin Warrior 2'), w = G.toWorld(g.pos);
            I.cam.goal = null; I.cam.distGoal = null; I.cam.x = w.x; I.cam.z = w.z; I.cam.dist = d; I.cam.pitch = p;
          }, [dist, pitch]);
          await viewStill(page).catch(() => {}); await sleep(400);
          found = await page.evaluate(() => {
            const h = window.hextable, I = h.R.inner ?? h.R, S = h.state, lit = new Set((I.hl.targets ?? []));
            let cap = null; const orig = I.onTap; I.onTap = (raw) => { cap = raw; };
            try {
              const bs = Object.keys(S.entities).filter((id) => !/Wolf/.test(S.entities[id].name)).map((id) => I.bodyOf(id)).filter(Boolean), pad = 30;       // only where creatures are drawn: a fine scan of the whole of a desk's screen is slow
              const x0 = Math.max(10, Math.min(...bs.map((b) => Math.min(b.x, b.head.x))) - pad), x1 = Math.min(innerWidth - 10, Math.max(...bs.map((b) => Math.max(b.x, b.head.x))) + pad);
              const y0 = Math.max(120, Math.min(...bs.map((b) => Math.min(b.y, b.head.y))) - pad), y1 = Math.min(innerHeight - 160, Math.max(...bs.map((b) => Math.max(b.y, b.head.y))) + pad);
              for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
                cap = null; I.tapAt(x, y, 'touch');
                if (!cap?.id || S.entities[cap.id].side !== 'party' || S.entities[cap.id].name === 'Ria') continue;       // #2372: not the caster: the wall step below needs another friend, and with only her found here it saw no overlap
                const foe = (cap.under ?? []).find((u) => lit.has(u) && S.entities[u].side === 'foe' && !(cap.along ?? []).includes(u));
                if (foe && document.elementFromPoint(x, y)?.id === 'gl') return { x, y, friend: cap.id, foe };
              }
            } finally { I.onTap = orig; }
            return null;
          });
          if (found) break;
        }
        if (!found && !touch) return;       // a pointer is as thin as the ray: a foe's body is under it only where the ray meets the foe as well, and the walk along the ray already prefers it (#1387). The rule is for a finger.
        if (!found) throw new Error('no point of the screen has a friend met first and a lit foe\'s body under the same finger: the scenario cannot show the rule');
        await shot('3-overlap');
        await tapAt(page, touch, found.x, found.y);
        await wait(page, () => (window.hextable.mode.picked ?? []).length === 1, null, 5000);
        const got = await page.evaluate(() => window.hextable.mode.picked[0]);
        if (got !== found.foe) throw new Error(`the tap picked ${got} (the friend is ${found.friend}) and not the foe ${found.foe}: ${JSON.stringify(found)}`);
      });
      await run.do('#1842: the same tap with a wall between the hero and that foe names the foe and its wall: nothing sent, no question about the friend', async () => {
        const overlap = (want) => page.evaluate((want) => { const h = window.hextable, I = h.R.inner ?? h.R, S = h.state, lit = new Set(I.hl.targets ?? []); let cap = null; const orig = I.onTap; I.onTap = (raw) => { cap = raw; };
          try {
            const bs = Object.keys(S.entities).filter((id) => !/Wolf/.test(S.entities[id].name)).map((id) => I.bodyOf(id)).filter(Boolean), pad = 30;
            const x0 = Math.max(10, Math.min(...bs.map((b) => Math.min(b.x, b.head.x))) - pad), x1 = Math.min(innerWidth - 10, Math.max(...bs.map((b) => Math.max(b.x, b.head.x))) + pad);
            const y0 = Math.max(120, Math.min(...bs.map((b) => Math.min(b.y, b.head.y))) - pad), y1 = Math.min(innerHeight - 160, Math.max(...bs.map((b) => Math.max(b.y, b.head.y))) + pad);
            for (let y = y0; y < y1; y += 2) for (let x = x0; x < x1; x += 2) {
              cap = null; I.tapAt(x, y, 'touch');
              if (!cap?.id || S.entities[cap.id].side !== 'party' || S.entities[cap.id].name === 'Ria') continue;       // the friend is not the caster: the wall's words rightly name Ria
              const foe = (cap.under ?? []).find((u) => (want ? u === want : lit.has(u)) && S.entities[u].side === 'foe' && !(cap.along ?? []).includes(u));
              if (foe && document.elementFromPoint(x, y)?.id === 'gl') return { x, y, friend: cap.id, foe };
            }
          } finally { I.onTap = orig; }
          return null; }, want);
        const pt = await overlap(null);
        if (!pt && !touch) return;       // as above: the rule is for a finger
        if (!pt) throw new Error('the overlap of the step before is gone');
        await page.click('#hint-cancel').catch(() => {}); await wait(page, () => window.hextable.mode.kind === 'move');
        await page.evaluate(async ([foe]) => {       // a wall across the line from Ria to the foe, a hex's width short of the foe
          const h = window.hextable, G = (await import('./shared/grid.js')).gridOf(h.state.map), ria = Object.values(h.state.entities).find((e) => e.name === 'Ria'), p = G.center(ria.pos), c = G.center(h.state.entities[foe].pos);
          const len = Math.hypot(c[0] - p[0], c[1] - p[1]) || 1, d = [(c[0] - p[0]) / len, (c[1] - p[1]) / len], m = [c[0] - d[0] * 4, c[1] - d[1] * 4], n = [-d[1], d[0]];
          h.act({ type: 'mapEdit', ops: [{ op: 'wall', wall: { id: 'tap-wall', kind: 'wall', level: h.state.map.levels[0].id, a: [m[0] + n[0] * 40, m[1] + n[1] * 40], b: [m[0] - n[0] * 40, m[1] - n[1] * 40] } }] });
        }, [pt.foe]);
        await wait(page, () => window.hextable.state.map.walls.some((w) => w.id === 'tap-wall'));
        await arm('spell:magic-missile'); await viewStill(page).catch(() => {}); await sleep(300);
        // The place is looked for again: the hint bar of the armed spell can move the view (#1837), and on a slow machine the old place was then the friend alone.
        const now = await overlap(pt.foe);
        if (!now) throw new Error('with the wall there the foe is no more under a friend');
        pt.friend = now.friend;
        const n0 = await state(page, (S) => S.timeline.length);
        await tapAt(page, touch, now.x, now.y);
        await sleep(900);
        const out = await page.evaluate(() => { const t = document.getElementById('toast'), h = window.hextable; return { toast: t.hidden ? '' : t.textContent, hint: document.getElementById('hint-text').textContent, picked: h.mode.picked ?? [], tl: h.state.timeline.length }; });
        const names = await state(page, (S, [f, g]) => [S.entities[f].name, S.entities[g].name], [pt.foe, pt.friend]);
        if (out.picked.includes(pt.friend) || out.tl !== n0) throw new Error(`the friend was taken or something was sent: ${JSON.stringify({ out, pt })}`);
        if (/not your enemy|is not a foe/i.test(out.toast + out.hint) || out.toast.includes(names[1])) throw new Error(`the friend was spoken of: ${JSON.stringify({ out, names })}`);
        if (!out.toast.includes(names[0]) || !/wall/i.test(out.toast)) throw new Error(`the toast does not name the foe and the wall: ${JSON.stringify({ out, names })}`);
      });
      await run.do('a tap on a friend alone, with an attack armed, still asks first (#1659)', async () => {
        await page.click('#hint-cancel'); await wait(page, () => window.hextable.mode.kind === 'move');
        await arm('atk:dagger');
        const spot = await page.evaluate(() => {
          const h = window.hextable, I = h.R.inner ?? h.R, S = h.state;
          let cap = null; const orig = I.onTap; I.onTap = (raw) => { cap = raw; };
          try {
            for (const e of Object.values(S.entities).filter((x) => x.side === 'party' && x.name !== 'Ria')) {
              const b = I.bodyOf(e.id); if (!b) continue;
              for (let t = 0.3; t <= 1; t += 0.1) {
                const x = b.x + (b.head.x - b.x) * t, y = b.y + (b.head.y - b.y) * t; cap = null; I.tapAt(x, y, 'touch');
                if (cap?.id === e.id && !(cap.under ?? []).some((u) => S.entities[u].side === 'foe') && !(cap.along ?? []).some((u) => S.entities[u].side === 'foe') && document.elementFromPoint(x, y)?.id === 'gl') return { x, y, id: e.id, name: e.name };
              }
            }
          } finally { I.onTap = orig; }
          return null;
        });
        if (!spot) throw new Error('no friend of hers has a point with no foe under it');
        await tapAt(page, touch, spot.x, spot.y);
        await wait(page, () => /not your enemy/.test(document.getElementById('hint-text').textContent), null, 5000);
        await shot('4-friend-asks');
      });
    } finally { await ctx.close(); }
  });
}

export default async function (browser, url) {
  const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, DESK = { viewport: { width: 1280, height: 800 } };
  await phoneTurn(browser, url, 'The turn of a hero on a phone frames the foes at 390x844 with touch', PHONE);
  await phoneTurn(browser, url, 'The turn of a hero on a phone snaps with reduced motion at 390x844 with touch', PHONE, { reduced: true });
  await phoneTurn(browser, url, 'The turn of a hero on a wide screen is looked at as it was at 1280x800', DESK);
  await phoneTurnMany(browser, url, 'More foes than six are framed, and a tall hint bar frames it again at 390x844 with touch', PHONE);       // #1837
  await spellBehindWall(browser, url, 'An armed spell with a foe behind a wall names the wall at 390x844 with touch', PHONE);       // #1837
  await phoneTurnNoChange(browser, url, 'A turn with all in view moves nothing at 390x844 with touch', PHONE);
  await edgeAndOverlap(browser, url, 'Next target counts what the edge cuts, and a foe over a friend is the tap at 390x844 with touch', PHONE);
  await edgeAndOverlap(browser, url, 'Next target counts what the edge cuts, and a foe over a friend is the tap at 1280x800', DESK);
}

// #1896: the second half, a pass of its own (`nextaims`), so that the job's retry fits its limit.
export async function aims(browser, url) {
  await nextTarget(browser, url, 'Next target at 1280x800', { viewport: { width: 1280, height: 800 } });
  await nextTarget(browser, url, 'Next target at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await nextTargetAims(browser, url, 'Next target for a weapon and Bless at 1280x800', { viewport: { width: 1280, height: 800 } });
  await nextTargetAims(browser, url, 'Next target for a weapon and Bless at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
