
import { foeRun, sleep, scenario, wait, state, shown, waitShown, open, playSolo, tapAt, onCanvas, closeMenu, openTab, calm, setPace, placeBeside, openMenu, spawnNear } from './lib.mjs';

// ---------- timeline and pace ----------
// At pace `wait` (the default of a table with no setting): a goblin's attack, damage and fall play in order and the player's
// controls wake after them; a tap skips; the shown state stays behind the table's until its beat. Setup runs at `instant`.
// Starts a fight with `pc` beside a foe and turns until it is the foe's turn. Leaves the page at instant pace.
async function foeTurn(page, hp) {
  await setPace(page, 'instant');
  const ids = await page.evaluate((hp0) => {
    const h = window.hextable;
    document.getElementById('dm-auto').checked = false;
    if (h.state.encounter) h.act({ type: 'endEncounter' });
    const alive = (e) => e.hp > 0 && !e.dead;
    const foe = Object.values(h.state.entities).find((e) => e.side === 'foe' && alive(e) && !e.hidden && (e.attacks?.length || e.actions?.length));
    // The whole party is made well first (setHp brings back the dead too): this pass is about beats, and a run of hits on earlier steps
    // must not leave the party fallen, which puts a card over the map and ends the fight when the strike lands.
    for (const e of Object.values(h.state.entities)) if (e.kind === 'pc' && (e.dead || e.hp < e.maxHp)) h.act({ type: 'setHp', actor: e.id, hp: e.maxHp });
    const pc = Object.values(h.state.entities).find((e) => e.kind === 'pc' && alive(e));
    h.act({ type: 'setHp', actor: pc.id, hp: hp0 ?? pc.maxHp });
    return { pc: pc.id, foe: foe.id };
  }, hp);
  await placeBeside(page, ids.pc, ids.foe);
  await page.evaluate((f) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[f].pos }), ids.foe);
  await calm(page);
  for (let i = 0; i < 20; i++) {
    const cur = await page.evaluate(() => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id; });
    if (cur === ids.foe) return ids;
    await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur);
    await calm(page);
  }
  throw new Error('it never became the foe\'s turn');
}
// What a foe does to hit a hero: one of its actions, or its first attack (runs in the page).
const strike = ([pcId, foeId]) => {
  const S = window.hextable.state, f = S.entities[foeId];
  const def = f.actions?.find((a) => JSON.stringify(a.effects ?? []).includes('"melee"'));
  window.hextable.act(def ? { type: 'act', actor: foeId, action: def.id, target: pcId } : { type: 'attack', actor: foeId, target: pcId, attack: f.attacks[0].id });
};
// The foe attacks the hero. Reads, in the same breath, what the screen says (the table's state is final, the shown one is not);
// then waits for stillness and returns the beats that played, with their times.
async function strikeAndWatch(page, { pc, foe }) {
  const at = await page.evaluate(() => performance.now());
  const now = await page.evaluate(([pcId, foeId, src]) => {
    (0, eval)(`(${src})`)([pcId, foeId]);
    const h = window.hextable;
    return { busy: h.timeline.busy(), waiting: !document.getElementById('pace-wait').hidden, shown: h.timeline.shown().entities[pcId].hp, real: h.state.entities[pcId].hp };
  }, [pc, foe, strike.toString()]);
  await calm(page);
  const beats = await page.evaluate((n) => window.hextable.played.filter((x) => x.t >= n), at);
  return { now, beats, still: await page.evaluate(() => ({ busy: window.hextable.timeline.busy(), waiting: !document.getElementById('pace-wait').hidden })) };
}

