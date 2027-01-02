
import { sleep, scenario, wait, calm, state, shown, open, playSolo, settle, tapAt, onCanvas, closePanels, closeMenu, viewStill, panelTab, placeBeside, chip, tapDie, spawnNear, tapGuarded } from './lib.mjs';

// ---------- armed class features ----------
// An aimed class feature, a row of the Features tab (packages/client/actionpanel.js, features.js): arm it, then tap a creature. A monk
// is added beside a goblin and the fight started; `touch` taps with a finger. Arm and cancel sends nothing; arm and
// tap a creature out of reach is told why (the aim stays), spending nothing; arm and tap the goblin sends it.
async function armed(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const btn = () => page.locator('#ap-features [data-row="feat:aim-probe"]');
      const snap = () => state(page, (S, i) => ({ tl: S.timeline.length, focus: S.entities[i]?.uses?.['monks-focus'], hint: document.getElementById('hint-text')?.textContent }), lo);
      const tapEntity = async (id) => {
        await page.evaluate(async (i) => {          // put it in the middle of the map, clear of the panels
          const H = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = H.toWorld(window.hextable.state.entities[i].pos);
          R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22;
        }, id);
        await settle(page, id);
        const pt = await page.evaluate((i) => window.hextable.R.screenOf(window.hextable.state.entities[i].pos), id);
        if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`${id} is not on screen where a tap can reach it: ${JSON.stringify(pt)} under ${await page.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); return e ? e.id || e.className || e.tagName : null; }, [pt?.x ?? 0, pt?.y ?? 0])}`);
        await tapAt(page, touch, pt.x, pt.y);
      };
      let foe, far, lo;

      await run.do('a level 5 monk beside a goblin, in a fight, on her turn', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const rec = D.derive({ name: 'Lo', class: 'monk', level: 5, subclass: 'open-hand', abilities: { str: 16, dex: 16, con: 14, int: 10, wis: 14, cha: 10 }, skills: ['acrobatics', 'insight'], weapons: ['quarterstaff'] }).record;
          // Stunning Strike is a choice right after a hit now (`hit`, docs/specs/on-hit.md, Decision 4): the engine asks at the hit and refuses it by hand, so it is no row to arm. This pass is about
          // arming a feature and tapping its creature, so the monk is given a copy of Stunning Strike as it was before (aimed at a creature in reach, used by hand) under an id of its own.
          const probe = structuredClone(rec.feats.find((f) => f.id === 'stunning-strike'));
          Object.assign(probe, { id: 'aim-probe', name: 'Aim probe' }); delete probe.action.hit; probe.action.target = { creature: { reach: 5 } };
          rec.feats.push(probe);
          h.act({ type: 'addCharacter', record: rec, at: { q: 0, r: 0, z: 0 } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Lo'));
        lo = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Lo').id);
        const nearId = await page.evaluate(() => {
          document.getElementById('dm-auto').checked = false;
          return Object.values(window.hextable.state.entities).filter((e) => e.side === 'foe' && e.hp > 0 && !e.hidden)[0].id;
        });
        await placeBeside(page, lo, nearId);
        const setup = await page.evaluate(([LO, NEAR]) => {
          const h = window.hextable, S = h.state;
          const foes = Object.values(S.entities).filter((e) => e.side === 'foe' && e.hp > 0 && !e.hidden);
          const near = S.entities[NEAR];
          const lo = h.state.entities[LO];
          const dist = (a, b) => Math.max(Math.abs(a.q - b.q), Math.abs(a.r - b.r), Math.abs(a.q + a.r - b.q - b.r));
          const farthest = foes.slice().sort((a, b) => dist(b.pos, lo.pos) - dist(a.pos, lo.pos))[0];
          h.act({ type: 'startEncounter', center: near.pos });
          return { foe: near.id, far: farthest.id, d: dist(farthest.pos, lo.pos) };
        }, [lo, nearId]);
        foe = setup.foe; far = setup.far;
        if (setup.d < 2) throw new Error('no creature out of reach to tap');
        await wait(page, () => window.hextable.waiting === 0, null, 20000);
        for (let i = 0; i < 30; i++) {
          const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
          if (cur === lo) break;
          await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur);
          await wait(page, () => window.hextable.waiting === 0, null, 20000);
        }
        await wait(page, (i) => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id === i; }, lo, 20000);
        await closePanels(page);
        await chip(page, 'Lo');
        await page.evaluate(async (a) => {          // both creatures in view
          const H = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, S = window.hextable.state;
          const m = (p, q) => ({ q: (p.q + q.q) / 2, r: (p.r + q.r) / 2 });
          const w = H.toWorld(m(S.entities[a[1]].pos, S.entities[a[0]].pos)); R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22;
        }, [far, lo]);
        await panelTab(page, 'features');
        await btn().waitFor({ state: 'visible', timeout: 5000 });
      });

      await run.do('an armed Unarmed Strike names the foe in reach; a tap on one out of reach says how far and keeps the aim (#1750)', async () => {
        const a = await snap();
        await panelTab(page, 'attacks');
        const row = page.locator('#ap-attacks [data-row="atk:unarmed-strike"]');
        await (touch ? row.tap() : row.click());
        await wait(page, () => window.hextable.mode.kind === 'attack');
        const foeName = await state(page, (S, i) => S.entities[i].name, foe);
        const hint = await page.evaluate(() => document.getElementById('hint-text').textContent);
        if (!hint.includes('tap a target') || !hint.includes(foeName) || /lit wall/.test(hint)) throw new Error(`the aim line does not name the foe: ${hint}`);
        await tapEntity(far);
        await wait(page, () => !document.getElementById('toast').hidden);
        const t = await page.evaluate(() => ({ toast: document.getElementById('toast').textContent, kind: window.hextable.mode.kind }));
        if (t.kind !== 'attack' || !/ft away\. .* reaches 5 ft/.test(t.toast)) throw new Error(`a tap out of reach: ${JSON.stringify(t)}`);
        if ((await snap()).tl !== a.tl) throw new Error('a tap out of reach changed the game');
        await (touch ? page.locator('#hint-cancel').tap() : page.click('#hint-cancel'));
        await wait(page, () => window.hextable.mode.kind !== 'attack');
      });

      await run.do('a step away from the goblin asks first: an Opportunity Attack can follow, and the first tap sends nothing (#1750)', async () => {
        const a = await snap();
        const to = await page.evaluate(async ([L, F]) => {
          const { apply } = await import('./shared/engine.js'), { gridOf } = await import('./shared/grid.js');
          const S = window.hextable.state, G = gridOf(S.map), me = S.entities[L].pos, foe = S.entities[F].pos;
          for (const n of G.range(me, 1)) {
            if (G.dist(me, n) !== 1 || G.dist(foe, n) < 2) continue;
            const r = apply(structuredClone({ ...S, timeline: [] }), { type: 'move', actor: L, to: { ...n, z: me.z } }, { role: 'dm', userId: 'dm' });
            if (r.ok) return { q: n.q, r: n.r, z: me.z };
          }
          return null;
        }, [lo, foe]);
        if (!to) throw new Error('no hex to step away to on this map');
        await page.evaluate(async ([L]) => {
          const H = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = H.toWorld(window.hextable.state.entities[L].pos);
          R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 16;
        }, [lo]);
        await settle(page, lo);
        const pt = await page.evaluate((h) => window.hextable.R.screenOf(h), to);
        if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`the hex is not on screen where a tap can reach it: ${JSON.stringify(pt)}`);
        await tapAt(page, touch, pt.x, pt.y);
        await wait(page, () => /Opportunity Attack/.test(document.getElementById('toast').textContent) && !document.getElementById('toast').hidden);
        const b = await snap();
        if (b.tl !== a.tl) throw new Error('the first tap moved her');
      });

      await run.do('arm the aimed feature, then cancel: armed, hint shown, nothing sent', async () => {
        const a = await snap();
        await panelTab(page, 'features');                   // arming folds the menu: open the group again
        await (touch ? btn().tap() : btn().click());
        await wait(page, () => window.hextable.mode.kind === 'feature' && window.hextable.mode.id === 'aim-probe');
        if (!/Aim probe: tap a creature/.test((await snap()).hint ?? '')) throw new Error('no hint to tap a creature');
        if (!/armed/.test(await btn().getAttribute('class'))) throw new Error('the button does not show as armed');
        await (touch ? page.locator('#hint-cancel').tap() : page.click('#hint-cancel'));
        await wait(page, () => window.hextable.mode.kind !== 'feature');
        await sleep(300);
        const b = await snap();
        if (b.tl !== a.tl || b.focus !== a.focus) throw new Error('arming and cancelling changed the game');
        if (/armed/.test(await btn().getAttribute('class'))) throw new Error('the button still shows as armed');
      });

      await run.do('arm and tap a creature out of reach: told why, nothing spent, still armed (#1750), then Cancel', async () => {
        const a = await snap();
        await panelTab(page, 'features');                   // arming folds the menu: open the group again
        await (touch ? btn().tap() : btn().click());
        await wait(page, () => window.hextable.mode.kind === 'feature');
        await tapEntity(far);
        await wait(page, () => !document.getElementById('toast').hidden);
        await sleep(300);
        if ((await state(page, () => window.hextable.mode.kind)) !== 'feature') throw new Error('a tap out of reach put the aim down');
        await (touch ? page.locator('#hint-cancel').tap() : page.click('#hint-cancel'));
        await wait(page, () => window.hextable.mode.kind !== 'feature');
        await sleep(500);
        const b = await snap();
        if (b.tl !== a.tl || b.focus !== a.focus) throw new Error(`a refused feature changed the game: ${JSON.stringify([a, b])}`);
        const toast = await page.evaluate(() => document.getElementById('toast')?.textContent ?? '');
        if (!toast.trim()) throw new Error('the player was not told why it was refused');
      });

      await run.do('arm and tap the goblin: sent, a Focus Point spent, the save shown', async () => {
        const a = await snap();
        await panelTab(page, 'features');                   // arming folds the menu: open the group again
        await (touch ? btn().tap() : btn().click());
        await wait(page, () => window.hextable.mode.kind === 'feature');
        await tapEntity(foe);
        await wait(page, (n) => window.hextable.state.timeline.length > n, a.tl, 15000);
        const r = await page.evaluate(([n, i]) => { const S = window.hextable.state; const ev = S.timeline.slice(n); return { types: ev.map((e) => e.type), save: ev.find((e) => e.type === 'save'), focus: S.entities[i].uses['monks-focus'] }; }, [a.tl, lo]);
        if (!r.save) throw new Error(`no save came of it: ${r.types}`);
        if (r.focus !== a.focus - 1) throw new Error(`Focus Points ${a.focus} -> ${r.focus}`);
        if ((await state(page, () => window.hextable.mode.kind)) === 'feature') throw new Error('still armed after sending');
      });
    } finally { await ctx.close(); }
  });
}

