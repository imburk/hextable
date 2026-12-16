import { sleep, scenario, wait, state, open, playSolo, calm, closePanels, waitShown, onCanvas, openTab, openMenu, panelTab, spawnNear, placeBeside, openChar } from './lib.mjs';
import { squareRoom } from '../../packages/rules/test/fixtures/square-room.js';

// ---------- keyboard movement, the follow camera and key maps (docs/specs/keyboard.md, #357) ----------
// Desktop (1280x800): typing "wasd" in the lobby's name field moves nothing; on the hex valley W walks four single steps, each the
// neighbour keys.js chooses for the view, and the view turns to face the way walked; a held key walks at a steady pace and stops at
// once on release; Shift held turns the view and sends nothing; Space centres on the walker and faces its way again; a textarea takes
// "wasd" as text; in a fight a key's step spends movement as a click on the same hex does (the click is made after an undo). On
// square-room: W D S A walk round a square, W and D together step on the diagonal, and W into the north wall is refused, shown, and
// ends the walk. Settings lists the keys. A phone (390x844, touch) plays as before and Settings still lays out.

const MAP = squareRoom();
// SMOKE_SEED=<n> replays a map: the runner (scripts/smoke.mjs) bends the seed in every context, see seeded() in lib.mjs.
const yawNow = (page) => page.evaluate(() => window.hextable.R.cameraAngles().yaw);
const posOf = (page, id) => state(page, (S, i) => S.entities[i].pos, id);
const same = (a, b) => a.q === b.q && a.r === b.r;
const keysMod = (page) => page.evaluate(() => import('./keys.js').then((m) => Object.keys(m).length));
// The neighbour keys.js chooses for these keys at the camera's yaw now (the page's own module, as the app uses it).
const expected = (page, id, f, r) => page.evaluate(async ([i, f0, r0]) => {
  const K = await import('./keys.js'), R = window.hextable.R, e = window.hextable.state.entities[i], d = K.stepFor(R.G, R.cameraAngles().yaw, f0, r0);
  return { q: e.pos.q + d.dq, r: e.pos.r + d.dr };
}, [id, f, r]);
async function press(page, key, id) {
  const from = await posOf(page, id);
  await page.keyboard.press(key);
  await wait(page, ([i, f]) => { const p = window.hextable.state.entities[i].pos; return p.q !== f.q || p.r !== f.r; }, [id, from], 4000)
    .catch(async () => { throw new Error(`${key} did not move ${id} from ${JSON.stringify(from)}: ${await page.evaluate(() => JSON.stringify({ k: window.hextable.keys.held, w: window.hextable.keys.walking, why: window.hextable.keys.lastStop, mode: window.hextable.mode.kind, sel: window.hextable.state && Object.keys(window.hextable.state.entities).length, p: window.hextable.keys.waiting, busy: window.hextable.timeline.busy(), toast: document.getElementById('toast').textContent, active: document.activeElement?.tagName }))}`); });
  await calm(page);
  return posOf(page, id);
}
const blur = (page) => page.evaluate(() => document.activeElement?.blur?.());
const faceAlong = (page, d) => page.evaluate(async (d0) => { const K = await import('./keys.js'), R = window.hextable.R; R.face(K.yawFacing(R.G, d0[0], d0[1]), true); }, d);

