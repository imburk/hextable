import { pathToFileURL } from 'node:url';
import { ROOT, sleep, scenario, wait, state, open, playSolo, tapAt, onCanvas, closePanels, panelTab, chip, tapDie, waitShown, openMenu, closeMenu } from './lib.mjs';

// ---------- Teleportation Circle, client (issue #967, spec C4) ----------
// A world of two places (the keep and the tavern, each with a permanent circle and a sigil) is built here with the rules, the game saved in the browser's solo slot, and the page started on it: the party is at the keep and the
// wizard has been given the tavern's sigil by the DM. The spell sheet names the circle (by place and circle), two taps put the portal on two touching cells, the die casts it (the slot is spent, two portal objects stand, the
// clock moved a minute), a member of the party walks into one and the table follows them to the tavern; the Turns screen says where the others are. SMOKE_SHOTS saves screenshots.
// (The tavern was visited before the cast, so the crossing needs no map from the world pack: solo plays no pack's maps yet, DEBT W78 (1).)
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];

async function saved() {
  const R = (f) => import(pathToFileURL(`${ROOT}packages/rules/src/${f}`));
  const [{ apply }, { newGame }, { loadWorld, indexOf, storedWorld }, { riverPack }] = await Promise.all([R('engine.js'), R('scenario.js'), R('worldpack.js'), import(pathToFileURL(`${ROOT}packages/rules/test/fixtures/world-pack.js`))]);
  const p = riverPack(), DM = { role: 'dm', userId: 'local' };
  for (const [node, sigil] of [['tavern', 'Sun over wave'], ['keep', 'Three owls']]) {
    const m = p.maps[p.nodes.find((n) => n.id === node).map], at = m.starts[0];
    m.objects.push({ id: 'ring', def: 'teleportation-circle', at: { q: at.q, r: at.r }, level: 'ground', state: 'inscribed' });
    m.entries.push({ id: 'circle', name: 'The circle', kind: 'circle', object: 'ring', sigil });
    m.starts.push({ q: at.q, r: at.r, level: 'ground', entry: 'circle' });
  }
  const r = loadWorld(p);
  if (!r.ok) throw new Error(`the world pack: ${r.problems?.join(' | ')}`);
  const s = newGame({ seed: 3 }), ok = (x) => { if (!x.ok) throw new Error(x.error); };
  ok(apply(s, { type: 'worldIndex', index: indexOf(storedWorld(r.pack, {}), r.hash) }, DM));
  ok(apply(s, { type: 'setting', key: 'autoEngage', value: false }, DM));
  ok(apply(s, { type: 'loadMap', node: 'tavern', entry: 'door', map: structuredClone(p.maps['tavern-map']) }, DM));
  ok(apply(s, { type: 'loadMap', node: 'keep', entry: 'gate', map: structuredClone(p.maps['keep-map']) }, DM));
  Object.assign(s.entities.wizard, { level: 9, spells: [...s.entities.wizard.spells, 'teleportation-circle'], slots: { ...s.entities.wizard.slots, 5: 2 }, slotsMax: { ...s.entities.wizard.slotsMax, 5: 2 } });
  ok(apply(s, { type: 'sigil', who: 'wizard', node: 'tavern', entry: 'circle' }, DM));
  ok(apply(s, { type: 'place', actor: 'wizard', to: { q: -8, r: 3 } }, DM));
  return JSON.stringify(s);
}