// An area aim locks on the first tap or click (issue #456): before it hover previews, after it hover changes nothing, a tap on another
// hex moves the lock, Cast casts at the locked hex, Cancel drops the lock. The wizard casts Burning Hands in a fight.
async function aimLock(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-${n}.png` }); };
      const view = () => page.evaluate(() => { const m = window.hextable.mode; return { kind: m.kind, aim: m.aim ?? null, pinned: !!m.pinned, area: [...window.hextable.R.hl.area].sort().join(' '), hint: document.getElementById('hint-text').textContent }; });
      const tapHex = async (h) => {
        await page.evaluate(async (t) => {          // the hex in the middle of the map, clear of the panels
          const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t);
          R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22;
        }, h);
        await sleep(600);
        const pt = await page.evaluate((t) => window.hextable.R.screenOf(t), h);
        if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`hex ${JSON.stringify(h)} is not on screen where a tap can reach it: ${JSON.stringify(pt)}`);
        await tapAt(page, touch, pt.x, pt.y);
      };
      // A pointer moving about: a mouse over the map and then the Cast button; on touch nothing hovers, so the hover is sent as the renderer would.
      const wander = async (hexes) => {
        if (!touch) { await page.mouse.move(300, 300); await page.mouse.move(640, 420, { steps: 5 }); const b = await page.locator('#btn-menu').boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 }); }
        await page.evaluate((hs) => { for (const h of hs) window.hextable.R.onHover(h); }, hexes);
        await sleep(200);
      };
      let wiz, a, b, c;

      await run.do('a fight on the wizard\'s turn; Burning Hands armed: no aim yet, hover previews', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; const S = window.hextable.state; const foe = Object.values(S.entities).find((e) => e.side === 'foe' && e.hp > 0); window.hextable.act({ type: 'startEncounter', center: foe.pos, radius: 14 }); });
        await wait(page, () => window.hextable.state.encounter, null, 8000);
        await wait(page, () => window.hextable.waiting === 0, null, 20000).catch(async (e) => { throw new Error(`waiting stuck: ${await page.evaluate(() => JSON.stringify([window.hextable.waiting, !!window.hextable.armed, window.hextable.state.encounter?.turn]))}`); });
        for (let i = 0; i < 30; i++) {
          const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
          if (cur === 'wizard') break;
          await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
          await wait(page, () => window.hextable.waiting === 0, null, 20000);
        }
        await wait(page, () => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id === 'wizard'; }, null, 20000).catch(async () => { throw new Error(`no turn for the wizard: ${await page.evaluate(() => { const S = window.hextable.state; return JSON.stringify([S.encounter?.order.map((o) => o.id), S.encounter?.turn, S.timeline.slice(-3).map((e) => e.type), document.getElementById('toast')?.textContent]); })}`); });
        await closePanels(page);
        await chip(page, 'Tavin');
        await panelTab(page, 'spells');
        await page.click('#ap-spells [data-row="spell:burning-hands"]');
        await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'burning-hands');
        wiz = await state(page, (S) => S.entities.wizard.pos);
        a = { q: wiz.q + 2, r: wiz.r }; b = { q: wiz.q, r: wiz.r + 2 }; c = { q: wiz.q - 2, r: wiz.r + 2 };
        const v = await view();
        if (v.aim || v.pinned) throw new Error(`armed with an aim already: ${JSON.stringify(v)}`);
        if (!/tap a hex to aim/i.test(v.hint)) throw new Error(`before a tap the hint says "${v.hint}"`);
        await page.evaluate((h) => window.hextable.R.onHover(h), a);
        const w = await view();
        if (!w.aim || w.aim.q !== a.q || w.pinned || !w.area) throw new Error(`hover did not preview: ${JSON.stringify(w)}`);
      });

      await run.do('the first tap locks the aim; the pointer going to Cast (and over other hexes) changes nothing', async () => {
        await tapHex(a);
        const v = await view();
        if (!v.pinned || v.aim?.q !== a.q || v.aim?.r !== a.r) throw new Error(`the tap did not lock at ${JSON.stringify(a)}: ${JSON.stringify(v)}`);
        if (!/Aimed: tap another \w+ to move it, or tap the die/.test(v.hint)) throw new Error(`after the tap the hint says "${v.hint}"`);
        await shot('1-locked');
        await wander([b, c, wiz]);
        const w = await view();
        if (w.aim?.q !== a.q || w.aim?.r !== a.r || w.area !== v.area || w.hint !== v.hint) throw new Error(`the aim moved after the lock: ${JSON.stringify([v, w])}`);
        await shot('2-pointer-at-cast');
      });

      await run.do('a tap on another hex moves the lock there, still locked; Cast casts at that hex', async () => {
        await tapHex(b);
        const v = await view();
        if (!v.pinned || v.aim?.q !== b.q || v.aim?.r !== b.r) throw new Error(`the second tap did not move the lock to ${JSON.stringify(b)}: ${JSON.stringify(v)}`);
        await wander([a]);
        if ((await view()).aim?.r !== b.r) throw new Error('hover moved the second lock');
        const n = await state(page, (S) => S.timeline.length);
        await tapDie(page, touch);
        await wait(page, (k) => window.hextable.state.timeline.length > k, n, 15000);
        const ev = await page.evaluate((k) => window.hextable.state.timeline.slice(k).find((e) => e.type === 'cast'), n);
        const at = ev?.hex ?? ev?.at ?? ev?.target;
        if (!ev) throw new Error('Cast sent no cast event');
        if (at && (at.q !== b.q || at.r !== b.r)) throw new Error(`cast at ${JSON.stringify(at)}, locked at ${JSON.stringify(b)}`);
        if ((await view()).kind === 'spell') throw new Error('still armed after Cast');
      });

      await run.do('arm again: the lock is gone; tap then Cancel drops it and a new arming starts unlocked', async () => {
        await page.evaluate(() => window.hextable.act({ type: 'endTurn', actor: 'wizard' }));
        await wait(page, () => window.hextable.waiting === 0, null, 20000);
        for (let i = 0; i < 30; i++) {
          const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
          if (cur === 'wizard') break;
          await page.evaluate((x) => window.hextable.act({ type: 'endTurn', actor: x }), cur);
          await wait(page, () => window.hextable.waiting === 0, null, 20000);
        }
        await wait(page, () => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id === 'wizard'; }, null, 20000).catch(async () => { throw new Error(`no turn for the wizard: ${await page.evaluate(() => { const S = window.hextable.state; return JSON.stringify([S.encounter?.order.map((o) => o.id), S.encounter?.turn, S.timeline.slice(-3).map((e) => e.type), document.getElementById('toast')?.textContent]); })}`); });
        await panelTab(page, 'spells');
        await page.click('#ap-spells [data-row="spell:burning-hands"]');
        await wait(page, () => window.hextable.mode.kind === 'spell');
        await tapHex(a);
        if (!(await view()).pinned) throw new Error('no lock on the tap');
        await (touch ? page.locator('#hint-cancel').tap() : page.click('#hint-cancel'));
        await wait(page, () => window.hextable.mode.kind !== 'spell');
        await panelTab(page, 'spells');
        await page.click('#ap-spells [data-row="spell:burning-hands"]');
        await wait(page, () => window.hextable.mode.kind === 'spell');
        const v = await view();
        if (v.pinned || v.aim) throw new Error(`a new arming starts with the old lock: ${JSON.stringify(v)}`);
      });
    } finally { await ctx.close(); }
  });
}

// Flurry of Blows (issue #614): the strikes it grants are armed for the player, the panel and the hint say how many are left, a Focus Point
// spent is said, and a tap on a foe makes them (not the Spear, which reaches first). A level 5 monk with a Spear beside an ogre: Attack with
// the Unarmed Strike (the Attack action), use Flurry of Blows, tap the foe twice.
async function flurry(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const click = (loc) => (touch ? loc.tap() : loc.click());
      const snap = () => state(page, (S, [i, f]) => { const b = S.encounter.budget; return { tl: S.timeline.length, focus: S.entities[i].uses['monks-focus'], bonus: b.bonus, action: b.action, left: b.bonusAttacks?.left ?? 0, hp: S.entities[f].hp, mode: window.hextable.mode.kind, flurry: !!window.hextable.mode.flurry, hint: document.getElementById('hint-text')?.textContent, hintShown: !document.getElementById('hint').hidden }; }, [lo, foe]);
      const strikes = (n) => page.evaluate((k) => window.hextable.state.timeline.slice(k).filter((e) => e.type === 'attack').map((e) => e.name), n);
      const tapFoe = async () => {
        await page.evaluate(async (i) => {
          const H = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = H.toWorld(window.hextable.state.entities[i].pos);
          R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 22;
        }, foe);
        await settle(page, foe);
        const pt = await page.evaluate((i) => window.hextable.R.screenOf(window.hextable.state.entities[i].pos), foe);
        // on a slow runner the action panel may still be folding away: give the map a moment to be reachable
        for (let t = 0; pt && t < 20 && !(await onCanvas(page, pt.x, pt.y)); t++) await page.waitForTimeout(150);
        if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`the foe is not on screen where a tap can reach it: ${JSON.stringify(pt)}; on top: ` + await page.evaluate(([x,y])=>{const e=document.elementFromPoint(x,y);const ch=[];for(let n=e;n;n=n.parentElement)ch.push(n.tagName+'#'+n.id+'.'+n.className);return ch.join(' < ')},[pt.x,pt.y]));
        await tapAt(page, touch, pt.x, pt.y);
      };
      let lo, foe;

      await run.do('a level 5 monk with a Spear beside an ogre, in a fight, on her turn', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const rec = D.derive({ name: 'Lo', class: 'monk', level: 5, subclass: 'open-hand', abilities: { str: 16, dex: 16, con: 14, int: 10, wis: 14, cha: 10 }, skills: ['acrobatics', 'insight'], weapons: ['spear'] }).record;
          h.act({ type: 'addCharacter', record: rec, at: { q: 0, r: 0, z: 0 } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Lo'));
        lo = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Lo').id);
        await page.evaluate((id) => window.hextable.act({ type: 'hitChoices', actor: id, set: { 'stunning-strike': 'never' } }), lo);      // a hit asks about Stunning Strike (#1951); this pass is about Flurry's strikes, which it must not stop
        const before = await state(page, (S) => Object.keys(S.entities));
        await page.evaluate(async () => {          // the first open hex that takes an ogre, found on a copy
          document.getElementById('dm-auto').checked = false;
          const { apply } = await import('./shared/engine.js'), { gridOf } = await import('./shared/grid.js'), h = window.hextable, S = h.state, G = gridOf(S.map);
          const p = Object.values(S.entities).find((e) => e.name === 'Lo').pos;
          for (const t of G.range(p, 8)) {
            if (G.dist(p, t) < 4) continue;
            if (apply(structuredClone({ ...S, timeline: [] }), { type: 'spawn', monster: 'ogre', name: 'Brute', at: { q: t.q, r: t.r } }, { role: 'dm', userId: 'dm' }).ok) { h.act({ type: 'spawn', monster: 'ogre', name: 'Brute', at: { q: t.q, r: t.r } }); return; }
          }
        });
        await wait(page, (b) => Object.keys(window.hextable.state.entities).some((k) => !b.includes(k)), before).catch(async () => { throw new Error(`the ogre was not made: toast "${await page.evaluate(() => document.getElementById('toast')?.textContent ?? '')}"`); });
        foe = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Brute').id);
        await placeBeside(page, lo, foe);
        await page.evaluate((f) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[f].pos }), foe);
        await wait(page, () => window.hextable.waiting === 0, null, 20000);
        for (let i = 0; i < 30; i++) {
          const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
          if (cur === lo) break;
          await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur);
          await wait(page, () => window.hextable.waiting === 0, null, 20000);
        }
        await wait(page, (i) => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id === i; }, lo, 20000);
        await closePanels(page);
        await chip(page, 'Lo');
        await panelTab(page, 'attacks');
      });

      await run.do('Attack with the Unarmed Strike: one strike, the Action spent', async () => {
        const a = await snap();
        await click(page.locator('#ap-attacks [data-row="atk:unarmed-strike"]'));
        await wait(page, () => window.hextable.mode.kind === 'attack' && window.hextable.mode.id === 'unarmed-strike');
        await tapFoe();
        await wait(page, (n) => window.hextable.state.timeline.length > n, a.tl, 15000);
        await wait(page, () => window.hextable.waiting === 0 && !window.hextable.timeline.busy(), null, 20000);
        const names = await strikes(a.tl), b = await snap();
        if (names.join() !== 'Unarmed Strike') throw new Error(`the Attack action struck with ${names}`);
        if (b.action !== a.action - 1) throw new Error(`Action ${a.action} -> ${b.action}`);
      });

      await run.do('use Flurry of Blows: a Focus Point spent and said, the Unarmed Strike armed with a hint, the row says Flurry: 2 left', async () => {
        const a = await snap();
        await panelTab(page, 'features').catch(() => { throw new Error('the Features tab did not open'); });
        await click(page.locator('#ap-features [data-row="feat:flurry-of-blows"]'));
        await wait(page, (n) => window.hextable.state.timeline.length > n, a.tl, 15000).catch(async (e) => { throw new Error(`Flurry was not sent: ${JSON.stringify(await snap())} toast "${await page.evaluate(() => document.getElementById('toast')?.textContent ?? '')}" row ${await page.locator('#ap-features [data-row="feat:flurry-of-blows"]').getAttribute('class')}`); });
        await wait(page, () => window.hextable.waiting === 0 && !window.hextable.timeline.busy(), null, 20000).catch(() => { throw new Error('the table did not settle after Flurry'); });
        const b = await snap();
        if (b.focus !== a.focus - 1) throw new Error(`Focus Points ${a.focus} -> ${b.focus}`);
        if (b.bonus !== a.bonus - 1 || b.left !== 2) throw new Error(`Flurry did not spend the Bonus Action and grant two strikes: ${JSON.stringify([a, b])}`);
        if (b.mode !== 'attack' || !b.flurry) throw new Error(`the strike is not armed: ${JSON.stringify(b)}`);
        if (!b.hintShown || !/Flurry of Blows: 2 Unarmed Strikes\. Tap a foe\./.test(b.hint)) throw new Error(`the hint says "${b.hint}"`);
        const said = await page.evaluate((n) => { const ev = window.hextable.state.timeline.slice(n).find((e) => e.type === 'std'); return ev ? window.hextable.describe(ev) : null; }, a.tl);      // the log's words for the event
        if (!said || said !== `Flurry of Blows: 1 Focus Point spent (${b.focus} left).`) throw new Error(`the log says "${said}"`);
        // armed on a phone, the panel folds away so the map can be tapped: the row is read from the page, not clicked
        await page.evaluate(() => document.querySelector('#ap-rail [data-filter="attack"]').click());      // the Attack filter (#2020 T3)
        await wait(page, () => document.getElementById('card').dataset.filter === 'attack');
        const row = await page.evaluate(() => document.querySelector('#ap-attacks [data-row="atk:unarmed-strike"]')?.textContent ?? '');
        if (!/Flurry: 2 left/.test(row)) throw new Error(`the Unarmed Strike row says "${row}"`);
        await closePanels(page);                                                                  // reading the group opened the menu: clear the map again for the taps
      });

      await run.do('tap the foe twice: two Unarmed Strikes on the Bonus Action, re-armed between, no Spear', async () => {
        const a = await snap();
        await tapFoe();
        await wait(page, (n) => window.hextable.state.timeline.length > n, a.tl, 15000);
        await wait(page, () => window.hextable.waiting === 0 && !window.hextable.timeline.busy(), null, 20000);
        const mid = await snap();
        if (mid.left !== 1 || mid.mode !== 'attack' || !/Flurry of Blows: 1 Unarmed Strike\. Tap a foe\./.test(mid.hint)) throw new Error(`after one strike: ${JSON.stringify(mid)}`);
        await tapFoe();
        await wait(page, (n) => window.hextable.state.timeline.length > n, mid.tl, 15000);
        await wait(page, () => window.hextable.waiting === 0 && !window.hextable.timeline.busy(), null, 20000);
        const b = await snap(), names = await strikes(a.tl);
        if (names.join() !== 'Unarmed Strike,Unarmed Strike') throw new Error(`the taps struck with ${names}`);
        if (b.left !== 0 || b.action !== a.action) throw new Error(`budget after Flurry: ${JSON.stringify([a, b])}`);
        if (b.focus !== a.focus || b.mode === 'attack' && b.flurry) throw new Error(`the strike is still armed or a Focus Point went: ${JSON.stringify(b)}`);
      });
    } finally { await ctx.close(); }
  });
}

// A stray tap must not fire a weapon (#1812, T14 Dec item 7). On a fighter's turn with NOTHING armed, a tap on a foe attacks with the first weapon that reaches: on a touch screen (where a stray tap is common) the first tap
// only says which attack at whom ("... tap again to attack") and sends nothing; the same foe tapped again sends it. A mouse sends at once. The tap goes where the renderer picked the foe (lib.mjs tapGuarded).
async function tapAgain(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      let foe = null;
      const attacks = (n) => state(page, (S, k) => S.timeline.slice(k).filter((e) => e.type === 'attack' && e.actor === 'fighter').length, n);
      const toastNow = () => page.evaluate(() => { const t = document.getElementById('toast'); return t && !t.hidden ? t.textContent : ''; });
      await run.do('a goblin beside the fighter, a fight, the fighter\'s turn, nothing armed', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; });
        foe = await spawnNear(page, 'goblin-warrior', { near: await state(page, (S) => S.entities.fighter.pos), min: 1, radius: 1 });
        await placeBeside(page, 'fighter', foe);
        await page.evaluate((f) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[f].pos }), foe);
        await wait(page, () => window.hextable.waiting === 0, null, 20000);
        for (let i = 0; i < 30; i++) {
          const cur = await state(page, (S) => S.encounter?.order[S.encounter.turn]?.id);
          if (cur === 'fighter') break;
          await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur);
          await wait(page, () => window.hextable.waiting === 0, null, 20000);
        }
        await wait(page, () => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id === 'fighter' && !window.hextable.timeline.busy(); }, null, 20000);
        await closePanels(page);
        await chip(page, 'Brenna');
        await closePanels(page);
        await sleep(700);       // the menu has just closed: no guessed attack goes within half a second of it
        if ((await state(page, () => window.hextable.mode.kind)) !== 'move') throw new Error('something is armed');
      });
      // #2339: what the engine will refuse is said on the first tap, and neither the hint nor its button offers it.
      await run.do('with a wall between, the first tap says so and nothing asks to be tapped again', async () => {
        await page.evaluate(async (f) => {
          const h = window.hextable, S = h.state, G = (await import('./shared/grid.js')).gridOf(S.map), a = G.center(S.entities.fighter.pos), b = G.center(S.entities[f].pos);
          const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], side = [(a[1] - b[1]) * 2, (b[0] - a[0]) * 2];
          h.act({ type: 'mapEdit', ops: [{ op: 'wall', wall: { id: 'smoke-wall', level: S.map.levels[0].id, kind: 'wall', a: [mid[0] + side[0], mid[1] + side[1]], b: [mid[0] - side[0], mid[1] - side[1]] } }] });
        }, foe);
        await wait(page, () => window.hextable.state.map.walls.some((w) => w.id === 'smoke-wall') && !window.hextable.timeline.busy(), null, 20000);
        await closePanels(page);
        const n = await state(page, (S) => S.timeline.length);
        await tapGuarded(page, touch, foe);
        await sleep(700);
        const say = await toastNow(), bar = await page.evaluate(() => (document.getElementById('hint').hidden ? '' : document.getElementById('hint').innerText));
        if (!/There is a wall between/.test(say)) throw new Error(`the toast says "${say}"`);
        if (/tap again|Tap .+:/i.test(bar)) throw new Error(`the hint bar still offers it: "${bar}"`);
        if ((await attacks(n)) !== 0) throw new Error('the walled tap attacked');
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/phonejoin-wall-${touch ? 'phone' : 'wide'}.png` });
        await page.evaluate(() => window.hextable.act({ type: 'mapEdit', ops: [{ op: 'unwall', id: 'smoke-wall' }] }));
        await wait(page, () => !window.hextable.state.map.walls.some((w) => w.id === 'smoke-wall') && !window.hextable.timeline.busy(), null, 20000);
        await closePanels(page);
        await sleep(700);
      });
      if (touch) {
        await run.do('a touch tap on the foe says "tap again to attack" and sends nothing', async () => {
          const n = await state(page, (S) => S.timeline.length);
          await tapGuarded(page, touch, foe);
          await sleep(700);
          const say = await page.evaluate(() => (document.getElementById('hint').hidden ? '' : document.getElementById('hint-text').textContent)), also = await toastNow();
          if (!/^.+ at .+: tap again to attack$/.test(say)) throw new Error(`the hint bar says "${say}"`);
          if (/tap again/i.test(also)) throw new Error(`it is said twice: the toast says "${also}"`);       // #2428
          if ((await attacks(n)) !== 0) throw new Error('the first tap attacked');
        });
        await run.do('the same foe tapped again attacks', async () => {
          const n = await state(page, (S) => S.timeline.length);
          await tapGuarded(page, touch, foe);
          await wait(page, ([k]) => window.hextable.state.timeline.slice(k).some((e) => e.type === 'attack' && e.actor === 'fighter'), [n], 15000).catch(async (err) => { throw new Error(`${err.message}; toast "${await toastNow()}"`); });
        });
      } else {
        await run.do('a mouse click on the foe attacks at once', async () => {
          const n = await state(page, (S) => S.timeline.length);
          await tapGuarded(page, touch, foe);
          await wait(page, ([k]) => window.hextable.state.timeline.slice(k).some((e) => e.type === 'attack' && e.actor === 'fighter'), [n], 15000).catch(async (err) => { throw new Error(`${err.message}; toast "${await toastNow()}"`); });
          if (/tap again/.test(await toastNow())) throw new Error('a click was asked to confirm');
        });
      }
    } finally { await ctx.close(); }
  });
}

