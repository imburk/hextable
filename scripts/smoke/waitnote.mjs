import { scenario, wait, calm, state, shown, open, playSolo, closeMenu, openMenu, waitShown, sleep, spawnNear, setPace, panelTab } from './lib.mjs';

// ---------- waiting at the table (#1756) and a question that waits (#1784) ----------
// While beats play in pace `wait` a note over the die names whose turn it is and says how to hurry it; a turn that has gone long shows its timer, and the viewer's own is
// nudged; a foe's health word is said when its band changes; the log words a turn the engine passes over; the DM's tray folds routine "You run" cards and keeps each reachable.
// At 390x844 with touch and at 1280x800. SMOKE_SHOTS=<dir> saves a screenshot of each.
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }).catch(() => {}) : null);
const PARTY = ['fighter', 'rogue', 'cleric', 'wizard'];
const inside = (page, sel) => page.evaluate((q) => { const r = document.querySelector(q).getBoundingClientRect(); return r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1; }, sel);

async function solo(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const tag = opts.hasTouch ? 'phone' : 'wide', ctx = await browser.newContext(opts, { pace: 'wait' });
    await ctx.addInitScript(() => { const real = Date.now.bind(Date); window.__skew = 0; window.__hold = null; Date.now = () => (window.__hold ?? real()) + window.__skew;
      // The timeline reads performance.now: held, it stands still.
      const pn = performance.now.bind(performance); let at = null, lost = 0; performance.now = () => { const t = pn(); if (window.__hold === null) { if (at !== null) { lost += t - at; at = null; } return t - lost; } if (at === null) at = t; return at - lost; }; });
    try {
      const page = await ctx.newPage(); run.watch(page);
      await run.do('a monster\'s turn plays: the note names it and says how to hurry it, the chip says it too, and the note is on screen', async () => {
        await open(page, url); await playSolo(page); await closeMenu(page); await calm(page);
        await page.evaluate(() => { const h = window.hextable; h.act({ type: 'startEncounter', center: h.state.entities.m1.pos, radius: 14 }); });
        let got = null;
        for (let i = 0; i < 80 && !got; i++) {
          const s = await page.evaluate(() => { const n = document.getElementById('wait-note'), h = window.hextable, e = h.state.encounter;
            // Freeze the page's clock in the same breath as the read, so the monster's turn cannot end before the check, the shot and the tap (#1804).
            if (!n.hidden && /'s turn · tap to hurry$/.test(n.textContent)) window.__hold = Date.now() - window.__skew;
            return { text: n.hidden ? null : n.textContent, chip: document.getElementById('pace-wait').getAttribute('aria-label'), cur: e?.order[e.turn].id, busy: h.timeline.busy() }; });
          if (s.text && /'s turn · tap to hurry$/.test(s.text)) got = s;
          else if (s.cur && PARTY.includes(s.cur) && !s.busy) await page.evaluate((id) => window.hextable.act({ type: 'endTurn', actor: id }), s.cur);
          else await sleep(120);
        }
        if (!got) throw new Error('the note never named a turn');
        if (!/^Playing: .+'s turn\. Tap to hurry$/.test(got.chip)) throw new Error(`the chip says: ${got.chip}`);
        if (!(await inside(page, '#wait-note'))) throw new Error('the note is off the screen');
        await shot(page, `waitnote-${tag}-playing`);
        if (!(await page.evaluate(() => !document.getElementById('wait-note').hidden))) throw new Error('the note went while the clock was held');
        await page.click('#wait-note');
        await page.evaluate(() => { window.__hold = null; });
        // #1907: after the press the hurry is on: the note says so and is no button (there is nothing left to skip to); it is gone, or a hero's words, once a hero is up. The monsters' turns may all be over already.
        const hurried = await page.evaluate(() => { const n = document.getElementById('wait-note'); return n.hidden ? null : { text: n.textContent, disabled: n.disabled, skip: n.classList.contains('skip') }; });
        if (hurried && /^Skipping/.test(hurried.text) && (hurried.text !== "Skipping the monsters' turns" || !hurried.disabled || hurried.skip)) throw new Error(`the note during the hurry: ${JSON.stringify(hurried)}`);
        if (hurried && !/^Skipping/.test(hurried.text) && !/tap to hurry$/.test(hurried.text)) throw new Error(`the note after the press says: ${JSON.stringify(hurried)}`);
        await wait(page, () => { const h = window.hextable, e = h.state.encounter, cur = e?.order[e.turn]?.id, n = document.getElementById('wait-note'); return !e || (['fighter', 'rogue', 'cleric', 'wizard'].includes(cur) && !h.timeline.busy() && (n.hidden || /^Your turn/.test(n.textContent))); }, null, 20000)
          .catch(async (err) => { throw new Error(`once a hero is up the note should be gone or a hero's words; ${err.message}: ${JSON.stringify(await page.evaluate(() => ({ note: document.getElementById('wait-note').hidden ? null : document.getElementById('wait-note').textContent, busy: window.hextable.timeline.busy() })))}`); });
      });
      await run.do('a turn gone long shows its timer; the viewer\'s own is nudged', async () => {
        for (let i = 0; i < 80; i++) {
          await calm(page);
          const cur = await page.evaluate(() => { const e = window.hextable.state.encounter; return e?.order[e.turn].id; });
          if (PARTY.includes(cur)) break;
          await sleep(250);
        }
        await page.evaluate(() => { window.__skew = 50000; });
        await wait(page, () => /^Your turn, .+ · \d:\d\d$/.test(document.getElementById('wait-note').textContent) && !document.getElementById('wait-note').hidden, null, 4000);
        // The first time it shows on this device it says what it is, in a line above it that stays on the screen (#1819).
        const why = await page.evaluate(() => { const w = document.getElementById('wait-why'), r = w.getBoundingClientRect(); return { hidden: w.hidden, text: w.textContent, inside: r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1 }; });
        if (why.hidden || !why.inside || why.text !== 'Counts up so the table can see who is thinking. Nothing happens when it gets long.') throw new Error(`the first showing does not say what the timer is: ${JSON.stringify(why)}`);
        await shot(page, `waitnote-${tag}-why`);
        await page.evaluate(() => { window.__skew = 100000; });
        await wait(page, () => document.getElementById('wait-note').classList.contains('nudge') && / · End turn is beside the die$/.test(document.getElementById('wait-note').textContent) && !/tap End turn/.test(document.getElementById('wait-note').textContent), null, 4000);
        if (!(await inside(page, '#wait-note'))) throw new Error('the nudge is off the screen');
        if (!(await page.evaluate(() => document.body.classList.contains('turn-nudge')))) throw new Error('End turn is not pointed at');
        await shot(page, `waitnote-${tag}-nudge`);
        // Quiet: the long-turn note has no pulse and no glow.
        const loud = await page.evaluate(() => { const c = getComputedStyle(document.getElementById('wait-note')); return { animation: c.animationName, glow: c.boxShadow }; });
        if (loud.animation !== 'none' || loud.glow !== 'none') throw new Error(`the timer pulses or glows: ${JSON.stringify(loud)}`);
        // #2020 (T1b): the nudge says where End turn is, and a tap on it opens the sheet, and End turn (beside the die since menu.md) is the thing outlined.
        if (await page.evaluate(() => document.getElementById('wait-note').disabled)) throw new Error('the nudge is not a button');
        await (opts.hasTouch ? page.locator('#wait-note').tap() : page.click('#wait-note'));
        await wait(page, () => window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet' && document.getElementById('turn-end').getClientRects().length > 0, null, 5000);
        const mark = await page.evaluate(() => { const c = getComputedStyle(document.getElementById('turn-end')); return { style: c.outlineStyle, width: c.outlineWidth }; });
        if (mark.style === 'none' || parseFloat(mark.width) < 1) throw new Error(`End turn, beside the die, is not outlined: ${JSON.stringify(mark)}`);
        await shot(page, `waitnote-${tag}-nudge-sheet`);
        await closeMenu(page);
        // #2020 review of T1b: with an aim armed (no target chosen) the sheet stays shut for the die, but the nudge is a live button: its tap puts the aim down and opens the sheet, End turn outlined.
        await panelTab(page, 'attacks');
        { const row = page.locator('#ap-attacks [data-row][aria-disabled="false"]').first(); await (opts.hasTouch ? row.tap() : row.click()); }
        await wait(page, () => window.hextable.mode.kind !== 'move' && !window.hextable.drawer.isOpen, null, 4000).catch(() => { throw new Error('an attack row did not arm an aim and fold the menu'); });
        if (!(await page.evaluate(() => document.getElementById('wait-note').classList.contains('nudge')))) throw new Error('the nudge went while the aim was armed');
        if (opts.hasTouch) {
          // a phone gives the room to the aim's hint, with its Cancel (style.css: the note is hidden while it is up): the nudge is not there to tap, and Cancel is the way out
          if ((await page.evaluate(() => getComputedStyle(document.getElementById('wait-note')).visibility)) !== 'hidden') throw new Error('the note stands over the aim\'s hint on a phone');
          await page.locator('#hint-cancel').tap({ timeout: 8000 });
          await wait(page, () => window.hextable.mode.kind === 'move', null, 4000);
        } else {
          await page.click('#wait-note', { timeout: 8000 });
          await wait(page, () => window.hextable.mode.kind === 'move' && window.hextable.drawer.isOpen && window.hextable.drawer.tab === 'sheet' && document.getElementById('turn-end').getClientRects().length > 0, null, 5000)
            .catch(async () => { throw new Error(`the nudge's tap with an aim armed: ${JSON.stringify(await page.evaluate(() => ({ mode: window.hextable.mode.kind, open: window.hextable.drawer.isOpen, tab: window.hextable.drawer.tab })))}`); });
          const mark2 = await page.evaluate(() => { const c = getComputedStyle(document.getElementById('turn-end')); return { style: c.outlineStyle, width: c.outlineWidth }; });
          if (mark2.style === 'none' || parseFloat(mark2.width) < 1) throw new Error(`End turn is not outlined after the nudge cancelled an aim: ${JSON.stringify(mark2)}`);
        }
        await closeMenu(page);
      });
      await run.do('the timer is switched off in Settings for this device, and on again', async () => {
        const set = (on) => page.evaluate((v) => { const c = document.getElementById('set-turntimer'); c.checked = v; c.dispatchEvent(new Event('change', { bubbles: true })); }, on);
        await set(false);
        await wait(page, () => document.getElementById('wait-note').hidden && document.getElementById('wait-why').hidden, null, 4000);
        if ((await page.evaluate(() => localStorage.getItem('hextable.turnTimer'))) !== 'false') throw new Error('the choice is not kept on this device');
        await set(true);
        await wait(page, () => !document.getElementById('wait-note').hidden, null, 4000);
        if (!(await page.evaluate(() => document.getElementById('wait-why').hidden))) throw new Error('the timer says again what it is');
      });
      await run.do('a foe hurt to Bloodied is said beside the die', async () => {
        await calm(page);
        await page.evaluate(() => { const e = window.hextable.state.entities.m3; window.hextable.act({ type: 'harm', actor: 'm3', amount: Math.floor(e.hp / 2) + 1 }); });
        await wait(page, () => /Goblin Warrior 3: Bloodied/.test(document.getElementById('hp-note').textContent) && !document.getElementById('hp-note').hidden, null, 4000);
        if (!(await inside(page, '#hp-note'))) throw new Error('the health word is off the screen');
        await shot(page, `waitnote-${tag}-band`);
      });
      await run.do('the log words a turn passed over', async () => {
        const w = await page.evaluate(() => [window.hextable.describe({ type: 'awayTurn', id: 'fighter', how: 'hold', round: 1 }), window.hextable.describe({ type: 'turnMoved', id: 'fighter', to: 'end', round: 1 })]);
        if (!/turn is held/.test(w[0]) || !/moves to the end of the round/.test(w[1])) throw new Error(`lines: ${JSON.stringify(w)}`);
      });
    } finally { await ctx.close(); }
  });
}

// #1784: a tap on a creature while a reaction question waits (Divine Smite at a paladin's hit) says so in words, the question is drawn, and the toast is on the screen.
// A hit is not certain, so the paladin strikes once each turn until a hit asks; the tap is the map's own (`R.onTap`), as the late window sends it (the modal covers the map once drawn).
async function question(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const tag = opts.hasTouch ? 'phone' : 'wide', ctx = await browser.newContext(opts, { pace: 'wait' });
    try {
      const page = await ctx.newPage(); run.watch(page);
      await run.do('a paladin\'s hit asks about Divine Smite; a tap on the foe then says a question is waiting, and the question is on screen', async () => {
        await open(page, url); await playSolo(page); await closeMenu(page); await calm(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const sheet = { name: 'Zaarth', class: 'paladin', level: 5, subclass: 'devotion', abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 }, skills: ['athletics', 'religion'], choices: { 'fighting-style': 'defense' }, armour: 'chain-mail', weapons: ['longsword'], spells: [] };
          const r = D.derive(sheet); if (!r.record) throw new Error(JSON.stringify(D.validate(sheet)));
          h.act({ type: 'addCharacter', record: r.record, at: { q: 0, r: 0, z: 0 } });
        });
        const hero = await wait(page, () => Object.values(window.hextable.state.entities).find((e) => e.name === 'Zaarth')?.id, null).then((j) => j.jsonValue());
        await calm(page);
        // #1819: a hit that puts the foe down by itself asks nothing, so the foe is one a single hit cannot drop (a veteran, 65 Hit Points), not the valley's goblin.
        // An action sent while the hero's arrival still plays only skips it, so the spawn is sent again until it is there.
        for (let n = 0; n < 8 && !(await page.evaluate(() => Object.values(window.hextable.state.entities).some((e) => e.name === 'Vet'))); n++) {
          await page.evaluate(() => window.hextable.act({ type: 'spawn', monster: 'warrior-veteran', at: { q: 1, r: 0 }, name: 'Vet' }));
          await sleep(500); await calm(page);
        }
        await wait(page, () => { const v = Object.values(window.hextable.state.entities).find((e) => e.name === 'Vet'); if (v) window.__foe = v.id; return !!v; });
        await calm(page);
        await page.evaluate(() => window.hextable.act({ type: 'place', actor: window.__foe, to: { q: 1, r: 0, z: 0 } }));
        await calm(page);
        // Deterministic: the fight is the paladin and one goblin whose Armor Class is 0 (only a natural 1 misses, and the strike is made again), so a hit asks at once and a round is two turns.
        await page.evaluate((id) => { const h = window.hextable; for (const x of Object.keys(h.state.entities)) if (x !== id && x !== window.__foe) h.act({ type: 'remove', actor: x }); h.act({ type: 'setAc', actor: window.__foe, ac: 0 }); }, hero);
        await calm(page);
        const left = await page.evaluate(() => Object.keys(window.hextable.state.entities).join(','));
        if (!/^(pc|m)\d+,(pc|m)\d+$/.test(left)) throw new Error(`the field was not cleared: ${left}`);
        await page.evaluate(() => window.hextable.act({ type: 'startEncounter', center: { q: 0, r: 0 }, radius: 8 }));
        const tap = () => page.evaluate(() => { const h = window.hextable, m = h.state.entities[window.__foe]; h.R.onTap({ hex: m.pos, id: window.__foe, along: [window.__foe], at: null, pointer: 'touch' }); });
        let asked = false, strikes = 0;
        for (let t0 = Date.now(); Date.now() - t0 < 150000 && !asked;) {
          const s = await page.evaluate((id) => { const h = window.hextable, e = h.state.encounter; return { cur: e?.order[e.turn].id, busy: h.timeline.busy(), w: h.waiting, q: !!h.state.pending, dead: !h.state.entities[window.__foe] || h.state.entities[window.__foe].dead }; }, hero);
          if (s.q) asked = true;
          else if (s.dead) throw new Error('the goblin died before a hit asked');
          else if (s.cur === hero && !s.busy && !s.w) {
            // The goblin may have walked off on its own turn: it is put back beside the paladin (the DM's place), then the strike.
            await page.evaluate((id) => { const h = window.hextable, S = h.state, a = S.entities[id].pos, m = S.entities[window.__foe].pos; if (Math.abs(a.q - m.q) + Math.abs(a.r - m.r) > 1) h.act({ type: 'place', actor: window.__foe, to: { q: a.q + 1, r: a.r, z: a.z } }); }, hero);
            await sleep(300); await calm(page);
            await tap(); await sleep(150); await tap(); strikes++;                             // the strike
            await sleep(900); await calm(page);
            if (await page.evaluate(() => !!window.hextable.state.pending)) asked = true;
            else await page.evaluate((id) => window.hextable.act({ type: 'endTurn', actor: id }), hero);
          } else if (s.cur && s.cur !== hero && ['fighter', 'rogue', 'cleric', 'wizard'].includes(s.cur) && !s.busy && !s.w) await page.evaluate((id) => window.hextable.act({ type: 'endTurn', actor: id }), s.cur);
          else if (s.busy && !s.w) { await page.evaluate(() => window.hextable.timeline.skip()); await sleep(100); }       // the other turns' beats are not what this checks
          else await sleep(150);
        }
        if (!asked) throw new Error(`no hit asked about Divine Smite in ${strikes} strikes: ${await page.evaluate(() => { const h = window.hextable, e = h.state.encounter; return JSON.stringify({ cur: e?.order[e.turn].id, round: e?.round, m1: h.state.entities[window.__foe]?.pos, hp: h.state.entities[window.__foe]?.hp }); })}`);
        await page.evaluate(() => { document.getElementById('toast').hidden = true; });
        await tap();                                            // a tap on the foe while the question waits
        await wait(page, () => !document.getElementById('toast').hidden && document.getElementById('toast').textContent.length > 0, null, 4000);
        const said = await page.evaluate(() => document.getElementById('toast').textContent);
        if (said !== 'A question is waiting: answer it first.') throw new Error(`the tap said: ${said}`);
        await waitShown(page, '#rp');
        if (!(await inside(page, '#toast'))) throw new Error('the toast is off the screen');
        await shot(page, `waitnote-${tag}-question`);
      });
    } finally { await ctx.close(); }
  });
}

