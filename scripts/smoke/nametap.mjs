import { sleep, scenario, wait, open, playSolo, tapAt, panelTab, closePanels, viewStill } from './lib.mjs';

// ---------- #1881: a creature's name and bar are part of the creature for a tap ----------
// At a low tilt the ray of a tap on a foe's name goes over its head and down to the ground behind it (or meets the foe behind). A name that is drawn counts as part of its creature, at that creature's distance from the eye
// (packages/client/tilepick.js `takeName`), where a creature is what the tap is for. A meadow with a wizard (Ria: Magic Missile and a shortbow), a gnoll warrior (A) and a bugbear warrior (B) standing straight behind it along the view, the fight begun
// and Ria's turn. At 390x844 with touch and at 1280x800: (1) with Magic Missile armed, a tap on A's name chooses A, where without the rule the same tap meets nothing of A; (2) a tap on A's bar likewise; (6) with the shortbow armed, a tap on A's name attacks A; (3) a tap on A's name at
// the pixels where B's body is drawn goes to A, the nearer; (4) a tap on B's body where no name is stays B's; (5) with nothing armed, a tap on the ground drawn under A's name moves Ria there, and
// a drag that starts on the name pans the map; (7, #1884) with the shortbow armed, a tap on A's name at the pixels where B's body is drawn sends nothing, marks A and asks ("Attack A, not B? Tap again."), a tap on bare ground takes it back, the same tap twice attacks A; a tap on a foe's body clear of every name, and on A's name with no other body or label under it, attack at once. (Where each case happens is found by asking the page: the labels' own boxes and the renderer's raw hit; the valley is a meadow laid for it.)
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 };
const DESK = { viewport: { width: 1280, height: 800 } };

const boxOf = (page, name, part) => page.evaluate(([n, part]) => {
  const el = [...document.querySelectorAll('#labels .label')].find((l) => l.querySelector('span')?.textContent.trim() === n);
  const t = part === 'bar' ? el?.querySelector('.bar') : el?.querySelector('span');
  if (!t || !t.getClientRects().length) return null;
  const r = t.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height };
}, [name, part]);
// The hint bar of an armed aim grows over the top of the map, and on a phone the view is framed again for it: the gnoll's name is brought down, by moving the look-at point along the view, until it is clear of the bar.
const lower = async (page, name) => {
  for (let i = 0; i < 30; i++) {
    const b = await boxOf(page, name, 'name'), hb = await page.evaluate(() => { const h = document.getElementById('hint'); return h && !h.hidden ? h.getBoundingClientRect().bottom : 0; });
    if (b && b.y > hb + 24) return;
    await page.evaluate(async () => { const I = window.hextable.R.inner ?? window.hextable.R, up = I.screenAxes().up; I.cam.goal = null; I.cam.distGoal = null; I.cam.x += up[0] * 0.4; I.cam.z += up[1] * 0.4; });
    await viewStill(page).catch(() => {}); await sleep(120);
  }
};
const arm = async (page, row, name) => {
  const spell = row.startsWith('spell:');
  await page.evaluate(() => window.hextable.select(Object.values(window.hextable.state.entities).find((e) => e.name === 'Ria').id)); await panelTab(page, spell ? 'spells' : 'attacks');
  await page.click(`#ap-${spell ? 'spells' : 'attacks'} [data-row="${row}"]`); await wait(page, (k) => window.hextable.mode.kind === k, spell ? 'spell' : 'attack');
  // The view is framed again for the bar over the map and moves for some frames after: it is waited for before the name is looked for and again before anything reads where things are drawn, or a point read is stale by the time it is tapped.
  await closePanels(page); await viewStill(page); if (name) { await lower(page, name); await viewStill(page); }
};
const disarm = async (page) => { const c = await page.$('#hint-cancel'); if (c && (await c.isVisible())) await c.click(); await wait(page, () => window.hextable.mode.kind === 'move'); };
const picked = (page) => page.evaluate(() => window.hextable.mode.picked ?? []);
const strikes = (page, k) => page.evaluate((k) => window.hextable.state.timeline.slice(k).filter((e) => e.type === 'attack').map((e) => e.target), k);
const mark = (page) => page.evaluate(() => window.hextable.state.timeline.length);
// The raw hit of a tap at a point, as the renderer reports it, and whether the page under it is the map (the labels take no pointer events).
const rawAt = (page, x, y) => page.evaluate(([x, y]) => {
  const I = window.hextable.R.inner ?? window.hextable.R; let got = null; const old = I.onTap; I.onTap = (h) => { got = h; };
  try { I.tapAt(x, y, 'touch'); } finally { I.onTap = old; }
  return { map: document.elementFromPoint(x, y)?.id === 'gl', id: got?.id ?? null, none: !!got?.none, hex: got?.hex ?? null, named: (got?.named ?? []).map((n) => n.id), far: got?.far ?? null, labels: got?.named ?? [] };       // `far`, `labels`: which label the point is inside of (`exact`), for a failure's message
}, [x, y]);
const centre = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 });