async function desktop(browser, url) {
  await scenario('keyboard movement (desktop 1280x800)', async (run) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = (n) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/keys-${n}.png` }).catch(() => {}) : null);
      const act = async (a) => { await page.evaluate((x) => window.hextable.act(x), a); await calm(page); };
      let id = 'fighter';

      await run.do('typing "wasd" into the lobby name field types it and nothing else happens', async () => {
        await open(page, url);
        await page.click('#lobby-name'); await page.keyboard.type('wasd');
        if ((await page.inputValue('#lobby-name')) !== 'wasd') throw new Error(`the name field holds "${await page.inputValue('#lobby-name')}"`);
        await page.fill('#lobby-name', '');
        await playSolo(page);
        await wait(page, () => window.hextable.state.entities.fighter);
        if (await keysMod(page) < 5) throw new Error('keys.js did not load');
        await act({ type: 'setting', key: 'autoEngage', value: false });
        await closePanels(page);
        await page.evaluate((i) => window.hextable.select(i), id);
        await calm(page); await blur(page);
      });

      // A direction on the valley with 12 open hexes in a line from the fighter, so the walks below meet nothing.
      const dir = await page.evaluate(async (i) => {
        const S = window.hextable.state, e = S.entities[i], { moveOptions } = await import('./shared/engine.js'), opts = [...moveOptions(S, e).values()];
        const open1 = (q, r) => opts.some((o) => o.canStop && o.h.q === q && o.h.r === r) && !Object.values(S.entities).some((x) => x.id !== i && x.pos.q === q && x.pos.r === r);
        return [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]].find(([dq, dr]) => [1, 2, 3, 4, 5, 6, 7, 8].every((k) => open1(e.pos.q + dq * k, e.pos.r + dr * k))) ?? null;
      }, id);
      if (!dir) throw new Error('no open line on the valley for the fighter');

      await run.do('hexes: four presses of W walk four steps, each the neighbour keys.js names for the view, and the view turns to face them', async () => {
        // A view 20 degrees off the open line's direction: the first W must pick by the rule (the nearest neighbour, which is on the line).
        await page.evaluate(async (d0) => { const K = await import('./keys.js'), R = window.hextable.R; R.face(K.yawFacing(R.G, d0[0], d0[1]) + 0.35, true); }, dir);
        for (let n = 0; n < 4; n++) {
          if (n === 1) await faceAlong(page, dir);
          const want = await expected(page, id, 1, 0);
          if (n === 0) { const start = await posOf(page, id); if (want.q !== start.q + dir[0] || want.r !== start.r + dir[1]) throw new Error(`keys.js names ${JSON.stringify(want)} 20 degrees off the line ${JSON.stringify(dir)}`); }
          const got = await press(page, 'w', id);
          if (!same(got, want)) throw new Error(`step ${n + 1}: walked to ${JSON.stringify(got)}, keys.js says ${JSON.stringify(want)}`);
        }
        const r = await page.evaluate(async (d0) => { const K = await import('./keys.js'), R = window.hextable.R; return { yaw: R.cameraAngles().yaw, want: K.yawFacing(R.G, d0[0], d0[1]) }; }, dir);
        if (Math.abs(Math.atan2(Math.sin(r.yaw - r.want), Math.cos(r.yaw - r.want))) > 0.05) throw new Error(`the view faces ${r.yaw.toFixed(2)}, the way walked is ${r.want.toFixed(2)}`);
        await shot('1-walked');
      });

      await run.do('S walks back the way it came: four steps back to the start of the line', async () => {
        for (let n = 0; n < 4; n++) await press(page, 's', id);
      });

      await run.do('a held key walks at a steady pace and stops at once on release', async () => {
        await faceAlong(page, dir);
        const from = await posOf(page, id);
        await page.keyboard.down('w'); await sleep(1100); await page.keyboard.up('w');
        const at = await posOf(page, id);
        await sleep(400); await calm(page);
        const end = await posOf(page, id); await sleep(800);
        const later = await posOf(page, id);
        const steps = Math.abs(end.q - from.q) + Math.abs(end.r - from.r) - (Math.abs(dir[0] + dir[1]) === 0 ? Math.abs(end.q - from.q) : 0);
        const n = Math.max(Math.abs(end.q - from.q), Math.abs(end.r - from.r));
        if (n < 2 || n > 7) throw new Error(`held 1.1 s: ${n} steps (${steps})`);
        const after = Math.max(Math.abs(end.q - at.q), Math.abs(end.r - at.r));
        if (after > 1) throw new Error(`${after} steps after the release`);
        if (!same(end, later)) throw new Error('it kept walking');
        for (let k = 0; k < n; k++) await press(page, 's', id);       // back to the start
      });

      await run.do('Shift held: A and W turn and tilt the view and nothing is sent', async () => {
        const before = await page.evaluate(() => { window.__S = window.hextable.state; return window.hextable.R.cameraAngles(); });
        await page.keyboard.down('Shift'); await page.keyboard.down('a'); await sleep(450); await page.keyboard.up('a');
        await page.keyboard.down('w'); await sleep(500); await page.keyboard.up('w'); await page.keyboard.up('Shift');
        await sleep(300);
        const r = await page.evaluate(() => ({ cam: window.hextable.R.cameraAngles(), same: window.__S === window.hextable.state }));
        if (!r.same) throw new Error('the state changed: something was sent');
        if (!(r.cam.yaw > before.yaw + 0.15)) throw new Error(`Shift+A turned the view from ${before.yaw.toFixed(2)} to ${r.cam.yaw.toFixed(2)}`);
        if (!(r.cam.pitch < before.pitch - 0.04) && before.pitch > 0.5) throw new Error(`Shift+W tilted from ${before.pitch.toFixed(2)} to ${r.cam.pitch.toFixed(2)}`);
        if (!(r.cam.turns > before.turns)) throw new Error('the look was not counted as a manual turn');
      });

      await run.do('Space centres on the walker and faces its last way again, and does not scroll the page', async () => {
        await page.evaluate(() => { const R = window.hextable.R; R.cam.x += 12; R.cam.goal = null; });
        await page.keyboard.press('Space');
        await wait(page, () => window.hextable.R.cam.goal === null && window.hextable.R.cam.yawGoal == null, null, 6000).catch(() => {});
        const r = await page.evaluate(async ([i, d0]) => {
          const K = await import('./keys.js'), R = window.hextable.R, a = R.actors.get(i);
          return { dx: Math.hypot(R.cam.x - a.x, R.cam.z - a.z), yaw: R.cameraAngles().yaw, want: K.yawFacing(R.G, d0[0], d0[1]), scroll: window.scrollY + document.scrollingElement.scrollTop };
        }, [id, dir]);
        if (r.dx > 0.3) throw new Error(`the view is ${r.dx.toFixed(2)} units from the walker`);
        if (Math.abs(Math.atan2(Math.sin(r.yaw - r.want), Math.cos(r.yaw - r.want))) > 0.05) throw new Error('the view does not face the way last walked');
        if (r.scroll) throw new Error('the page scrolled');
      });

      await run.do('a textarea (a stand-in for the feedback panel) takes "wasd" as text and nothing moves; Ctrl+W-like chords are the browser\'s', async () => {
        const from = await posOf(page, id);
        await page.evaluate(() => { const t = document.createElement('textarea'); t.id = 'kb-probe'; t.style.cssText = 'position:fixed;left:10px;top:120px;z-index:99'; document.body.append(t); t.focus(); });
        await page.keyboard.type('wasd '); await sleep(500);
        const v = await page.inputValue('#kb-probe');
        await page.evaluate(() => document.getElementById('kb-probe').remove());
        if (v !== 'wasd ') throw new Error(`the textarea holds "${v}"`);
        await page.keyboard.down('Alt'); await page.keyboard.press('w'); await page.keyboard.up('Alt'); await sleep(400);
        if (!same(await posOf(page, id), from)) throw new Error('the fighter moved');
      });

      await run.do('the feedback panel: "wasd" typed in its textarea is text, nothing moves, and Space and Shift do nothing to the view', async () => {
        if (!(await page.$('#fb-btn'))) throw new Error('no feedback button');
        const from = await posOf(page, id), cam = await page.evaluate(() => JSON.stringify(window.hextable.R.cameraAngles()));
        await openMenu(page, 'settings/help'); await page.click('#fb-btn'); await waitShown(page, '#fb-panel');      // Help and feedback is a row of the menu; the menu folds away
        await page.fill('#fb-text', ''); await page.focus('#fb-text');
        await page.keyboard.type('wasd '); await page.keyboard.down('Shift'); await page.keyboard.type('WASD'); await page.keyboard.up('Shift');
        await sleep(500);
        const v = await page.inputValue('#fb-text');
        await page.fill('#fb-text', '');
        await page.click('#fb-close'); await waitShown(page, '#fb-panel', false);
        if (v !== 'wasd WASD') throw new Error(`the textarea holds "${v}"`);
        if (!same(await posOf(page, id), from)) throw new Error('the fighter moved');
        if (await page.evaluate(() => JSON.stringify(window.hextable.R.cameraAngles())) !== cam) throw new Error('the view turned');
        await blur(page);
      });

      await run.do('Settings lists the keys of the preset, and the preset is kept on this device', async () => {
        await openTab(page, 'settings/display');
        await page.click('#set-keys-show');
        await waitShown(page, '#set-keys-list');
        const t = await page.textContent('#set-keys-list');
        if (!/Walk forward/.test(t) || !/Escape/.test(t)) throw new Error(`the list reads ${t.slice(0, 120)}`);
        await page.selectOption('#set-keys', 'arrows');
        if (!/Up/.test(await page.textContent('#set-keys-list'))) throw new Error('the list did not change with the preset');
        await shot('2-settings');
        await page.selectOption('#set-keys', 'default');
        await closePanels(page); await blur(page);
      });

      await run.do('in a fight a key\'s step spends movement exactly as a click on the same hex does', async () => {
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; });
        const here = await posOf(page, id);
        // The others walk behind the fighter (they follow it since #671) and a fight sets them around it, maybe on the hex the key steps to:
        // they stop following and are put out of its way, behind it (the walk's own cost is what this step is about).
        const others = await state(page, (S, me) => Object.values(S.entities).filter((e) => e.side === 'party' && e.id !== me).map((e) => e.id), id);
        const spare = [4, 5, 3, 6, 7].flatMap((k) => [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [2, 0], [-2, 0]].map(([a, b]) => ({ q: here.q - dir[0] * k + a, r: here.r - dir[1] * k + b })));
        for (const o of others) {
          await act({ type: 'follow', actor: o, leader: null });
          for (const at of spare) {
            await act({ type: 'place', actor: o, to: at });
            if (await state(page, (S, [i, h]) => { const p = S.entities[i].pos; return p.q === h.q && p.r === h.r; }, [o, at])) break;
          }
        }
        // A foe, behind and out of the way: a fight needs one. The map is random, so the hex the engine takes the spawn on is asked of the
        // engine, nearest first behind the fighter, and the foe is checked to be there. (A refused spawn left a fight of heroes only, which
        // ended at the first end of turn: #406.)
        const foeAt = [5, 4, 6, 3, 7].flatMap((k) => [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]].map(([a, b]) => ({ q: here.q - dir[0] * k + a, r: here.r - dir[1] * k + b })));
        let foe = null;
        for (const at of foeAt) {
          await act({ type: 'spawn', monster: 'goblin-minion', at });
          foe = await state(page, (S, h) => Object.values(S.entities).find((e) => e.kind !== 'pc' && e.pos.q === h.q && e.pos.r === h.r && /goblin/i.test(e.name))?.id ?? null, at);
          if (foe) break;
        }
        if (!foe) throw new Error(`no hex behind the fighter took a goblin: toast "${await page.textContent('#toast')}"`);
        await act({ type: 'startEncounter', center: here, radius: 8 });
        if (!(await state(page, (S) => !!S.encounter))) throw new Error('no fight started');
        // The DM ends turns until it is the fighter's. Each end of turn is waited for on the state (the turn has moved on), not on the clock:
        // a read made before the action has been applied would see the same creature again and end a turn that was already over.
        const turnNow = (p) => p.evaluate(() => window.hextable.state.encounter?.order[window.hextable.state.encounter.turn]?.id);
        for (let i = 0; i < 20; i++) {
          const cur = await turnNow(page);
          if (cur === id) break;
          await act({ type: 'endTurn', actor: cur });
          await wait(page, (c) => { const E = window.hextable.state.encounter; return !E || E.order[E.turn].id !== c; }, cur, 8000);
        }
        if ((await turnNow(page)) !== id) throw new Error(`never the fighter's turn: ${await page.evaluate(() => { const E = window.hextable.state.encounter; return JSON.stringify(E && { turn: E.turn, round: E.round, order: E.order.map((o) => o.id) }); })}, toast "${await page.textContent('#toast')}"`);
        await page.evaluate((i) => window.hextable.select(i), id); await calm(page); await blur(page);
        await faceAlong(page, dir);
        const before = await state(page, (S) => S.encounter.budget.move);
        const want = await expected(page, id, 1, 0);
        const byKey = await press(page, 'w', id);
        const keyMove = await state(page, (S) => S.encounter.budget.move);
        const toast = await page.textContent('#toast');
        if (!same(byKey, want)) throw new Error(`the key walked to ${JSON.stringify(byKey)}`);
        if (!(keyMove < before)) throw new Error(`movement ${before} -> ${keyMove}`);
        if (!/Move \d+ ft left/.test(toast)) throw new Error(`the toast reads "${toast}"`);
        await page.keyboard.press('Control+z');
        await wait(page, ([i, w]) => { const p = window.hextable.state.entities[i].pos; return p.q !== w.q || p.r !== w.r; }, [id, byKey], 4000).catch(async () => { throw new Error(`Ctrl+Z did not take the step back: ${await page.textContent('#toast')}`); });
        await calm(page);
        // A real click on the same hex. The view is put where the hex can be clicked: centred on the walker as Space does (R.focus, at
        // once) and turned until the hex's own screen point is on the canvas and not under a label, a panel or the toast. The tap is
        // only let through to the app if the renderer says it is that hex, so a click that lands elsewhere moves nothing and is tried again.
        await page.evaluate(([w]) => {
          const R = window.hextable.R; document.getElementById('toast').hidden = true;
          window.__tap = R.onTap; window.__hits = [];
          R.onTap = (h) => { window.__hits.push(h); if (h.hex && h.hex.q === w.q && h.hex.r === w.r && !h.id) window.__tap(h); };
        }, [want]);
        let clicked = null;
        try {
          for (const turn of [Math.PI / 2, -Math.PI / 2, Math.PI / 3, -Math.PI / 3, (2 * Math.PI) / 3, (-2 * Math.PI) / 3, Math.PI, 0]) {
            for (const zoom of [1, 0.8]) {
              const base = await page.evaluate(([i, t, z]) => { const R = window.hextable.R; window.hextable.select(i); R.focus(i, true); R.face(window.__yaw0 ??= R.cameraAngles().yaw, true); R.face(window.__yaw0 + t, true); if (z !== 1) R.zoom(z); return true; }, [id, turn, zoom]);
              if (!base) continue;
              await wait(page, () => window.hextable.R.cam.goal === null && window.hextable.R.cam.yawGoal == null, null, 4000).catch(() => {});
              await sleep(250);
              const pt = await page.evaluate((h) => window.hextable.R.screenOf({ ...h, z: 0 }), want);
              if (!pt || pt.x < 10 || pt.y < 10 || pt.x > 1270 || pt.y > 790 || !(await onCanvas(page, pt.x, pt.y))) continue;
              await page.evaluate(() => { window.__hits = []; });
              await page.mouse.click(pt.x, pt.y);
              await wait(page, () => window.__hits.length > 0, null, 2000).catch(() => {});
              const hits = await page.evaluate(() => window.__hits);
              if (hits.length && same(hits[0].hex, want) && !hits[0].id) { clicked = pt; break; }
            }
            if (clicked) break;
          }
        } finally { await page.evaluate(() => { window.hextable.R.onTap = window.__tap; delete window.__yaw0; }); }
        if (!clicked) throw new Error(`no view put ${JSON.stringify(want)} where a click reaches it`);
        await wait(page, ([i, w]) => { const p = window.hextable.state.entities[i].pos; return p.q === w.q && p.r === w.r; }, [id, want], 4000).catch(async () => { throw new Error(`the click did not move there: ${await page.textContent('#toast')} ${JSON.stringify(await posOf(page, id))} want ${JSON.stringify(want)}`); });
        await calm(page);
        const clickMove = await state(page, (S) => S.encounter.budget.move);
        if (clickMove !== keyMove) throw new Error(`a click left ${clickMove} ft, the key ${keyMove} ft`);
        await act({ type: 'endEncounter' }).catch(() => {});
      });

      await run.do('squares: on square-room W D S A walk round a square, W and D together step on the diagonal', async () => {
        await page.evaluate((map) => window.hextable.act({ type: 'loadMap', map }), MAP);
        await wait(page, () => window.hextable.state.map.id === 'square-room' && window.hextable.R.G.kind === 'square');
        await calm(page);
        id = await state(page, (S) => Object.values(S.entities).find((e) => e.kind === 'pc').id);
        await act({ type: 'place', actor: id, to: { q: 7, r: 7 } });
        await page.evaluate((i) => window.hextable.select(i), id); await calm(page); await blur(page);
        await page.evaluate(() => window.hextable.R.face(0, true));
        const path = [];
        for (const k of ['w', 'd', 's', 'a']) { await faceAlong(page, [0, -1]); path.push(await press(page, k, id)); }
        const want = [[7, 6], [8, 6], [8, 7], [7, 7]];
        if (path.some((p, i) => p.q !== want[i][0] || p.r !== want[i][1])) throw new Error(`walked ${JSON.stringify(path.map((p) => [p.q, p.r]))}`);
        await faceAlong(page, [0, -1]);
        await page.evaluate(() => new Promise((done) => {          // both keys down, then up 120 ms later by the page's own clock (a busy machine must not stretch the hold)
          const k = (type, code, key) => dispatchEvent(new KeyboardEvent(type, { code, key, bubbles: true }));
          k('keydown', 'KeyW', 'w'); k('keydown', 'KeyD', 'd');
          setTimeout(() => { k('keyup', 'KeyD', 'd'); k('keyup', 'KeyW', 'w'); done(); }, 120);
        }));
        await calm(page); await sleep(300);
        const p = await posOf(page, id);
        if (p.q !== 8 || p.r !== 6) throw new Error(`W and D went to ${p.q},${p.r}, not the diagonal 8,6`);
        await shot('3-squares');
      });

      await run.do('squares: W into the north wall is refused, shown as today, and the held key sends nothing more', async () => {
        await act({ type: 'place', actor: id, to: { q: 4, r: 0 } });
        await page.evaluate((i) => window.hextable.select(i), id); await calm(page); await blur(page);
        await faceAlong(page, [0, -1]);
        await page.evaluate(() => { window.__S = window.hextable.state; });
        await page.keyboard.down('w');
        await waitShown(page, '#toast', true, 3000).catch(() => { throw new Error('no refusal was shown'); });
        await sleep(1200);
        await page.keyboard.up('w');
        const r = await page.evaluate(() => ({ same: window.__S === window.hextable.state, toast: document.getElementById('toast').textContent }));
        if (!r.same) throw new Error('the state changed');
        if (!/can't|nothing|wall/i.test(r.toast)) throw new Error(`the toast reads "${r.toast}"`);
      });
    } finally { await ctx.close(); }
  });
}

