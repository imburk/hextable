import { sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip, spawnNear, openTab, waitShown, closeMenu } from './lib.mjs';

// ---------- a cloud's drift chosen by its caster (issue #1103, DEBT T143 (7), engine #1101) ----------
// A level 15 wizard casts Incendiary Cloud in a fight (set up through `act`). At the start of her next turn the cloud is due: the Move tab offers "Move Incendiary Cloud"; a tap arms it (the spaces exactly 10 ft from
// the cloud and not nearer her are lit); a tap on a space that is not lit changes nothing; a tap on a lit one sends `moveZone { drift: true }`: the cloud is 10 ft farther, the due flag is gone, the Bonus Action is
// not spent and the row is gone. SMOKE_SHOTS saves screenshots.
// Then the same at a table (#1125, DEBT T143 (8)): a wide DM and a phone player whose caster it is; the player is offered the row from what the server sends it, taps a lit space, and the DM's window sees the cloud move.
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];

export default async function drift(browser, url) {
  for (const [name, opts] of SIZES) {
    await scenario(`a cloud's drift at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/drift-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const view = () => page.evaluate(() => { const h = window.hextable, hl = (h.R.inner ?? h.R).hl; return { hint: document.getElementById('hint-text')?.textContent, kind: h.mode.kind, lit: (hl.range ?? []).length }; });
        const tapHex = async (h) => {
          await page.evaluate(async (t) => {
            const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t);
            R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22;
          }, h);
          await sleep(600);
          const pt = await page.evaluate((t) => window.hextable.R.screenOf(t), h);
          if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`hex ${JSON.stringify(h)} is not on screen where a tap can reach it: ${JSON.stringify(pt)}`);
          await tapAt(page, touch, pt.x, pt.y);
        };
        const idle = () => wait(page, () => !window.hextable.timeline.busy(), null, 20000);
        const turn = () => state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
        const cloud = () => state(page, (S) => { const x = S.effects.find((f) => f.spell === 'incendiary-cloud'); return x ? { id: x.id, origin: { ...x.zone.origin }, due: !!x.zone.due } : null; });
        let wiz, fx, from, bonus0;

        await run.do('a level 15 wizard with Incendiary Cloud, a fight on her turn, the cloud cast four hexes off', async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            h.act({ type: 'setting', key: 'autoEngage', value: false });
            h.act({ type: 'addCharacter', record: D.derive({ name: 'Ilse', class: 'wizard', level: 15, abilities: { str: 8, dex: 14, con: 14, int: 20, wis: 12, cha: 10 }, skills: [], spells: ['incendiary-cloud'] }).record, at: { q: -4, r: 3, z: 0 } });
          });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ilse'));
          wiz = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Ilse').id);
          const target = await spawnNear(page, 'ogre', { near: wiz, radius: 8, min: 4, sightFrom: wiz, name: 'Target' });
          await page.evaluate((t) => { document.getElementById('dm-auto').checked = false; window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[t].pos, radius: 14 }); }, target);
          await wait(page, () => window.hextable.state.encounter, null, 8000);
          await idle();
          for (let i = 0; i < 40 && (await turn()) !== wiz; i++) { await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), await turn()); await idle(); }
          if ((await turn()) !== wiz) throw new Error('it never became Ilse\'s turn');
          // The cloud goes where nobody stands (it would kill the ogre and end the fight): the spot 10 hexes off, on the map, farthest from every other creature.
          const at = await state(page, (S, id) => {
            const me = S.entities[id].pos, others = Object.values(S.entities).filter((x) => x.id !== id && x.pos);
            const has = (q, r) => S.map.levels.some((l) => l.tiles[`${q},${r}`]);
            const d = (a, b) => { const dq = a.q - b.q, dr = a.r - b.r; return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr)); };
            let best = null;
            for (let q = me.q - 10; q <= me.q + 10; q++) for (let r = me.r - 10; r <= me.r + 10; r++) {
              if (d({ q, r }, me) !== 10 || !has(q, r)) continue;
              let near = 99; for (const o of others) near = Math.min(near, d({ q, r }, o.pos));
              const beyond = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]].filter(([a, b]) => has(q + 3 * a, r + 3 * b)).length;
              if (beyond >= 6 && (!best || near > best.near)) best = { q, r, near };
            }
            return best;
          }, wiz);
          if (!at || at.near < 7) throw new Error(`no empty place for the cloud: ${JSON.stringify(at)}`);
          await page.evaluate(([a, h]) => window.hextable.act({ type: 'cast', actor: a, spell: 'incendiary-cloud', hex: h }), [wiz, { q: at.q, r: at.r }]);
          await wait(page, () => window.hextable.state.effects.some((x) => x.spell === 'incendiary-cloud'), null, 10000);
          await idle();
          const c = await cloud();
          if (!c || c.due) throw new Error(`the cloud is laid and not yet due: ${JSON.stringify(c)}`);
        });

        await run.do('on her next turn the cloud is due and the Move tab offers it; the row is not a Bonus Action', async () => {
          for (let i = 0; i < 40; i++) {
            await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), await turn());
            await idle();
            if ((await turn()) === wiz) break;
          }
          if ((await turn()) !== wiz) throw new Error('it never became Ilse\'s turn again');
          const c = await cloud();
          if (!c?.due) throw new Error(`the cloud is not due at the start of her turn: ${JSON.stringify(c)}`);
          fx = c.id; from = c.origin;
          bonus0 = await state(page, (S) => S.encounter.budget.bonus);
          await closePanels(page);
          await chip(page, 'Ilse');
          await panelTab(page, 'move');
          const row = await page.evaluate((f) => { const r = document.querySelector(`#ap-move [data-row="drift:${f}"]`); return r ? { text: r.textContent, off: r.classList.contains('off') } : null; }, fx);
          if (!row || !/Move Incendiary Cloud/.test(row.text) || row.off) throw new Error(`no usable row: ${JSON.stringify(row)} ${await page.evaluate(() => [...document.querySelectorAll("#ap-move [data-row]")].map((r) => r.dataset.row).join())}`);
          await shot('1-row');
        });

        await run.do('a tap arms it: the hint says how far and the legal spaces are lit', async () => {
          await page.click(`#ap-move [data-row="drift:${fx}"]`);
          await wait(page, () => window.hextable.mode.kind === 'drift');
          await closePanels(page);
          await sleep(300);
          const v = await view();
          if (!/Incendiary Cloud.*10 ft/.test(v.hint ?? '') || v.lit < 1) throw new Error(`armed: ${JSON.stringify(v)}`);
          await page.evaluate(async (f) => {       // look at the cloud for the picture
            const S = window.hextable.state, o = S.effects.find((x) => x.id === f).zone.origin, G = (await import('./shared/grid.js')).gridOf(S.map), R = window.hextable.R, w = G.toWorld(o);
            R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 26;
          }, fx);
          await sleep(500);
          await shot('2-armed');
        });

        await run.do('a tap on a space that is not lit changes nothing and keeps the aim', async () => {
          await tapHex({ q: from.q, r: from.r });
          await sleep(500);
          const c = await cloud(), v = await view();
          if (v.kind !== 'drift' || c.origin.q !== from.q || c.origin.r !== from.r || !c.due) throw new Error(`unlit tap: ${JSON.stringify({ v, c })}`);
        });

        await run.do('a tap on a lit space moves the cloud 10 ft away, no Bonus Action spent, the row gone', async () => {
          const to = await page.evaluate(() => {
            const hl = (window.hextable.R.inner ?? window.hextable.R).hl, k = (hl.range ?? []).map((s) => s.split(',').map(Number)), e = Object.values(window.hextable.state.entities).find((x) => x.name === 'Ilse');
            const far = k.sort((a, b) => Math.hypot(b[0] - e.pos.q, b[1] - e.pos.r) - Math.hypot(a[0] - e.pos.q, a[1] - e.pos.r))[0];
            return { q: far[0], r: far[1] };
          });
          await tapHex(to);
          await wait(page, () => !window.hextable.state.effects.find((f) => f.spell === 'incendiary-cloud')?.zone.due, null, 10000);
          await idle();
          const c = await cloud(), left = await state(page, (S) => S.encounter.budget.bonus);
          if (c.origin.q !== to.q || c.origin.r !== to.r) throw new Error(`the cloud is at ${JSON.stringify(c.origin)}, not ${JSON.stringify(to)}`);
          if (left !== bonus0) throw new Error(`the Bonus Action changed: ${bonus0} -> ${left}`);
          const v = await view();
          if (v.kind === 'drift') throw new Error('still aiming after the drift');
          await closePanels(page); await chip(page, 'Ilse'); await panelTab(page, 'move');
          const gone = await page.evaluate((f) => !document.querySelector(`#ap-move [data-row="drift:${f}"]`), fx);
          if (!gone) throw new Error('the row is still there');
          await shot('3-moved');
        });
      } finally { await ctx.close(); }
    });
  }
  await scenario("a player's own cloud's drift: a wide DM, a phone player", async (run) => {
    const dmCtx = await browser.newContext(SIZES[0][1]), plCtx = await browser.newContext(SIZES[1][1]);
    await plCtx.addInitScript(() => { const Real = window.WebSocket; window.WebSocket = class extends Real { constructor(...a) { super(...a); this.addEventListener('message', (e) => { try { const m = JSON.parse(e.data); if (m.t === 'welcome') window.__me = m.userId; } catch { /* not ours */ } }); } }; });
    try {
      const dm = await dmCtx.newPage(), pl = await plCtx.newPage();
      run.watch(dm, ' (DM)'); run.watch(pl, ' (player)');
      const idle = (p) => wait(p, () => window.hextable.waiting === 0 && !window.hextable.timeline.busy(), null, 20000);
      const turn = () => state(dm, (S) => S.encounter?.order[S.encounter.turn]?.id);
      const cloud = (p) => state(p, (S) => { const x = S.effects.find((f) => f.spell === 'incendiary-cloud'); return x ? { id: x.id, source: x.source, origin: { ...x.zone.origin }, due: !!x.zone.due } : null; });
      let wiz, fx, from;

      await run.do('host a table, a player joins', async () => {
        await open(dm, url);
        await dm.fill('#lobby-name', 'Smoke DM'); await dm.click('#lobby-host');
        await wait(dm, () => window.hextable?.state?.entities);
        await wait(dm, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await dm.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(pl, url);
        await pl.fill('#lobby-name', 'Smoke Player'); await pl.fill('#lobby-code', code); await pl.click('#lobby-join');
        await wait(pl, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(dm, 'dm'); await waitShown(dm, '#dm');
        await dm.click('#dm-table button:has-text("Let in")');
        await waitShown(pl, '#lobby', false);
        await wait(pl, () => window.hextable.state?.entities?.fighter);
        await closeMenu(dm);
      });

      await run.do("the player's level 15 wizard, a fight on her turn, the cloud cast", async () => {
        const me = await pl.evaluate(() => window.__me);
        if (!me) throw new Error('the player was not told its id');
        await dm.evaluate(async (user) => {
          const D = await import('./shared/derive.js'), h = window.hextable, f = h.state.entities.fighter.pos;
          document.getElementById('dm-auto').checked = false;
          h.act({ type: 'setting', key: 'autoEngage', value: false });
          h.act({ type: 'addCharacter', record: D.derive({ name: 'Ilse', class: 'wizard', level: 15, abilities: { str: 8, dex: 14, con: 14, int: 20, wis: 12, cha: 10 }, skills: [], spells: ['incendiary-cloud'] }).record, at: { q: f.q - 1, r: f.r + 2, z: f.z ?? 0 } });
        }, me);
        await wait(dm, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ilse'));
        wiz = await state(dm, (S) => Object.values(S.entities).find((e) => e.name === 'Ilse').id);
        await dm.evaluate(([w, u]) => window.hextable.act({ type: 'claim', entity: w, user: u, userName: 'Smoke Player' }), [wiz, me]);
        const target = await spawnNear(dm, 'ogre', { near: wiz, radius: 8, min: 4, sightFrom: wiz, name: 'Target' });
        await dm.evaluate((t) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[t].pos, radius: 14 }), target);
        await wait(dm, () => window.hextable.state.encounter, null, 8000); await idle(dm);
        for (let i = 0; i < 40 && (await turn()) !== wiz; i++) { await dm.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), await turn()); await idle(dm); }
        if ((await turn()) !== wiz) throw new Error("it never became Ilse's turn");
        const at = await state(dm, (S, id) => {      // where nobody stands: 10 hexes off, on the map, farthest from every other creature
          const me = S.entities[id].pos, others = Object.values(S.entities).filter((x) => x.id !== id && x.pos);
          const has = (q, r) => S.map.levels.some((l) => l.tiles[`${q},${r}`]);
          const d = (a, b) => { const dq = a.q - b.q, dr = a.r - b.r; return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr)); };
          let best = null;
          for (let q = me.q - 10; q <= me.q + 10; q++) for (let r = me.r - 10; r <= me.r + 10; r++) {
            if (d({ q, r }, me) !== 10 || !has(q, r)) continue;
            let near = 99; for (const o of others) near = Math.min(near, d({ q, r }, o.pos));
            const beyond = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]].filter(([a, b]) => has(q + 3 * a, r + 3 * b)).length;
            if (beyond >= 6 && (!best || near > best.near)) best = { q, r, near };
          }
          return best;
        }, wiz);
        if (!at || at.near < 7) throw new Error(`no empty place for the cloud: ${JSON.stringify(at)}`);
        await dm.evaluate(([a, h]) => window.hextable.act({ type: 'cast', actor: a, spell: 'incendiary-cloud', hex: h }), [wiz, { q: at.q, r: at.r }]);
        await wait(dm, () => window.hextable.state.effects.some((x) => x.spell === 'incendiary-cloud'), null, 10000); await idle(dm);
      });

      await run.do("on her next turn the player is sent the cloud with its caster, due, and its Move tab offers it", async () => {
        for (let i = 0; i < 40; i++) { await dm.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), await turn()); await idle(dm); if ((await turn()) === wiz) break; }
        if ((await turn()) !== wiz) throw new Error("it never became Ilse's turn again");
        await wait(pl, () => window.hextable.state.effects.some((f) => f.spell === 'incendiary-cloud' && f.zone?.due), null, 10000);
        const c = await cloud(pl);
        if (c.source !== wiz) throw new Error(`the player's cloud has no caster: ${JSON.stringify(c)}`);
        fx = c.id; from = c.origin;
        await closePanels(pl); await chip(pl, 'Ilse'); await panelTab(pl, 'move');
        const row = await pl.evaluate((f) => { const r = document.querySelector(`#ap-move [data-row="drift:${f}"]`); return r ? { text: r.textContent, off: r.classList.contains('off') } : null; }, fx);
        if (!row || !/Move Incendiary Cloud/.test(row.text) || row.off) throw new Error(`no usable row for the player: ${JSON.stringify(row)}`);
      });

      await run.do("the player arms it and taps a lit space: the cloud moves 10 ft, on both windows", async () => {
        await pl.click(`#ap-move [data-row="drift:${fx}"]`);
        await wait(pl, () => window.hextable.mode.kind === 'drift');
        await closePanels(pl); await sleep(300);
        const to = await pl.evaluate(() => {
          const hl = (window.hextable.R.inner ?? window.hextable.R).hl, k = (hl.range ?? []).map((s) => s.split(',').map(Number)), e = Object.values(window.hextable.state.entities).find((x) => x.name === 'Ilse');
          if (!k.length) return null;
          const far = k.sort((a, b) => Math.hypot(b[0] - e.pos.q, b[1] - e.pos.r) - Math.hypot(a[0] - e.pos.q, a[1] - e.pos.r))[0];
          return { q: far[0], r: far[1] };
        });
        if (!to) throw new Error('no space is lit for the player');
        await pl.evaluate(async (t) => {
          const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t);
          R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22;
        }, to);
        await sleep(600);
        const pt = await pl.evaluate((t) => window.hextable.R.screenOf(t), to);
        if (!pt || !(await onCanvas(pl, pt.x, pt.y))) throw new Error(`hex ${JSON.stringify(to)} is not on screen: ${JSON.stringify(pt)}`);
        await tapAt(pl, true, pt.x, pt.y);
        await wait(dm, () => !window.hextable.state.effects.find((f) => f.spell === 'incendiary-cloud')?.zone.due, null, 10000);
        await idle(dm); await idle(pl);
        for (const [who, p] of [['DM', dm], ['player', pl]]) {
          const c = await cloud(p);
          if (c.origin.q !== to.q || c.origin.r !== to.r) throw new Error(`the ${who}'s cloud is at ${JSON.stringify(c.origin)}, not ${JSON.stringify(to)}`);
        }
        if ((await cloud(dm)).origin.q === from.q && (await cloud(dm)).origin.r === from.r) throw new Error('the cloud did not move');
      });
    } finally { await dmCtx.close(); await plCtx.close(); }
  });
}