// What a tap on the map does with a creature selected and nothing armed (#1820, playtest 14 Dec items 9 and 19, 13 Dec ben2 and ben6). Five heroes stand close together (the valley's four and one more beside them); the fighter is
// selected. The page's own picker is asked (`R.tapAt`, with `R.onTap` held) for a pixel of each kind: the picture of a friend over a hex that is empty and in reach, over a hex another hero stands on, and the friend's own hex.
// Then real taps (a finger on a phone, a click on a wide screen) are made at them: the first moves the fighter to the floor, the second picks the friend and moves nobody, the third picks the friend and, tapped again, opens its sheet.
// A pixel past the edge of the map says so, and nothing is silent.
async function crowd(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const toastNow = () => page.evaluate(() => { const t = document.getElementById('toast'); return t && !t.hidden ? t.textContent : ''; });
      const posOf = () => state(page, (S) => S.entities.fighter.pos);
      let spots = null;
      await run.do('five heroes close together, the fighter selected, the view still', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          h.act({ type: 'addCharacter', record: D.derive({ name: 'Fenn', class: 'barbarian', level: 1, abilities: { str: 15, dex: 14, con: 14, int: 8, wis: 10, cha: 10 }, skills: [] }).record });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).filter((e) => e.side === 'party').length === 5);
        await page.evaluate(() => { window.hextable.select('fighter'); window.hextable.R.focus('fighter', true); });
        await settle(page, 'fighter'); await viewStill(page);
        if ((await state(page, () => window.hextable.mode.kind)) !== 'move') throw new Error('something is armed');
      });
      await run.do('the picker finds a friend\'s picture over an empty hex in reach, over a hero\'s hex, and a friend\'s own hex', async () => {
        spots = await page.evaluate(async () => {
          const h = window.hextable, R = h.R, S0 = h.state, { moveOptions } = await import('./shared/engine.js'), { key } = await import('./shared/grid.js');
          const reach = moveOptions(S0, S0.entities.fighter), standing = (q, r) => Object.values(S0.entities).find((e) => !e.dead && e.pos.q === q && e.pos.r === r)?.id ?? null;
          const was = R.onTap, rec = []; R.onTap = (raw) => rec.push(raw);
          const pts = Object.values(S0.entities).filter((e) => e.side === 'party').map((e) => R.screenOf(e.pos));
          const x0 = Math.max(10, Math.min(...pts.map((p) => p.x)) - 40), x1 = Math.min(innerWidth - 10, Math.max(...pts.map((p) => p.x)) + 40);
          const y0 = Math.max(10, Math.min(...pts.map((p) => p.y)) - 70), y1 = Math.min(innerHeight - 150, Math.max(...pts.map((p) => p.y)) + 20), got = {};
          try {
            for (let y = y0; y <= y1 && Object.keys(got).length < 3; y += 7) for (let x = x0; x <= x1; x += 7) {
              if (document.elementFromPoint(x, y)?.id !== 'gl') continue;
              rec.length = 0; R.tapAt(x, y, 'touch');
              const raw = rec[0]; if (!raw?.id || raw.id === 'fighter' || !raw.ground) continue;
              const own = raw.ground.q === raw.hex.q && raw.ground.r === raw.hex.r, there = standing(raw.ground.q, raw.ground.r), can = !!reach.get(key(raw.ground))?.canStop;
              const kind = own ? 'own' : there ? 'full' : can ? 'floor' : null;
              if (kind && !got[kind]) got[kind] = { x, y, id: raw.id, ground: raw.ground, name: S0.entities[raw.id].name };
            }
          } finally { R.onTap = was; }
          return got;
        });
        for (const k of ['floor', 'full', 'own']) if (!spots[k]) throw new Error(`no pixel of the kind "${k}" among five heroes: ${JSON.stringify(spots)}`);
      });
      await run.do('a tap on a friend\'s picture over a hex another hero stands on picks the friend and sends no move', async () => {
        const t = spots.full, at0 = await posOf();
        await tapAt(page, touch, t.x, t.y); await sleep(500);
        const say = await toastNow(), at = await posOf();
        if (at.q !== at0.q || at.r !== at0.r) throw new Error(`the fighter moved to ${JSON.stringify(at)}: "${say}"`);
        if (!new RegExp(`^Selected ${t.name}\\.`).test(say)) throw new Error(`the tap said "${say}"`);
      });
      await run.do('a tap on a friend\'s own hex picks the friend, and a second tap on it opens its sheet (nothing is moved)', async () => {
        await page.evaluate(() => window.hextable.select('fighter')); await sleep(200); await viewStill(page);
        const t = spots.own, at0 = await posOf();
        await tapAt(page, touch, t.x, t.y); await sleep(500);
        const say = await toastNow();
        if (!new RegExp(`^Selected ${t.name}\\..*Tap again for the sheet\\.$`).test(say)) throw new Error(`the first tap said "${say}"`);
        if (await shown(page, '#drawer')) throw new Error('the sheet opened on the first tap');
        await tapAt(page, touch, t.x, t.y);
        await wait(page, () => window.hextable.drawer.isOpen && document.getElementById('drawer').dataset.path.split('/')[0] === 'sheet', null, 4000)
          .catch(async () => { throw new Error(`the second tap did not open the sheet: path "${await page.evaluate(() => document.getElementById('drawer').dataset.path)}", toast "${await toastNow()}"`); });
        const at = await posOf();
        if (at.q !== at0.q || at.r !== at0.r) throw new Error('a tap on a token moved the fighter');
        await closeMenu(page);
      });
      await run.do('a tap on a friend\'s picture over an empty hex in reach moves the selected hero to that hex', async () => {
        await page.evaluate(() => window.hextable.select('fighter')); await sleep(200); await viewStill(page);
        const t = spots.floor, from = await posOf();
        await tapAt(page, touch, t.x, t.y);
        await sleep(400);       // #2455: more than one space off, the first tap only shows the way
        const still = await posOf();
        if (still.q !== from.q || still.r !== from.r) throw new Error('the first tap moved the fighter');
        await tapAt(page, touch, t.x, t.y);
        await wait(page, (g) => { const p = window.hextable.state.entities.fighter.pos; return p.q === g.q && p.r === g.r; }, t.ground, 6000)
          .catch(async () => { throw new Error(`the fighter is at ${JSON.stringify(await posOf())}, not ${JSON.stringify(t.ground)}; toast "${await toastNow()}"`); });
      });
      await run.do('a tap past the edge of the map says so', async () => {
        await calm(page);
        const void_ = await page.evaluate(() => {
          const R = window.hextable.R, was = R.onTap, rec = []; R.onTap = (raw) => rec.push(raw);
          try {
            // A finger's width of map all round: a touch beside a button (the menu button in the corner) is given to the button by the browser.
            const clear = (x, y) => [-24, 0, 24].every((dx) => [-24, 0, 24].every((dy) => document.elementFromPoint(Math.min(innerWidth - 1, Math.max(0, x + dx)), Math.min(innerHeight - 1, Math.max(0, y + dy)))?.id === 'gl'));
            for (let y = 6; y < innerHeight - 150; y += 8) for (let x = 6; x < innerWidth - 6; x += 8) {
              if (!clear(x, y)) continue;
              rec.length = 0; R.tapAt(x, y, 'touch'); if (rec[0]?.none) return { x, y };
            }
          } finally { R.onTap = was; }
          return null;
        });
        if (!void_) { await page.evaluate(() => window.hextable.R.onTap({ none: true, hex: null, id: null, along: [], pointer: 'touch', at: [1, 1] })); }
        else { await page.evaluate(() => { document.getElementById('toast').hidden = true; }); await tapAt(page, touch, void_.x, void_.y); }
        await sleep(300);
        const say = await toastNow();
        if (say !== 'Nothing there. Tap the ground.') throw new Error(`a tap on nothing said "${say}" (${void_ ? 'a pixel past the map' : 'no such pixel on this view: the app was told directly'})`);
      });
    } finally { await ctx.close(); }
  });
}