// ---------- a turn by keys (#1839) ----------
// An attack armed in a fight: V marks the foe it lit (a ring and a word on its label, named in the hint bar), a held Enter sends one attack and not two, Enter takes it as a tap
// does, and X ends the turn as the End turn button does. With nothing armed V and C do nothing and the browser keeps them.
async function turnByKeys(browser, url) {
  await scenario('a turn by keys: attack and end the turn without the mouse (desktop 1280x800)', async (run) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const id = 'fighter';
      const budget = () => state(page, (S) => JSON.stringify(S.encounter?.budget ?? null));
      const attacks = () => state(page, (S) => S.timeline?.length ?? 0);
      let foe = null;
      await run.do('a fight on the fighter\'s turn with a goblin beside him', async () => {
        await open(page, url); await playSolo(page);
        await wait(page, () => window.hextable.state.entities.fighter);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; });
        await page.evaluate(() => window.hextable.act({ type: 'setting', key: 'autoEngage', value: false }));
        foe = await spawnNear(page, 'goblin-minion', { near: id, min: 2, radius: 8 });
        await placeBeside(page, foe, id);
        await spawnNear(page, 'goblin-minion', { near: id, min: 3, radius: 8 });       // a second foe: the attack may kill the first, and the fight must go on for the turn to end
        await page.evaluate((i) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[i].pos, radius: 8 }), id);
        await wait(page, () => window.hextable.state.encounter, null, 8000);
        for (let i = 0; i < 30; i++) {
          const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
          if (cur === id) break;
          await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
          await wait(page, (c) => { const E = window.hextable.state.encounter; return !E || E.order[E.turn].id !== c; }, cur, 8000);
        }
        await wait(page, (i) => { const E = window.hextable.state.encounter; return E?.order[E.turn]?.id === i; }, id, 20000);
        await calm(page);
        await closePanels(page);
        await page.evaluate((i) => window.hextable.select(i), id); await calm(page); await blur(page);
        await page.evaluate(() => { window.__prevented = []; addEventListener('keydown', (e) => window.__prevented.push([e.code, e.defaultPrevented])); });
      });

      await run.do('with nothing armed V and C do nothing, and the browser keeps them', async () => {
        for (const k of ['v', 'c']) await page.keyboard.press(k);
        await sleep(200);
        const r = await page.evaluate(() => ({ marked: document.querySelectorAll('.label.keymark').length, prevented: window.__prevented.filter(([c]) => c === 'KeyV' || c === 'KeyC').map(([, p]) => p) }));
        if (r.marked || r.prevented.some(Boolean)) throw new Error(`nothing is armed and ${JSON.stringify(r)}`);
      });

      await run.do('#1840: I pans the view and counts as a manual turn, = zooms in and - out', async () => {
        const c0 = await page.evaluate(() => { const R = window.hextable.R; return { at: [R.cam.x, R.cam.z], turns: R.cameraAngles().turns, dist: R.cam.dist }; });
        await page.keyboard.down('i'); await sleep(500); await page.keyboard.up('i');
        await page.keyboard.press('='); await page.keyboard.press('Minus'); await page.keyboard.press('Minus');
        const c1 = await page.evaluate(() => { const R = window.hextable.R; return { at: [R.cam.x, R.cam.z], turns: R.cameraAngles().turns, dist: R.cam.dist }; });
        if (Math.hypot(c1.at[0] - c0.at[0], c1.at[1] - c0.at[1]) < 0.5) throw new Error(`I did not pan the view: ${JSON.stringify([c0, c1])}`);
        if (!(c1.turns > c0.turns)) throw new Error('a pan was not counted as a manual turn');
        if (!(c1.dist > c0.dist)) throw new Error(`= then - - left the view at ${c1.dist} from ${c0.dist}`);
        await page.keyboard.press('Space'); await sleep(300);
      });

      await run.do('#1840: 2 chooses the second tab of the panel and focuses it, and a digit past the last does nothing', async () => {
        await openChar(page);
        const bars = () => page.evaluate(() => [...document.querySelectorAll('#ap-body .ap-sec:not([hidden]) .ap-bar')].filter((b) => b.id !== 'ap-bar-cost').sort((a, b) => (+a.closest('.ap-sec').style.order || 0) - (+b.closest('.ap-sec').style.order || 0)).map((b) => b.id));
        const ids = await bars();
        if (ids.length < 2) throw new Error(`the panel draws ${JSON.stringify(ids)}`);
        await page.evaluate(() => document.activeElement?.blur?.());
        await page.keyboard.press('2');
        await wait(page, (id) => document.activeElement?.id === id && document.activeElement.getAttribute('aria-expanded') === 'true', ids[1], 4000);
        await page.keyboard.press('9');
        const still = await page.evaluate(() => document.activeElement?.id);
        if (still !== ids[1]) throw new Error(`9 moved the focus to ${still}`);
        await closePanels(page); await blur(page);
      });

      await run.do('an armed attack: V marks the foe (a ring and the word on its label), the hint bar names it, and a repeat of a held Enter sends nothing', async () => {
        await panelTab(page, 'attacks');
        await page.click('#ap-attacks [data-row^="atk:"]');
        await wait(page, () => window.hextable.mode.kind === 'attack');
        await closePanels(page); await blur(page);
        await page.keyboard.press('v');
        await wait(page, () => document.querySelectorAll('.label.keymark').length === 1, null, 4000);
        const r = await page.evaluate(() => ({ hint: document.getElementById('hint-text').textContent, label: document.querySelector('.label.keymark')?.textContent ?? '', live: document.getElementById('hint').getAttribute('role'), pseudo: getComputedStyle(document.querySelector('.label.keymark > span'), '::before').content }));
        const name = await state(page, (S, i) => S.entities[i].name, foe);
        if (!r.hint.includes(`Marked: ${name}`) || !/Enter/.test(r.hint)) throw new Error(`the hint bar reads "${r.hint}"`);
        if (!r.label.includes(name)) throw new Error(`the marked label reads "${r.label}"`);
        if (r.live !== 'status') throw new Error('the hint bar is not a live region');
        if (!/Target/.test(r.pseudo)) throw new Error(`the mark carries no word: ${r.pseudo}`);
        const before = await budget();
        await page.evaluate(() => dispatchEvent(new KeyboardEvent('keydown', { code: 'Enter', key: 'Enter', repeat: true, bubbles: true })));
        await sleep(400); await calm(page);
        if ((await budget()) !== before) throw new Error('a repeat of Enter sent an attack');
      });

      await run.do('Enter takes the marked foe as a tap does: one attack is made', async () => {
        const before = await budget();
        await page.keyboard.press('Enter');
        await wait(page, (b) => JSON.stringify(window.hextable.state.encounter?.budget ?? null) !== b, before, 8000);
        await calm(page);
      });

      await run.do('X ends the turn as the End turn button does, and a held X ends only one', async () => {
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; });
        await page.keyboard.press('Escape');
        const turn = await state(page, (S) => `${S.encounter.round}:${S.encounter.turn}`);
        await page.keyboard.press('x');
        await wait(page, (t) => { const E = window.hextable.state.encounter; return !E || `${E.round}:${E.turn}` !== t; }, turn, 8000);
        await calm(page);
        const after = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id ?? null);
        if (after === id) throw new Error('the turn did not move on');
        await page.evaluate(() => dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyX', key: 'x', repeat: true, bubbles: true })));
        await sleep(300);
        const again = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id ?? null);
        if (again !== after) throw new Error('a repeat of X ended another turn');
      });
    } finally { await ctx.close(); }
  });
}