async function tray(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide', ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); run.watch(page);
      await run.do('two "You run" cards fold together; the fold opens onto both, each with Dismiss, and no toast is made for them', async () => {
        await open(page, url); await playSolo(page); await closeMenu(page); await calm(page);
        const a = await spawnNear(page, 'mage', { near: 'fighter' }); await calm(page);
        const b = await spawnNear(page, 'mage', { near: 'rogue', name: 'Mage Two' }); await calm(page);
        await wait(page, () => window.hextable.state.todo?.cards?.filter((c) => c.kind === 'run').length === 2);
        const toast = await page.evaluate(() => (document.getElementById('toast')?.hidden === false ? document.getElementById('toast').textContent : ''));
        if (/you run/i.test(toast)) throw new Error(`a routine card was announced: ${toast}`);
        await openMenu(page, []); await waitShown(page, '#todo-mount');
        const f = await page.evaluate(() => { const d = document.querySelector('#todo-mount details[data-fold$=":runs"]'); return d ? { open: d.open, summary: d.querySelector('summary').textContent, cards: d.querySelectorAll('.todo-card').length } : null; });
        if (!f || f.open || f.cards !== 2 || !/Creatures you run \(2\)/.test(f.summary)) throw new Error(`the fold: ${JSON.stringify(f)}`);
        await shot(page, `waitnote-${tag}-tray-folded`);
        await page.click('#todo-mount details[data-fold$=":runs"] > summary');
        await waitShown(page, '#todo-mount details[data-fold$=":runs"] .todo-card [data-done]');
        const over = await page.evaluate(() => { const m = document.getElementById('todo-mount'); return m.scrollWidth - m.clientWidth; });
        if (over > 1) throw new Error(`the tray scrolls sideways by ${over}px`);
        await shot(page, `waitnote-${tag}-tray-open`);
        await page.click('#todo-mount details[data-fold$=":runs"] .todo-card [data-done]');
        await wait(page, () => window.hextable.state.todo.cards.filter((c) => c.kind === 'run').length === 1);
      });
    } finally { await ctx.close(); }
  });
}

// Registered in scripts/smoke.mjs under the `todo` entry (SMOKE_ONLY=todo runs todo.mjs, todocards.mjs, then this): one CI job already holds that entry.
export default async function (browser, url) {
  for (const [label, opts] of [['waiting at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }], ['waiting at 1280x800 with a mouse', { viewport: { width: 1280, height: 800 } }]]) {
    await solo(browser, url, label, opts);
    await tray(browser, url, `${label}: the tray`, opts);
    await question(browser, url, `${label}: a question waits`, opts);
  }
}