// Why a walk is refused outside a fight (#1820, items 2 and 3): a wall all the way across the yard, and under it a cellar with a locked door on the straight line to the place. The tap on the grass beyond the wall is answered
// about the wall ("Can't get there. A wall is in the way."), not about the cellar's door on another floor.
async function refused(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const toastNow = () => page.evaluate(() => { const t = document.getElementById('toast'); return t && !t.hidden ? t.textContent : ''; });
      await run.do('a yard cut by a wall, a cellar below it with a locked door, the fighter alone in the yard', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const { newMap } = await import('./shared/map.js'), H = await import('./shared/hex.js'), h = window.hextable;
          const cells = H.range({ q: 0, r: 0 }, 5).map(H.col), tiles = (t) => Object.fromEntries(cells.map((k) => [k, { t }]));
          h.act({ type: 'loadMap', map: newMap({ id: 'yard', name: 'Yard', starts: [{ q: -2, r: 0 }], levels: [{ id: 'ground', name: 'Yard', z: 0, tiles: tiles('grass') }, { id: 'cellar', name: 'Cellar', z: -30, tiles: tiles('stone') }],
            walls: [{ id: 'across', level: 'ground', kind: 'wall', a: [1.25, -100], b: [1.25, 100] }],
            objects: [{ id: 'cell', def: 'door-wooden', level: 'cellar', at: { q: 0, r: 0 }, edge: 0, state: 'locked', name: 'Cell door 1' }] }) });
        });
        await wait(page, () => window.hextable.state.map.id === 'yard', null, 8000);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; const h = window.hextable; for (const [id, q, r] of [['rogue', -3, 0], ['cleric', -3, 1], ['wizard', -4, 1]]) h.act({ type: 'place', actor: id, to: { q, r } }); h.act({ type: 'place', actor: 'fighter', to: { q: 0, r: 0 } }); });
        await wait(page, () => { const p = window.hextable.state.entities.fighter.pos; return p.q === 0 && p.r === 0 && p.z === 0; }, null, 6000);
        await page.evaluate(() => { window.hextable.select('fighter'); window.hextable.R.focus('fighter', true); });
        await settle(page, 'fighter'); await viewStill(page);
      });
      await run.do('a tap on the grass beyond the wall is refused as the wall in the way, and says nothing of the cellar door', async () => {
        const pt = await page.evaluate(() => window.hextable.R.screenOf({ q: 3, r: 0, z: 0 }));
        if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`the place beyond the wall is not on a screen where a tap reaches it: ${JSON.stringify(pt)}`);
        await tapAt(page, touch, pt.x, pt.y);
        await wait(page, () => /Can't get there/.test(document.getElementById('toast')?.textContent ?? ''), null, 5000).catch(async () => { throw new Error(`no refusal: toast "${await toastNow()}"`); });
        const say = await toastNow();
        if (say !== "Can't get there. A wall is in the way.") throw new Error(`the refusal said "${say}"`);
        const at = await state(page, (S) => S.entities.fighter.pos);
        if (at.q !== 0 || at.r !== 0) throw new Error(`the fighter moved to ${JSON.stringify(at)}`);
      });
    } finally { await ctx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=armed.
export default async function (browser, url) {
  await armed(browser, url, 'armed features at 1280x800', { viewport: { width: 1280, height: 800 } });
  await armed(browser, url, 'armed features at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await aimLock(browser, url, 'aim lock at 1280x800', { viewport: { width: 1280, height: 800 } });
  await aimLock(browser, url, 'aim lock at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await flurry(browser, url, 'Flurry of Blows at 1280x800', { viewport: { width: 1280, height: 800 } });
  await flurry(browser, url, 'Flurry of Blows at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await tapAgain(browser, url, 'a tap on a foe with nothing armed at 1280x800', { viewport: { width: 1280, height: 800 } });
  await tapAgain(browser, url, 'a tap on a foe with nothing armed at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await crowd(browser, url, 'five heroes close together at 1280x800', { viewport: { width: 1280, height: 800 } });
  await crowd(browser, url, 'five heroes close together at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await refused(browser, url, 'a refused walk outside a fight at 1280x800', { viewport: { width: 1280, height: 800 } });
  await refused(browser, url, 'a refused walk outside a fight at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