async function phone(browser, url) {
  await scenario('keyboard movement leaves the phone as it was (390x844, touch)', async (run) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const page = await ctx.newPage();
      run.watch(page);
      await run.do('play solo; Settings shows the keys control inside the drawer\'s width', async () => {
        await open(page, url); await playSolo(page);
        await wait(page, () => window.hextable.state.entities.fighter);
        await openTab(page, 'settings/display');
        const r = await page.evaluate(() => { const s = document.getElementById('set-keys').getBoundingClientRect(), d = document.getElementById('drawer').getBoundingClientRect(); return { s: s.right, d: d.right, w: document.documentElement.scrollWidth }; });
        if (r.s > r.d + 1 || r.w > 391) throw new Error(`the control reaches ${r.s} in a drawer to ${r.d}; the page is ${r.w} wide`);
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/keys-4-phone.png` }).catch(() => {});
        await closePanels(page);
      });
      await run.do('the turn keys change nothing on the phone: V, C and X with nothing armed mark nothing and the page is no wider', async () => {
        await page.keyboard.press('v'); await page.keyboard.press('c'); await page.keyboard.press('x'); await sleep(200);
        const r = await page.evaluate(() => ({ marked: document.querySelectorAll('.label.keymark').length, w: document.documentElement.scrollWidth, hint: !document.getElementById('hint').hidden }));
        if (r.marked || r.w > 391 || r.hint) throw new Error(`the phone shows ${JSON.stringify(r)}`);
      });
    } finally { await ctx.close(); }
  });
}

export default async function (browser, url) {
  await desktop(browser, url);
  await turnByKeys(browser, url);
  await phone(browser, url);
}
