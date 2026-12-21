import { scenario, wait, state, shown, open, playSolo, sleep, waitShown, closeMenu, openTab, spotsFor, setPace, calm, foeRun } from './lib.mjs';

// ---------- the DM's monster finder (#673) ----------
// Above the "Add ..." buttons: a search box (name or type), a CR filter and the last six monsters added at this table. Checked at 1280x800 with a
// mouse and at 390x844 with touch, with the phone's keyboard taking half the screen.
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }) : null);
const names = (page) => page.$$eval('#dm-spawn [data-monster]', (b) => b.map((x) => x.textContent.replace(/^Add /, '')));
const count = (page) => page.$$eval('#dm-spawn [data-monster]', (b) => b.length);
const recents = (page) => page.$$eval('.sf-recent [data-recent]', (b) => b.map((x) => x.textContent));
const press = (page, touch, sel) => (touch ? page.tap(sel) : page.click(sel));
const typeIn = async (page, text) => { await page.fill('.sf-q', text); await sleep(80); };

async function solo(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide', ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); run.watch(page);
      await run.do('the DM tab has a search box, five CR buttons and no recent row yet, over the whole list, which flows in the page (no window of its own, #2021)', async () => {
        await open(page, url); await playSolo(page); await openTab(page, 'dm');
        await page.locator('.spawn-find').scrollIntoViewIfNeeded();
        for (const s of ['.sf-q', '.sf-bands']) if (!(await shown(page, s))) throw new Error(`${s} is not showing`);
        if ((await page.$$('.sf-band')).length !== 5) throw new Error('not five CR buttons');
        if (await shown(page, '.sf-recent')) throw new Error('a recent row with nothing added');
        if ((await count(page)) < 300) throw new Error(`only ${await count(page)} buttons with nothing asked`);
        const own = await page.$eval('#dm-spawn', (e) => ({ h: e.getBoundingClientRect().height, o: getComputedStyle(e).overflowY, more: e.scrollHeight - e.clientHeight }));
        if (own.o === 'auto' || own.o === 'scroll' || own.more > 1 || own.h < 400) throw new Error(`the list is ${own.h}px tall with overflow ${own.o}: it must flow in the page, with no scroll bar of its own`);
        if (touch) for (const s of ['.sf-q', '.sf-band', '#dm-spawn button']) { const r = await page.$eval(s, (e) => { const b = e.getBoundingClientRect(); return [b.width, b.height]; }); if (r[1] < 44) throw new Error(`${s} is ${r[1]}px tall`); }
        await shot(page, `spawn-${tag}-1-list`);
      });
      // #1738: the monster search has an id and a label of its own, apart from the Give panel's item search; the Map screen's list names each room and the foes standing in it.
      await run.do('the monster box has its own id and label, the item search another; each room of the map lists the foes standing in it, read from the state', async () => {
        const ids = await page.evaluate(() => { const m = document.getElementById('dm-monster-search'), g = document.getElementById('gv-q'); return { m: !!m && m.matches('.sf-q'), label: m ? [...m.labels].map((l) => l.textContent) : [], gv: g?.getAttribute('aria-label') ?? '', same: m === g }; });
        if (!ids.m || ids.same || ids.label.join() !== 'Monster to add' || !/item/i.test(ids.gv) || /monster/i.test(ids.gv)) throw new Error(`the two search boxes: ${JSON.stringify(ids)}`);
        await page.evaluate(() => window.hextable.act({ type: 'mapEdit', ops: [
          { op: 'region', region: { id: 'camp', name: 'Goblin camp', level: 'ground', hexes: ['4,-1', '5,-2', '5,0', '6,-1', '3,-1'], revealed: true } },
          { op: 'region', region: { id: 'crypt', name: 'The crypt', level: 'ground', hexes: ['0,-9', '1,-10', '0,-10'] } }] }));
        await wait(page, () => document.querySelectorAll('#dm-places .rf-room').length === 2);
        const rooms = await page.$$eval('#dm-places .rf-room', (rs) => rs.map((r) => [r.querySelector('b').textContent, r.querySelector('.rf-foes').textContent]));
        const want = await state(page, (S) => Object.values(S.entities).filter((e) => e.side !== 'party').map((e) => e.name));
        const got = rooms.flatMap(([, f]) => f.split(', '));
        if (rooms[0][0] !== 'Goblin camp' || rooms[1][0] !== 'The crypt' || !/Goblin Warrior 1/.test(rooms[0][1]) || !/Skeleton 1/.test(rooms[1][1]) || got.length !== want.length || want.some((n) => !got.includes(n))) throw new Error(`rooms and foes: ${JSON.stringify(rooms)} of ${want}`);
        await page.locator('#dm-places-box').scrollIntoViewIfNeeded();
        if (touch) for (const b of await page.$$('#dm-places .rf-room button')) { const r = await b.boundingBox(); if (r.height < 44) throw new Error(`a Reveal button is ${r.height}px tall`); }
        const over = await page.evaluate(() => { const b = document.getElementById('dm-places-box'); return b.scrollWidth - b.clientWidth; });
        if (over > 1) throw new Error(`the rooms list scrolls sideways by ${over}px`);
        await shot(page, `spawn-${tag}-1b-rooms`);
        await page.evaluate(() => window.hextable.act({ type: 'mapEdit', ops: [{ op: 'unregion', id: 'camp' }, { op: 'unregion', id: 'crypt' }] }));      // the pass goes on with the valley as it was
        await wait(page, () => !window.hextable.state.map.regions.length);
      });
      // #1735: a phone's keyboard cannot be raised in headless Chromium, so `window.visualViewport` is replaced by one half the window's height (what a keyboard leaves),
      // which is all keepAboveKeyboard reads. At 1280x800 the same sums run, with the window as the one that is short.
      await run.do('with the keyboard up (a visible window of half the height) the page scrolls so the first result shows above it, the list has no scroll bar of its own; it lets go after the box does', async () => {
        await page.evaluate(() => { const vv = Object.assign(new EventTarget(), { height: Math.round(innerHeight / 2), width: innerWidth, offsetTop: 0, offsetLeft: 0, scale: 1 }); window.__vv = vv; Object.defineProperty(window, 'visualViewport', { configurable: true, value: vv }); });
        await page.focus('.sf-q'); await sleep(150);
        await page.evaluate(() => window.__vv.dispatchEvent(new Event('resize')));
        await wait(page, () => document.getElementById('dm-spawn').classList.contains('kb-room'));
        await sleep(1000);                                     // the box's own scrolls to the top have run
        const k = await page.evaluate(() => { const l = document.getElementById('dm-spawn'), r = l.getBoundingClientRect(), b = l.querySelector('button').getBoundingClientRect(), q = document.getElementById('dm-monster-search').getBoundingClientRect(), vb = window.__vv.height; return { bottom: Math.round(r.bottom), top: Math.round(r.top), h: Math.round(r.height), first: Math.round(b.bottom), box: Math.round(q.top), vb }; });
        if (k.first > k.vb || k.h < 100 || k.box < 0) throw new Error(`the first result is not above the keyboard: ${JSON.stringify(k)}`);
        if (await page.$eval('#dm-spawn', (e) => { const o = getComputedStyle(e).overflowY; return o === 'auto' || o === 'scroll' || e.scrollHeight > e.clientHeight + 1; })) throw new Error('the list has a scroll bar of its own while the keyboard is up');
        await page.evaluate(() => document.activeElement.blur()); await sleep(700);
        const after = await page.evaluate(() => ({ cls: document.getElementById('dm-spawn').classList.contains('kb-room'), var: document.getElementById('dm-spawn').style.getPropertyValue('--kb-room') }));
        if (after.cls || after.var) throw new Error(`the list kept its room after the box let go: ${JSON.stringify(after)}`);
        await page.evaluate(() => { delete window.visualViewport; delete window.__vv; });
        await shot(page, `spawn-${tag}-1b-keyboard`);
      });
      await run.do('a search finds a name, a part of a name and a type, and says so when nothing matches', async () => {
        await typeIn(page, 'ghoul');
        if (!(await names(page)).includes('Ghoul')) throw new Error('no Ghoul for "ghoul"');
        await typeIn(page, 'UNDEAD');
        const u = await names(page);
        if (!u.includes('Ghoul') || !u.includes('Zombie') || u.includes('Aboleth') || u.length > 40) throw new Error(`"undead" gave ${u.length}: ${u.slice(0, 8)}`);
        await typeIn(page, 'zzzz');
        if ((await count(page)) !== 0 || !/No monster matches/.test(await page.textContent('.sf-count'))) throw new Error('no word for an empty result');
        await shot(page, `spawn-${tag}-2-none`);
      });
      await run.do('the CR buttons narrow the list, with the search, and All CRs puts it back', async () => {
        await typeIn(page, '');
        const all = await count(page);
        await press(page, touch, '.sf-band[data-band="high"]');
        const hi = await count(page), hiNames = await names(page);
        if (!hi || hi >= all || hiNames.includes('Ghoul') || !hiNames.includes('Aboleth')) throw new Error(`5+ gave ${hi} of ${all}`);
        if ((await page.getAttribute('.sf-band[data-band="high"]', 'aria-pressed')) !== 'true') throw new Error('the pressed button does not say so');
        await press(page, touch, '.sf-band[data-band="mid"]');
        if (!(await names(page)).includes('Ghoul')) throw new Error('Ghoul (CR 1) is not in 1/2-1');
        await typeIn(page, 'undead');
        const m = await names(page);
        if (!m.includes('Ghoul') || m.includes('Aboleth') || m.includes('Wight')) throw new Error(`1/2-1 and undead gave ${m}`);
        await shot(page, `spawn-${tag}-3-filtered`);
        await typeIn(page, ''); await press(page, touch, '.sf-band[data-band="all"]');
        if ((await count(page)) !== all) throw new Error('All CRs did not bring the list back');
      });
      await run.do('picking a monster closes the menu, and a tap on the map adds it', async () => {
        await typeIn(page, 'ghoul');
        await press(page, touch, '#dm-spawn [data-monster="ghoul"]');
        await waitShown(page, '#drawer', false);
        await wait(page, () => window.hextable.mode.kind === 'spawn');
        const { spots } = await spotsFor(page, 'ghoul', { near: 'fighter' });
        if (!spots.length) throw new Error('no hex takes a ghoul');
        const before = await state(page, (S) => Object.keys(S.entities).length);
        await page.evaluate((hex) => window.hextable.R.onTap({ hex, id: null }), spots[0]);
        await wait(page, (n) => Object.keys(window.hextable.state.entities).length > n, before);
      });
      await run.do('#1902: a placing tap while the last beats still play (a placed hero) skips them and adds the monster in that one tap, with no "Tap again to skip"', async () => {
        const { spots } = await spotsFor(page, 'ghoul', { near: 'fighter' });
        if (spots.length < 2) throw new Error('two hexes do not take a ghoul');
        const before = await state(page, (S) => Object.keys(S.entities).length);
        await setPace(page, 'wait');       // the passes play at `instant`: this step is about the beats that play
        const r = await page.evaluate(([a, b]) => {
          const h = window.hextable; h.act({ type: 'place', actor: 'fighter', to: a });       // the placed hero's beats play
          const busy = h.timeline.busy(), pace = h.timeline.pace, enc = !!h.state.encounter, toast = document.getElementById('toast').textContent; h.R.onTap({ hex: b, id: null });
          return { busy, pace, enc, toast, said: document.getElementById('toast').hidden ? '' : document.getElementById('toast').textContent };
        }, [spots[0], spots[1]]);
        if (!r.busy) throw new Error(`nothing played after the placing, so the tap met no beats: ${JSON.stringify(r)}`);
        await setPace(page, 'instant');
        if (/Tap again to skip/.test(r.said)) throw new Error(`the tap was told to tap again: ${r.said}`);
        await wait(page, (n) => Object.keys(window.hextable.state.entities).length > n, before);
      });
      await run.do('the recent row has it, newest first, and a second monster goes in front', async () => {
        await openTab(page, 'dm'); await page.locator('.spawn-find').scrollIntoViewIfNeeded();
        if ((await recents(page)).join() !== 'Ghoul') throw new Error(`recent: ${await recents(page)}`);
        await typeIn(page, 'goblin warrior');
        await press(page, touch, '#dm-spawn [data-monster="goblin-warrior"]');
        await waitShown(page, '#drawer', false);
        const { spots } = await spotsFor(page, 'goblin-warrior', { near: 'fighter' });
        const before = await state(page, (S) => Object.keys(S.entities).length);
        await page.evaluate((hex) => window.hextable.R.onTap({ hex, id: null }), spots[0]);
        await wait(page, (n) => Object.keys(window.hextable.state.entities).length > n, before);
        await openTab(page, 'dm'); await page.locator('.spawn-find').scrollIntoViewIfNeeded();
        if ((await recents(page)).join() !== 'Goblin Warrior,Ghoul') throw new Error(`recent: ${await recents(page)}`);
        await shot(page, `spawn-${tag}-4-recent`);
      });
      await run.do('a recent button adds that monster too, and the row is kept on this device', async () => {
        await press(page, touch, '.sf-recent [data-recent="ghoul"]');
        await waitShown(page, '#drawer', false);
        await wait(page, () => window.hextable.mode.kind === 'spawn' && window.hextable.mode.monster === 'ghoul');
        await page.keyboard.press('Escape');
        const saved = await page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('hextable.recent.monsters.')).map(([, v]) => JSON.parse(v)));
        if (saved.length !== 1 || saved[0].join() !== 'goblin-warrior,ghoul') throw new Error(`saved: ${JSON.stringify(saved)}`);
      });
      // #1911: the monster in hand stays on over the turn changes of a fight (the mode used to go back to moving, and the next taps moved a hero).
      await run.do('#1911: in a fight a monster in hand stays armed over turn changes, the hint names it, and a tap after them adds it, not a move', async () => {
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; const h = window.hextable; if (!h.state.encounter) h.act({ type: 'startEncounter', center: h.state.entities.fighter.pos, radius: 14 }); });
        await wait(page, () => !!window.hextable.state.encounter);
        await calm(page);
        await openTab(page, 'dm'); await page.locator('.spawn-find').scrollIntoViewIfNeeded();
        await typeIn(page, 'goblin warrior');
        for (let t = 0; t < 3 && (await page.evaluate(() => window.hextable.mode.kind)) !== 'spawn'; t++) {       // the fight's banner moves the page for a moment: a tap that lands as it moves is made again
          await sleep(500); await page.locator('#dm-spawn [data-monster="goblin-warrior"]').scrollIntoViewIfNeeded();
          await press(page, touch, '#dm-spawn [data-monster="goblin-warrior"]'); await sleep(300);
        }
        await waitShown(page, '#drawer', false);
        await wait(page, () => window.hextable.mode.kind === 'spawn' && window.hextable.mode.monster === 'goblin-warrior');
        const cur = () => page.evaluate(async () => (await import('./shared/engine.js')).current(window.hextable.state));
        const turns = new Set([await cur()]);
        for (let i = 0; i < 4; i++) {
          const was = await cur();
          await page.evaluate((id) => window.hextable.act({ type: 'endTurn', actor: id }), was);
          await wait(page, (w) => window.hextable.state.encounter && !window.hextable.timeline.busy() && window.hextable.state.encounter.order[window.hextable.state.encounter.turn]?.id !== w, was).catch(() => null);
          turns.add(await cur());
          const m = await page.evaluate(() => window.hextable.mode);
          if (m.kind !== 'spawn' || m.monster !== 'goblin-warrior') throw new Error(`after the turn of ${was} the mode is ${JSON.stringify(m)}`);
        }
        if (turns.size < 2) throw new Error(`the turn never changed: ${[...turns]}`);
        const hint = await page.textContent('#hint');
        if (!/Goblin Warrior/.test(hint)) throw new Error(`the hint does not name what is in hand: "${hint}"`);
        const { spots } = await spotsFor(page, 'goblin-warrior', { near: 'fighter' });
        const before = await state(page, (S) => Object.keys(S.entities).length);
        await setPace(page, 'instant'); await calm(page);
        await page.evaluate((hex) => window.hextable.R.onTap({ hex, id: null }), spots[0]);
        await wait(page, (n) => Object.keys(window.hextable.state.entities).length > n, before);
        if ((await page.evaluate(() => window.hextable.mode.kind)) !== 'spawn') throw new Error('the mode went after a tap');
        await page.keyboard.press('Escape');
        await wait(page, () => window.hextable.mode.kind === 'move');
        await page.evaluate(() => { window.hextable.act({ type: 'endEncounter' }); document.getElementById('dm-auto').checked = true; });
        await wait(page, () => !window.hextable.state.encounter);
      });
      // #1915 (the replay KT31: 4 of 10 taps were eaten by "Playing X's turn. Tap again to skip."): a DM who has a monster in hand places it with the first tap even in a fight, while a foe's turn plays
      // (the beats are hurried as a Skip hurries them; the monster is made after them). Ten taps 150 ms apart from inside the page, a run of foes' turns playing at pace `wait`, the monsters made are counted.
      await run.do('#1915: in a fight at pace wait, ten taps with a monster in hand while foes\' turns play make ten monsters, and none says "Tap again to skip"', async () => {
        const hs = await foeRun(page, 6);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; });
        const { spots } = await spotsFor(page, 'goblin-warrior', { near: hs.pc, radius: 9, min: 2 });
        if (spots.length < 10) throw new Error(`only ${spots.length} hexes take a goblin`);
        await openTab(page, 'dm'); await page.locator('.spawn-find').scrollIntoViewIfNeeded();
        await typeIn(page, 'goblin warrior');
        for (let t = 0; t < 3 && (await page.evaluate(() => window.hextable.mode.kind)) !== 'spawn'; t++) {
          await sleep(500); await page.locator('#dm-spawn [data-monster="goblin-warrior"]').scrollIntoViewIfNeeded();
          await press(page, touch, '#dm-spawn [data-monster="goblin-warrior"]'); await sleep(300);
        }
        await waitShown(page, '#drawer', false);
        await wait(page, () => window.hextable.mode.kind === 'spawn');
        await setPace(page, 'wait'); await calm(page);
        const hexes = spots.filter((h, i) => i % 2 === 0).slice(0, 10);
        if (hexes.length < 10) throw new Error(`only ${hexes.length} spread hexes`);
        // the first foe's turn is ended by the engine: the next foes' beats play (the DM's screen plays the monsters), and the taps start at the first beat
        const r = await page.evaluate(async ([hexes]) => {
          const h = window.hextable, sl = (ms) => new Promise((x) => setTimeout(x, ms)), n0 = Object.keys(h.state.entities).length, out = { busyAtTap: 0, told: [], mode: [] };
          document.getElementById('dm-auto').checked = true;
          const E = h.state.encounter; h.act({ type: 'endTurn', actor: E.order[E.turn].id });
          for (let w = 0; w < 400 && !h.timeline.busy(); w++) await sl(25);
          for (const hex of hexes) {
            if (h.timeline.busy()) out.busyAtTap++;
            document.getElementById('toast').hidden = true;
            h.R.onTap({ hex, id: null, pointer: 'touch' }); await sl(120);
            const t = document.getElementById('toast'); if (!t.hidden && /Tap again to skip/.test(t.textContent)) out.told.push(t.textContent);
            out.mode.push(h.mode.kind);
          }
          await sl(1500);
          out.made = Object.keys(h.state.entities).length - n0; out.fight = !!h.state.encounter;
          return out;
        }, [hexes]);
        await setPace(page, 'instant');
        console.log(`    #1915 ${tag}: made ${r.made} of 10, beats playing at ${r.busyAtTap} taps, told ${r.told.length}`);
        if (!r.fight || r.busyAtTap < 1) throw new Error(`the taps did not meet a fight's beats: ${JSON.stringify(r)}`);
        if (r.told.length || r.made !== 10 || r.mode.some((m) => m !== 'spawn')) throw new Error(`taps with a monster in hand in a fight: ${JSON.stringify(r)}`);
        await page.keyboard.press('Escape');
        await wait(page, () => window.hextable.mode.kind === 'move');
        await page.evaluate(() => { window.hextable.act({ type: 'endEncounter' }); document.getElementById('dm-auto').checked = true; });
        await wait(page, () => !window.hextable.state.encounter);
      });
      await run.do('with storage refusing every read and write the finder still works and nothing errors', async () => {
        await page.evaluate(() => { const no = () => { throw new Error('storage is off'); }; Storage.prototype.getItem = no; Storage.prototype.setItem = no; Storage.prototype.removeItem = no; });
        await openTab(page, 'dm'); await page.locator('.spawn-find').scrollIntoViewIfNeeded();
        await typeIn(page, 'ogre');
        await press(page, touch, '#dm-spawn [data-monster="ogre"]');
        await waitShown(page, '#drawer', false);
        const { spots } = await spotsFor(page, 'ogre', { near: 'fighter' });
        const before = await state(page, (S) => Object.keys(S.entities).length);
        await page.evaluate((hex) => window.hextable.R.onTap({ hex, id: null }), spots[0]);
        await wait(page, (n) => Object.keys(window.hextable.state.entities).length > n, before);
      });
      if (touch) await run.do('with the keyboard up (a 390x480 screen) the box and the first result are on screen and not under the dock, and Enter closes it', async () => {
        await openTab(page, 'dm'); await page.locator('.spawn-find').scrollIntoViewIfNeeded();
        await page.setViewportSize({ width: 390, height: 480 });
        await page.tap('.sf-q'); await typeIn(page, 'wolf'); await sleep(900);
        const r = await page.evaluate(() => { const q = document.querySelector('.sf-q').getBoundingClientRect(), b = document.querySelector('#dm-spawn button')?.getBoundingClientRect(); return { qt: q.top, qb: q.bottom, bt: b?.top, bb: b?.bottom, vh: innerHeight, hit: b ? document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2)?.closest('#dm-spawn') !== null : false, top: b ? (() => { const e = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return e ? `${e.tagName}#${e.id}.${e.className}` : null; })() : null }; });
        if (r.qt < 0 || r.bt == null || r.bb > r.vh || r.bt < r.qb || !r.hit) throw new Error(`the box and a result are not both in view: ${JSON.stringify(r)}`);
        await shot(page, 'spawn-phone-5-keyboard');
        await page.keyboard.press('Enter');
        if (await page.evaluate(() => document.activeElement?.classList.contains('sf-q'))) throw new Error('Enter left the keyboard up');
        await page.setViewportSize({ width: 390, height: 844 });
      });
    } finally { await ctx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=spawnfind.
export default async function (browser, url) {
  await solo(browser, url, 'monster finder at 1280x800 with a mouse', { viewport: { width: 1280, height: 800 } });
  await solo(browser, url, 'monster finder at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