async function pacing(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts, { pace: 'wait' });
    try {
      const page = await ctx.newPage();
      run.watch(page);
      await run.do('play solo at the default pace', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(() => { window.hextable.dice.show = 'off'; });        // the dice are not what this pass is about
        if ((await page.evaluate(() => window.hextable.pace())) !== 'wait') throw new Error('the pace is not wait');
        await openTab(page, 'log');
        // On a phone the drawer is a modal that covers the map and takes Escape (it closes first). The log was only looked at: put the
        // drawer away, or the steps below tap a scrim instead of the map and press Escape at the drawer (the cause of "Escape did not skip").
        await closeMenu(page);
      });
      let ids;
      await run.do('a goblin hits: attack, damage and the fall play in order before the controls wake', async () => {
        for (let i = 0; i < 40; i++) {
          ids = await foeTurn(page, 1);
          await setPace(page, 'wait');
          const r = await strikeAndWatch(page, ids);
          const types = r.beats.map((x) => x.type), hit = types.includes('damage');
          if (!hit) { if (!types.includes('attack') || r.still.busy) throw new Error(`a miss did not play and settle: ${types}`); continue; }
          const t = (k) => r.beats.find((x) => x.type === k);
          if (!r.now.busy || !r.now.waiting) throw new Error('no "…" and no wait while the beats start');
          if (r.now.real >= 1 || r.now.shown !== 1) throw new Error(`the screen is not behind the table: table ${r.now.real}, shown ${r.now.shown}`);
          if (t('attack').hp !== 1) throw new Error('the hit points drained with the attack');
          if (!(t('damage').hp < 1)) throw new Error('the hit points did not drain with the damage');
          if (!(t('damage').t - t('attack').t >= 450)) throw new Error(`the damage came ${Math.round(t('damage').t - t('attack').t)} ms after the strike`);
          const order = types.filter((k) => ['attack', 'damage', 'down', 'idle'].includes(k)).join();
          if (!/^attack,damage(,down)?,idle$/.test(order)) throw new Error(`out of order: ${types}`);
          if (r.still.busy || r.still.waiting) throw new Error('the controls did not wake');
          return;
        }
        throw new Error('the goblin missed forty times');
      });
      await run.do('a tap on the map skips the beats and does not act', async () => {
        ids = await foeTurn(page, null);
        await setPace(page, 'wait');
        await page.evaluate(strike, [ids.pc, ids.foe]);
        if (!(await page.evaluate(() => window.hextable.timeline.busy()))) throw new Error('nothing is playing');
        const before = await state(page, (S) => JSON.stringify([S.entities, S.encounter?.turn]));
        const pt = await page.evaluate(() => { const h = window.hextable; const e = Object.values(h.state.entities).find((x) => x.kind === 'pc'); const p = h.R.screenOf({ q: e.pos.q + 2, r: e.pos.r, z: e.pos.z }); return p; });
        await sleep(60);
        // The point must be bare map and clear of every creature (a tap on one selects it, and a DM's tap on a foe can attack). The old
        // fallback (the middle, 120 px down) lands on the turn-order strip on a phone, and a tap there opens the drawer.
        let canvasPt = (pt && await onCanvas(page, pt.x, pt.y)) ? pt : null;
        canvasPt ??= await page.evaluate(() => {
          const h = window.hextable, at = Object.values(h.state.entities).map((e) => h.R.screenOf(e.pos)).filter(Boolean);
          // Bare map with room round it: the corner chips and the turn strip sit at the edges, and a tap on their rim opens the drawer.
          const bare = (x, y) => [[0, 0], [24, 0], [-24, 0], [0, 24], [0, -24]].every(([dx, dy]) => document.elementFromPoint(x + dx, y + dy)?.id === 'gl');
          for (let y = 150; y < innerHeight - 20; y += 30) for (let x = 40; x < innerWidth - 40; x += 30) {
            if (bare(x, y) && at.every((p) => Math.hypot(p.x - x, p.y - y) > 80)) return { x, y };
          }
          return null;
        });
        if (!canvasPt) throw new Error('no bare map to tap');
        // A slow machine can stretch a tap past the renderer's limit for one, so a tap that was not taken is made again.
        // A card can come up over the map when the beats end (the party fallen, the rewards): a tap made again would land on its buttons, so
        // a repeat is made only while the point is still bare map.
        // #1820 (ana21): the first tap on the map while beats play says what is playing and does not skip them; the next one skips. (A run that ended by itself before the toast was read says nothing: only a tap that was
        // taken while the beats still played is held to the words.)
        let said = '', playing = false;
        for (let k = 0; k < 4 && (await page.evaluate(() => window.hextable.timeline.busy())) && (k === 0 || await onCanvas(page, canvasPt.x, canvasPt.y)); k++) {
          await tapAt(page, touch, canvasPt.x, canvasPt.y); await sleep(150);
          if (k === 0) [said, playing] = await page.evaluate(() => { const t = document.getElementById('toast'); return [t && !t.hidden ? t.textContent : '', window.hextable.timeline.busy()]; });
        }
        if (playing && !/^Playing .+\. Tap again to skip\.$/.test(said)) throw new Error(`the first tap did not skip the beats and said "${said}"`);
        if (await page.evaluate(() => window.hextable.timeline.busy())) {
          const d = await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return { at: `${e?.tagName}#${e?.id}.${e?.className}`, body: document.body.className, active: document.activeElement?.id, hp: Object.values(window.hextable.state.entities).filter((q) => q.kind === 'pc').map((q) => q.hp).join('/'), enc: !!window.hextable.state.encounter }; }, [canvasPt.x, canvasPt.y]);
          throw new Error(`the tap did not skip (tapped ${Math.round(canvasPt.x)},${Math.round(canvasPt.y)}): ${JSON.stringify(d)}`);
        }
        const after = await state(page, (S) => JSON.stringify([S.entities, S.encounter?.turn]));
        if (before !== after) {
          // Say what changed, so a failure on a machine we cannot look at names it.
          const [b, a] = [JSON.parse(before), JSON.parse(after)], changed = [];
          for (const id of new Set([...Object.keys(b[0]), ...Object.keys(a[0])])) for (const k of new Set([...Object.keys(b[0][id] ?? {}), ...Object.keys(a[0][id] ?? {})])) if (JSON.stringify(b[0][id]?.[k]) !== JSON.stringify(a[0][id]?.[k])) changed.push(`${id}.${k}: ${JSON.stringify(b[0][id]?.[k])} -> ${JSON.stringify(a[0][id]?.[k])}`);
          if (b[1] !== a[1]) changed.push(`turn ${b[1]} -> ${a[1]}`);
          throw new Error(`the tap acted as well as skipped: ${changed.join('; ').slice(0, 600)}`);
        }
        if (await shown(page, '#pace-wait')) throw new Error('"…" is still showing');
      });
      await run.do('Escape skips too, and a button tap skips without acting', async () => {
        await calm(page);
        // A tap on a character can open its sheet, and on a phone the drawer is a modal that takes Escape and closes first (as it
        // should: drawer.js). This step is about Escape with nothing open over the map, so the drawer is put away first.
        await closeMenu(page);
        await page.evaluate(([pc, foe]) => window.hextable.act({ type: 'endTurn', actor: window.hextable.state.encounter.order[window.hextable.state.encounter.turn].id }), [ids.pc, ids.foe]);
        if (!(await page.evaluate(() => window.hextable.timeline.busy()))) throw new Error('nothing is playing');
        await page.keyboard.press('Escape');
        if (await page.evaluate(() => window.hextable.timeline.busy())) throw new Error('Escape did not skip');
      });
      await run.do('pace instant plays at once, as before', async () => {
        await setPace(page, 'instant');
        await page.evaluate(() => { const S = window.hextable.state; const c = S.encounter.order[S.encounter.turn].id; window.hextable.act({ type: 'endTurn', actor: c }); });
        if (await page.evaluate(() => window.hextable.timeline.busy())) throw new Error('beats are playing at instant');
      });
      await run.do('an action sent while beats play finishes them and is sent: window.hextable.act is never dropped (#705)', async () => {
        ids = await foeTurn(page, null);
        await setPace(page, 'wait');
        await page.evaluate(strike, [ids.pc, ids.foe]);
        if (!(await page.evaluate(() => window.hextable.timeline.busy()))) throw new Error('nothing is playing');
        await page.evaluate(() => window.hextable.act({ type: 'endEncounter' }));
        await sleep(100);
        const r = await page.evaluate(() => ({ busy: window.hextable.timeline.busy(), enc: !!window.hextable.state.encounter }));
        if (r.enc) throw new Error('End encounter sent while the beats played was dropped');
      });
      await run.do('the pace control (on the Dice screen) sets this device\'s pace', async () => {
        await openTab(page, 'dice');
        await page.selectOption('#pace-pick', 'flow');
        if ((await page.evaluate(() => window.hextable.pace())) !== 'flow') throw new Error('flow was not chosen');
        await page.selectOption('#pace-pick', '');
        if ((await page.evaluate(() => window.hextable.pace())) !== 'wait') throw new Error('the default is not wait');
        await closeMenu(page);
      });
    } finally { await ctx.close(); }
  });
}

