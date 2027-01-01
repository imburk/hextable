import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { writeModelZip } from '../../packages/client/modulezip.js';
import { KNIGHT, SHIELD, SWORD, TORCH, withHands } from '../../packages/server/test/modelpack-fixtures.js';
import { scenario, wait, sleep, open, playSolo, calm, placeBeside, spawnNear, tapAt, closePanels, openMenu, openFold, openAdvanced } from './lib.mjs';

// ---------- creature models (docs/specs/renderer.md, Decision 4 and R12) ----------
// The starter pack (packages/client/themes.js) draws the four heroes, goblins, skeletons and an ogre with glTF models from /models/, and the wolf as a
// pawn. Checked here, in a real page: nothing under /models/ is fetched by the lobby, with `?models=off`, or for a creature that is not on the table
// (an ogre's file waits for an ogre); each creature is the model its theme names; a strike, a walk, a hit and a fall play their clips and go back to idle;
// a Large creature fills its three hexes and a person is five feet tall; a tap on a model picks its creature (a finger on a phone); no page error.
// The pawn is what is drawn while a model loads, which is the first thing the pass sees before the files arrive.
const EXPECT = { fighter: 'barbarian', rogue: 'rogue', cleric: 'knight', wizard: 'mage', m1: 'goblin', m2: 'goblin', m3: 'goblin', m5: 'skeleton', m6: 'skeleton' };
// The page's renderer (`R.inner` while the stand-in holds it). The page's policy forbids eval, so the helper is put there before the page's own scripts run.
const HELP = () => { window.__R = () => window.hextable.R.inner ?? window.hextable.R; };
const asked = (page) => { const urls = []; page.on('request', (r) => { const m = /\/(models\/[^?#]+|vendor\/three\/GLTFLoader\.js)$/.exec(r.url()); if (m) urls.push(m[1]); }); return urls; };

// A slow software renderer walks the governor down its ladder, and its last step halves the cap on drawn models (governor.js): a pass about what is drawn takes that step out of
// this page's ladder, so what it counts does not depend on how fast the runner is. The rest of the ladder is left to work as it does on main: a slow runner still drops its shadows
// and its pixel ratio (a pass that froze the governor kept the shadows on a slow runner, and its frames, and so its clips, stayed slow). `modelCap` at the last step is tested in modelpanel.test.js.
const pin = (page) => page.evaluate(() => { const lv = window.__R().gov.levels; if (lv.at(-1)?.half && window.__R().gov.step < lv.length - 1) lv.pop(); });

async function models(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts, { pace: 'flow' });      // at `instant` nothing is played (a creature just is where it ends)
    await ctx.addInitScript(HELP);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      // SMOKE_THROTTLE=<n> slows the page's CPU n times: a slow runner on demand (as in allowance.mjs; how the 25 Nov flakes of this pass were reproduced).
      if (process.env.SMOKE_THROTTLE) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: +process.env.SMOKE_THROTTLE });
      const urls = asked(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/models-${touch ? 'phone' : 'desktop'}-${n}.png` }); };
      await run.do('the lobby fetches no model and no glTF loader', async () => {
        await open(page, url);
        await sleep(600);
        if (urls.some((u) => u.startsWith('models/') || u.includes('GLTFLoader'))) throw new Error(`fetched before a creature was drawn: ${urls.join(', ')}`);
      });
      await run.do('the valley: pawns at first, then each creature is the model its theme names; the wolf stays a pawn', async () => {
        await playSolo(page); await pin(page);
        await page.evaluate(() => { const h = window.hextable; h.dice.show = 'off'; h.act({ type: 'setting', key: 'autoEngage', value: false }); h.act({ type: 'setting', key: 'diceThrow', value: 'auto' }); });
        await wait(page, (want) => { const R1 = window.__R(); return Object.entries(want).every(([id, m]) => R1.actors.get(id)?.pup?.id === m); }, EXPECT, 30000);
        const got = await page.evaluate(() => { const R1 = window.__R(); return { wolf: !!R1.actors.get("m4")?.pup, n: R1.actors.size }; });
        if (got.wolf) throw new Error('the wolf has no model in the pack and was given one');
        if (urls.some((u) => /Big_Orc/.test(u))) throw new Error('the ogre\'s file was fetched with no ogre on the table');
        for (const f of ['kaykit-adventurers/Knight.glb', 'kaykit-rig-medium/Rig_Medium.glb', 'quaternius-monsters/Blob_Orc.glb', 'kaykit-skeletons/Skeleton_Minion.glb']) if (!urls.includes(`models/${f}`)) throw new Error(`${f} was not fetched: ${urls.join(', ')}`);
        if (new Set(urls).size !== urls.length - urls.filter((u, i) => urls.indexOf(u) !== i).length) throw new Error('a file was fetched twice');
        await page.evaluate(() => { const R1 = window.__R(); R1.focus('fighter', true); R1.zoom(0.6); });
        await calm(page); await sleep(800);
        await shot('1-valley');
      });
      await run.do('a person stands five feet tall and a goblin is as wide as a hex at most', async () => {
        const feet = await page.evaluate(() => {
          const R1 = window.__R(), U = Math.sqrt(3) / 5, f = (id) => { const p = R1.actors.get(id).pup; return { w: p.scale * p.entry.dim.w / U, h: p.scale * p.entry.dim.h / U }; };
          return { hero: f('fighter'), goblin: f('m1') };
        });
        if (Math.abs(feet.hero.h - 5) > 0.05) throw new Error(`a hero is ${feet.hero.h.toFixed(2)} ft tall`);
        if (feet.goblin.w > 5.05 || feet.goblin.h > 5.05) throw new Error(`a goblin is ${JSON.stringify(feet.goblin)} ft`);
      });
      await run.do('a walk plays the run clip and ends in idle', async () => {
        // Start from a table at rest, so no earlier walk or clip is read as this one.
        await calm(page, 30000);
        const seen = await page.evaluate(async () => {
          const h = window.hextable, R1 = window.__R(), a = R1.actors.get('cleric'), from = h.state.entities.cleric.pos;
          // The first goal that the engine takes (a hex may be held for a moment by something else): try a few.
          for (const [dq, dr] of [[-2, 1], [2, -1], [-1, 2], [1, -2], [-2, 0]]) {
            h.act({ type: 'move', actor: 'cleric', to: { q: from.q + dq, r: from.r + dr } });
            const now = h.state.entities.cleric.pos;
            if (now.q !== from.q || now.r !== from.r) break;
          }
          // Judge "ended in idle" only when the walk is over: it has run, its path is spent, the timeline is idle and the clip is idle. The cap is far off (a slow
          // machine plays the same walk later, not differently); a walk that never ends is what the cap reports.
          const clips = [], t0 = performance.now();
          let ran = false;
          while (performance.now() - t0 < 30000) {
            if (clips.at(-1) !== a.pup.curKey) clips.push(a.pup.curKey);
            if (a.pup.curKey === 'run') ran = true;
            if (ran && a.pup.base === 'idle' && a.pup.curKey === 'idle' && !a.way.length && !h.timeline.busy() && h.waiting === 0) break;
            await new Promise((x) => setTimeout(x, 40));
          }
          return { clips, moved: h.state.entities.cleric.pos.q !== from.q || h.state.entities.cleric.pos.r !== from.r };
        });
        if (!seen.moved) throw new Error('the cleric did not move');
        if (!seen.clips.includes('run')) throw new Error(`it did not run: ${seen.clips.join(', ')}`);
        if (seen.clips.at(-1) !== 'idle') throw new Error(`it did not end idle: ${seen.clips.join(', ')}`);
      });
      await run.do('a strike: the hero plays its attack clip, turns to the goblin, and goes back to idle', async () => {
        await placeBeside(page, 'fighter', 'm1');
        // The strike turns the hero only when its pawn is not walking (render-three.js #strike), so let every pawn arrive and the timeline run out first: the
        // table's other three heroes follow the first one now (#671) and walk after a place, which on a slow machine had not finished when the swing began.
        await wait(page, () => { const R1 = window.__R(), h = window.hextable; return h.waiting === 0 && !h.timeline.busy() && [...R1.actors.values()].every((a) => !a.way.length); }, null, 20000);
        // The first blow of a table at peace starts the fight, and then the fighter must have the turn: swing whenever it is the fighter's (or nobody's), end the
        // party's other turns, and let the goblins' play. The clip is looked for as it plays.
        await page.evaluate(() => { const p = window.__R().actors.get('fighter').pup, once = p.once.bind(p); window.__beats = []; const A = window.__R().actors.get('fighter'), T = window.__R().actors.get('m1'); p.once = (b) => { window.__beats.push(b); if (b === 'attack') { const at = [...(window.hextable.state.timeline ?? [])].reverse().find((e) => e.type === 'attack' && e.actor === 'fighter'), G = window.__R().actors.get(at?.target) ?? T; window.__aim = { face: A.face, want: Math.atan2(G.x - A.x, G.z - A.z), target: at?.target }; } return once(b); }; });      // every clip asked of it is written down: a frame can miss a short one. The swing it turns for is whichever attack the fighter makes (an Opportunity Attack on a goblin walking away is one too), at the target that attack names
        try {
          await wait(page, () => {
            const h = window.hextable, S = h.state, cur = S.encounter?.order[S.encounter.turn]?.id, now = performance.now();
            if (window.__beats.includes('attack')) return true;
            if (now - (window.__tryAt ?? 0) > 600 && h.waiting === 0 && !h.timeline.busy()) {
              window.__tryAt = now;
              if (S.entities.fighter.hp < 7) h.act({ type: 'setHp', actor: 'fighter', hp: 12 });      // the goblins are not to win this
              if (!S.encounter || cur === 'fighter') h.act({ type: 'attack', actor: 'fighter', target: 'm1', attack: 'longsword' });
              else if (S.entities[cur]?.side === 'party') h.act({ type: 'endTurn', actor: cur });
            }
            return false;
          }, null, 40000);
        } catch { throw new Error(`the attack did not play: ${await page.evaluate(() => JSON.stringify({ beats: window.__beats, toast: document.getElementById('toast')?.textContent ?? '', turn: window.hextable.state.encounter?.order[window.hextable.state.encounter.turn]?.id }))}`); }
        const aim = await page.evaluate(() => window.__aim);
        if (Math.abs(Math.atan2(Math.sin(aim.face - aim.want), Math.cos(aim.face - aim.want))) > 0.05) throw new Error(`it did not turn to the goblin: ${JSON.stringify(aim)}`);
        await wait(page, () => { const p = window.__R().actors.get('fighter').pup; return !p.shot && p.curKey === 'idle'; }, null, 4000);
        await shot('2-after-strike');
      });
      await run.do('a goblin that is brought to 0 falls and holds its fall; when it is brought back it gets up (the fall played backwards) and idles', async () => {
        await calm(page);
        // The strike above may have killed this goblin (it has few hit points; the fighter's blow is random, and the model then already lies fallen
        // before this step starts). The step is about the fall, so start from a goblin that stands: bring it back if it was dropped, and wait until its model
        // is up and idle, whichever way the blow went.
        await page.evaluate(() => { const e = window.hextable.state.entities.m1; if (e.dead || e.hp <= 0) window.hextable.act({ type: 'setHp', actor: 'm1', hp: 4 }); });
        await wait(page, () => { const p = window.__R().actors.get('m1').pup, e = window.hextable.state.entities.m1; return !e.dead && e.hp > 0 && p.base === 'idle' && !p.shot && p.curKey === 'idle'; }, null, 8000);
        await calm(page);
        await page.evaluate(() => { const p = window.__R().actors.get('m1').pup, go = p.go.bind(p); window.__goes = []; p.go = (b, o) => { window.__goes.push(b); return go(b, o); }; });
        const r = await page.evaluate(() => { const h = window.hextable, R1 = window.__R(); h.act({ type: 'setHp', actor: 'm1', hp: 0 }); h.act({ type: 'harm', actor: 'm1', amount: 1 }); const p = R1.actors.get('m1').pup; return { base: p.base, cur: p.curKey, hp: h.state.entities.m1.hp, dead: h.state.entities.m1.dead }; });
        // The renderer shows the blow when the timeline plays it (the hit clip first), so the fall begins a moment after the state says dead: wait for it, do not look once.
        await wait(page, () => window.__R().actors.get('m1').pup.base === 'die', null, 8000).catch(async () => { throw new Error(`it did not fall: ${JSON.stringify(r)} ${await page.evaluate(() => { const p = window.__R().actors.get('m1').pup; return JSON.stringify({ base: p.base, cur: p.curKey, goes: window.__goes }); })}`); });
        await sleep(900);
        const held = await page.evaluate(() => { const p = window.__R().actors.get('m1').pup; return { base: p.base, cur: p.curKey, goes: window.__goes }; });
        if (held.base !== 'die' || held.cur !== 'die' || !held.goes.includes('die')) throw new Error(`the fall did not play and hold: ${JSON.stringify(held)}`);
        await shot('3-fallen');
        await page.evaluate(() => { window.hextable.act({ type: 'setHp', actor: 'm1', hp: 4 }); });
        await wait(page, () => window.__goes.includes('stand'), null, 5000);
        await wait(page, () => { const p = window.__R().actors.get('m1').pup; return p.base === 'idle' && !p.shot && p.curKey === 'idle'; }, null, 5000);
      });
      await run.do('an ogre fills three hexes: 9 ft across at most, 10 ft tall at most, and its file is fetched when it appears', async () => {
        const id = await spawnNear(page, 'ogre', { near: 'fighter', radius: 9, min: 3 });
        await wait(page, (i) => !!window.__R().actors.get(i)?.pup, id, 20000);
        const o = await page.evaluate((i) => {
          const R1 = window.__R(), U = Math.sqrt(3) / 5, a = R1.actors.get(i), p = a.pup, e = window.hextable.state.entities[i];
          return { id: p.id, w: p.scale * p.entry.dim.w / U, h: p.scale * p.entry.dim.h / U, hexes: e.size === 'large' ? 3 : 0, k: a.k };
        }, id);
        if (o.id !== 'ogre') throw new Error(`the ogre is drawn as ${o.id}`);
        if (o.w > 9.05 || o.h > 10.05 || o.w < 7) throw new Error(`the ogre is ${o.w.toFixed(1)} ft across and ${o.h.toFixed(1)} ft tall`);
        if (!urls.includes('models/quaternius-monsters/Big_Orc.glb')) throw new Error('the ogre\'s file was not fetched');
        await page.evaluate((i) => { const R1 = window.__R(); R1.focus(i, true); R1.zoom(0.7); }, id);
        await calm(page); await sleep(1000);
        await shot('4-ogre');
      });
      await run.do('a tap on a hero\'s model picks that hero', async () => {
        await closePanels(page);
        // The strike above began a fight, and the camera follows each turn of it (app.js, the `turn` event): a goblin's turn moves the view between the
        // pawn's place being read and the finger landing. So end the fight and let the table rest first (the precondition of a tap on a hero is a table at peace).
        await page.evaluate(() => { const h = window.hextable; if (h.state.encounter) h.act({ type: 'endEncounter' }); });
        await calm(page, 30000);
        await page.evaluate(() => { const R1 = window.__R(); R1.focus('rogue', true); R1.zoom(0.6); });
        await calm(page, 30000);
        // Wait for the camera to hold still (the same place for several frames) instead of a fixed pause, then read the place at once.
        await page.evaluate(() => new Promise((ok, no) => {
          let last = null, n = 0; const t0 = performance.now();
          const tick = () => {
            const q = window.__R().screenOfPawn('rogue', 0.8);
            if (q && last && Math.hypot(q.x - last.x, q.y - last.y) < 0.5) n++; else n = 0;
            last = q;
            if (n >= 8) return ok();
            if (performance.now() - t0 > 30000) return no(new Error('the view did not hold still'));
            requestAnimationFrame(tick);
          };
          tick();
        }));
        const p = await page.evaluate(() => window.__R().screenOfPawn('rogue', 0.8));
        if (!p) throw new Error('the rogue is not on screen');
        await page.evaluate(() => { window.__tapped = null; const R1 = window.__R(), orig = R1.onTap; R1.onTap = (h) => { window.__tapped = h?.id ?? null; orig(h); }; });
        await tapAt(page, touch, p.x, p.y);
        await wait(page, () => window.__tapped !== null, null, 10000);
        const got = await page.evaluate(() => window.__tapped);
        if (got !== 'rogue') throw new Error(`a tap on the rogue's model picked ${got}`);
      });
    } finally { await ctx.close(); }
  });
}

