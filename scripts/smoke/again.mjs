import { sleep, scenario, shown, wait, state, open, playSolo, tapAt, onCanvas, closePanels, closeMenu, openTab, waitShown, panelTab, chip, spawnNear, waitDie, tapGuarded } from './lib.mjs';

// ---------- a spell's later action (issue #1011, engine #1009) ----------
// A level 5 druid casts Call Lightning (set up through `act`). On her next turn the Action tab has "Call Lightning again": a tap arms the cast's own aim, a tap on the map marks the point
// (the area is lit, a Cast waits), the die (touch) or a second tap on the point (mouse) sends one `again` action. A damage line appears, the Action is spent (the turn bar says so and the row is greyed),
// the effect is the one that was running (no second cast, no new Concentration) and no page error. SMOKE_SHOTS saves screenshots.
// #1019 (DEBT W88 (1)), a second scenario at each size: Heat Metal's row in the Bonus tab sends on one tap (`aim: 'same'`: nothing is armed), and Moonbeam's row moves the area: the
// outline is of where the area's point may go (60 ft from where it is, not the caster's range), the tapped point lights the area there, one confirm sends `{ type: 'again', effect, hex }`,
// the zone is at the new point and has gone off on the creature it moved onto.
// #1034 (DEBT W91 (1)), a third scenario at each size: a later action with an aim of its own (`again: { time, target, range, effects }`, #1021). A homebrew mantle on its caster (Granite Mantle: "Self", the cast has nothing
// to aim) throws a 15-foot cone as its later action. The pack is added in the pack manager; on her next turn the Action tab offers "Granite Mantle again"; a tap arms the cone (the hint is the cone's, "tap a hex to aim",
// not the cast's one tap), a tap on an ogre two or three hexes off lights the cone over it, the die (touch) or a second tap sends `{ type: 'again', effect, hex }`; a damage line follows and no second casting.
// The creature form (a pick within the later action's range) is covered in packages/client/test/againaim-own.test.js: this pass has the one scenario.
const GRANITE = JSON.stringify({ format: 'hextable-pack', v: 1, pack: { id: 'granite', name: 'Granite', version: 1, license: 'CC0, by the author', attribution: 'Written for the smoke test.' }, spells: [{
  id: 'hb-granite-mantle', name: 'Granite Mantle', source: 'homebrew:granite', level: 2, school: 'abjuration', classes: ['wizard'], time: 'action', range: 'self', components: ['v', 's'], duration: '1 minute', concentration: true, ritual: false,
  target: { self: true }, effects: [{ modifier: { on: 'ac', op: 'add', value: 1 } }], tier: 'auto', checked: false, text: 'Stone grows over the caster; on later turns an action throws a cone of grit.',
  again: { time: 'action', range: 'self', target: { area: { shape: 'cone', size: 15 } }, effects: [{ save: 'dex', half: true, onFail: [{ damage: '2d6', type: 'bludgeoning' }] }] } }] });
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];

// What both scenarios use: what the page shows of the aim, a tap on a cell (the camera is brought over it first), waiting for the beats, whose turn it is.
function tools(page, touch) {
  const view = () => page.evaluate(() => { const h = window.hextable, hl = (h.R.inner ?? h.R).hl; return { hint: document.getElementById('hint-text')?.textContent, die: document.getElementById('btn-menu').classList.contains('waiting'), kind: h.mode.kind, again: h.mode.again ?? null, pinned: !!h.mode.pinned, area: (hl.area ?? []).length }; });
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
  return { view, tapHex, idle, turn };
}