// The monster AI runs in the DM's browser and waits for the picture; a phone player is not held up by it.
async function pacingTable(browser, url) {
  await scenario('timeline: a DM and a phone player', async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } }, { pace: 'wait' });
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, { pace: 'wait' });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (DM)'); run.watch(phone, ' (phone)');
      let code, id;
      await run.do('the DM hosts, the phone joins and plays a character', async () => {
        await open(host, url); await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6, null, 20000);
        code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(phone, url); await phone.fill('#lobby-name', 'Smoke Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await wait(phone, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(host, 'dm'); await waitShown(host, '#dm');
        await host.click('#dm-table button:has-text("Let in")');
        await wait(phone, () => window.hextable.state?.entities?.fighter);
        await closeMenu(host);
        await openMenu(phone, []); const b = phone.locator('#menu-root #party .pr:has-text("Play as")').first();
        const name = (await b.locator('.ab-label').textContent()).replace('Play as ', '').trim();
        id = await phone.evaluate((n) => Object.values(window.hextable.state.entities).find((e) => e.name === n).id, name);
        await b.click(); await closeMenu(phone);
        await wait(host, (i) => !!window.hextable.state.entities[i].owner, id);
      });
      await run.do('a fight is started at instant pace on the DM and the phone', async () => {
        await setPace(host, 'instant'); await setPace(phone, 'instant');
        const foe0 = await host.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.side === 'foe' && e.hp > 0 && !e.dead && !e.hidden).id);
        await placeBeside(host, id, foe0);
        await host.evaluate((f) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[f].pos }), foe0);
        await wait(phone, () => !!window.hextable.state.encounter);
      });
      await run.do('at wait, the DM\'s monsters act only once the picture is still; the phone follows without being held up', async () => {
        await setPace(host, 'wait'); await setPace(phone, 'wait');
        await host.evaluate(() => { document.getElementById('dm-auto').checked = true; });
        // Put the turn on a monster: end the turns of the heroes with the DM's controls (at wait, one at a time).
        const turnOf = (p) => p.evaluate(() => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id ?? null; });
        // Every update with a monster's doing in it must arrive while nothing is playing: the AI waited for the picture.
        await host.evaluate(() => {
          const h = window.hextable, tl = h.timeline, push = tl.push; h.pushes = [];
          tl.push = (state, events, meta) => { h.pushes.push({ npc: events.some((e) => (e.type === 'attack' || e.type === 'moved' || e.type === 'turn') && (e.actor ?? e.id) && state.entities[e.actor ?? e.id]?.kind === 'npc' && e.type !== 'turn'), busy: tl.busy() }); return push(state, events, meta); };
        });
        for (let i = 0; i < 12; i++) {
          const cur = await turnOf(host);
          if (!cur) break;
          const mineNow = await host.evaluate((c) => window.hextable.state.entities[c].kind === 'pc', cur);
          if (mineNow) { await calm(host); await host.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur); }
          await sleep(700);
        }
        await sleep(2500);
        const pushes = await host.evaluate(() => window.hextable.pushes);
        if (!pushes.some((x) => x.npc)) throw new Error('no monster acted');
        if (pushes.some((x) => x.npc && x.busy)) throw new Error(`a monster acted while the picture was playing: ${JSON.stringify(pushes)}`);
        // The monsters keep playing while the DM's auto switch is on, so the two pictures are only comparable once the DM has stopped them: switch it off,
        // let the DM's picture finish, take the DM's state (it can no longer change), and wait for the phone to arrive at that same state.
        await host.evaluate(() => { document.getElementById('dm-auto').checked = false; });
        await calm(host); await sleep(700); await calm(host);
        const picture = () => JSON.stringify([window.hextable.state.encounter?.round, window.hextable.state.encounter?.turn, ...Object.values(window.hextable.state.entities).filter((e) => e.side === 'party').map((e) => [e.id, e.hp, e.pos.q, e.pos.r])]);
        const dm = await host.evaluate(picture);
        const reached = await wait(phone, ([f, want]) => (0, eval)(`(${f})()`) === want && window.hextable.waiting === 0 && !window.hextable.timeline.busy(), [picture.toString(), dm], 20000).then(() => true, () => false);
        if (!reached) throw new Error(`the phone and the DM disagree once both are still: DM ${dm}, phone ${await phone.evaluate(picture)}`);
      });
    } finally { await hostCtx.close(); await phoneCtx.close(); }
  });
}