async function run1(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const { large, ...ctxOpts } = opts, touch = !!opts.hasTouch, phone = opts.viewport.width <= 600, ctx = await browser.newContext(ctxOpts);
    if (large) await ctx.addInitScript(() => { try { localStorage.setItem('hextable.uiSize', JSON.stringify('large')); } catch { /* none */ } });       // the replay KT24 was at 390 wide with Large text
    try {
      const page = await ctx.newPage(); run.watch(page);
      const ids = {}; let nameA, nameB, nameC, hero;
      const idle = () => wait(page, () => window.hextable.waiting === 0 && !window.hextable.timeline.busy(), null, 20000);
      await run.do('a meadow, Ria with Magic Missile and a shortbow, a gnoll warrior, a bugbear warrior straight behind it along the view and a goblin warrior to the side; the fight begun and Ria\'s turn', async () => {
        await open(page, url); await playSolo(page); await sleep(1500);
        await page.evaluate(async () => {
          const h = window.hextable, o = {}, N = 14; document.getElementById('dm-auto').checked = false;
          for (let q = -N; q <= N; q++) for (let r = Math.max(-N, -q - N); r <= Math.min(N, -q + N); r++) o[`${q},${r}`] = { t: 'grass' };
          const { newMap } = await import('./shared/map.js'), D = await import('./shared/derive.js');
          await h.act({ type: 'loadMap', map: newMap({ id: 'meadow', name: 'Meadow', starts: [{ q: 0, r: 0 }], levels: [{ id: 'ground', name: 'Ground', z: 0, tiles: o }] }) });
          h.act({ type: 'addCharacter', record: D.derive({ name: 'Ria', class: 'wizard', level: 3, abilities: { str: 8, dex: 14, con: 14, int: 17, wis: 12, cha: 10 }, skills: [], weapons: ['shortbow'], spells: ['magic-missile'] }).record, at: { q: 0, r: 8, z: 0 } });
        });
        await wait(page, () => window.hextable.state.map.id === 'meadow' && Object.values(window.hextable.state.entities).some((e) => e.name === 'Ria'));
        hero = await page.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.name === 'Ria').id);
        await page.evaluate(async ([hero, phone]) => {
          const h = window.hextable, G = (await import('./shared/grid.js')).gridOf(h.state.map), I = h.R.inner ?? h.R, wait = (ms) => new Promise((r) => setTimeout(r, ms));
          for (const e of Object.values(h.state.entities)) if (e.side === 'foe') h.act({ type: 'remove', actor: e.id });
          Object.values(h.state.entities).filter((e) => e.side === 'party' && e.id !== hero).forEach((e, i) => h.act({ type: 'place', actor: e.id, to: { q: -12 + i, r: 10, z: 0 } }));
          await wait(400);
          // A is at the middle, B two hexes behind it along the screen's up (the way the camera looks), Ria four in front of it
          const A = { q: 0, r: 0 }, aw = G.toWorld(A), w1 = G.toWorld({ q: 1, r: 0 }), step = Math.hypot(w1.x - aw.x, w1.z - aw.z), up = I.screenAxes().up;
          const at = (k, side = 0) => G.fromWorld(aw.x + up[0] * k * step + I.screenAxes().right[0] * side * step, aw.z + up[1] * k * step + I.screenAxes().right[1] * side * step), b = at(2), me = at(-2), cc = at(0, phone ? 2 : 3);
          h.act({ type: 'place', actor: hero, to: { q: me.q, r: me.r, z: 0 } }); await wait(300);
          h.act({ type: 'spawn', monster: 'gnoll-warrior', at: { q: A.q, r: A.r, z: 0 } }); await wait(300);
          h.act({ type: 'spawn', monster: 'bugbear-warrior', at: { q: b.q, r: b.r, z: 0 } }); await wait(300);
          h.act({ type: 'spawn', monster: 'goblin-warrior', at: { q: cc.q, r: cc.r, z: 0 } }); await wait(300);
        }, [hero, phone]);
        await wait(page, () => Object.values(window.hextable.state.entities).filter((e) => e.side === 'foe').length === 3);
        for (const [id, name] of await page.evaluate(() => Object.values(window.hextable.state.entities).filter((e) => e.side === 'foe').map((e) => [e.id, e.name]))) { if (/Gnoll/.test(name)) { ids.a = id; nameA = name; } else if (/Bugbear/.test(name)) { ids.b = id; nameB = name; } else { ids.c = id; nameC = name; } }
        await page.evaluate(() => window.hextable.act({ type: 'startEncounter', center: { q: 0, r: 0, z: 0 } }));
        await wait(page, () => window.hextable.state.encounter, null, 8000);
        for (let i = 0; i < 30; i++) {
          const cur = await page.evaluate(() => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id; });
          if (cur === hero) break;
          await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur); await idle();
        }
        await idle();
      });
      await run.do('a low tilt, the view on the gnoll, Ria in front of it and the bugbear behind', async () => {
        await page.evaluate(async ([phone, a]) => {
          const h = window.hextable, I = h.R.inner ?? h.R, G = (await import('./shared/grid.js')).gridOf(h.state.map), w = G.toWorld(h.state.entities[a].pos), up = I.screenAxes().up, step = Math.hypot(G.toWorld({ q: 1, r: 0 }).x - G.toWorld({ q: 0, r: 0 }).x, G.toWorld({ q: 1, r: 0 }).z - G.toWorld({ q: 0, r: 0 }).z);
          I.cam.x = w.x + up[0] * 2.5 * step; I.cam.z = w.z + up[1] * 2.5 * step; I.cam.goal = null; I.cam.distGoal = null; I.cam.yawGoal = null; I.cam.pitch = 0.55; I.cam.dist = phone ? 20 : 17;
        }, [phone, ids.a]);
        await viewStill(page).catch(() => {}); await sleep(900);
        for (const n of [nameA, nameB]) if (!(await boxOf(page, n, 'name'))) throw new Error(`no name drawn for ${n}`);
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-nametap-1.png` });
      });
      await run.do('Magic Missile armed: a tap on the gnoll\'s name chooses the gnoll, where the ray of the same tap met no body of its own', async () => {
        await arm(page, 'spell:magic-missile', nameA);
        const p = centre(await boxOf(page, nameA, 'name')), raw = await rawAt(page, p.x, p.y);
        if (!raw.map) throw new Error(`the name is not over the map: ${JSON.stringify({ p, raw })}`);
        if (raw.id === ids.a) throw new Error(`the scenario cannot show the rule: the ray met the gnoll anyway: ${JSON.stringify(raw)}`);
        if (!raw.named.includes(ids.a)) throw new Error(`the renderer does not say the tap is on the gnoll's name: ${JSON.stringify({ raw, ids, p, boxes: await page.evaluate(() => { const R = window.hextable.R.inner ?? window.hextable.R; return [...R.actors].map(([id, a]) => [id, a.boxes, a.fade, a.above, a.unseen]); }) })}`);
        await tapAt(page, touch, p.x, p.y);
        await wait(page, (a) => (window.hextable.mode.picked ?? []).includes(a), ids.a, 5000).catch(async () => { throw new Error(`the name did not choose the gnoll: raw ${JSON.stringify(raw)}, picked ${JSON.stringify(await picked(page))}, toast "${await page.evaluate(() => document.getElementById('toast')?.textContent)}"`); });
        const got = await picked(page); if (got.length !== 1) throw new Error(`picked ${JSON.stringify(got)}`);
      });
      await run.do('the same with the bar: a tap on the gnoll\'s Hit Point bar chooses the gnoll', async () => {
        await disarm(page); await arm(page, 'spell:magic-missile', nameA);
        await viewStill(page);       // `lower` returns at once where the name is already clear of the bar, with the view perhaps still moving, and the bar is only a few pixels tall
        const bar = await boxOf(page, nameA, 'bar'); if (!bar) throw new Error('the gnoll has no bar drawn');
        const p = centre(bar), raw = await rawAt(page, p.x, p.y);
        if (!raw.map || raw.id === ids.a || !raw.named.includes(ids.a)) throw new Error(`the scenario cannot show the rule: ${JSON.stringify(raw)}`);
        await page.evaluate(() => { const I = window.hextable.R.inner ?? window.hextable.R, old = I.onTap; I.onTap = (h) => { I.onTap = old; window.__barTap = { at: h.at, id: h.id ?? null, far: h.far ?? null, labels: h.named ?? [] }; return old(h); }; });       // what the real tap met, for the message
        await tapAt(page, touch, p.x, p.y);
        await wait(page, (a) => (window.hextable.mode.picked ?? []).includes(a), ids.a, 5000).catch(async () => { throw new Error(`the bar did not choose the gnoll: raw ${JSON.stringify(raw)}, tap ${JSON.stringify(await page.evaluate(() => window.__barTap ?? null))}, point ${JSON.stringify(p)}, bar now ${JSON.stringify(await boxOf(page, nameA, 'bar'))}, picked ${JSON.stringify(await picked(page))}`); });
      });
      await run.do('a tap on the gnoll\'s name where the bugbear\'s body is drawn behind it chooses the gnoll, the nearer', async () => {
        await disarm(page); await arm(page, 'spell:magic-missile', nameA);
        const b = await boxOf(page, nameA, 'name'); let found = null;
        for (let y = Math.floor(b.y) + 1; y < b.y + b.h && !found; y += 2) for (let x = Math.floor(b.x) + 1; x < b.x + b.w; x += 2) {
          const raw = await rawAt(page, x, y);
          if (raw.map && raw.id === ids.b && raw.named[0] === ids.a) { found = { x, y, raw }; break; }
        }
        if (!found) throw new Error('no pixel of the gnoll\'s name has the bugbear\'s body under it: the scenario cannot show the rule');
        await tapAt(page, touch, found.x, found.y);
        await wait(page, () => (window.hextable.mode.picked ?? []).length === 1, null, 5000);
        const got = await picked(page); if (got[0] !== ids.a) throw new Error(`the tap chose ${JSON.stringify(got)}, not the gnoll ${ids.a}: ${JSON.stringify(found)}`);
      });
      await run.do('a tap on the goblin\'s body, clear of every name, is still the goblin', async () => {
        await disarm(page); await arm(page, 'spell:magic-missile', nameA);
        const line = await page.evaluate((bid) => { const bd = (window.hextable.R.inner ?? window.hextable.R).bodyOf(bid); return bd ? [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8].map((t) => ({ x: bd.x + (bd.head.x - bd.x) * t, y: bd.y + (bd.head.y - bd.y) * t })) : []; }, ids.c);
        let found = null; const tried = [];
        for (const q of line) { const raw = await rawAt(page, q.x, q.y); tried.push([Math.round(q.x), Math.round(q.y), raw.map, raw.id, raw.named]); if (raw.map && raw.id === ids.c && !raw.named.length) { found = q; break; } }
        if (!found) throw new Error(`no point of the goblin's body is clear of the names: ${JSON.stringify({ c: ids.c, tried })}`);
        await tapAt(page, touch, found.x, found.y);
        await wait(page, () => (window.hextable.mode.picked ?? []).length === 1, null, 5000);
        const got = await picked(page); if (got[0] !== ids.c) throw new Error(`the tap chose ${JSON.stringify(got)}, the goblin is ${ids.c} (the gnoll ${ids.a}) at ${JSON.stringify(found)}`);
      });
      await run.do('nothing armed: a tap on the ground drawn under the goblin\'s name is a move\'s (it moves Ria, or asks as a move does); a name does not catch it', async () => {
        await disarm(page);
        const cur = await page.evaluate((h) => window.hextable.state.entities[h].pos, hero);
        const b = await boxOf(page, nameC, 'name'); let found = null;
        for (let y = Math.floor(b.y) + 1; y < b.y + b.h && !found; y += 2) for (let x = Math.floor(b.x) + 1; x < b.x + b.w; x += 3) {
          const raw = await rawAt(page, x, y);
          if (raw.map && !raw.id && raw.hex && raw.named.includes(ids.c)) { found = { x, y, hex: raw.hex }; break; }
        }
        if (!found) throw new Error('no pixel of the goblin\'s name has bare ground under it');
        const k = await mark(page); await tapAt(page, touch, found.x, found.y);
        // what a tap on bare ground does in a fight: Ria goes, or the table asks first (an Opportunity Attack, too far); what it never does is take the name for the goblin (select it, offer to attack it, choose it)
        await wait(page, ([k]) => window.hextable.state.timeline.slice(k).some((e) => e.type === 'moved') || !!document.getElementById('toast')?.textContent && !document.getElementById('toast').hidden, [k], 6000).catch(() => {});
        const seen = await page.evaluate(([k, hero]) => ({ toast: document.getElementById('toast')?.hidden ? '' : document.getElementById('toast')?.textContent ?? '', moved: window.hextable.state.timeline.slice(k).some((e) => e.type === 'moved' && e.id === hero), struck: window.hextable.state.timeline.slice(k).some((e) => e.type === 'attack' && e.actor === hero), selected: window.hextable.selected ?? null, kind: window.hextable.mode.kind }), [k, hero]);
        if (seen.struck || seen.kind !== 'move' || /Selected |tap again to attack|ft away|Move closer/.test(seen.toast)) throw new Error(`the tap on the ground under the name was taken for the goblin: ${JSON.stringify({ found, seen })}`);
        if (!seen.moved && !/Opportunity Attack|Tap again to go|reach|far|speed|Move|move/.test(seen.toast)) throw new Error(`the tap on the ground under the name did nothing a move does: ${JSON.stringify({ found, seen })}`);
        await idle();
      });
      await run.do('a drag that starts on a name pans the map as a drag anywhere does', async () => {
        const p = centre(await boxOf(page, nameA, 'name')), cam = () => page.evaluate(() => { const c = (window.hextable.R.inner ?? window.hextable.R).cam; return { x: c.x, z: c.z }; }), before = await cam();
        if (touch) {
          const cdp = await ctx.newCDPSession(page), pt = (x, y) => [{ x, y, id: 1 }];
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt(p.x, p.y) });
          for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pt(p.x - 12 * i, p.y + 6 * i) });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
        } else {
          await page.mouse.move(p.x, p.y); await page.mouse.down();
          for (let i = 1; i <= 6; i++) await page.mouse.move(p.x - 12 * i, p.y + 6 * i);
          await page.mouse.up();
        }
        await sleep(300);
        const after = await cam();
        if (Math.hypot(after.x - before.x, after.z - before.z) < 0.5) throw new Error(`the map did not pan: ${JSON.stringify({ before, after })}`);
      });
      // #1884 (replay KT24): the shortbow goes on the tap itself, so a tap that a name took from another creature's body is asked first. The same view: the gnoll's name is drawn over the bugbear's body.
      const view = async () => {
        await page.evaluate(async (a) => { const h = window.hextable, I = h.R.inner ?? h.R, G = (await import('./shared/grid.js')).gridOf(h.state.map), w = G.toWorld(h.state.entities[a].pos), up = I.screenAxes().up, step = Math.hypot(G.toWorld({ q: 1, r: 0 }).x - G.toWorld({ q: 0, r: 0 }).x, G.toWorld({ q: 1, r: 0 }).z - G.toWorld({ q: 0, r: 0 }).z); I.cam.x = w.x + up[0] * 2.5 * step; I.cam.z = w.z + up[1] * 2.5 * step; I.cam.goal = null; I.cam.pitch = 0.55; }, ids.a);
        await viewStill(page).catch(() => {}); await sleep(700);
      };
      const hint = () => page.evaluate(() => { const h = document.getElementById('hint'); return h && !h.hidden ? h.querySelector('#hint-text')?.textContent ?? '' : ''; });
      const newTurn = async () => {
        await disarm(page);
        for (let i = 0; i < 30; i++) {
          const cur = await page.evaluate(() => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id; });
          await page.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur); await idle();
          if ((await page.evaluate(() => { const S = window.hextable.state; return S.encounter?.order[S.encounter.turn]?.id; })) === hero) break;
        }
        await idle();
      };
      const scan = async (box, ok) => {       // the first pixel of a box (or of a list of points) whose raw hit `ok` accepts
        const pts = Array.isArray(box) ? box : []; if (!pts.length) for (let y = Math.floor(box.y) + 1; y < box.y + box.h; y += 2) for (let x = Math.floor(box.x) + 1; x < box.x + box.w; x += 2) pts.push({ x, y });
        for (const q of pts) { const raw = await rawAt(page, q.x, q.y); if (raw.map && ok(raw)) return { x: q.x, y: q.y, raw }; }
        return null;
      };
      let doubtAt = null;
      await run.do('the shortbow armed (the view put back on the gnoll): a tap on the gnoll\'s name where the bugbear\'s body is drawn behind it sends nothing, marks the gnoll and says "Attack Gnoll, not Bugbear? Tap again."', async () => {
        await view(); await arm(page, 'atk:shortbow', nameA);
        doubtAt = await scan(await boxOf(page, nameA, 'name'), (raw) => raw.id === ids.b && raw.named[0] === ids.a);
        if (!doubtAt) throw new Error('no pixel of the gnoll\'s name has the bugbear\'s body under it: the scenario cannot show the doubt');
        const k = await mark(page); await tapAt(page, touch, doubtAt.x, doubtAt.y);
        await wait(page, () => /, not .*\?/.test(document.getElementById('hint-text')?.textContent ?? ''), null, 5000).catch(async () => { throw new Error(`the first tap did not ask: hint "${await hint()}", raw ${JSON.stringify(doubtAt.raw)}`); });
        await sleep(600);
        const said = await hint(), sent = await strikes(page, k), marked = await page.evaluate(() => [...document.querySelectorAll('#labels .label.keymark span')].map((x) => x.textContent.trim()));
        if (sent.length) throw new Error(`the first tap sent an attack: ${JSON.stringify(sent)}`);
        const want = new RegExp(`^Attack ${nameA}, not ${nameB}\\? ${touch ? 'Tap again\\.' : 'Click again, or press Enter\\.'}$`);
        if (!want.test(said)) throw new Error(`the question reads "${said}", not ${want}`);
        if (!marked.includes(nameA)) throw new Error(`the gnoll is not marked: ${JSON.stringify(marked)}`);
        const box = await page.evaluate(() => { const h = document.getElementById('hint-text'), r = document.createRange(); r.selectNodeContents(h); const tops = [...new Set([...r.getClientRects()].map((x) => Math.round(x.top)))]; return { lines: tops.length, tops, w: h.getBoundingClientRect().width }; });       // the rows the text is drawn on (the bar is zoomed at Large, so a height over a line height misleads)
        if (phone && box.lines > 2) throw new Error(`the question takes ${box.lines} lines at 390 wide: ${JSON.stringify(box)}`);
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? (opts.large ? 'phone-large' : 'phone') : 'desktop'}-nametap-doubt.png` });
      });
      await run.do('a tap elsewhere (bare ground) takes the question back, and the mark with it; nothing was sent', async () => {
        const k = await mark(page), g = await scan(Array.from({ length: 30 }, (_, i) => ({ x: 20 + (i % 6) * 12, y: 300 + Math.floor(i / 6) * 50 })), (raw) => !raw.id && !raw.named.length && !!raw.hex);
        if (!g) throw new Error('no bare ground to tap');
        await tapAt(page, touch, g.x, g.y);
        await wait(page, () => !/, not .*\?/.test(document.getElementById('hint-text')?.textContent ?? ''), null, 5000).catch(async () => { throw new Error(`the question stayed: "${await hint()}"`); });
        const marked = await page.evaluate(() => document.querySelectorAll('#labels .label.keymark').length), sent = await strikes(page, k);
        if (marked || sent.length) throw new Error(`mark ${marked}, attacks ${JSON.stringify(sent)}`);
      });
      await run.do('the same tap again asks again, and the tap after it attacks the gnoll, once', async () => {
        const k = await mark(page); await tapAt(page, touch, doubtAt.x, doubtAt.y);
        await wait(page, () => /, not .*\?/.test(document.getElementById('hint-text')?.textContent ?? ''), null, 5000);
        if ((await strikes(page, k)).length) throw new Error('the first tap sent');
        await tapAt(page, touch, doubtAt.x, doubtAt.y);
        await wait(page, ([k]) => window.hextable.state.timeline.slice(k).some((e) => e.type === 'attack'), [k], 8000).catch(async () => { throw new Error(`the second tap did not attack: hint "${await hint()}"`); });
        const got = await strikes(page, k); if (got.length !== 1 || got[0] !== ids.a) throw new Error(`the attack went to ${JSON.stringify(got)}, the gnoll is ${ids.a}`);
        await idle();
      });
      await run.do('a new turn, the bow armed: a tap on a foe\'s body, clear of every name, attacks that foe at once', async () => {
        await newTurn(); await view(); await arm(page, 'atk:shortbow', nameA);
        let found = null, who = null;
        for (const id of [ids.b, ids.a, ids.c]) {
          const line = await page.evaluate((bid) => { const bd = (window.hextable.R.inner ?? window.hextable.R).bodyOf(bid); return bd ? [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8].map((t) => ({ x: bd.x + (bd.head.x - bd.x) * t, y: bd.y + (bd.head.y - bd.y) * t })) : []; }, id);
          found = await scan(line, (raw) => raw.id === id && !raw.named.length); if (found) { who = id; break; }
        }
        if (!found) throw new Error('no point of any foe\'s body is clear of the names: the scenario cannot show the rule');
        const k = await mark(page); await tapAt(page, touch, found.x, found.y);
        await wait(page, ([k]) => window.hextable.state.timeline.slice(k).some((e) => e.type === 'attack'), [k], 8000).catch(async () => { throw new Error(`no attack from one tap on a body: hint "${await hint()}"`); });
        const got = await strikes(page, k); if (got.length !== 1 || got[0] !== who) throw new Error(`the attack went to ${JSON.stringify(got)}, the body tapped is ${who}`);
        await idle();
      });
      await run.do('a new turn, the bow armed: a tap on the gnoll\'s name where no other body or name is under it attacks the gnoll at once', async () => {
        await newTurn(); await view(); await arm(page, 'atk:shortbow', nameA);
        const found = await scan(await boxOf(page, nameA, 'name'), (raw) => !raw.id && raw.named.length === 1 && raw.named[0] === ids.a);
        if (!found) throw new Error('no pixel of the gnoll\'s name has bare ground under it and no other label: the scenario cannot show the rule');
        const k = await mark(page); await tapAt(page, touch, found.x, found.y);
        await wait(page, ([k]) => window.hextable.state.timeline.slice(k).some((e) => e.type === 'attack'), [k], 8000).catch(async () => { throw new Error(`no attack from a tap on the name: raw ${JSON.stringify(found.raw)}, hint "${await hint()}"`); });
        const got = await strikes(page, k); if (got.length !== 1 || got[0] !== ids.a) throw new Error(`the attack went to ${JSON.stringify(got)}, the gnoll is ${ids.a}`);
        await idle();
      });
      // #1897 (replay KT25): the "up 5 ft" tag of a flying foe is a button drawn over its name and its bar, and a tap on it used to select the foe, which put the armed attack away without a word. The bugbear is lifted 5 ft.
      const tagOf = (name) => page.evaluate((nm) => {
        const l = [...document.querySelectorAll('#labels .label')].find((x) => x.querySelector('span')?.textContent.trim() === nm), a = l?.querySelector('.alt'); if (!a || a.hidden || !a.getClientRects().length) return null;
        const r = a.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, hb = document.getElementById('hint'), hbot = hb && !hb.hidden ? hb.getBoundingClientRect().bottom : 0;
        return { x, y, on: document.elementFromPoint(x, y) === a, clear: y > hbot + 6 && x > 4 && x < innerWidth - 4, text: a.textContent };
      }, name);
      const lift = () => page.evaluate(() => { const I = window.hextable.R.inner ?? window.hextable.R; for (const e of Object.values(I.state.entities)) if (e.side === 'foe' && e.hp > 0 && !e.dead) e.pos = { ...e.pos, z: 5 }; I.setState(I.state, [], { instant: true }); });       // the foes are drawn 5 ft up (the tag shows "up 5 ft"): the picture's own copy of the state, the engine's is not touched
      const flier = async (alone = false) => { for (const [id, nm] of [[ids.b, nameB], [ids.a, nameA], [ids.c, nameC]]) { const t = await page.evaluate((i) => !!window.hextable.state.entities[i] && window.hextable.state.entities[i].hp > 0, id) && await tagOf(nm); if (t?.on && t.clear) { const over = await page.evaluate(([x, y, id]) => { const I = window.hextable.R.inner ?? window.hextable.R, h = I.hitAt(x, y, 'touch'); return (h.id && h.id !== id) || (h.named ?? []).some((n) => n.id !== id); }, [t.x, t.y, id]); if (!over || !alone) return { id, nm, ...t }; } } return null; };       // `alone`: a tag with no other creature under its point (a tap there is plain); else any
      const keptAim = (kind) => page.evaluate(([hero, kind]) => ({ sel: document.getElementById('c-name')?.textContent.trim(), kind: window.hextable.mode.kind, hero: window.hextable.state.entities[hero].name, toast: document.getElementById('toast')?.hidden ? '' : document.getElementById('toast')?.textContent ?? '' }), [hero, kind]);
      await run.do('foes 5 ft up, the shortbow armed: a tap on the height tag of a flier attacks it (the tag lies over its name and bar), and Ria stays selected', async () => {
        await newTurn(); await view(); await lift();
        await arm(page, 'atk:shortbow', nameA); await sleep(500);
        const tag = await flier(true);
        if (!tag) throw new Error(`no height tag can be tapped in this view: ${JSON.stringify(await Promise.all([nameA, nameB, nameC].map(tagOf)))}`);
        const k = await mark(page); await tapAt(page, touch, tag.x, tag.y);
        await wait(page, ([k]) => window.hextable.state.timeline.slice(k).some((e) => e.type === 'attack'), [k], 8000).catch(async () => { throw new Error(`a tap on the tag did not attack: ${JSON.stringify({ tag, now: await keptAim(), hint: await hint() })}`); });
        const got = await strikes(page, k); if (got.length !== 1 || got[0] !== tag.id) throw new Error(`the attack went to ${JSON.stringify(got)}, the tag is ${tag.nm}'s (${tag.id})`);
        await idle(); const now = await keptAim(); if (now.sel !== now.hero) throw new Error(`the selection left Ria: ${JSON.stringify(now)}`);
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? (opts.large ? 'phone-large' : 'phone') : 'desktop'}-nametap-tag.png` });
      });
      // #1897: a tag lies over a name, a bar and often another foe's body, and the bow goes on the tap: where the point is also on another foe the bow may be aimed at, the tap is asked first as a name over a body is (#1884).
      await run.do('foes 5 ft up, the shortbow armed: a tap on a tag that lies over another foe\'s body or label sends nothing and asks "Attack X, not Y? Tap again."; the same tap again attacks X', async () => {
        await newTurn(); await view(); await lift(); await arm(page, 'atk:shortbow', nameA); await sleep(500);
        const nameOf = (i) => page.evaluate((i) => window.hextable.state.entities[i]?.name, i);
        let found = null;
        for (const [id, nm] of [[ids.a, nameA], [ids.b, nameB], [ids.c, nameC]]) {
          const t = await tagOf(nm); if (!t?.on || !t.clear) continue;
          const raw = await page.evaluate(([x, y]) => { const I = window.hextable.R.inner ?? window.hextable.R, h = I.hitAt(x, y, 'touch'); return { id: h.id ?? null, named: (h.named ?? []).map((n) => n.id) }; }, [t.x, t.y]);
          const other = raw.id && raw.id !== id ? raw.id : raw.named.find((n) => n !== id);
          if (other && [ids.a, ids.b, ids.c].includes(other)) { found = { id, nm, t, other }; break; }
        }
        if (!found) throw new Error('no foe\'s tag lies over another foe in this view: the scenario cannot show the doubt');
        const k = await mark(page); await tapAt(page, touch, found.t.x, found.t.y);
        await wait(page, () => /, not .*\?/.test(document.getElementById('hint-text')?.textContent ?? ''), null, 5000).catch(async () => { throw new Error(`the first tap on the tag did not ask: ${JSON.stringify({ found, hint: await hint(), struck: await strikes(page, k), sel: await keptAim() })}`); });
        const said = await hint(), sent = await strikes(page, k), other = await nameOf(found.other);
        if (sent.length) throw new Error(`the first tap sent an attack: ${JSON.stringify(sent)}`);
        const want = new RegExp(`^Attack ${found.nm}, not ${other}\\? ${touch ? 'Tap again\\.' : 'Click again, or press Enter\\.'}$`);
        if (!want.test(said)) throw new Error(`the question reads "${said}", not ${want}`);
        await tapAt(page, touch, found.t.x, found.t.y);
        await wait(page, ([k]) => window.hextable.state.timeline.slice(k).some((e) => e.type === 'attack'), [k], 8000).catch(async () => { throw new Error(`the second tap did not attack: hint "${await hint()}"`); });
        const got = await strikes(page, k); if (got.length !== 1 || got[0] !== found.id) throw new Error(`the attack went to ${JSON.stringify(got)}, the tag is ${found.nm}'s (${found.id})`);
        await idle();
      });
      await run.do('a new turn, Magic Missile armed: a tap on the flier\'s tag chooses it, the aim stays and Ria stays selected; a tap on no creature says so and the aim still stays; a selection that leaves Ria is one tap from Back to Ria with Magic Missile armed again', async () => {
        await newTurn(); await view(); await lift(); await arm(page, 'spell:magic-missile', nameA); await sleep(500);
        const tag = await flier(); if (!tag) throw new Error(`no height tag can be tapped in this view: ${JSON.stringify(await Promise.all([nameA, nameB, nameC].map(tagOf)))}`);
        await tapAt(page, touch, tag.x, tag.y);
        await wait(page, (b) => (window.hextable.mode.picked ?? []).includes(b), tag.id, 5000).catch(async () => { throw new Error(`the tag did not choose ${tag.nm}: ${JSON.stringify({ tag, picked: await picked(page), now: await keptAim() })}`); });
        let now = await keptAim(); if (now.kind !== 'spell' || now.sel !== now.hero) throw new Error(`after the tag: ${JSON.stringify(now)}`);
        const g = await scan(Array.from({ length: 30 }, (_, i) => ({ x: 20 + (i % 6) * 12, y: 300 + Math.floor(i / 6) * 50 })), (raw) => !raw.id && !raw.named.length && !!raw.hex);
        if (!g) throw new Error('no bare ground to tap');
        await tapAt(page, touch, g.x, g.y); await sleep(600); now = await keptAim();
        if (now.kind !== 'spell') throw new Error(`a tap on the ground put Magic Missile away: ${JSON.stringify(now)}`);
        // the selection leaves Ria (the Turns list, a symbol on the arc): the die, whose ring is lit on her turn, is one tap back to her with the aim that was lost armed again (#2020, T1b: it took the place of "Back to Ria")
        await page.evaluate((f) => window.hextable.select(f), tag.id); await sleep(400);
        const back = () => page.evaluate(() => { const d = document.getElementById('btn-menu'), r = d.getBoundingClientRect(); return { lit: d.classList.contains('turn'), home: window.hextable.home, h: r.height, w: r.width, kind: window.hextable.mode.kind, sel: document.getElementById('c-name')?.textContent.trim(), turnLine: !!document.getElementById('turn-go') }; });
        const off = await back(); if (!off.lit || off.home !== 'sheet' || off.turnLine || off.sel === 'Ria') throw new Error(`no way back to Ria by the die: ${JSON.stringify(off)}`);
        if (touch && (off.h < 44 || off.w < 44)) throw new Error(`the way back is ${off.w}x${off.h}`);
        if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? (opts.large ? 'phone-large' : 'phone') : 'desktop'}-nametap-back.png` });
        if (touch) await page.locator('#btn-menu').tap({ timeout: 5000 }); else await page.click('#btn-menu');
        await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.state.entities[window.hextable.state.encounter.order[window.hextable.state.encounter.turn].id].name === 'Ria', null, 5000).catch(async () => { throw new Error(`the way back did not arm Magic Missile for Ria: ${JSON.stringify(await back())} ${JSON.stringify(await keptAim())}`); });
        now = await keptAim(); if (now.sel !== now.hero || (now.picked?.length ?? 0)) throw new Error(`after the way back: ${JSON.stringify(now)}`);
        await disarm(page);
      });
    } finally { await ctx.close(); }
  });
}

export default async function nametap(browser, url) {
  await run1(browser, url, 'a name and a bar are part of the creature for a tap, at 390x844 with touch', PHONE);
  await run1(browser, url, 'a name and a bar are part of the creature for a tap, at 1280x800', DESK);
}

// The third run is a registry entry of its own (nametap-large.mjs, #2155).
export async function large(browser, url) {
  await run1(browser, url, 'a name and a bar are part of the creature for a tap, at 390x844 with touch and Large text', { ...PHONE, large: true });
}