export default async function portal(browser, url) {
  const game = await saved();
  for (const [name, opts] of SIZES) {
    await scenario(`Teleportation Circle at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage();
        run.watch(page);
        const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/portal-${n}-${touch ? 'phone' : 'desktop'}.png` }); };
        const view = () => page.evaluate(() => { const h = window.hextable, hl = (h.R.inner ?? h.R).hl; return { hint: document.getElementById('hint-text')?.textContent, die: document.getElementById('btn-menu').classList.contains('waiting'), mode: h.mode.kind, cells: (h.mode.cells ?? []).length, area: hl.area?.length ?? 0, bad: !!hl.areaBad }; });
        const aim = (h) => page.evaluate(async (t) => {
          const G = (await import('./shared/grid.js')).gridOf(window.hextable.state.map), R = window.hextable.R, w = G.toWorld(t);
          R.cam.x = w.x; R.cam.z = w.z; R.cam.goal = null; R.cam.dist = 18;
        }, h);
        const tapHex = async (h) => {
          await aim(h);
          await sleep(600);
          const pt = await page.evaluate((t) => window.hextable.R.screenOf(t), h);
          if (!pt || !(await onCanvas(page, pt.x, pt.y))) throw new Error(`hex ${JSON.stringify(h)} is not on screen where a tap can reach it: ${JSON.stringify(pt)}`);
          await tapAt(page, touch, pt.x, pt.y);
        };
        const idle = () => wait(page, () => !window.hextable.timeline.busy(), null, 20000);
        const portals = () => state(page, (S) => S.map.objects.filter((o) => o.def === 'portal').map((o) => ({ at: `${o.at.q},${o.at.r}`, state: o.state })));
        let wiz;

        await run.do('the keep, a wizard who knows the tavern\'s sigil, the party together (no split line)', async () => {
          await open(page, url);
          await page.evaluate((g) => localStorage.setItem('hextable.solo', g), game);
          await page.reload();
          await waitShown(page, '#lobby');
          await playSolo(page);
          await wait(page, () => window.hextable.state.place === 'keep');
          wiz = await state(page, (S) => S.entities.wizard.name);
          await closePanels(page);
          await openMenu(page, 'turns'); await sleep(400);
          const t = await page.evaluate(() => { const e = document.getElementById('tr-split'); return { hidden: e.hidden, text: e.textContent }; });
          await closeMenu(page);
          if (!t.hidden) throw new Error(`a split line with the party together: ${JSON.stringify(t)}`);
          await chip(page, wiz);
        });

        await run.do('the spell sheet names the circle by place and circle, and the hint asks for the cell', async () => {
          await panelTab(page, 'spells');
          await page.click('#ap-spells [data-row="spell:teleportation-circle"]');
          await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'teleportation-circle');
          await sleep(400);
          const opts = await page.evaluate(() => [...document.querySelectorAll('#ap-choices [data-ch="dest"]')].map((b) => b.textContent.replace(/\s+/g, ' ').trim()));
          if (opts.length !== 1 || !/The circle, /.test(opts[0]) || /Sun over wave/.test(opts[0])) throw new Error(`the circles on the sheet: ${JSON.stringify(opts)}`);
          await shot('1-sheet');
          await closePanels(page);
          const v = await view();
          if (v.die || !/The circle, .*tap the cell/.test(v.hint)) throw new Error(`hint: ${JSON.stringify(v)}`);
        });

        await run.do('two taps put the portal on two touching cells; nothing is sent before the die', async () => {
          await tapHex({ q: -9, r: 3 });
          await wait(page, () => window.hextable.mode.cells?.length === 1);
          await tapHex({ q: -9, r: 4 });
          await wait(page, () => window.hextable.mode.cells?.length === 2);
          const v = await view();
          if (!v.die || !/2 cells/.test(v.hint) || v.area !== 2 || v.bad) throw new Error(`two cells: ${JSON.stringify(v)}`);
          if ((await portals()).length) throw new Error('a portal was made before the die');
          await shot('2-two-cells');
        });

        await run.do('the die casts it: two portals stand, a slot is spent, the minute has passed', async () => {
          await idle();
          const before = await state(page, (S) => ({ slots: S.entities.wizard.slots[5], clock: S.clock }));
          await tapDie(page, touch);
          await wait(page, () => window.hextable.state.map.objects.filter((o) => o.def === 'portal').length === 2, null, 15000);
          await idle();
          const p = await portals(), after = await state(page, (S) => ({ slots: S.entities.wizard.slots[5], clock: S.clock, fx: S.effects.some((x) => x.portal) }));
          if (p.length !== 2 || p.some((o) => o.state !== 'open') || after.slots !== before.slots - 1 || after.clock !== before.clock + 1 || !after.fx) throw new Error(`cast: ${JSON.stringify([p, before, after])}`);
          await wait(page, () => window.hextable.mode.kind !== 'spell', null, 8000);
          await aim({ q: -9, r: 3 }); await sleep(800);
          await shot('3-cast');
        });

        await run.do('a member of the party walks in: the table follows to the tavern and the Turns screen says where the others are', async () => {
          await page.evaluate(async () => {
            const h = window.hextable, who = Object.values(h.state.entities).find((e) => e.side === 'party' && e.name !== 'x' && e.id === 'fighter'), o = h.state.map.objects.find((x) => x.def === 'portal');
            await h.act({ type: 'place', actor: who.id, to: { q: o.at.q - 1, r: o.at.r } });
          });
          await idle();
          await page.evaluate(() => { const h = window.hextable, o = h.state.map.objects.find((x) => x.def === 'portal'); return h.act({ type: 'move', actor: 'fighter', to: o.at }); });
          await wait(page, () => window.hextable.state.place === 'tavern', null, 20000);
          await idle();
          await sleep(500);
          await openMenu(page, 'turns'); await sleep(500);
          const t = await page.evaluate(() => { const e = document.getElementById('tr-split'); return { hidden: e.hidden, text: e.textContent }; });
          await shot('4-split');
          await closeMenu(page);
          if (t.hidden || !/^3 of the party are at /.test(t.text)) throw new Error(`split line: ${JSON.stringify(t)}`);
        });
      } finally { await ctx.close(); }
    });
  }
}