// #1860: one Skip, pressed while a monster's turn plays, takes the run of foe turns to the next party turn: the later steps are shown at once (the log still tells them), and nothing is left playing.
// #1892: the hero next after the foes in the order is brought down to 0 Hit Points, so the update that hands the table to a hero carries dice of its own (the hero's Death Saving Throw, thrown as usual: the
// hurry ends at a hero's turn). A press must not be blamed for those dice, and must still be blamed for a foe's.
async function downNextHero(page) {
  const id = await page.evaluate(() => { const S = window.hextable.state, E = S.encounter; const o = E.order.slice(E.turn).find((x) => S.entities[x.id].side === 'party' && !S.entities[x.id].dead); return o?.id ?? null; });
  if (!id) throw new Error('no hero after the foes in the order');
  await page.evaluate((i) => window.hextable.act({ type: 'setHp', actor: i, hp: 0 }), id);
  await calm(page);
  if (await page.evaluate((i) => { const e = window.hextable.state.entities[i]; return e.hp !== 0 || e.dead; }, id)) throw new Error('the hero is not down');
  return id;
}

async function skipRun(browser, url) {
  await scenario('timeline: one skip takes a run of monsters\' turns to the party', async (run) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } }, { pace: 'wait' });
    try {
      const page = await ctx.newPage();
      run.watch(page);
      await run.do('play solo at the default pace', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(() => { window.hextable.dice.show = 'off'; });
      });
      await run.do('three or more foe turns come one after another, with the DM\'s auto-play on', async () => {
        await foeRun(page, 3);      // #1892: the order is set (the foes whole, the heroes at the end of it), not waited for
      });
      await run.do('a skip while the first plays: the rest is shown at once, and the party\'s turn comes with nothing playing', async () => {
        await setPace(page, 'wait');
        await page.evaluate(() => {
          const h = window.hextable, tl = h.timeline, push = tl.push.bind(tl); h.seen = { pushes: [], busyAfter: 0, skipped: false };
          tl.push = (st, ev, meta) => { const r = push(st, ev, meta); h.seen.pushes.push({ n: ev.length, instant: !!meta?.instant, skipped: h.seen.skipped, busy: tl.busy() }); return r; };
          setInterval(() => { const S = h.state, c = S?.encounter && S.entities[S.encounter.order[S.encounter.turn]?.id]; if (h.seen.skipped && tl.busy() && c?.side === 'foe') h.seen.busyAfter++; }, 15);      // busy while a foe is up
          const dm = document.getElementById('dm-auto'); dm.checked = true; dm.dispatchEvent(new Event('change'));
        });
        await wait(page, () => !document.getElementById('pace-wait').hidden, null, 15000);
        const at = await page.evaluate(() => { window.hextable.seen.skipped = true; document.getElementById('pace-wait').click(); return performance.now(); });
        await wait(page, () => { const S = window.hextable.state; return !S.encounter || S.entities[S.encounter.order[S.encounter.turn].id].side !== 'foe'; }, null, 30000);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; });
        await calm(page);
        const r = await page.evaluate((t0) => ({ took: performance.now() - t0, seen: window.hextable.seen, side: (() => { const S = window.hextable.state; return S.encounter ? S.entities[S.encounter.order[S.encounter.turn].id].side : 'none'; })() }), at);
        const later = r.seen.pushes.filter((x) => x.skipped).slice(0, -1);      // the last update hands the table to a hero and plays as usual
        if (later.length < 2) throw new Error(`fewer than two updates after the skip: ${JSON.stringify(r.seen.pushes)}`);
        if (later.some((x) => x.n && !x.instant)) throw new Error(`an update after the skip was played as beats: ${JSON.stringify(later)}`);
        if (r.seen.busyAfter) throw new Error(`the timeline was busy ${r.seen.busyAfter} times after the skip`);
        if (r.side === 'foe') throw new Error('the foes\' turns did not end');
        if (await shown(page, '#pace-wait')) throw new Error('"…" is still showing');
      });
    } finally { await ctx.close(); }
  });
}