// `?models=off` is a page that draws pawns and fetches nothing of the models (the way to turn them off for a bug report).
async function off(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const ctx = await browser.newContext(opts);
    await ctx.addInitScript(HELP);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const urls = asked(page);
      await run.do('with ?models=off every creature is a pawn and nothing of the models is fetched', async () => {
        await open(page, `${url}?models=off`); await playSolo(page); await pin(page);
        await wait(page, () => window.__R().actors.size >= 10);
        await sleep(1500);
        const models = await page.evaluate(() => [...window.__R().actors.values()].filter((a) => a.pup).length);
        if (models) throw new Error(`${models} creatures have models`);
        if (urls.length) throw new Error(`fetched: ${urls.join(', ')}`);
      });
    } finally { await ctx.close(); }
  });
}

// The things that stand in a hex (docs/specs/model-packs.md, stage M4; #2220): a chest, a crate and a lit brazier put by the party are drawn with a table's models in place of
// their rings and posts, named under the pointer as before, and are markers again with the Models setting off.
const THINGS = {
  format: 'hextable-models', v: 1, id: 'smoke-things', name: 'Smoke things pack', version: 1,
  models: { chest: { file: 'chest.glb' }, torch: { file: 'torch.glb', turn: 90 } }, byObject: { chest: { closed: 'chest' }, brazier: 'torch' }, byObjectName: { Pew: 'chest' },
};
async function things(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, zip = Buffer.from(await writeModelZip({ manifest: THINGS, files: { 'chest.glb': SHIELD, 'torch.glb': TORCH } })).toString('base64');
    const ctx = await browser.newContext(opts, { pace: 'flow' });
    await ctx.addInitScript(HELP);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const drawn = () => page.evaluate(() => { const R1 = window.__R(); return { chosen: [...(R1.things?.chosen.keys() ?? [])].sort().join(), walls: R1.wallMesh.n, standIns: R1.standIns?.count ?? 0, flames: R1.flames.n }; });
      let markers;
      await run.do('the things are markers with no pack', async () => {
        await open(page, url); await playSolo(page); await pin(page);
        const added = await page.evaluate(() => {
          const h = window.hextable, map = h.state.map, f = h.state.entities.fighter.pos;
          h.dice.show = 'off'; h.act({ type: 'setting', key: 'autoEngage', value: false });
          const taken = new Set([...Object.values(h.state.entities).map((e) => `${e.pos.q},${e.pos.r}`), ...map.objects.map((o) => `${o.at.q},${o.at.r}`)]);
          const free = [[0, -2], [1, -2], [-1, -2], [2, -2], [0, -3], [1, -3], [-2, 0], [2, 0]].map(([q, r]) => ({ q: f.q + q, r: f.r + r })).filter((c) => map.levels[0].tiles[`${c.q},${c.r}`] && !taken.has(`${c.q},${c.r}`));
          const list = [['sm-chest', 'chest', 'closed'], ['sm-fire', 'brazier', 'lit'], ['sm-pew', 'crate', 'standing', 'Pew']];
          h.act({ type: 'mapEdit', ops: list.map(([id, def, state, name], i) => ({ op: 'object', object: { id, def, state, level: map.levels[0].id, at: free[i], ...(name ? { name } : {}) } })) });
          return h.state.map.objects.filter((o) => o.id.startsWith('sm-')).length;
        });
        if (added !== 3) throw new Error(`${added} things were put on the map`);
        await calm(page); await sleep(500);
        markers = await drawn();
        if (markers.chosen || markers.standIns) throw new Error(`with no pack: ${JSON.stringify(markers)}`);
      });
      await run.do('the pack loads: each thing is its model, the ring, post and bowl are gone, and a stand-in names it', async () => {
        const rep = await page.evaluate(async (b64) => window.hextable.models.load(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))), zip);
        if (!rep.ok) throw new Error(`not loaded: ${JSON.stringify(rep)}`);
        await wait(page, () => window.__R().things?.chosen.size === 3, null, 30000);
        await calm(page); await sleep(500);
        const got = await drawn();
        if (got.chosen !== 'sm-chest,sm-fire,sm-pew' || !(got.walls < markers.walls) || !got.standIns || !(got.flames < markers.flames)) throw new Error(`${JSON.stringify(got)} after ${JSON.stringify(markers)}`);
        await page.evaluate(() => { const R1 = window.__R(); R1.focus('fighter', true); R1.zoom(0.6); });
        await calm(page); await sleep(800);
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/models-things-${touch ? 'phone' : 'desktop'}.png` });
      });
      // #2415: a turned thing is drawn turned, the object's degrees added to the model's own (the torch's 90).
      await run.do('turning a thing turns its model', async () => {
        await page.evaluate(() => { const h = window.hextable; h.act({ type: 'mapEdit', ops: h.state.map.objects.filter((o) => o.id === 'sm-chest' || o.id === 'sm-fire').map((o) => ({ op: 'object', object: { ...o, turn: 120 } })) }); });
        await wait(page, () => { const t = window.__R().things; return t?.looks.get('sm-fire')?.turn === 210 && t.looks.get('sm-chest')?.turn === 120 && t.looks.get('sm-pew')?.turn === 0; });
        await calm(page); await sleep(800);
        // Each copy of the chest's file: the file's front (+Z) as it is drawn. The chest is turned 120 degrees; the pew, the same file, not at all.
        const fronts = await page.evaluate(() => { const held = [...window.__R().things.held.values()], out = []; for (const h of held) for (const p of h.parts) for (let i = 0; p.mesh && i < p.mesh.count; i++) { const m = p.mesh.instanceMatrix.array; out.push((Math.round((Math.atan2(m[i * 16 + 8], m[i * 16 + 10]) * 180) / Math.PI) + 360) % 360); } return [...new Set(out)].sort((a, b) => a - b); });
        if (fronts.join() !== '0,120,210') throw new Error(`the copies face ${fronts}`);
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/models-turned-${touch ? 'phone' : 'desktop'}.png` });
      });
      await run.do('Models off: the markers are back', async () => {
        await page.evaluate(() => window.__R().setModelsMode('off'));
        await calm(page); await sleep(500);
        const got = await drawn();
        if (got.chosen || got.standIns || got.walls !== markers.walls || got.flames !== markers.flames) throw new Error(`${JSON.stringify(got)} against ${JSON.stringify(markers)}`);
      });
    } finally { await ctx.close(); }
  });
}

