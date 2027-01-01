import { scenario, wait, calm, state, open, playSolo, tapAt, onCanvas, closePanels, closeMenu, viewStill, panelTab, spawnNear, settle, openTab, waitShown, chipPick } from './lib.mjs';

// ---------- #1856: a foe that cannot be struck from here: the game offers the walk to it ----------
// A level 5 fighter with a longsword, a goblin two hexes off with a short wall between them, in a fight on the fighter's turn. The longsword armed, the bar names the foe and the walk ("a wall is between. Walk N ft to reach it") with a Walk button.
// A tap on the foe (or Walk) lights the path and the hex and moves nothing; the next walks, and never strikes: the attack is armed again, the foe marked, and one more tap (or Enter) strikes.
// The desktop run does all of it by keys: V marks the foe, Enter shows the walk, Enter walks, Enter strikes.

const FIGHTER = async () => {
  const D = await import('./shared/derive.js'), h = window.hextable;
  const rec = D.derive({ name: 'Wen', class: 'fighter', level: 5, abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 10 }, skills: ['athletics', 'perception'], weapons: ['longsword'] }).record;
  h.act({ type: 'addCharacter', record: rec, at: { q: 0, r: 0, z: 0 } });
  document.getElementById('dm-auto').checked = false;
};
// A tap on a creature where the renderer draws it, with it brought to the middle of the map first.
async function tapEntity(page, touch, id) {
  await page.evaluate(async (i) => { const H = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = H.toWorld(window.hextable.state.entities[i].pos); R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 20; }, id);
  await settle(page, id);
  const pt = await page.evaluate((i) => { const b = window.hextable.R.bodyOf(i); return b ? { x: b.x, y: (b.y + b.head.y) / 2 } : window.hextable.R.screenOf(window.hextable.state.entities[i].pos); }, id);
  if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`${id} is not where a tap can reach it: ${JSON.stringify(pt)}`);
  await tapAt(page, touch, pt.x, pt.y);
}
// The valley is random, and its forest costs 10 ft a hex to cross: with a goblin beside the hero and a wall between them, a map with forest all round may leave no hex beside the goblin within 30 ft (7 maps in 100, by the engine's own
// move options), and the bar then rightly says "cannot be reached this turn" (#1874: it failed the hosted step on CI, with that very map). Every scene that expects a walk to be offered lays plain grass round the hero first.
async function groundFor(page, hero, radius = 4) {
  await page.evaluate(async ([H, R]) => {
    const h = window.hextable, G = (await import('./shared/grid.js')).gridOf(h.state.map), lv = h.state.map.levels[0], ops = [];
    for (const t of G.range(h.state.entities[H].pos, R)) if (lv.tiles[`${t.q},${t.r}`]) ops.push({ op: 'tile', level: lv.id, at: { q: t.q, r: t.r }, tile: { t: 'grass', lift: 0.6 } });
    h.act({ type: 'mapEdit', ops });
  }, [hero, radius]);
  await wait(page, (H) => { const S = window.hextable.state; return S.map.levels[0].tiles[`${S.entities[H].pos.q},${S.entities[H].pos.r}`]?.t === 'grass'; }, hero);
}
// On the page that holds the game (solo, or the DM's): no foes but one goblin `dist` hexes from the hero, a short wall across the line between them if `wall`, a fight started, and the hero's turn.
async function fight(dm, hero, dist, wall) {
  await dm.evaluate(() => { const h = window.hextable; for (const e of Object.values(h.state.entities)) if (e.side === 'foe') h.act({ type: 'remove', actor: e.id }); });
  await wait(dm, () => !Object.values(window.hextable.state.entities).some((e) => e.side === 'foe'));
  await groundFor(dm, hero);
  const goblin = await spawnNear(dm, 'goblin-warrior', { near: hero, min: dist, radius: dist });
  if (wall) {
    await dm.evaluate(async ([H, F]) => {       // a wall across the line, short enough to walk round
      const h = window.hextable, G = (await import('./shared/grid.js')).gridOf(h.state.map), a = h.state.entities[H].pos, b = h.state.entities[F].pos;
      const p = G.center(a), c = G.center(b), side = Math.hypot(G.center({ q: a.q + 1, r: a.r })[0] - p[0], G.center({ q: a.q + 1, r: a.r })[1] - p[1]), m = [(p[0] + c[0]) / 2, (p[1] + c[1]) / 2];
      const len = Math.hypot(c[0] - p[0], c[1] - p[1]) || 1, n = [-(c[1] - p[1]) / len, (c[0] - p[0]) / len], k = side * 1.1;
      h.act({ type: 'mapEdit', ops: [{ op: 'wall', wall: { id: 'walk-wall', kind: 'wall', level: h.state.map.levels[0].id, a: [m[0] + n[0] * k, m[1] + n[1] * k], b: [m[0] - n[0] * k, m[1] - n[1] * k] } }] });
    }, [hero, goblin]);
    await wait(dm, () => window.hextable.state.map.walls.some((w) => w.id === 'walk-wall'));
  }
  await dm.evaluate(([H, F]) => { const S = window.hextable.state, a = S.entities[H].pos, b = S.entities[F].pos; window.hextable.act({ type: 'startEncounter', center: { q: Math.round((a.q + b.q) / 2), r: Math.round((a.r + b.r) / 2), z: 0 } }); }, [hero, goblin]);
  await wait(dm, () => window.hextable.waiting === 0 && window.hextable.state.encounter, null, 20000);
  for (let i = 0; i < 30; i++) {
    const cur = await state(dm, (S) => S.encounter?.order[S.encounter.turn]?.id);
    if (cur === hero) break;
    await dm.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur);
    await wait(dm, () => window.hextable.waiting === 0, null, 20000);
  }
  await calm(dm);
  return goblin;
}
const armLongsword = async (page, touch) => {
  await panelTab(page, 'attacks');
  const row = page.locator('#ap-attacks [data-row="atk:longsword"]');
  await (touch ? row.tap() : row.click());
  await wait(page, () => window.hextable.mode.kind === 'attack');
  await closePanels(page); await viewStill(page).catch(() => {});
};