// #1870: a skip pressed while the dice of the FIRST of three foes' attacks are flying ends that throw and hurries the rest of the run: no further dice are thrown. The three ways, one at each pace:
// the "…" button at `wait`, Escape at `flow`, a tap on the dice at `instant`. The timeline is not busy while dice fly, so the button used to be hidden and Escape or a tap ended only that throw.
async function skipDice(browser, url) {
  await scenario('timeline: a skip during a foe\'s dice hurries the run', async (run) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const page = await ctx.newPage();
      run.watch(page);
      await run.do('play solo with the dice on', async () => { await open(page, url); await playSolo(page); await page.evaluate(() => { window.hextable.dice.show = 'full'; }); });
      for (const [pace, how] of [['wait', 'the "…" button'], ['flow', 'Escape'], ['instant', 'a tap on the dice']]) {
        await run.do(`${pace}: ${how} during the first foe's dice ends them and the rest of three foes' turns throws none`, async () => {
          await foeRun(page, 3);      // #1892: the order is set, not waited for
          await downNextHero(page);
          await setPace(page, pace);
          await page.evaluate(() => {
            const h = window.hextable, play = h.dice.play.bind(h.dice), tl = h.timeline, push = tl.push.bind(tl); h.diceSeen = { plays: 0, atSkip: -1, since: 0, foe: 0, hero: 0 };
            h.dice.play = (g) => { h.diceSeen.plays++; return play(g); };
            // The dice of an update are thrown before the update is shown (push). After the press, the dice since the last update belong to this one: a foe's turn (blamed on the press) or the update that hands
            // the table to a hero (a death save and the like: thrown as usual, by design).
            tl.push = (st, ev, meta) => { const d = h.diceSeen, n = d.plays - d.since; d.since = d.plays; if (d.atSkip >= 0 && n) { if (st.encounter && st.entities[st.encounter.order[st.encounter.turn]?.id]?.side === 'foe') d.foe += n; else d.hero += n; } return push(st, ev, meta); };
            // #1892: the count is taken at the press itself, in the page, before the game's own handler sees it (capturing), not in a call of its own before the press is made: dice thrown in between
            // would be counted as thrown after the skip. Only the first press counts.
            const at = () => { if (h.diceSeen.atSkip < 0) { h.diceSeen.atSkip = h.diceSeen.plays; h.diceSeen.since = h.diceSeen.plays; } };
            window.addEventListener('keydown', (e) => { if (e.key === 'Escape') at(); }, true);
            document.getElementById('pace-wait').addEventListener('click', at, true);
            document.getElementById('dice').addEventListener('pointerdown', at, true);
            const dm = document.getElementById('dm-auto'); dm.checked = true; dm.dispatchEvent(new Event('change'));
          });
          await wait(page, () => window.hextable.dice.busy, null, 30000);      // the first foe's attack: its dice are in the air
          const was = await page.evaluate(() => { const S = window.hextable.state, c = S.entities[S.encounter.order[S.encounter.turn].id]; return { side: c.side, busy: window.hextable.timeline.busy() }; });
          if (was.side !== 'foe') throw new Error(`the dice flew on a ${was.side}'s turn`);
          if (!(await shown(page, '#pace-wait'))) throw new Error(`"…" is not offered during a foe's dice at ${pace}`);
          if (how === 'Escape') await page.keyboard.press('Escape');
          else if (how.startsWith('a tap')) await page.evaluate(() => document.getElementById('dice').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: 1, isPrimary: true })));
          else await page.evaluate(() => document.getElementById('pace-wait').click());
          if (await page.evaluate(() => window.hextable.dice.busy)) throw new Error('the throw did not end');
          await wait(page, () => { const S = window.hextable.state; return !S.encounter || S.entities[S.encounter.order[S.encounter.turn].id].side !== 'foe'; }, null, 30000);
          await page.evaluate(() => { document.getElementById('dm-auto').checked = false; });
          await calm(page);
          const r = await page.evaluate(() => window.hextable.diceSeen);
          if (r.atSkip < 0) throw new Error('the press was not seen by the page');
          console.log(`   ${pace}: dice after the press: ${r.plays - r.atSkip} (foe's turns ${r.foe}, the hero's update ${r.hero})`);
          if (r.foe) throw new Error(`${r.foe} more dice were thrown after the skip, in a foe's turn`);
          if (!r.hero) throw new Error('the dying hero\'s Death Saving Throw was not thrown: #1892 and #1905 want the hero\'s own dice thrown as usual, the foes\' before them not');      // #1905: the update that ends the run is cut where the hero's own rolls begin (pace.js `diceFrom`)
          if (await shown(page, '#pace-wait')) throw new Error('"…" is still showing');
        });
      }
    } finally { await ctx.close(); }
  });
}