// The DM's own pack in a solo game (docs/specs/model-packs.md, Decision 2 and 5; stage M2a): a small pack made here from the shipped CC0 files is loaded through the
// store (`window.hextable.models`), the wolf (no model in the theme's pack) is drawn with it, trimmed, turned and floated; a model it refuses is left out and named,
// so the goblins keep the theme's; a stored file that is no longer a model is a pawn, with no page error; Remove puts everything back.
const shipped = (p) => new Uint8Array(readFileSync(fileURLToPath(new URL(`../../assets/models/${p}`, import.meta.url))));
const CLIPS = { idle: 'Idle_A', walk: 'Walking_A', run: 'Running_A', hit: 'Hit_A', die: 'Death_A', attack: 'Throw', cast: 'Use_Item' };
const PACK = {
  format: 'hextable-models', v: 1, id: 'smoke-pack', name: 'Smoke pack', version: 1, defaults: { clips: CLIPS }, rigs: { medium: 'rig-medium.glb' },
  models: { wolf: { file: 'wolf.glb', rig: 'medium', scale: 0.8, turn: 90, height: 2 }, skel: { file: 'skel.glb', rig: 'medium' }, bad: { file: 'bad.glb' } },
  byId: { wolf: 'wolf', 'goblin-warrior': 'bad' }, byType: { undead: 'skel' },
};
const packZip = async () => Buffer.from(await writeModelZip({ manifest: PACK, files: { 'wolf.glb': shipped('kaykit-adventurers/Knight.glb'), 'skel.glb': shipped('kaykit-adventurers/Mage.glb'), 'bad.glb': shipped('quaternius-monsters/Big_Orc.glb'), 'rig-medium.glb': shipped('kaykit-rig-medium/Rig_Medium.glb') } })).toString('base64');