async function scene(browser, url, label, opts, keys, dist) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); run.watch(page);
      const shot = (n) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/walkup-${touch ? 'phone' : 'desk'}-${n}.png` }).catch(() => {}) : null);
      let hero, goblin;
      const hint = () => page.textContent('#hint-text');
      const toast = () => page.evaluate(() => { const t = document.getElementById('toast'); return t.hidden ? '' : t.textContent; });
      const posOf = (id) => state(page, (S, i) => S.entities[i].pos, id);
      const tapFoe = async () => {
        await page.evaluate(async (i) => { const H = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = H.toWorld(window.hextable.state.entities[i].pos); R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 20; }, goblin);
        await settle(page, goblin);
        const pt = await page.evaluate((i) => { const b = window.hextable.R.bodyOf(i); return b ? { x: b.x, y: (b.y + b.head.y) / 2 } : window.hextable.R.screenOf(window.hextable.state.entities[i].pos); }, goblin);
        if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`the goblin is not where a tap can reach it: ${JSON.stringify(pt)}`);
        await tapAt(page, touch, pt.x, pt.y);
      };

      await run.do('a fighter, a goblin beside her or two hexes off, a short wall between them, a fight on her turn', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const rec = D.derive({ name: 'Wen', class: 'fighter', level: 5, abilities: { str: 16, dex: 12, con: 14, int: 10, wis: 12, cha: 10 }, skills: ['athletics', 'perception'], weapons: ['longsword'] }).record;
          h.act({ type: 'addCharacter', record: rec, at: { q: 0, r: 0, z: 0 } });
          document.getElementById('dm-auto').checked = false;
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Wen'));
        hero = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Wen').id);
        await page.evaluate(() => { const h = window.hextable; for (const e of Object.values(h.state.entities)) if (e.side === 'foe') h.act({ type: 'remove', actor: e.id }); });
        await wait(page, () => !Object.values(window.hextable.state.entities).some((e) => e.side === 'foe'));
        await groundFor(page, hero);
        goblin = await spawnNear(page, 'goblin-warrior', { near: hero, min: dist, radius: dist });
        await page.evaluate(async ([H, F]) => {       // a wall across the line, short enough to walk round
          const h = window.hextable, G = (await import('./shared/grid.js')).gridOf(h.state.map), a = h.state.entities[H].pos, b = h.state.entities[F].pos;
          const p = G.center(a), c = G.center(b), side = Math.hypot(G.center({ q: a.q + 1, r: a.r })[0] - p[0], G.center({ q: a.q + 1, r: a.r })[1] - p[1]), m = [(p[0] + c[0]) / 2, (p[1] + c[1]) / 2];
          const len = Math.hypot(c[0] - p[0], c[1] - p[1]) || 1, n = [-(c[1] - p[1]) / len, (c[0] - p[0]) / len], k = side * 1.1;
          h.act({ type: 'mapEdit', ops: [{ op: 'wall', wall: { id: 'walk-wall', kind: 'wall', level: h.state.map.levels[0].id, a: [m[0] + n[0] * k, m[1] + n[1] * k], b: [m[0] - n[0] * k, m[1] - n[1] * k] } }] });
        }, [hero, goblin]);
        await wait(page, () => window.hextable.state.map.walls.some((w) => w.id === 'walk-wall'));
        await page.evaluate(([H, F]) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[F].pos }), [hero, goblin]);
        await wait(page, () => window.hextable.waiting === 0 && window.hextable.state.encounter, null, 20000);
        for (let i = 0; i < 30; i++) {
          const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
          if (cur === hero) break;
          await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur);
          await wait(page, () => window.hextable.waiting === 0, null, 20000);
        }
        await calm(page); await closePanels(page);
        await page.evaluate((i) => window.hextable.select(i), hero);
      });

      await run.do('the longsword armed: the bar names the foe, the wall and the walk, with a Walk button', async () => {
        await panelTab(page, 'attacks');
        const row = page.locator('#ap-attacks [data-row="atk:longsword"]');
        await (touch ? row.tap() : row.click());
        await wait(page, () => window.hextable.mode.kind === 'attack');
        await closePanels(page); await viewStill(page).catch(() => {});
        await wait(page, () => /Walk \d+ ft to reach it/.test(document.getElementById('hint-text').textContent), null, 8000).catch(async () => { throw new Error(`the bar says: ${await hint()}`); });
        const t = await hint(), b = await page.evaluate(() => { const g = document.getElementById('hint-go'); return { hidden: g.hidden, text: g.textContent, h: g.getBoundingClientRect().height }; });
        if (!(dist === 1 ? /a wall is between\. Walk/ : /out of reach\. Walk/).test(t) || b.hidden || !/^Walk \d+ ft$/.test(b.text) || b.h < 40) throw new Error(`offer: ${JSON.stringify({ t, b })}`);
        await shot('1-offer');
      });

      let from, tl;
      await run.do(keys ? 'V marks the foe, Enter lights the path and the hex and moves nothing' : 'a tap on the foe lights the path and the hex and moves nothing', async () => {
        from = await posOf(hero); tl = await state(page, (S) => S.timeline.length);
        if (keys) { await page.evaluate(() => document.activeElement?.blur?.()); await page.keyboard.press('v'); await wait(page, () => /Marked: /.test(document.getElementById('hint-text').textContent), null, 4000); await page.keyboard.press('Enter'); }
        else await tapFoe();
        await wait(page, () => /to the lit hex/.test(document.getElementById('hint-text').textContent), null, 6000).catch(async () => { throw new Error(`the bar says: ${await hint()} toast "${await toast()}"`); });
        const hl = await page.evaluate(() => { const I = window.hextable.R.inner ?? window.hextable.R; return { area: (I.hl.area ?? []).length, range: (I.hl.range ?? []).length, kind: window.hextable.mode.kind }; });
        const now = await posOf(hero), tl2 = await state(page, (S) => S.timeline.length);
        if (hl.kind !== 'attack' || hl.area < 1 || now.q !== from.q || now.r !== from.r || tl2 !== tl) throw new Error(`shown: ${JSON.stringify({ hl, now, from, tl, tl2 })}`);
        await shot('2-shown');
      });

      await run.do(keys ? 'Enter walks, and the longsword is armed again with the foe marked' : 'the next tap walks; the longsword is armed again with the foe marked', async () => {
        if (keys) await page.keyboard.press('Enter'); else await tapFoe();
        await wait(page, ([f, id]) => { const p = window.hextable.state.entities[id].pos; return p.q !== f.q || p.r !== f.r; }, [from, hero], 8000);
        await calm(page);
        await wait(page, () => window.hextable.mode.kind === 'attack' && /Marked: /.test(document.getElementById('hint-text').textContent), null, 6000).catch(async () => { throw new Error(`after the walk: mode ${await page.evaluate(() => window.hextable.mode.kind)}, bar "${await hint()}"`); });
        const n = await state(page, (S) => S.timeline.filter((e) => e.type === 'attack').length);
        if (n !== 0) throw new Error('the walk struck by itself');
        await shot('3-armed');
      });

      await run.do(keys ? 'Enter strikes' : 'one more tap strikes', async () => {
        const n0 = await state(page, (S) => JSON.stringify(S.timeline).split('"type":"attack"').length - 1);
        if (keys) await page.keyboard.press('Enter'); else await tapFoe();
        await wait(page, (n) => JSON.stringify(window.hextable.state.timeline).split('"type":"attack"').length - 1 > n, n0, 8000).catch(async () => { throw new Error(`no strike: bar "${await hint()}" toast "${await toast()}"`); });
      });
    } finally { await ctx.close(); }
  });
}

// A foe too far to reach this turn: the bar says so plainly and offers no Walk; a tap on it says the same and moves nothing.
async function unreachable(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); run.watch(page);
      const shot = (n) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/walkup-far-${n}.png` }).catch(() => {}) : null);
      let hero, goblin;
      await run.do('a fighter and a goblin nine hexes off (more than a turn of walking), in a fight on her turn', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(FIGHTER);
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Wen'));
        hero = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Wen').id);
        goblin = await fight(page, hero, 9, false);
        await closePanels(page); await page.evaluate((i) => window.hextable.select(i), hero);
      });
      await run.do('the longsword armed: "cannot be reached this turn", no Walk button; a tap on the goblin says it and moves nothing', async () => {
        await armLongsword(page, touch);
        await wait(page, () => /cannot be reached this turn/.test(document.getElementById('hint-text').textContent), null, 8000).catch(async () => { throw new Error(`the bar says: ${await page.textContent('#hint-text')}`); });
        const g = await page.evaluate(() => { const b = document.getElementById('hint-go'); return !b.hidden && /Walk/.test(b.textContent); });
        if (g) throw new Error('a Walk button is offered for a foe no walk reaches');
        const from = await state(page, (S, i) => S.entities[i].pos, hero), tl = await state(page, (S) => S.timeline.length);
        await shot('1-bar');
        await tapEntity(page, touch, goblin);
        await wait(page, () => { const t = document.getElementById('toast'); return !t.hidden && /cannot be reached this turn/.test(t.textContent); }, null, 5000).catch(async () => { throw new Error(`the toast says: ${await page.textContent('#toast')}`); });
        const now = await state(page, (S, i) => S.entities[i].pos, hero);
        if (now.q !== from.q || now.r !== from.r || (await state(page, (S) => S.timeline.length)) !== tl || (await page.evaluate(() => window.hextable.mode.kind)) !== 'attack') throw new Error('the tap moved or sent something, or put the aim down');
      });
    } finally { await ctx.close(); }
  });
}