// #1873 (the replay KT21): in a run of foe turns something moved for half a second and then nothing for a second or more, and the "…" button showed only while something moved: a press in between did
// nothing. On the screen that plays the monsters the skip is there for the whole run, the button does not come and go, and a press made when nothing moves (between the first foe's steps) hurries the
// rest like one made during a step: no dice and no beats after it until the hero's turn. Escape at the desk, a tap on the button on a phone.
async function skipBetween(browser, url, label, opts, how) {
  await scenario(label, async (run) => {
    const ctx = await browser.newContext(opts, { pace: 'wait' });
    try {
      const page = await ctx.newPage();
      run.watch(page);
      await run.do('play solo with the dice on', async () => { await open(page, url); await playSolo(page); await page.evaluate(() => { window.hextable.dice.show = 'full'; }); });
      await run.do(`${how}, pressed when nothing moves between the first foe's steps, takes the run to the hero with no dice and no beats`, async () => {
        await foeRun(page, 2);      // #1892: the order is set, not waited for
        await downNextHero(page);
        await setPace(page, 'wait');
        await page.evaluate((how0) => {
          const h = window.hextable, tl = h.timeline, btn = document.getElementById('pace-wait'), push = tl.push.bind(tl), play = h.dice.play.bind(h.dice);
          const s = h.seen = { steps: 0, flips: 0, last: null, samples: 0, pressed: false, atPress: null, beatsAfter: 0, busyAfter: 0, shownAfter: 0, plays: 0, playsAtPress: -1, quiet: 0, since: 0, foeDice: 0, heroDice: 0 };
          tl.push = (st, ev, meta) => { const n = s.plays - s.since; s.since = s.plays; if (s.pressed && n) { if (st.encounter && st.entities[st.encounter.order[st.encounter.turn]?.id]?.side === 'foe') s.foeDice += n; else s.heroDice += n; } const r = push(st, ev, meta); /* the update that hands the table to a hero plays as usual: not counted */ if (ev.length) { if (!s.pressed) s.steps++; else if (!meta?.instant && st.encounter && st.entities[st.encounter.order[st.encounter.turn]?.id]?.side === 'foe') s.beatsAfter++; } return r; };
          h.dice.play = (g) => { s.plays++; return play(g); };
          s.iv = setInterval(() => {
            const S = h.state, c = S?.encounter && S.entities[S.encounter.order[S.encounter.turn]?.id];
            if (c?.side !== 'foe') return;
            const vis = !btn.hidden;
            if (s.pressed) { if (vis) s.shownAfter++; if (tl.busy()) s.busyAfter++; return; }
            if (s.steps) { s.samples++; if (s.last !== null && s.last !== vis) s.flips++; s.last = vis; }
            if (s.steps && !tl.busy() && !h.dice.busy && !h.waiting) {          // the first foe's first step has been shown, and nothing moves: the pause before the next
              s.quiet++;
              s.atPress = { shown: vis, steps: s.steps, out: [...document.querySelectorAll('#chips button')].filter((b) => b.offsetWidth && b.getBoundingClientRect().right > innerWidth).map((b) => b.id) }; s.pressed = true; s.playsAtPress = s.plays; s.since = s.plays;
              if (how0 === 'Escape') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); else btn.click();
            }
          }, 8);
          const dm = document.getElementById('dm-auto'); dm.checked = true; dm.dispatchEvent(new Event('change'));
        }, how);
        await wait(page, () => { const S = window.hextable.state; return !!window.hextable.seen.pressed && (!S.encounter || S.entities[S.encounter.order[S.encounter.turn].id].side !== 'foe'); }, null, 40000);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; clearInterval(window.hextable.seen.iv); });
        await calm(page);
        const r = await page.evaluate(() => window.hextable.seen);
        if (!r.atPress.shown) throw new Error(`"…" was not offered when nothing moved between the first foe's steps (${JSON.stringify(r.atPress)})`);
        if (r.atPress.out.length) throw new Error(`with "…" beside the die, off the screen: ${r.atPress.out.join(', ')}`);
        if (r.flips) throw new Error(`"…" came and went ${r.flips} times in ${r.samples} samples during the run`);
        console.log(`   dice after the press: ${r.plays - r.playsAtPress} (foe's turns ${r.foeDice}, the hero's update ${r.heroDice})`);
        if (r.foeDice) throw new Error(`${r.foeDice} dice were thrown after the press, in a foe's turn`);
        if (r.beatsAfter) throw new Error(`${r.beatsAfter} updates played as beats after the press`);
        if (r.busyAfter) throw new Error(`the timeline was busy ${r.busyAfter} times after the press`);
        if (r.shownAfter) throw new Error(`"…" showed ${r.shownAfter} times after the press, with the hurry on`);
        if (await shown(page, '#pace-wait')) throw new Error('"…" is still showing at the hero\'s turn');
      });
    } finally { await ctx.close(); }
  });
}