async function pack(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, zip = await packZip();
    const ctx = await browser.newContext(opts, { pace: 'flow' });
    await ctx.addInitScript(HELP);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      if (process.env.SMOKE_THROTTLE) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: +process.env.SMOKE_THROTTLE });
      const urls = asked(page);
      await run.do('a solo game with no pack draws the theme\'s models and the wolf as a pawn, and opens no model database', async () => {
        await open(page, url); await playSolo(page); await pin(page);
        await page.evaluate(() => { const h = window.hextable; h.dice.show = 'off'; h.act({ type: 'setting', key: 'autoEngage', value: false }); });
        await wait(page, () => { const R1 = window.__R(); return R1.actors.get('m1')?.pup?.id === 'goblin' && R1.actors.get('m5')?.pup?.id === 'skeleton'; }, null, 30000);
        const got = await page.evaluate(async () => ({ wolf: !!window.__R().actors.get('m4').pup, dbs: (await indexedDB.databases?.())?.map((d) => d.name) ?? [] }));
        if (got.wolf) throw new Error('the wolf has a model with no pack');
        if (got.dbs.includes('hextable-models')) throw new Error('the model database was opened with no pack');
      });
      await run.do('the pack loads: kept, one left out and named, files by hash in the store', async () => {
        const rep = await page.evaluate(async (b64) => window.hextable.models.load(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))), zip);
        if (!rep.ok) throw new Error(`not loaded: ${JSON.stringify(rep)}`);
        if (rep.kept.sort().join() !== 'skel,wolf') throw new Error(`kept ${rep.kept}`);
        if (rep.leftOut.length !== 1 || rep.leftOut[0].id !== 'bad' || !/separate file/.test(rep.leftOut[0].why.join(' '))) throw new Error(`left out ${JSON.stringify(rep.leftOut)}`);
      });
      await run.do('the wolf is drawn with the pack\'s model, trimmed to 80 %, turned 90 degrees and 2 ft off the ground; the goblins keep the theme\'s', async () => {
        await wait(page, () => window.__R().actors.get('m4')?.pup?.id?.startsWith('table:') && window.__R().actors.get('m1')?.pup?.id === 'goblin', null, 30000);
        await calm(page); await sleep(500);
        const w = await page.evaluate(() => {
          const R1 = window.__R(), U = Math.sqrt(3) / 5, a = R1.actors.get('m4'), p = a.pup, m = p.root.matrix.elements;
          return { ft: p.scale * p.entry.dim.h / U, turn: Math.atan2(m[8], m[0]) - Math.atan2(Math.sin(a.yaw), Math.cos(a.yaw)), dy: (m[13] - a.y) / U, skel: R1.actors.get('m5').pup?.id, def: p.def.scale };
        });
        if (Math.abs(w.ft - 4) > 0.06) throw new Error(`the wolf is ${w.ft.toFixed(2)} ft tall, not 4: ${JSON.stringify(w)}`);
        if (Math.abs(Math.abs(Math.sin(w.turn)) - 1) > 0.05) throw new Error(`the wolf is not turned a quarter: ${JSON.stringify(w)}`);
        if (Math.abs(w.dy - 2) > 0.1) throw new Error(`the wolf is ${w.dy.toFixed(2)} ft up, not 2: ${JSON.stringify(w)}`);
        if (!w.skel?.startsWith('table:')) throw new Error(`the skeleton is ${w.skel}`);
        if (urls.some((u) => /Knight\.glb|Mage\.glb/.test(u) && !/kaykit-adventurers/.test(u))) throw new Error(`a table file was fetched by address: ${urls.join(', ')}`);
        await page.evaluate(() => { const R1 = window.__R(); R1.focus('m4', true); R1.zoom(0.6); });
        await calm(page); await sleep(800);
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/models-pack-${touch ? 'phone' : 'desktop'}.png` });
      });
      await run.do('a stored file that is no longer a model is refused by lintGlb: its creature is a pawn, the rest still draw', async () => {
        await page.evaluate(async () => {
          const m = await window.hextable.models.manifest(), sha = m.manifest.models.skel.sha256;
          await new Promise((ok, no) => { const rq = indexedDB.open('hextable-models', 1); rq.onsuccess = () => { const tx = rq.result.transaction('files', 'readwrite'); tx.objectStore('files').put({ id: `glb:${sha}`, bytes: new Uint8Array(64).fill(7).buffer }); tx.oncomplete = ok; tx.onerror = () => no(tx.error); }; rq.onerror = () => no(rq.error); });
          await window.hextable.models.use();
        });
        await wait(page, () => { const R1 = window.__R(); return R1.tbl?.models?.state(R1.tbl.manifest.models.skel.sha256) === 'failed' && R1.actors.get('m4')?.pup?.id?.startsWith('table:'); }, null, 30000);
        await sleep(500);
        const got = await page.evaluate(() => { const R1 = window.__R(); return { skel: !!R1.actors.get('m5').pup, wolf: R1.actors.get('m4').pup?.id?.startsWith('table:') }; });
        if (got.skel || !got.wolf) throw new Error(`a refused file: ${JSON.stringify(got)}`);
      });
      await run.do('Remove empties the store and puts the theme\'s models back; the wolf is a pawn again', async () => {
        await page.evaluate(() => window.hextable.models.remove());
        await wait(page, () => { const R1 = window.__R(); return !R1.actors.get('m4').pup && R1.actors.get('m5').pup?.id === 'skeleton' && !R1.tbl; }, null, 30000);
        const left = await page.evaluate(() => window.hextable.models.manifest());
        if (left) throw new Error('the manifest is still stored');
      });
    } finally { await ctx.close(); }
  });
}

// The DM's panel, the Models setting and the cap on drawn models (stage M2b), in a real page: the panel is under DM tools, "Table file"; a zip is chosen through its file
// input; the report is read; Remove asks once; the setting turns every model off and on with no reload; and more creatures than the cap are pawns beyond it.
async function panel(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, zip = await packZip();
    const ctx = await browser.newContext(opts, { pace: 'flow' });
    await ctx.addInitScript(HELP);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      if (process.env.SMOKE_THROTTLE) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: +process.env.SMOKE_THROTTLE });
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/models-panel-${touch ? 'phone' : 'desktop'}-${n}.png` }); };
      const text = (sel) => page.evaluate((q) => document.querySelector(q)?.textContent ?? '', sel);
      const lines = (sel) => page.evaluate((q) => [...document.querySelectorAll(`${q} li`)].map((l) => l.textContent), sel);
      const box = (sel) => page.evaluate((q) => { const r = document.querySelector(q).getBoundingClientRect(); return { w: r.width, h: r.height, right: r.right, left: r.left }; }, sel);
      await run.do('the panel is not loaded until DM tools\' Advanced row is opened', async () => {
        await open(page, url); await playSolo(page); await pin(page);
        await page.evaluate(() => { const h = window.hextable; h.dice.show = 'off'; h.act({ type: 'setting', key: 'autoEngage', value: false }); });
        await wait(page, () => window.__R().actors.get('m1')?.pup?.id === 'goblin', null, 30000);
        const early = await page.evaluate(() => performance.getEntriesByType('resource').some((r) => /modelpanel\.js/.test(r.name)));
        if (early) throw new Error('modelpanel.js was fetched before the screen was opened');
        await openMenu(page, 'dm/file'); await openAdvanced(page);
        await wait(page, () => !document.getElementById('dm-models').hidden && document.getElementById('mp-status')?.textContent, null, 10000);
        if (!/No model pack is loaded/.test(await text('#mp-status'))) throw new Error(`the status says "${await text('#mp-status')}"`);
        if ((await page.locator('#mp-remove:visible').count()) !== 0) throw new Error('Remove is shown with no pack');
        await shot('1-empty');
      });
      await run.do('a zip is chosen: the report says how many load and which were left out and why; targets are 44 px; nothing runs off the screen', async () => {
        await page.setInputFiles('#mp-file', { name: 'smoke-pack.zip', mimeType: 'application/zip', buffer: Buffer.from(zip, 'base64') });
        await wait(page, () => /will load/.test(document.getElementById('mp-status').textContent), null, 30000);
        const st = await text('#mp-status');
        if (st !== 'Smoke pack (version 1): 2 models will load, 1 left out.') throw new Error(`status "${st}"`);
        const left = await lines('#mp-left');
        if (left.length !== 1 || !/^bad \(bad\.glb\) was left out: .*separate file/.test(left[0])) throw new Error(`left out: ${JSON.stringify(left)}`);
        for (const sel of ['#mp-choose', '#mp-remove']) { const b = await box(sel); if (b.h < 43.5 || b.w < 43.5) throw new Error(`${sel} is ${b.w}x${b.h}`); }
        const vw = page.viewportSize().width;
        for (const sel of ['#mp-status', '#mp-left', '#mp-choose', '#mp-remove']) { const b = await box(sel); if (b.right > vw + 0.5 || b.left < -0.5) throw new Error(`${sel} runs off the screen: ${JSON.stringify(b)}`); }
        await shot('2-loaded');
        await wait(page, () => window.__R().actors.get('m4')?.pup?.id?.startsWith('table:'), null, 30000).catch(async (e) => { throw new Error(`${e.message} ${await page.evaluate(() => { const R1 = window.__R(), t = R1.tbl; return JSON.stringify({ mode: R1.modelMode, tbl: !!t, cap: [...R1.capSet], states: t?.models ? [...t.models.entries].map(([k, v]) => [k.slice(0, 6), v.state, v.error]) : null, sheet: t?.sheet?.by }); })}`); });
        await page.evaluate(() => document.getElementById('dm-models').scrollIntoView({ block: 'start' }));
        await shot('2b-scrolled');
      });
      await run.do('Remove asks once: the first tap changes the button and keeps the pack, the second removes it', async () => {
        await page.click('#mp-remove');
        if (!/Tap again/.test(await text('#mp-remove'))) throw new Error('the first tap did not ask');
        if (!(await page.evaluate(() => !!window.__R().tbl))) throw new Error('the first tap removed the pack');
        // The question is not on a clock (a slow device must not lose it between two taps), and a tap anywhere else withdraws it.
        await sleep(5600);
        if (!/Tap again/.test(await text('#mp-remove'))) throw new Error('the question lapsed by itself');
        await page.evaluate(() => document.getElementById('mp-status').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true })));
        if (await text('#mp-remove') !== 'Remove') throw new Error('a tap elsewhere did not withdraw the question');
        await page.click('#mp-remove');
        if (!/Tap again/.test(await text('#mp-remove'))) throw new Error('the next tap did not ask again');
        // The last of the panel must be reachable: scroll whatever scrolls to its end, and the Remove button must then clear the dock at the foot of the screen.
        await page.evaluate(() => { for (let n = document.getElementById('mp-remove'); n; n = n.parentElement) if (n.scrollHeight > n.clientHeight + 1) n.scrollTop = n.scrollHeight; });
        await sleep(300);
        const clear = await page.evaluate(() => { const r = document.getElementById('mp-remove').getBoundingClientRect(), d = document.getElementById('btn-menu').getBoundingClientRect(); return { remove: [r.top, r.bottom], dock: d.top, vh: innerHeight, overlap: r.bottom > d.top && r.top < d.bottom && r.left < d.right && r.right > d.left }; });
        if (clear.remove[1] > clear.vh || clear.remove[0] < 0 || clear.overlap) throw new Error(`Remove cannot be reached or is under the dock: ${JSON.stringify(clear)}`);
        await shot('3-asking');
        await page.click('#mp-remove');
        await wait(page, () => /No model pack is loaded/.test(document.getElementById('mp-status').textContent) && !window.__R().tbl && !window.__R().actors.get('m4').pup, null, 15000);
        if (await page.evaluate(() => window.hextable.models.manifest())) throw new Error('the manifest is still stored');
        await page.setInputFiles('#mp-file', { name: 'junk.zip', mimeType: 'application/zip', buffer: Buffer.from('this is not a zip') });
        await wait(page, () => document.querySelectorAll('#mp-fail li').length > 0, null, 10000);
        await shot('4-refused');
      });
      await run.do('the Models setting turns every model off and on again, with no reload', async () => {
        await closeMenuSafe(page);
        await openMenu(page, 'table');
        await openFold(page, 'display').catch(() => {});
        await page.evaluate(() => { const s = document.getElementById('set-models'); s.value = 'off'; s.dispatchEvent(new Event('change', { bubbles: true })); });
        await wait(page, () => [...window.__R().actors.values()].every((a) => !a.pup) && window.__R().modelMode === 'off', null, 15000);
        await page.evaluate(() => { const s = document.getElementById('set-models'); s.value = 'on'; s.dispatchEvent(new Event('change', { bubbles: true })); });
        await wait(page, () => window.__R().actors.get('m1')?.pup?.id === 'goblin' && window.__R().actors.get('m5')?.pup?.id === 'skeleton', null, 30000);
        const kept = await page.evaluate(() => JSON.parse(localStorage.getItem('hextable.models')));
        if (kept !== 'on') throw new Error(`the device keeps "${kept}"`);
      });
      await run.do('more creatures than the cap: only the cap are models (12 on a phone, 40 on a desktop), the nearest to the camera\'s focus', async () => {
        await closeMenuSafe(page);
        await page.evaluate(() => { window.__same = { pup: window.__R().actors.get('fighter').pup, clips: [] }; });
        for (let i = 0; i < 8; i++) await spawnNear(page, 'goblin-warrior', { near: 'fighter', radius: 7, min: 1 }).catch(() => {});
        const cap = touch ? 12 : 40;
        await calm(page, 30000);
        await wait(page, (c) => { const R1 = window.__R(); const n = [...R1.actors.values()].filter((a) => a.pup).length; return n === Math.min(c, R1.capSet.size) && R1.capSet.size > 0; }, cap, 30000);
        const got = await page.evaluate(() => {
          const R1 = window.__R(), all = [...R1.actors].map(([id, a]) => ({ id, pup: !!a.pup, d: Math.hypot(a.x - R1.cam.x, a.z - R1.cam.z) }));
          const withModel = all.filter((x) => x.pup), without = all.filter((x) => !x.pup);
          return { models: withModel.length, total: all.length, farthestModel: Math.max(0, ...withModel.map((x) => x.d)), nearestPawn: Math.min(Infinity, ...without.filter((x) => R1.capSet.size && !R1.capSet.has(x.id) && x.id !== 'm4' ).map((x) => x.d)) };
        });
        if (got.models > cap) throw new Error(`${got.models} models, the cap is ${cap}`);
        // Working out the cap again (every half second, and at each governor step) never remakes the puppet of a creature that keeps its model, so a clip it plays is not dropped.
        const kept = await page.evaluate(async () => {
          const R1 = window.__R(), a = R1.actors.get('fighter'), p0 = window.__same.pup;
          const rebuilt = []; const was = R1.capSet.has('fighter');
          for (let i = 0; i < 4; i++) { R1.capAt = 1; await new Promise((x) => setTimeout(x, 600)); rebuilt.push(R1.actors.get('fighter').pup === p0); }
          return { was, rebuilt, same: R1.actors.get('fighter') === a };
        });
        if (!kept.was || kept.rebuilt.some((x) => !x) || !kept.same) throw new Error(`the hero's puppet was remade by the cap: ${JSON.stringify(kept)}`);
        if (touch && got.total > 12 && got.models !== 12) throw new Error(`a phone with ${got.total} creatures drew ${got.models} models`);
        if (got.nearestPawn < got.farthestModel * 0.85 - 0.01) throw new Error(`a pawn is nearer than a model: ${JSON.stringify(got)}`);
        await shot('5-cap');
      });
    } finally { await ctx.close(); }
  });
}
// Open and closed hands, and what they hold (#2128; model-packs.md, Decision 6), on a figure with both shapes and a sword, a shield and a torch made by code
// (packages/server/test/modelpack-fixtures.js): the fighter is that figure. Each change is one action of the game, and the hand is read off the drawn model.
const HANDS_PACK = {
  format: 'hextable-models', v: 1, id: 'hands-pack', name: 'Hands pack', version: 1, defaults: { clips: CLIPS }, rigs: { medium: 'rig-medium.glb' },
  models: { hero: { file: 'hero.glb', rig: 'medium' }, sword: { file: 'sword.glb' }, shield: { file: 'shield.glb' }, torch: { file: 'torch.glb' } },
  byClass: { fighter: 'hero' }, byItem: { longsword: 'sword', shield: 'shield', torch: 'torch' },
};
async function hands(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, files = { 'hero.glb': withHands(KNIGHT), 'sword.glb': SWORD, 'shield.glb': SHIELD, 'torch.glb': TORCH, 'rig-medium.glb': shipped('kaykit-rig-medium/Rig_Medium.glb') };
    const zip = Buffer.from(await writeModelZip({ manifest: HANDS_PACK, files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, new Uint8Array(v)])) })).toString('base64');
    const ctx = await browser.newContext(opts, { pace: 'flow' });
    await ctx.addInitScript(HELP);
    try {
      // What each hand of the fighter's model shows: "open" or "closed", and the item in it.
      await ctx.addInitScript(() => { window.__look = () => {
        const R1 = window.__R(), p = R1.actors.get('fighter')?.pup, m = R1.tbl?.manifest.models ?? {};
        if (!p?.hands) return 'no model';
        const name = (h) => (h ? Object.keys(m).find((k) => m[k].sha256 === h.id) : 'nothing');
        return ['l', 'r'].map((x) => { const h = p.hands[x], o = h.open?.visible, c = h.closed?.visible; return `${o === c ? 'BOTH' : c ? 'closed' : 'open'} ${name(p.held[x])}`; }).join(', ');
      }; });
      const page = await ctx.newPage();
      run.watch(page);
      if (process.env.SMOKE_THROTTLE) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: +process.env.SMOKE_THROTTLE });
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/models-hands-${touch ? 'phone' : 'desktop'}-${n}.png` }); };
      const near = async (yaw) => { await page.evaluate((y) => { const R1 = window.__R(); R1.focus('fighter', true); R1.cam.dist = 4.6; R1.cam.pitch = 0.42; R1.cam.yaw = R1.actors.get('fighter').yaw + y; R1.dirty = true; }, yaw); await sleep(400); };
      const becomes = async (want, why) => { await wait(page, (w) => window.__look() === w, want, 40000).catch(async () => { throw new Error(`${why}: ${await page.evaluate(() => window.__look())}, not ${want}; ${await page.evaluate(() => { const t = window.__R().tbl; return JSON.stringify([...(t?.models?.entries ?? [])].map(([k, v]) => [k.slice(0, 6), v.state, v.error])) + JSON.stringify(t?.sheet?.items ?? null) + !!t?.sheet; })}; hands ${await page.evaluate(() => JSON.stringify(window.hextable.state.entities.fighter.hands))}`); }); };
      const act = async (a) => { const r = await page.evaluate((x) => { const h = window.hextable, was = document.getElementById('toast')?.textContent; h.act(x); return { was, now: document.getElementById('toast')?.textContent }; }, a); await calm(page, 30000); return r; };
      await run.do('the fighter is the figure: the Shield in the left fist, the sword in the right', async () => {
        await open(page, url); await playSolo(page); await pin(page);
        await page.evaluate(() => { const h = window.hextable; h.dice.show = 'off'; h.act({ type: 'setting', key: 'autoEngage', value: false }); h.act({ type: 'setting', key: 'diceThrow', value: 'auto' }); });
        const rep = await page.evaluate(async (b64) => window.hextable.models.load(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))), zip);
        if (!rep.ok || rep.leftOut.length) throw new Error(`not loaded whole: ${JSON.stringify(rep)}`);
        await becomes('closed shield, closed sword', 'at first');
        await closePanels(page); await calm(page, 30000);
        await near(0.5); await shot('1-idle');
      });
      await run.do('stowed, the right hand opens and is empty; drawn, it closes on the sword; the left does not change', async () => {
        await act({ type: 'wield', actor: 'fighter', stow: 'longsword', free: true });
        await becomes('closed shield, open nothing', 'stowed');
        await near(0.5); await shot('2-stowed');
        await act({ type: 'wield', actor: 'fighter', draw: 'longsword', free: true });
        await becomes('closed shield, closed sword', 'drawn');
      });
      await run.do('the Shield put away opens the left hand; a lit torch takes it; put out, it is empty', async () => {
        await act({ type: 'shield', actor: 'fighter', on: false });
        await becomes('open nothing, closed sword', 'the Shield put away');
        await act({ type: 'setLight', actor: 'fighter', item: 'torch' });
        await becomes('closed torch, closed sword', 'the torch lit');
        await near(0.5); await shot('3-torch');
        await act({ type: 'setLight', actor: 'fighter', item: null });
        await becomes('open nothing, closed sword', 'the torch out');
        await act({ type: 'shield', actor: 'fighter', on: true });
        await becomes('closed shield, closed sword', 'the Shield taken up');
      });
      await run.do('in the middle of an attack clip a change shows at once, and the clip goes on', async () => {
        await page.evaluate(() => { const p = window.__R().actors.get('fighter').pup; p.once('attack'); });
        await wait(page, () => { const p = window.__R().actors.get('fighter').pup; return p.curKey === 'attack' && p.cur.time > 0.25; }, null, 10000);
        await near(0.5); await shot('4-attack');
        const r = await page.evaluate(() => {
          const h = window.hextable, p = window.__R().actors.get('fighter').pup; p.once('attack');
          const cur = p.cur, closed = () => p.hands.r.closed.visible && !p.hands.r.open.visible, before = closed();
          h.act({ type: 'wield', actor: 'fighter', stow: 'longsword', free: true });
          return { before, after: closed(), held: !!p.held.r, same: p.cur === cur, key: p.curKey };
        });
        await becomes('closed shield, open nothing', 'stowed in the attack');
        if (!r.before || !r.same || r.key !== 'attack') throw new Error(`the clip did not go on: ${JSON.stringify(r)}`);
        await act({ type: 'wield', actor: 'fighter', draw: 'longsword', free: true });
        await becomes('closed shield, closed sword', 'drawn again');
      });
      await run.do('a javelin with no file closes the hand on nothing; thrown, the hand opens', async () => {
        await act({ type: 'wield', actor: 'fighter', stow: 'longsword', free: true });
        await act({ type: 'wield', actor: 'fighter', draw: 'javelin', free: true });
        await becomes('closed shield, closed nothing', 'the javelin drawn');
        await placeBeside(page, 'fighter', 'm1'); await calm(page, 30000);
        await page.evaluate(() => window.hextable.act({ type: 'setHp', actor: 'm1', hp: 7 }));
        for (let i = 0; i < 60 && (await page.evaluate(() => window.hextable.state.entities.fighter.hands.includes('javelin'))); i++) {
          await page.evaluate(() => { const h = window.hextable, S = h.state, cur = S.encounter?.order[S.encounter.turn]?.id; if (h.waiting || h.timeline.busy()) return; if (S.entities.fighter.hp < 9) h.act({ type: 'setHp', actor: 'fighter', hp: 12 }); if (!S.encounter || cur === 'fighter') h.act({ type: 'attack', actor: 'fighter', target: 'm1', attack: 'javelin-thrown' }); else if (S.entities[cur]?.side === 'party') h.act({ type: 'endTurn', actor: cur }); });
          await sleep(500);
        }
        await becomes('closed shield, open nothing', 'thrown');
      });
      await run.do('it falls with the sword in hand by the DM\'s word, and at 0 Hit Points drops it: the hand opens, the Shield stays', async () => {
        await page.evaluate(() => { const h = window.hextable; if (h.state.encounter) h.act({ type: 'endEncounter' }); }); await calm(page, 30000);
        await act({ type: 'wield', actor: 'fighter', draw: 'longsword', free: true });
        await becomes('closed shield, closed sword', 'drawn before the fall');
        // The fall's clip with the sword still held, for the picture: the clip alone, no rule.
        await page.evaluate(() => { const p = window.__R().actors.get('fighter').pup; p.shot = null; p.go('die', { hold: true }); });
        await sleep(1500);
        const off = await page.evaluate(() => { const p = window.__R().actors.get('fighter').pup; return { key: p.curKey, r: p.hands.r.slot.position.length(), l: p.hands.l.slot.position.length() }; });
        if (off.key !== 'die' || Math.abs(off.r - 0.112) > 0.01 || Math.abs(off.l - 0.112) > 0.01) throw new Error(`what it holds left the hand in the fall: ${JSON.stringify(off)}`);
        await near(0.5); await page.evaluate(() => { window.__R().cam.pitch = 0.8; window.__R().dirty = true; }); await sleep(300); await shot('5-fall');
        await act({ type: 'harm', actor: 'fighter', amount: await page.evaluate(() => window.hextable.state.entities.fighter.hp + (window.hextable.state.entities.fighter.tempHp ?? 0)) });
        await becomes('closed shield, open nothing', 'dropped');
        await shot('6-dropped');
      });
      await run.do('Remove takes the items away with the figure', async () => {
        await page.evaluate(() => window.hextable.models.remove());
        await wait(page, () => { const R1 = window.__R(), p = R1.actors.get('fighter').pup; return !R1.tbl && p?.id === 'barbarian' && !p.held.l && !p.held.r; }, null, 30000);
      });
    } finally { await ctx.close(); }
  });
}
// #2423, a small pack made here: two gargoyles take different models of one list, a named action plays its own move from a real attack and a real breath, and whoever stands on a
// cart is drawn at its deck's height.
const ACTS_PACK = {
  format: 'hextable-models', v: 1, id: 'smoke-acts', name: 'Smoke actions pack', version: 1, defaults: { clips: CLIPS }, rigs: { medium: 'rig-medium.glb' }, times: { Use_Item: { hit: 0.5 } },
  models: { garg: { file: 'garg.glb', rig: 'medium', actions: { claw: 'Use_Item' } }, owl: { file: 'owl.glb', rig: 'medium', actions: { claw: 'Use_Item' } },
    drake: { file: 'drake.glb', rig: 'medium', actions: { 'poison-breath': 'Use_Item' } }, cart: { file: 'cart.glb', deck: 2 } },
  byId: { gargoyle: ['garg', 'owl'], 'adult-green-dragon': 'drake' }, byObject: { cart: 'cart' },
};
async function actions(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, knight = shipped('kaykit-adventurers/Knight.glb'), mage = shipped('kaykit-adventurers/Mage.glb');
    const zip = Buffer.from(await writeModelZip({ manifest: ACTS_PACK, files: { 'garg.glb': knight, 'owl.glb': mage, 'drake.glb': shipped('kaykit-adventurers/Barbarian.glb'), 'cart.glb': new Uint8Array(SHIELD), 'rig-medium.glb': shipped('kaykit-rig-medium/Rig_Medium.glb') } })).toString('base64');
    const ctx = await browser.newContext(opts, { pace: 'flow' });
    await ctx.addInitScript(HELP);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const clipOf = (id) => page.evaluate((x) => window.__R().actors.get(x)?.pup?.cur?.getClip().name, id);
      let ids;
      await run.do('two gargoyles take different models of the list; the hero on the cart is drawn at its deck', async () => {
        await open(page, url); await playSolo(page); await pin(page);
        await page.evaluate(() => { const h = window.hextable; h.dice.show = 'off'; for (const [key, value] of [['autoEngage', false], ['diceThrow', 'auto'], ['strikeFirst', 'all']]) h.act({ type: 'setting', key, value }); });
        const rep = await page.evaluate(async (b64) => window.hextable.models.load(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))), zip);
        if (!rep.ok || rep.leftOut.length) throw new Error(`not loaded whole: ${JSON.stringify(rep)}`);
        // The cart first: a phone draws a thing only with what the creatures' models leave of its share, and a thing drawn as its marker lifts nobody.
        const before = await page.evaluate(() => window.__R().actors.get('fighter').lift ?? 0);
        await page.evaluate(() => { const h = window.hextable, map = h.state.map; h.act({ type: 'mapEdit', ops: [{ op: 'object', object: { id: 'sm-cart', def: 'cart', state: 'standing', level: map.levels[0].id, at: { q: h.state.entities.fighter.pos.q, r: h.state.entities.fighter.pos.r } } }] }); });
        const put = await page.evaluate(() => !!window.hextable.state.map.objects.find((o) => o.id === 'sm-cart'));
        if (!put) throw new Error(`no cart: ${await page.evaluate(() => document.getElementById('toast')?.textContent)}`);
        await wait(page, () => { const R1 = window.__R(), a = R1.actors.get('fighter'); return Math.abs((a.lift ?? 0) - (2 * Math.sqrt(3)) / 5) < 0.01; }, null, 30000)
          .catch(async () => { throw new Error(`lift ${await page.evaluate(() => JSON.stringify([window.__R().actors.get('fighter').lift, window.__R().decks?.map((d) => [d.id, d.lift]), window.__R().things?.has('sm-cart'), window.__R().things?.budget, window.hextable.state.entities.fighter.pos]))}, was ${before}`); });
        ids = [await spawnNear(page, 'gargoyle', { near: 'fighter' }), await spawnNear(page, 'gargoyle', { near: 'fighter' }), await spawnNear(page, 'adult-green-dragon', { near: 'wizard' })];
        await wait(page, (list) => list.every((id) => window.__R().actors.get(id)?.pup?.id?.startsWith('table:')), ids, 40000);
        const got = await page.evaluate((list) => list.map((id) => window.__R().actors.get(id).pup.id), ids);
        if (got[0] === got[1]) throw new Error(`both gargoyles are ${got[0]}`);
        await page.evaluate((id) => { const R1 = window.__R(); R1.focus(id, true); R1.zoom(0.7); }, ids[0]);
        await calm(page); await sleep(800);
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/models-actions-${touch ? 'phone' : 'desktop'}.png` });
      });
      await run.do('a gargoyle\'s Claw plays its own move, and the dragon\'s breath plays its own; a phone plays the one attack', async () => {
        const want = touch ? 'Throw' : 'Use_Item';
        for (const [i, action] of [[0, 'claw'], [2, 'poison-breath']]) {
          await calm(page, 30000);
          const said = await page.evaluate(({ id, action }) => {
            const h = window.hextable, who = action === 'claw' ? 'fighter' : 'wizard', cur = h.state.encounter?.order[h.state.encounter.turn]?.id;
            if (h.state.encounter && cur !== id) h.act({ type: 'endEncounter' });
            h.act(action === 'claw' ? { type: 'attack', actor: id, target: who, attack: action } : { type: 'act', actor: id, action, hex: { q: h.state.entities[who].pos.q, r: h.state.entities[who].pos.r } });
            return document.getElementById('toast')?.textContent;
          }, { id: ids[i], action });
          await wait(page, ({ id, clip }) => window.__R().actors.get(id)?.pup?.cur?.getClip().name === clip, { id: ids[i], clip: want }, 20000)
            .catch(async () => { throw new Error(`${action}: ${await clipOf(ids[i])}, not ${want}; ${said}; ${await page.evaluate(() => JSON.stringify(window.hextable.played?.slice(-6).map((p) => p.type ?? p.ev?.type ?? p)))}`); });
        }
      });
    } finally { await ctx.close(); }
  });
}
const closeMenuSafe = async (page) => { try { await closePanels(page); } catch { /* it was shut */ } };

// Registered in scripts/smoke.mjs as SMOKE_ONLY=models.
export default async function (browser, url) {
  await models(browser, url, 'creature models at 1280x800', { viewport: { width: 1280, height: 800 } });
  await models(browser, url, 'creature models at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await pack(browser, url, 'a DM\'s model pack at 1280x800', { viewport: { width: 1280, height: 800 } });
  await pack(browser, url, 'a DM\'s model pack at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await things(browser, url, 'the things on the map drawn with models at 1280x800', { viewport: { width: 1280, height: 800 } });
  await things(browser, url, 'the things on the map drawn with models at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await panel(browser, url, 'the DM\'s model panel, setting and cap at 1280x800', { viewport: { width: 1280, height: 800 } });
  await panel(browser, url, 'the DM\'s model panel, setting and cap at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await hands(browser, url, 'open and closed hands, and held items, at 1280x800', { viewport: { width: 1280, height: 800 } });
  await hands(browser, url, 'open and closed hands, and held items, at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await actions(browser, url, 'named actions, several models and a deck at 1280x800', { viewport: { width: 1280, height: 800 } });
  await actions(browser, url, 'named actions, several models and a deck at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await off(browser, url, 'models off at 1280x800', { viewport: { width: 1280, height: 800 } });
}