export default async function again(browser, url) {
  for (const [name, opts] of SIZES) {
    await scenario(`a spell's later action at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/again-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const { view, tapHex, idle, turn } = tools(page, touch);
        let fenn, target, spot, fxId, budget0;

        await run.do('a level 5 druid with Call Lightning, an ogre in sight, a fight on her turn', async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            const rec = D.derive({ name: 'Fenn', class: 'druid', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 18, cha: 10 }, skills: [], spells: ['call-lightning'] }).record;
            h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
          });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Fenn'));
          fenn = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Fenn').id);
          target = await spawnNear(page, 'ogre', { near: fenn, radius: 8, min: 4, sightFrom: fenn, name: 'Target' });
          spot = await state(page, (S, id) => S.entities[id].pos, target);
          await page.evaluate((t) => { document.getElementById('dm-auto').checked = false; window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[t].pos, radius: 14 }); }, target);
          await wait(page, () => window.hextable.state.encounter, null, 8000);
          await idle();
          for (let i = 0; i < 40 && (await turn()) !== fenn; i++) {
            const cur = await turn();
            await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
            await idle();
          }
          if ((await turn()) !== fenn) throw new Error('it never became Fenn\'s turn');
        });

        await run.do('Fenn casts Call Lightning (set up through act); the spell runs and the Action is spent', async () => {
          await page.evaluate(([f, at]) => window.hextable.act({ type: 'cast', actor: f, spell: 'call-lightning', hex: { q: at.q, r: at.r } }), [fenn, spot]);
          await wait(page, () => window.hextable.state.effects.some((x) => x.spell === 'call-lightning'), null, 10000);
          await idle();
          fxId = await state(page, (S) => S.effects.find((x) => x.spell === 'call-lightning').id);
          const left = await state(page, (S) => S.encounter.budget.action);
          if (left !== 0) throw new Error(`the cast should have spent the Action: ${left}`);
        });

        await run.do('on her next turn the Action tab offers "Call Lightning again"', async () => {
          for (let i = 0; i < 40; i++) {
            const cur = await turn();
            if (cur === fenn && (await state(page, (S) => S.encounter.budget.action)) > 0) break;
            await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
            await idle();
          }
          if ((await turn()) !== fenn) throw new Error('it never became Fenn\'s turn again');
          budget0 = await state(page, (S) => S.encounter.budget.action);
          if (!budget0) throw new Error('the Action was not renewed');
          await closePanels(page);
          await chip(page, 'Fenn');
          await panelTab(page, 'cost:action');
          const row = await page.evaluate((f) => { const r = document.querySelector(`#ap-cost [data-row="again:${f}"]`); return r ? { text: r.textContent, off: r.classList.contains('off') } : null; }, fxId);
          if (!row || !/Call Lightning again/.test(row.text) || row.off) throw new Error(`no usable row: ${JSON.stringify(row)}`);
          await shot('1-row');
        });

        await run.do('a tap arms it: the cast\'s own aim, the hint asks for a point', async () => {
          await page.click(`#ap-cost [data-row="again:${fxId}"]`);
          await wait(page, (f) => window.hextable.mode.kind === 'spell' && window.hextable.mode.again === f, fxId);
          await sleep(300);
          const v = await view();
          if (v.die || !/Call Lightning/.test(v.hint ?? '')) throw new Error(`armed: ${JSON.stringify(v)}`);
          await shot('2-armed');
        });

        let before;
        await run.do('a tap on the map marks the point: the area is lit and the die waits', async () => {
          await closePanels(page);
          await tapHex(spot);
          await wait(page, () => window.hextable.mode.pinned);
          await sleep(300);
          const v = await view();
          if (!v.die || !v.area || v.again !== fxId) throw new Error(`marked: ${JSON.stringify(v)}`);
          before = await state(page, (S) => ({ n: S.timeline.length, cast: S.timeline.filter((e) => e.type === 'cast').length, effects: S.effects.length }));
          await shot('3-marked');
        });

        await run.do(touch ? 'the die sends it' : 'a second tap on the point sends it', async () => {
          await idle(); await sleep(500);
          if (touch) { await waitDie(page); await page.locator('#btn-menu').tap(); } else await tapHex(spot);
          await wait(page, (n) => window.hextable.state.timeline.slice(n).some((e) => e.type === 'act' && e.action === 'again:call-lightning'), before.n, 15000);
          await idle();
        });

        await run.do('a damage line appears, in words; no second casting; the same effect runs', async () => {
          const got = await page.evaluate((n) => {
            const h = window.hextable, S = h.state, ev = S.timeline.slice(n);
            const line = ev.find((e) => e.type === 'act' && e.action === 'again:call-lightning');
            return { act: line ? h.describe(line) : null, dmg: ev.filter((e) => e.type === 'damage').map((e) => h.describe(e)), casts: S.timeline.filter((e) => e.type === 'cast').length, effects: S.effects.length };
          }, before.n);
          if (!/uses Call Lightning again\./.test(got.act ?? '')) throw new Error(`the log line: ${JSON.stringify(got)}`);
          if (!got.dmg.length || !/takes \d+ lightning damage/.test(got.dmg[0] ?? '')) throw new Error(`no damage line: ${JSON.stringify(got)}`);
          if (got.casts !== before.cast || got.effects !== before.effects) throw new Error(`a second casting: ${JSON.stringify([got, before])}`);
        });

        await run.do('the Action is spent: the turn bar says so, the row is greyed with the engine\'s words, the aim is put down', async () => {
          await wait(page, () => window.hextable.mode.kind !== 'spell', null, 8000);
          await closePanels(page);
          await chip(page, 'Fenn');
          await panelTab(page, 'cost:action');
          const s = await page.evaluate((f) => ({ pip: document.querySelector('#ap-rail [data-filter="action"]')?.textContent ?? '', row: document.querySelector(`#ap-cost [data-row="again:${f}"]`)?.textContent ?? '', left: window.hextable.state.encounter.budget.action }), fxId);
          if (!/spent/.test(s.pip) || s.left !== 0 || (s.row && !/already used/.test(s.row))) throw new Error(`spent: ${JSON.stringify(s)}`);
          await shot('4-spent');
        });
      } finally { await ctx.close(); }
    });

    await scenario(`Heat Metal's one tap and Moonbeam's move at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/again-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const { view, tapHex, idle, turn } = tools(page, touch);
        const fennsTurn = async (cost) => {
          for (let i = 0; i < 40; i++) {
            const cur = await turn();
            if (cur === fenn && (await state(page, (S, c) => S.encounter.budget[c], cost)) > 0) break;
            await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
            await idle();
          }
          if ((await turn()) !== fenn) throw new Error('it never became Fenn\'s turn again');
        };
        const rowAt = (f) => page.evaluate((id) => { const r = document.querySelector(`#ap-cost [data-row="again:${id}"]`); return r ? { text: r.textContent, off: r.classList.contains('off') } : null; }, f);
        let fenn, target, spot, heat, beam, from;

        await run.do('a level 5 druid with Heat Metal and Moonbeam, an ogre in sight, a fight on her turn', async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            const rec = D.derive({ name: 'Fenn', class: 'druid', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 18, cha: 10 }, skills: [], spells: ['heat-metal', 'moonbeam'] }).record;
            h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
          });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Fenn'));
          fenn = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Fenn').id);
          target = await spawnNear(page, 'ogre', { near: fenn, radius: 8, min: 5, sightFrom: fenn, name: 'Target' });
          spot = await state(page, (S, id) => S.entities[id].pos, target);
          await page.evaluate((t) => { document.getElementById('dm-auto').checked = false; window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[t].pos, radius: 14 }); }, target);
          await wait(page, () => window.hextable.state.encounter, null, 8000);
          await idle();
          await fennsTurn('action');
        });

        await run.do('Fenn casts Heat Metal on the ogre (set up through act)', async () => {
          await page.evaluate(([f, t]) => window.hextable.act({ type: 'cast', actor: f, spell: 'heat-metal', target: t }), [fenn, target]);
          await wait(page, () => window.hextable.state.effects.some((x) => x.spell === 'heat-metal'), null, 10000);
          await idle();
          heat = await state(page, (S) => S.effects.find((x) => x.spell === 'heat-metal').id);
        });

        let before;
        await run.do('on her next turn the Bonus tab offers "Heat Metal again": no aim, one tap', async () => {
          await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), fenn);
          await idle();
          await fennsTurn('bonus');
          await closePanels(page);
          await chip(page, 'Fenn');
          await panelTab(page, 'cost:bonus');
          const row = await rowAt(heat);
          if (!row || !/Heat Metal again/.test(row.text) || !/one tap/.test(row.text) || row.off) throw new Error(`no usable row: ${JSON.stringify(row)}`);
          await shot('5-heat-row');
          before = await state(page, (S) => ({ n: S.timeline.length, cast: S.timeline.filter((e) => e.type === 'cast').length, hp: null }));
        });

        await run.do('one tap on the row sends it: nothing is armed, a fire damage line, the Bonus Action spent', async () => {
          await idle();
          await page.click(`#ap-cost [data-row="again:${heat}"]`);
          await wait(page, (n) => window.hextable.state.timeline.slice(n).some((e) => e.type === 'act' && e.action === 'again:heat-metal'), before.n, 15000);
          await idle();
          const got = await page.evaluate(([n, t]) => {
            const h = window.hextable, S = h.state, ev = S.timeline.slice(n);
            return { kind: h.mode.kind, again: h.mode.again ?? null, act: ev.filter((e) => e.type === 'act' && e.action === 'again:heat-metal').map((e) => h.describe(e)),
              dmg: ev.filter((e) => e.type === 'damage' && e.target === t).map((e) => h.describe(e)), casts: S.timeline.filter((e) => e.type === 'cast').length, bonus: S.encounter.budget.bonus, action: S.encounter.budget.action };
          }, [before.n, target]);
          if (got.kind === 'spell' || got.again) throw new Error(`an aim was armed: ${JSON.stringify(got)}`);
          if (got.act.length !== 1 || !/uses Heat Metal again\./.test(got.act[0])) throw new Error(`the log line: ${JSON.stringify(got)}`);
          if (!got.dmg.length || !/takes \d+ fire damage/.test(got.dmg[0])) throw new Error(`no damage line: ${JSON.stringify(got)}`);
          if (got.casts !== before.cast || got.bonus !== 0 || !got.action) throw new Error(`what was spent: ${JSON.stringify(got)}`);
          await shot('6-heat-sent');
          await closePanels(page);
          await chip(page, 'Fenn');
          await panelTab(page, 'cost:bonus');
          const s = await page.evaluate((f) => ({ pip: document.querySelector('#ap-rail [data-filter="bonus"]')?.textContent ?? '', row: document.querySelector(`#ap-cost [data-row="again:${f}"]`)?.textContent ?? '' }), heat);
          if (!/spent/.test(s.pip) || (s.row && !/already used/.test(s.row))) throw new Error(`spent: ${JSON.stringify(s)}`);
        });

        await run.do('Fenn casts Moonbeam a little way from the ogre (set up through act)', async () => {
          // A point the engine takes (asked of a copy of the game), 3 or 4 cells from the ogre, so the move onto it is a real one and nobody is in the beam at the cast. The ogre is
          // Large: its space reaches a cell past its own, so a beam 2 cells off could already hold it, and a beam moved onto a creature already in it sets nothing off (casting.js `entered`).
          from = await page.evaluate(async ([f, t]) => {
            const h = window.hextable, S = h.state, { apply } = await import('./shared/engine.js'), G = (await import('./shared/grid.js')).gridOf(S.map);
            const at = S.entities[t].pos, me = S.entities[f].pos, busy = Object.values(S.entities).filter((e) => !e.dead).map((e) => e.pos);
            const cells = G.range(at, 4).filter((c) => G.dist(c, at) >= 3 && busy.every((b) => G.dist(b, c) > 2)).sort((a, b) => G.dist(a, me) - G.dist(b, me));
            for (const c of cells) if (apply(structuredClone(S), { type: 'cast', actor: f, spell: 'moonbeam', hex: { q: c.q, r: c.r } }, { role: 'dm', userId: 'smoke' }).ok) return { q: c.q, r: c.r };
            return null;
          }, [fenn, target]);
          if (!from) throw new Error('no point near the ogre takes Moonbeam');
          await page.evaluate(([f, c]) => window.hextable.act({ type: 'cast', actor: f, spell: 'moonbeam', hex: c }), [fenn, from]);
          await wait(page, () => window.hextable.state.effects.some((x) => x.spell === 'moonbeam'), null, 10000);
          await idle();
          beam = await state(page, (S) => S.effects.find((x) => x.spell === 'moonbeam').id);
          const z = await state(page, (S, b) => S.effects.find((x) => x.id === b).zone.origin, beam);
          if (z.q !== from.q || z.r !== from.r) throw new Error(`the beam is at ${JSON.stringify(z)}, not ${JSON.stringify(from)}`);
        });

        await run.do('on her next turn the Action tab offers "Moonbeam again"; a tap arms the move: the outline is round the area, not the caster', async () => {
          await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), fenn);
          await idle();
          await fennsTurn('action');
          await closePanels(page);
          await chip(page, 'Fenn');
          await panelTab(page, 'cost:action');
          const row = await rowAt(beam);
          if (!row || !/Moonbeam again/.test(row.text) || !/moves to/.test(row.text) || row.off) throw new Error(`no usable row: ${JSON.stringify(row)}`);
          await shot('7-beam-row');
          await idle();
          await page.click(`#ap-cost [data-row="again:${beam}"]`);
          await wait(page, (f) => window.hextable.mode.kind === 'spell' && window.hextable.mode.again === f, beam);
          await sleep(300);
          const v = await view();
          if (v.die || !/Moonbeam: tap where the area moves to \(up to 60 ft from where it is\)/.test(v.hint ?? '')) throw new Error(`armed: ${JSON.stringify(v)}`);
          // Every cell of the outline is within 60 ft of the beam's point, and it is not the caster's reach (120 ft): none is farther than 12 cells from the beam.
          const edge = await page.evaluate(async (c) => {
            const h = window.hextable, G = (await import('./shared/grid.js')).gridOf(h.state.map), hl = (h.R.inner ?? h.R).hl;
            const d = (hl.range ?? []).map((k) => { const [q, r] = k.split(',').map(Number); return G.dist(c, { q, r }); });
            return { n: d.length, most: Math.max(0, ...d) };
          }, from);
          if (!edge.n || edge.most > 12) throw new Error(`the outline: ${JSON.stringify(edge)}`);
          await shot('8-beam-armed');
        });

        await run.do('a tap on the ogre\'s cell marks the point: the area is lit there, the hint names the ogre, the die waits', async () => {
          await closePanels(page);
          await tapHex(spot);
          await wait(page, () => window.hextable.mode.pinned);
          await sleep(300);
          const v = await view();
          if (!v.die || !v.area || v.again !== beam || !/Moonbeam moves here, onto Target/.test(v.hint ?? '')) throw new Error(`marked: ${JSON.stringify(v)}`);
          before = await state(page, (S) => ({ n: S.timeline.length, cast: S.timeline.filter((e) => e.type === 'cast').length, effects: S.effects.length }));
          await shot('9-beam-marked');
        });

        await run.do(touch ? 'the die sends the move' : 'a second tap on the point sends the move', async () => {
          await idle(); await sleep(500);
          if (touch) { await waitDie(page); await page.locator('#btn-menu').tap(); } else await tapHex(spot);
          await wait(page, (n) => window.hextable.state.timeline.slice(n).some((e) => e.type === 'zoneMoved'), before.n, 15000);
          await idle();
        });

        await run.do('the beam is at the new point and went off on the ogre; no second casting; the Action is spent and the aim is put down', async () => {
          await wait(page, () => window.hextable.mode.kind !== 'spell', null, 8000);
          const got = await page.evaluate(([n, b, t]) => {
            const h = window.hextable, S = h.state, ev = S.timeline.slice(n), fx = S.effects.find((x) => x.id === b);
            return { act: ev.filter((e) => e.type === 'act' && e.action === 'again:moonbeam').map((e) => h.describe(e)), at: fx?.zone.origin ?? null, saves: ev.filter((e) => e.type === 'save' && (e.id ?? e.target ?? e.actor) === t).length,
              dmg: ev.filter((e) => e.type === 'damage' && e.target === t).map((e) => h.describe(e)), casts: S.timeline.filter((e) => e.type === 'cast').length, effects: S.effects.length, action: S.encounter.budget.action };
          }, [before.n, beam, target]);
          if (got.act.length !== 1 || !/uses Moonbeam again\./.test(got.act[0])) throw new Error(`the log line: ${JSON.stringify(got)}`);
          if (!got.at || got.at.q !== spot.q || got.at.r !== spot.r) throw new Error(`the beam did not move to the point: ${JSON.stringify(got)}`);
          if (!got.dmg.length || !/takes \d+ radiant damage/.test(got.dmg[0])) throw new Error(`the beam did not go off on the ogre: ${JSON.stringify(got)}`);
          if (got.casts !== before.cast || got.effects !== before.effects || got.action !== 0) throw new Error(`a second casting, or the Action not spent: ${JSON.stringify([got, before])}`);
          await closePanels(page);
          await shot('10-beam-moved');
        });
      } finally { await ctx.close(); }
    });

    await scenario(`a later action with an aim of its own at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/again-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const { view, tapHex, idle, turn } = tools(page, touch);
        let wren, target, spot, fx, before;

        await run.do('the pack is added; a level 5 wizard with Granite Mantle, an ogre two or three hexes off, a fight on her turn', async () => {
          await open(page, url); await playSolo(page);
          await openTab(page, 'dm'); await waitShown(page, '#pm-open'); await page.click('#pm-open'); await waitShown(page, '#pm');
          await page.setInputFiles('#pm-file', { name: 'granite.json', mimeType: 'application/json', buffer: Buffer.from(GRANITE) }); await waitShown(page, '#pm-review');
          await page.click('#pm-go'); await waitShown(page, '.pm-pack[data-pack="granite"]');
          await page.click('#pm .pm-close'); await waitShown(page, '#pm', false); await closeMenu(page);
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            const rec = D.derive({ name: 'Wren', class: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 18, wis: 10, cha: 10 }, skills: [], spells: ['hb-granite-mantle'] }).record;
            h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
          });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Wren'));
          wren = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Wren').id);
          target = await spawnNear(page, 'ogre', { near: wren, radius: 3, min: 2, sightFrom: wren, name: 'Target' });
          spot = await state(page, (S, id) => S.entities[id].pos, target);
          await page.evaluate((t) => { document.getElementById('dm-auto').checked = false; window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[t].pos, radius: 14 }); }, target);
          await wait(page, () => window.hextable.state.encounter, null, 8000);
          await idle();
          for (let i = 0; i < 40 && (await turn()) !== wren; i++) { await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), await turn()); await idle(); }
          if ((await turn()) !== wren) throw new Error('it never became Wren\'s turn');
        });

        await run.do('Wren casts Granite Mantle (set up through act); it runs and the Action is spent', async () => {
          await page.evaluate((f) => window.hextable.act({ type: 'cast', actor: f, spell: 'hb-granite-mantle' }), wren);
          await wait(page, () => window.hextable.state.effects.some((x) => x.spell === 'hb-granite-mantle'), null, 10000);
          await idle();
          fx = await state(page, (S) => S.effects.find((x) => x.spell === 'hb-granite-mantle').id);
        });

        await run.do('on her next turn the Action tab offers "Granite Mantle again": the tap arms the cone, not a one-tap send', async () => {
          for (let i = 0; i < 40; i++) {
            const cur = await turn();
            if (cur === wren && (await state(page, (S) => S.encounter.budget.action)) > 0) break;
            await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
            await idle();
          }
          if ((await turn()) !== wren) throw new Error('it never became Wren\'s turn again');
          await closePanels(page);
          await chip(page, 'Wren');
          await panelTab(page, 'cost:action');
          const row = await page.evaluate((f) => { const r = document.querySelector(`#ap-cost [data-row="again:${f}"]`); return r ? { text: r.textContent, off: r.classList.contains('off') } : null; }, fx);
          if (!row || !/Granite Mantle again/.test(row.text) || !/tap the map/.test(row.text) || row.off) throw new Error(`no usable row: ${JSON.stringify(row)}`);
          await shot('11-own-row');
          await idle();
          await page.click(`#ap-cost [data-row="again:${fx}"]`);
          await wait(page, (f) => window.hextable.mode.kind === 'spell' && window.hextable.mode.again === f, fx);
          await sleep(300);
          const v = await view();
          if (v.die || !/Granite Mantle: tap a hex to aim the 15 ft cone/.test(v.hint ?? '')) throw new Error(`armed: ${JSON.stringify(v)}`);
          if (await state(page, (S) => S.timeline.filter((e) => e.type === 'act' && e.action === 'again:hb-granite-mantle').length)) throw new Error('it was sent on the tap');
          await shot('12-own-armed');
        });

        // The cone may catch one of the party too (random maps: Brenna stood beside the ogre in #1053's CI), so the hint is read for the ogre among those caught.
        await run.do('a tap on the ogre lights the cone over it, the hint names it and the die waits', async () => {
          await closePanels(page);
          await tapHex(spot);
          await wait(page, () => window.hextable.mode.pinned);
          await sleep(300);
          const v = await view();
          if (!v.die || !v.area || v.again !== fx || !/Granite Mantle catches (.+, )?Target\b/.test(v.hint ?? '')) throw new Error(`marked: ${JSON.stringify(v)}`);
          before = await state(page, (S) => ({ n: S.timeline.length, cast: S.timeline.filter((e) => e.type === 'cast').length, effects: S.effects.length }));
          await shot('13-own-marked');
        });

        await run.do(touch ? 'the die sends it' : 'a second tap on the point sends it', async () => {
          await idle(); await sleep(500);
          if (touch) { await waitDie(page); await page.locator('#btn-menu').tap(); } else await tapHex(spot);
          await wait(page, (n) => window.hextable.state.timeline.slice(n).some((e) => e.type === 'act' && e.action === 'again:hb-granite-mantle'), before.n, 15000);
          await idle();
        });

        await run.do('a damage line in words on the ogre; no second casting; the Action is spent and the aim is put down', async () => {
          await wait(page, () => window.hextable.mode.kind !== 'spell', null, 8000);
          const got = await page.evaluate(([n, t]) => {
            const h = window.hextable, S = h.state, ev = S.timeline.slice(n);
            return { act: ev.filter((e) => e.type === 'act' && e.action === 'again:hb-granite-mantle').map((e) => h.describe(e)), dmg: ev.filter((e) => e.type === 'damage' && e.target === t).map((e) => h.describe(e)),
              casts: S.timeline.filter((e) => e.type === 'cast').length, effects: S.effects.length, action: S.encounter.budget.action };
          }, [before.n, target]);
          if (got.act.length !== 1 || !/uses Granite Mantle again\./.test(got.act[0])) throw new Error(`the log line: ${JSON.stringify(got)}`);
          if (!got.dmg.length || !/takes \d+ bludgeoning damage/.test(got.dmg[0])) throw new Error(`no damage line: ${JSON.stringify(got)}`);
          if (got.casts !== before.cast || got.effects !== before.effects || got.action !== 0) throw new Error(`a second casting, or the Action not spent: ${JSON.stringify([got, before])}`);
          await shot('14-own-sent');
        });
      } finally { await ctx.close(); }
    });
  }

  // #1052 (DEBT W87 (2)): a later action that takes its own choice. A level 11 wizard casts Eyebite at one goblin with Sickened (the cast's picker), and on her next turn "Eyebite again" aims at another
  // goblin: a tap on the goblin without a choice is refused in words and sends nothing; with Asleep picked it sends `{ type: 'again', effect, target, choice: 'unconscious' }`.
  for (const [name, opts] of SIZES) {
    await scenario(`Eyebite's choice again at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/again-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const { view, tapHex, idle, turn } = tools(page, touch);
        const note = () => page.evaluate(() => document.getElementById('aim-note')?.textContent ?? '');
        const pick = async (v) => { await page.click(`#ap-choices [data-ch="pick"][data-v="${v}"]`); await sleep(200); };
        // a creature pick is confirmed by the die (a second tap on the creature picks it again, not sends)
        const confirm = async () => { await idle(); await sleep(500); await waitDie(page); if (touch) await page.locator('#btn-menu').tap(); else await page.locator('#btn-menu').click(); };
        let wren, g1, g2, p1, p2, fx, before;

        await run.do('a level 11 wizard with Eyebite, two goblins in sight, a fight on her turn', async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            const rec = D.derive({ name: 'Wren', class: 'wizard', level: 11, abilities: { str: 8, dex: 14, con: 14, int: 20, wis: 10, cha: 10 }, skills: [], spells: ['eyebite'] }).record;
            h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
          });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Wren'));
          wren = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Wren').id);
          g1 = await spawnNear(page, 'goblin-warrior', { near: wren, radius: 7, min: 3, sightFrom: wren, name: 'First' });
          g2 = await spawnNear(page, 'goblin-warrior', { near: wren, radius: 7, min: 3, sightFrom: wren, name: 'Second' });
          [p1, p2] = await state(page, (S, ids) => ids.map((i) => S.entities[i].pos), [g1, g2]);
          await page.evaluate((t) => { document.getElementById('dm-auto').checked = false; window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[t].pos, radius: 14 }); }, g1);
          await wait(page, () => window.hextable.state.encounter, null, 8000);
          await idle();
          for (let i = 0; i < 40; i++) {
            const cur = await turn();
            if (cur === wren && (await state(page, (S) => S.encounter.budget.action)) > 0) break;
            await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
            await idle();
          }
          if ((await turn()) !== wren) throw new Error('it never became Wren\'s turn');
        });

        await run.do('the cast: Eyebite is armed, its picker lists the three options, a tap on the first goblin and Sickened then the die casts it', async () => {
          await closePanels(page);
          await chip(page, 'Wren');
          await panelTab(page, 'spells');
          await page.click('#ap-spells [data-row="spell:eyebite"]');
          await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'eyebite');
          await waitShown(page, '#ap-choices');
          const n = await page.evaluate(() => document.querySelectorAll('#ap-choices [data-ch="pick"]').length);
          if (n !== 3) throw new Error(`the cast's picker has ${n} options`);
          await shot('15-eyebite-picker');
          await pick('poisoned');
          await closePanels(page);
          await tapHex(p1);
          await wait(page, () => window.hextable.mode.picked?.length === 1 || window.hextable.mode.pinned);
          before = await state(page, (S) => S.timeline.length);
          await confirm();
          await wait(page, (n0) => window.hextable.state.effects.some((x) => x.spell === 'eyebite'), before, 15000);
          await idle();
          fx = await state(page, (S) => S.effects.find((x) => x.spell === 'eyebite').id);
        });

        await run.do('on her next turn the Action tab offers "Eyebite again"; a tap arms it and the picker asks, with nothing chosen', async () => {
          for (let i = 0; i < 40; i++) {
            const cur = await turn();
            if (cur === wren && (await state(page, (S) => S.encounter.budget.action)) > 0 && cur !== undefined && (await state(page, (S) => S.timeline.length)) > before) break;
            await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
            await idle();
          }
          if ((await turn()) !== wren) throw new Error('it never became Wren\'s turn again');
          await closePanels(page);
          await chip(page, 'Wren');
          await panelTab(page, 'cost:action');
          const row = await page.evaluate((f) => { const r = document.querySelector(`#ap-cost [data-row="again:${f}"]`); return r ? { text: r.textContent, off: r.classList.contains('off') } : null; }, fx);
          if (!row || !/Eyebite again/.test(row.text) || row.off) throw new Error(`no usable row: ${JSON.stringify(row)}`);
          await idle();
          await page.click(`#ap-cost [data-row="again:${fx}"]`);
          await wait(page, (f) => window.hextable.mode.kind === 'spell' && window.hextable.mode.again === f, fx);
          await waitShown(page, '#ap-choices');
          const got = await page.evaluate(() => ({ on: document.querySelectorAll('#ap-choices [data-ch="pick"].on, #ap-choices [data-ch="pick"][aria-pressed="true"], #ap-choices [data-ch="pick"][aria-checked="true"]').length, choice: window.hextable.mode.choice, n: document.querySelectorAll('#ap-choices [data-ch="pick"]').length }));
          if (got.n !== 3 || got.choice) throw new Error(`the picker: ${JSON.stringify(got)}`);
          await shot('16-again-picker');
        });

        await run.do('a tap on the second goblin and the die without a choice: refused in words, nothing sent', async () => {
          await closePanels(page);
          await tapHex(p2);
          await wait(page, () => window.hextable.mode.picked?.length === 1 || window.hextable.mode.pinned);
          const sent = await state(page, (S) => S.timeline.filter((e) => e.type === 'act' && e.action === 'again:eyebite').length);
          await confirm();
          await sleep(600);
          const t = await note(), n = await state(page, (S) => S.timeline.filter((e) => e.type === 'act' && e.action === 'again:eyebite').length);
          if (n !== sent) throw new Error('it was sent without a choice');
          if (!/Choose an option for Eyebite/.test(t)) throw new Error(`the note says: ${JSON.stringify(t)}`);
          if ((await view()).again !== fx) throw new Error('the aim was put down');
          await shot('17-again-refused');
        });

        await run.do('Asleep picked, the die sends it: one `again` event, no second casting, the second goblin is under it', async () => {
          await page.evaluate(() => window.hextable.drawer.open('sheet'));      // the choices are on the character's sheet
          await waitShown(page, '#ap-choices');
          await pick('unconscious');
          await closePanels(page);
          await sleep(300);
          before = await state(page, (S) => ({ n: S.timeline.length, cast: S.timeline.filter((e) => e.type === 'cast').length }));
          await confirm();
          await wait(page, (n) => window.hextable.state.timeline.slice(n).some((e) => e.type === 'act' && e.action === 'again:eyebite'), before.n, 15000);
          await idle();
          const got = await page.evaluate(([n, a, b]) => {
            const S = window.hextable.state, ev = S.timeline.slice(n), cond = (id) => Object.keys(S.entities[id].cond ?? {});
            return { again: ev.filter((e) => e.type === 'act' && e.action === 'again:eyebite').length, casts: S.timeline.filter((e) => e.type === 'cast').length, saves: ev.filter((e) => e.type === 'save').length, failed: ev.some((e) => e.type === 'save' && e.id === b && !e.success), first: cond(a), second: cond(b) };
          }, [before.n, g1, g2]);
          if (got.again !== 1 || got.casts !== before.cast || !got.saves) throw new Error(`what happened: ${JSON.stringify(got)}`);
          if (got.failed && !got.second.includes('unconscious')) throw new Error(`the save failed but the goblin is not Unconscious (the choice sent): ${JSON.stringify(got)}`);       // a saved goblin shows nothing: the sent choice is then unit-tested only
          await wait(page, () => window.hextable.mode.kind !== 'spell', null, 8000);
          await shot('18-again-sent');
        });
      } finally { await ctx.close(); }
    });
  }

  // #1121 (DEBT T149 (4)): a spell with a second later action (`again.other`, engine #1119): Dispel Evil and Good. A level 10 cleric casts it (set up through `act`); on her next turn the Action tab has two rows,
  // "Dispel Evil and Good: send home" (Dismissal) and "...: free from enchantment" (Break Enchantment). The second arms with `mode.other`, aims at a touched creature (a charmed ally, charmed by an imp),
  // and its tap sends `other: true`: no save is rolled and the ally is free. The spell ended with the action, so she casts it again and the first row, aimed at an imp within 5 feet, makes it save (Dismissal).
  for (const [name, opts] of SIZES) {
    await scenario(`Dispel Evil and Good's two functions at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/again-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const { view, tapHex, idle, turn } = tools(page, touch);
        const confirm = async () => { await idle(); await sleep(500); await waitDie(page); if (touch) await page.locator('#btn-menu').tap(); else await page.locator('#btn-menu').click(); };
        let sera, ally, imp1, imp2, fx;
        const myTurn = async (what) => {
          for (let i = 0; i < 60; i++) {
            const cur = await turn();
            if (cur === sera && (await state(page, (S) => S.encounter.budget.action)) > 0 && !(await page.evaluate(() => window.hextable.timeline.busy()))) return;
            await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
            await idle();
          }
          throw new Error(`it never became Sera's turn ${what}`);
        };
        const cast = async () => {
          await page.evaluate((f) => window.hextable.act({ type: 'cast', actor: f, spell: 'dispel-evil-and-good', slot: 5 }), sera);
          await wait(page, () => window.hextable.state.effects.some((x) => x.spell === 'dispel-evil-and-good'), null, 10000);
          await idle();
          fx = await state(page, (S) => S.effects.find((x) => x.spell === 'dispel-evil-and-good').id);
        };
        const rows = async () => {
          await closePanels(page); await chip(page, 'Sera'); await panelTab(page, 'cost:action');
          return page.evaluate((f) => ['', ':other'].map((k) => { const r = document.querySelector(`#ap-cost [data-row="again:${f}${k}"]`); return r ? { text: r.textContent, off: r.classList.contains('off') } : null; }), fx);
        };

        await run.do('a level 10 cleric with Dispel Evil and Good, a charmed ally and two imps beside her, a fight', async () => {
          await open(page, url); await playSolo(page);
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            const rec = D.derive({ name: 'Sera', class: 'cleric', level: 10, abilities: { str: 10, dex: 12, con: 14, int: 10, wis: 18, cha: 12 }, skills: [], spells: ['dispel-evil-and-good'] }).record;
            h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
          });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Sera'));
          sera = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Sera').id);
          imp1 = await spawnNear(page, 'imp', { near: sera, radius: 1, min: 1, name: 'ImpOne' });
          imp2 = await spawnNear(page, 'imp', { near: sera, radius: 1, min: 1, name: 'ImpTwo' });
          ally = await state(page, (S, me) => Object.values(S.entities).find((e) => e.side === 'party' && e.id !== me).id, sera);
          const at = await state(page, (S, [me, a, b]) => {
            const near = (p) => [{ q: p.q + 1, r: p.r }, { q: p.q - 1, r: p.r }, { q: p.q, r: p.r + 1 }, { q: p.q, r: p.r - 1 }, { q: p.q + 1, r: p.r - 1 }, { q: p.q - 1, r: p.r + 1 }];
            const taken = new Set(Object.values(S.entities).map((e) => `${e.pos.q},${e.pos.r}`));
            return near(S.entities[me].pos).filter((h) => !taken.has(`${h.q},${h.r}`));
          }, [sera, imp1, imp2]);
          for (const h of at) {
            await page.evaluate(([a, to]) => window.hextable.act({ type: 'place', actor: a, to }), [ally, h]);
            await sleep(400);
            const p = await state(page, (S, a) => S.entities[a].pos, ally);
            if (p.q === h.q && p.r === h.r) break;
          }
          const d = await state(page, (S, [me, a, i1, i2]) => [a, i1, i2].map((x) => { const A = S.entities[me].pos, B = S.entities[x].pos; return Math.max(Math.abs(A.q - B.q), Math.abs(A.r - B.r), Math.abs(A.q + A.r - B.q - B.r)); }), [sera, ally, imp1, imp2]);
          if (d.some((x) => x > 1)) throw new Error(`not all within 5 ft: ${JSON.stringify(d)}`);
          await page.evaluate((t) => { document.getElementById('dm-auto').checked = false; window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[t].pos, radius: 14 }); }, imp1);
          await wait(page, () => window.hextable.state.encounter, null, 8000);
          await idle();
          await myTurn('to cast');
        });

        await run.do('Sera casts it (through act); the ally is charmed by an imp', async () => {
          await cast();
          await page.evaluate((a) => window.hextable.act({ type: 'condition', actor: a, condition: 'charmed', on: true }), ally);
          await wait(page, (a) => window.hextable.state.entities[a].cond.charmed, ally);
          await page.evaluate(([a, i]) => { window.hextable.state.entities[a].cond.charmed.source = i; }, [ally, imp1]);       // who gave it: a DM's condition has no giver
          const src = await state(page, (S, a) => S.entities[a].cond.charmed.source, ally);
          if (src !== imp1) throw new Error('the charm giver could not be set on the page\'s engine');
        });

        await run.do('on her next turn the Action tab has both rows, named by what they do', async () => {
          await myTurn('with the spell running');
          const r = await rows();
          if (!r[0] || !r[1] || r[0].off || r[1].off) throw new Error(`rows: ${JSON.stringify(r)}`);
          if (!/Dispel Evil and Good: send home/.test(r[0].text) || !/Dispel Evil and Good: free from enchantment/.test(r[1].text)) throw new Error(`names: ${JSON.stringify(r)}`);
          await shot('19-two-rows');
        });

        await run.do('Break Enchantment: the second row arms the second form, a tap on the charmed ally and the die send it: no save, the charm is gone, the spell ends', async () => {
          await page.click(`#ap-cost [data-row="again:${fx}:other"]`);
          await wait(page, (f) => window.hextable.mode.kind === 'spell' && window.hextable.mode.again === f && window.hextable.mode.other === true, fx);
          await closePanels(page);
          await tapGuarded(page, touch, ally);
          await wait(page, () => window.hextable.mode.picked?.length === 1 || window.hextable.mode.pinned);
          await shot('20-break-aimed');
          const n0 = await state(page, (S) => S.timeline.length);
          await confirm();
          await wait(page, (n) => window.hextable.state.timeline.slice(n).some((e) => e.type === 'act' && e.action === 'again:dispel-evil-and-good'), n0, 15000);
          await idle();
          const got = await page.evaluate(([n, a]) => { const S = window.hextable.state, ev = S.timeline.slice(n); return { saves: ev.filter((e) => e.type === 'save').length, charmed: !!S.entities[a].cond.charmed, running: S.effects.some((x) => x.spell === 'dispel-evil-and-good') }; }, [n0, ally]);
          if (got.saves || got.charmed || got.running) throw new Error(`Break Enchantment did not do what it says: ${JSON.stringify(got)}`);
          await wait(page, () => window.hextable.mode.kind !== 'spell', null, 8000);
          await shot('21-break-sent');
        });

        await run.do('cast again; the first row, aimed at an imp, is Dismissal: the imp makes a save (and may be sent home)', async () => {
          await myTurn('to cast again');
          await cast();
          await myTurn('with the spell running again');
          const r = await rows();
          if (!r[0] || !r[1]) throw new Error(`rows: ${JSON.stringify(r)}`);
          await page.click(`#ap-cost [data-row="again:${fx}"]`);
          await wait(page, (f) => window.hextable.mode.kind === 'spell' && window.hextable.mode.again === f && !window.hextable.mode.other, fx);
          await closePanels(page);
          await tapGuarded(page, touch, imp2);       // a pawn stands between the camera and the imp: the tap must land on the imp itself
          await wait(page, () => window.hextable.mode.picked?.length === 1 || window.hextable.mode.pinned);
          await shot('22-dismissal-aimed');
          const n0 = await state(page, (S) => S.timeline.length);
          await confirm();
          await wait(page, (n) => window.hextable.state.timeline.slice(n).some((e) => e.type === 'act' && e.action === 'again:dispel-evil-and-good'), n0, 15000);
          await idle();
          const got = await page.evaluate(([n, i]) => { const S = window.hextable.state, ev = S.timeline.slice(n); return { save: ev.some((e) => e.type === 'save' && e.id === i), gone: !S.entities[i] || !!S.entities[i].vanished || !!S.entities[i].melded }; }, [n0, imp2]);
          if (!got.save && !got.gone) throw new Error(`Dismissal rolled nothing: ${JSON.stringify(got)}`);
          await shot('23-dismissal-sent');
        });
      } finally { await ctx.close(); }
    });
  }
}