// #1886 (the replay KT24): a question to a player in the middle of a hurried run pauses the hurry; it does not end it. The DM presses "…" at the start of a run of foes' turns, a wizard's player on the
// phone is asked whether to cast Shield and answers, and the rest of the run is hurried with no second press: no dice, no beats on the DM's screen, "…" never offered while the question waits or afterwards,
// the hero's turn at the end. The phone, which pressed nothing, plays what followed the answer at its own pace. The seconds from the press to the hero are printed (the question's own wait is the phone's).
async function skipQuestion(browser, url) {
  await scenario('timeline: a question answered on the phone in the middle of a hurried run', async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } }, { pace: 'wait' });
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, { pace: 'wait' });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (DM)'); run.watch(phone, ' (phone)');
      let wren;
      await run.do('the DM hosts, the phone joins; a level 5 wizard who knows Shield (set to Ask, AC 15) is the phone\'s only hero, with the foe and three goblins beside her', async () => {
        await open(host, url); await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6, null, 20000);
        const code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(phone, url); await phone.fill('#lobby-name', 'Smoke Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await wait(phone, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(host, 'dm'); await waitShown(host, '#dm');
        await host.click('#dm-table button:has-text("Let in")');
        await wait(phone, () => window.hextable.state?.entities?.fighter);
        await closeMenu(host);
        await openMenu(phone, []); const b = phone.locator('#menu-root #party .pr:has-text("Play as")').first();
        const name = (await b.locator('.ab-label').textContent()).replace('Play as ', '').trim();
        const first = await phone.evaluate((n) => Object.values(window.hextable.state.entities).find((e) => e.name === n).id, name);
        await b.click(); await closeMenu(phone);
        await wait(host, (i) => !!window.hextable.state.entities[i].owner, first);
        await host.evaluate(async (f) => {
          const D = await import('./shared/derive.js'), h = window.hextable, owner = h.state.entities[f].owner, ownerName = h.state.entities[f].ownerName ?? 'Smoke Player';
          h.act({ type: 'addCharacter', record: D.derive({ name: 'Wren', class: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['shield'] }).record, at: { q: 0, r: 0, z: 0 } });
          await new Promise((ok) => { const t = setInterval(() => { if (Object.values(h.state.entities).some((e) => e.name === 'Wren')) { clearInterval(t); ok(); } }, 30); });
          const w = Object.values(h.state.entities).find((e) => e.name === 'Wren');
          h.act({ type: 'claim', entity: w.id, user: owner, userName: ownerName });
        }, first);
        wren = await host.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.name === 'Wren').id);
        await host.evaluate(([w]) => {
          const h = window.hextable;
          for (const e of Object.values(h.state.entities)) if (e.kind === 'pc' && e.id !== w) h.act({ type: 'remove', actor: e.id });
          h.act({ type: 'reactions', actor: w, set: { shield: 'ask' } }); h.act({ type: 'setAc', actor: w, ac: 15 });
          document.getElementById('dm-auto').checked = false;
        }, [wren]);
        await wait(host, (w) => { const e = window.hextable.state.entities[w]; return e.ac === 15 && e.reactions?.shield === 'ask' && Object.values(window.hextable.state.entities).filter((x) => x.kind === 'pc').length === 1; }, wren);
        const foe0 = await host.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.side === 'foe' && e.hp > 0 && !e.dead && !e.hidden && e.actions?.length).id);
        await host.evaluate((f) => { const h = window.hextable; for (const e of Object.values(h.state.entities)) if (e.side === 'foe' && e.id !== f) h.act({ type: 'remove', actor: e.id }); }, foe0);
        await wait(host, (f) => Object.values(window.hextable.state.entities).filter((e) => e.side === 'foe').length === 1, foe0);
        await placeBeside(host, wren, foe0);
        for (let i = 0; i < 3; i++) await spawnNear(host, 'goblin-warrior', { near: wren, radius: 4, min: 1, name: `Gob ${i}` });
        await setPace(host, 'instant'); await setPace(phone, 'instant');
        await host.evaluate(() => { window.hextable.dice.show = 'full'; });
        await host.evaluate((f) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[f].pos }), foe0);
        await wait(phone, () => !!window.hextable.state.encounter);
        await calm(host); await calm(phone);
      });
      let out = null;
      await run.do('"…" pressed at the start of a run: the question comes to the phone, is answered there, and the DM\'s screen takes the rest of the run to Wren with no second press', async () => {
        await setPace(host, 'wait'); await setPace(phone, 'wait');
        for (let round = 0; round < 8 && !out; round++) {
          // Wren's turn, well again, and the foes run when she ends it.
          for (let k = 0; k < 24; k++) {
            const cur = await host.evaluate(() => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id; });
            if (!cur) throw new Error('the fight ended');
            if (cur === wren) break;
            await host.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur); await calm(host);
          }
          await setPace(host, 'instant');
          await host.evaluate((w) => { window.hextable.act({ type: 'setHp', actor: w, hp: 999 }); window.hextable.act({ type: 'reactions', actor: w, set: { shield: 'ask' } }); }, wren); await calm(host);
          await setPace(host, 'wait');
          await host.evaluate(() => {
            const h = window.hextable, tl = h.timeline, btn = document.getElementById('pace-wait'), push = tl.push.bind(tl), play = h.dice.play.bind(h.dice);
            const s = h.seen = { pressed: 0, qs: [], hero: 0, shown: 0, plays: 0, beatsAfter: 0, busyAfter: 0, lastAnswer: 0 };
            tl.push = (st, ev, meta) => { const r = push(st, ev, meta); if (s.qs.length && s.qs.every((q) => q.answered) && !s.hero && ev.length && !st.pending && st.encounter && st.entities[st.encounter.order[st.encounter.turn]?.id]?.side === 'foe' && !meta?.instant) s.beatsAfter++; return r; };
            h.dice.play = (g) => { s.plays++; return play(g); };
            s.iv = setInterval(() => {
              const S = h.state, now = performance.now(), q = s.qs[s.qs.length - 1];
              if (S.pending && (!q || q.n !== S.pending.n)) s.qs.push({ n: S.pending.n, asked: now, answered: 0, playsAtAsk: s.plays, playsAtAnswer: -1 });
              else if (!S.pending && q && !q.answered) { q.answered = now; q.playsAtAnswer = s.plays; }
              const c = S.encounter && S.entities[S.encounter.order[S.encounter.turn]?.id];
              if (s.pressed && !s.hero && c?.side === 'foe' && !btn.hidden) { s.shown++; (s.why ??= []).push({ pend: !!S.pending, prompt: !!S.prompt, busy: tl.busy(), dice: h.dice.busy, waiting: h.waiting, turn: S.encounter?.order[S.encounter.turn]?.id, nq: s.qs.length, answered: !!q?.answered, t: Math.round(now - s.pressed) }); }
              if (q?.answered && !S.pending && !s.hero && c?.side === 'foe' && tl.busy()) s.busyAfter++;
              if (s.pressed && c?.id === h.wren && !s.hero && !tl.busy()) s.hero = now;
            }, 8);
          });
          await host.evaluate((w) => { window.hextable.wren = w; document.getElementById('dm-auto').checked = true; document.getElementById('dm-auto').dispatchEvent(new Event('change')); window.hextable.act({ type: 'endTurn', actor: w }); }, wren);
          await wait(host, () => !document.getElementById('pace-wait').hidden, null, 15000);
          await host.evaluate(() => { window.hextable.seen.pressed = performance.now(); document.getElementById('pace-wait').click(); });
          // Whoever the question comes to answers it on the phone, each one that comes; the run ends at Wren's turn.
          await phone.evaluate(() => { const h = window.hextable, p = h.timeline.push.bind(h.timeline); h.phoneSeen = { instant: [], on: false }; h.timeline.push = (st, ev, meta) => { if (h.phoneSeen.on && ev.length) h.phoneSeen.instant.push(!!meta?.instant); return p(st, ev, meta); }; });
          let last = null;
          for (const t0 = Date.now(); Date.now() - t0 < 90000;) {
            const st = await host.evaluate(() => ({ hero: window.hextable.seen.hero, n: window.hextable.state.pending?.n ?? null }));
            if (st.hero) break;
            if (st.n !== null && st.n !== last) {
              last = st.n;
              await waitShown(phone, '#rp .rp-card'); await phone.waitForTimeout(900);
              if (await shown(host, '#pace-wait')) throw new Error('"…" is offered while the question waits');
              await ((await phone.locator('#rp [data-stand="never"]').count()) ? phone.locator('#rp [data-stand="never"]') : phone.locator('#rp .rp-no')).first().tap();      // "Never use Shield" answers this one and the rest of the run asks nothing more: one question
              await wait(host, (n) => window.hextable.state.pending?.n !== n, st.n, 15000);
              await phone.evaluate(() => { window.hextable.phoneSeen.on = true; });
            }
            await sleep(60);
          }
          await wait(host, () => !!window.hextable.seen.hero, null, 5000).catch(async (e) => { console.log('DBG', JSON.stringify(await host.evaluate(() => { const S = window.hextable.state; return { pending: S.pending, turn: S.encounter?.order[S.encounter.turn]?.id, seen: window.hextable.seen }; })).slice(0, 1500)); throw e; });
          await host.evaluate(() => { document.getElementById('dm-auto').checked = false; clearInterval(window.hextable.seen.iv); });
          await calm(host); await calm(phone);
          const r = await host.evaluate(() => window.hextable.seen);
          if (r.qs.length) out = { ...r, phone: await phone.evaluate(() => window.hextable.phoneSeen) };
        }
        if (!out) throw new Error('no goblin hit Wren by a margin Shield would turn in eight rounds, so no question was asked');
        const q = out.qs, took = (out.hero - out.pressed) / 1000, waited = q.reduce((n, x) => n + (x.answered - x.asked), 0) / 1000;
        console.log(`  hurry with ${q.length} question${q.length === 1 ? '' : 's'}: ${took.toFixed(1)} s from the press to Wren's turn, of which ${waited.toFixed(1)} s the questions waited`);
        if (out.shown) throw new Error(`"…" was offered ${out.shown} times after the press (while a question waited, or once it was answered): ${JSON.stringify(out.why)}`);
        const dicedAfter = out.plays - q[q.length - 1].playsAtAnswer;
        if (dicedAfter) throw new Error(`${dicedAfter} dice were thrown on the DM's screen after the last answer`);
        q.slice(0, -1).forEach((x, i) => { if (q[i + 1].playsAtAsk - x.playsAtAnswer > 1) throw new Error(`${q[i + 1].playsAtAsk - x.playsAtAnswer} dice were thrown between the answer and the next question (one throw, of the attack that led to it, is the most)`); });
        if (out.beatsAfter) throw new Error(`${out.beatsAfter} updates after the last answer were played as beats on the DM's screen`);
        if (out.busyAfter) throw new Error(`the DM's timeline was busy ${out.busyAfter} times after an answer`);
        if (out.phone.instant.length > 3 && out.phone.instant.every((x) => x)) throw new Error('every update after the answer was skipped on the phone, which pressed nothing');
        if (await shown(host, '#pace-wait')) throw new Error('"…" is showing at Wren\'s turn');
      });
    } finally { await hostCtx.close(); await phoneCtx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=timeline.
export default async function (browser, url) {
  await pacing(browser, url, 'timeline at 1280x800', { viewport: { width: 1280, height: 800 } });
  await pacing(browser, url, 'timeline at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await pacingTable(browser, url);
  await skipRun(browser, url);
  await skipDice(browser, url);
  await skipQuestion(browser, url);
  await skipBetween(browser, url, 'timeline at 1280x800: a skip between two steps of a run', { viewport: { width: 1280, height: 800 } }, 'Escape');
  await skipBetween(browser, url, 'timeline at 390x844 with touch: a skip between two steps of a run', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, 'the "…" button');
}