// A hosted table: the DM's page holds the game, a phone plays Wen. The phone walks to the foe behind the wall; the attack is armed on arrival and the foe marked (an update that is not the walk's own arriving first is run in walkup.test.js: any update puts an armed attack down, so one cannot be sent at a chosen moment here).
async function hosted(browser, url, label) {
  await scenario(label, async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      const shot = (n) => (process.env.SMOKE_SHOTS ? phone.screenshot({ path: `${process.env.SMOKE_SHOTS}/walkup-hosted-${n}.png` }).catch(() => {}) : null);
      let hero, goblin;
      await run.do('host a table, a phone joins and plays Wen; a goblin beside her behind a wall, a fight on her turn', async () => {
        await open(host, url);
        await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => window.hextable?.state?.entities);
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(phone, url);
        await phone.fill('#lobby-name', 'Phone Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await wait(phone, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(host, 'dm'); await waitShown(host, '#dm');
        await host.click('#dm-table button:has-text("Let in")');
        await waitShown(phone, '#lobby', false);
        await closeMenu(host);
        await host.evaluate(FIGHTER);
        await wait(phone, () => Object.values(window.hextable.state?.entities ?? {}).some((e) => e.name === 'Wen'), null, 20000);
        await wait(host, () => Object.values(window.hextable.state?.entities ?? {}).some((e) => e.name === 'Wen'), null, 20000);       // the phone may be told first
        hero = await state(host, (S) => Object.values(S.entities).find((e) => e.name === 'Wen').id);
        await chipPick(phone, 'Play as Wen', 'tap');
        await wait(host, (W) => !!window.hextable.state.entities[W].owner, hero);
        goblin = await fight(host, hero, 1, true);
        await wait(phone, ([F]) => !!window.hextable.state.entities[F] && window.hextable.state.encounter, [goblin], 20000);
        await calm(phone); await closePanels(phone);
        await phone.evaluate((i) => window.hextable.select(i), hero);
      });
      // #1874: the DM's desk, driving the hero the phone holds (the table's rule: a bare tap of the DM's does not attack for a player's hero, an armed attack is the DM's own). The page is slowed to a sixth of its speed, as
      // a big map's whole view on a slow machine is: the first search runs out of its time, and the offer must come by itself a moment later, with words that never say there is no way.
      await run.do('the DM arms the longsword for the hero the phone holds, on a slow page: offered the walk by itself, then one tap shows it, and nothing is sent', async () => {
        const cdp = await hostCtx.newCDPSession(host);
        try {
          await host.evaluate((i) => window.hextable.select(i), hero);
          await closePanels(host);
          await host.evaluate(() => { window.__said = new Set(); const h = document.getElementById('hint-text'); new MutationObserver(() => window.__said.add(h.textContent)).observe(document.getElementById('hint'), { subtree: true, childList: true, characterData: true }); });       // every line the bar shows
          await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 });
          await armLongsword(host, false);
          const said = new Set();
          await wait(host, () => /Walk \d+ ft to reach it/.test(document.getElementById('hint-text').textContent), null, 30000).catch(async () => { throw new Error(`the DM's bar says: ${await host.textContent('#hint-text')}`); });
          for (const t of await host.evaluate(() => [...window.__said])) said.add(t);
          if ([...said].some((t) => /cannot be reached this turn|no way/i.test(t))) throw new Error(`the bar said there is no way while it searched: ${JSON.stringify([...said])}`);
          const b = await host.evaluate(() => { const g = document.getElementById('hint-go'); return { hidden: g.hidden, text: g.textContent }; });
          if (b.hidden || !/^Walk \d+ ft$/.test(b.text)) throw new Error(`the DM's Walk button: ${JSON.stringify(b)}`);
          const from = await state(host, (S, i) => S.entities[i].pos, hero), seq = await state(host, (S) => S.seq);       // the table's own count of what was done
          await tapEntity(host, false, goblin);
          await wait(host, () => /to the lit hex/.test(document.getElementById('hint-text').textContent), null, 30000).catch(async () => { throw new Error(`after the tap on the foe the DM's bar says: ${await host.textContent('#hint-text')}`); });
          const now = await state(host, (S, i) => S.entities[i].pos, hero);
          if (now.q !== from.q || now.r !== from.r || (await state(host, (S) => S.seq)) !== seq) throw new Error('showing the walk moved or sent something');
        } finally { await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }).catch(() => {}); await cdp.detach().catch(() => {}); }
      });
      await run.do('the phone arms the longsword and is offered the walk; one tap shows it', async () => {
        await armLongsword(phone, true);
        await wait(phone, () => /Walk \d+ ft to reach it/.test(document.getElementById('hint-text').textContent), null, 10000).catch(async () => { throw new Error(`the bar says: ${await phone.textContent('#hint-text')}`); });
        await tapEntity(phone, true, goblin);
        await wait(phone, () => /to the lit hex/.test(document.getElementById('hint-text').textContent), null, 6000);
      });
      await run.do('Walk: the move goes through the table and back, the phone arrives, the longsword is armed again and the foe marked', async () => {
        const from = await state(phone, (S, i) => S.entities[i].pos, hero);
        await phone.locator('#hint-go').tap();
        await wait(phone, ([f, id]) => { const p = window.hextable.state.entities[id].pos; return p.q !== f.q || p.r !== f.r; }, [from, hero], 10000);
        await calm(phone);
        await wait(phone, () => window.hextable.mode.kind === 'attack' && /Marked: /.test(document.getElementById('hint-text').textContent), null, 8000).catch(async () => { throw new Error(`after the walk: mode ${await phone.evaluate(() => window.hextable.mode.kind)}, bar "${await phone.textContent('#hint-text')}"`); });
        if ((await state(host, (S, i) => { const g = S.entities[i]; return g.hp === g.maxHp; }, goblin)) !== true) throw new Error('the walk struck by itself');
        await shot('1-armed');
      });
    } finally { await hostCtx.close(); await phoneCtx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=walkup.
export default async function (browser, url) {
  await scene(browser, url, 'a foe behind a wall is walked to and struck at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, false, 2);
  await scene(browser, url, 'a foe behind a wall is walked to and struck by keys alone at 1280x800', { viewport: { width: 1280, height: 800 } }, true, 1);
  await unreachable(browser, url, 'a foe no walk reaches this turn at 1280x800', { viewport: { width: 1280, height: 800 } });
  await hosted(browser, url, 'a hosted table: the phone walks to the foe behind the wall and the attack is armed on arrival');
}
