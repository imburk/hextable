import { sleep, scenario, wait, waitShown, state, open, playSolo, closePanels, panelTab, openMenu, closeMenu } from './lib.mjs';

// ---------- the spell card (#787) ----------
// A wizard with Fireball, Magic Missile and Prestidigitation. In the Spells group: the mouse rests on a row and the card comes up (computer), or a finger is held on it (phone, 500 ms,
// through the browser's own touch events); the card names the spell, says what the game does, never casts, stays inside the screen and does not cover the die; Escape or a tap elsewhere
// closes it; on a computer the I key on a focused row opens it too.
async function run1(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch;
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${touch ? 'phone' : 'desktop'}-spellcard-${n}.png` }); };
      const casts = () => state(page, (S) => S.timeline.filter((e) => e.type === 'cast').length);
      const cardView = () => page.evaluate(() => {
        const c = document.getElementById('spellcard'); if (!c) return null;
        const r = c.getBoundingClientRect(), d = document.getElementById('btn-menu').getBoundingClientRect(), top = document.elementFromPoint(d.x + d.width / 2, d.y + d.height / 2);
        return { text: c.innerText, r: { l: r.left, t: r.top, r: r.right, b: r.bottom }, vw: document.documentElement.clientWidth, vh: window.innerHeight,
          overlapsDie: r.left < d.right && r.right > d.left && r.top < d.bottom && r.bottom > d.top, dieOnTop: top === document.getElementById('btn-menu') || document.getElementById('btn-menu').contains(top) };
      });
      const row = (id) => `#ap-spells [data-row="spell:${id}"]`;
      const hold = async (sel) => {
        await (await page.$(sel)).scrollIntoViewIfNeeded();
        const bb = await (await page.$(sel)).boundingBox();
        const on = await page.evaluate(([x, y, q]) => !!document.elementFromPoint(x, y)?.closest(q), [bb.x + 30, bb.y + 12, sel]);
        if (!on) throw new Error(`the row ${sel} is not where a finger can reach it: ${JSON.stringify(bb)}`);
        if (!touch) { await page.mouse.move(bb.x + 30, bb.y + 12); return; }
        const cdp = await ctx.newCDPSession(page);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: bb.x + 30, y: bb.y + 12 }] });
        await sleep(800);
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      };

      await run.do('a wizard with Fireball, Magic Missile and Prestidigitation, the Spells group open', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          h.act({ type: 'addCharacter', record: D.derive({ name: 'Wiz', class: 'wizard', level: 5, abilities: { str: 10, dex: 12, con: 14, int: 16, wis: 10, cha: 10 }, skills: [], spells: ['fireball', 'magic-missile', 'prestidigitation', 'see-invisibility', 'continual-flame'] }).record, at: { q: -4, r: 3, z: 0 } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Wiz'));
        await closePanels(page);
        await page.evaluate(() => { const h = window.hextable; h.select(Object.values(h.state.entities).find((e) => e.name === 'Wiz').id); });
        await panelTab(page, 'spells');
        const has = await page.evaluate(() => ['fireball', 'magic-missile', 'prestidigitation'].map((i) => !!document.querySelector(`#ap-spells [data-row="spell:${i}"][data-spellcard="${i}"]`)));
        if (has.includes(false)) throw new Error(`rows without the card's mark: ${has}`);
      });

      await run.do(touch ? 'a held finger on Fireball opens its card and casts nothing' : 'the mouse resting on Fireball opens its card and casts nothing', async () => {
        const n = await casts();
        await hold(row('fireball'));
        await wait(page, () => !!document.getElementById('spellcard'));
        const v = await cardView();
        if (!/Fireball/.test(v.text) || !/Level 3 Evocation/.test(v.text) || !/Casting time\s*1 action/.test(v.text) || !/What the game does/.test(v.text) || !/The game applies most; the DM applies/.test(v.text) || !/At higher levels/.test(v.text)) throw new Error(`the card: ${v.text}`);
        if (v.r.l < 0 || v.r.t < 0 || v.r.r > v.vw || v.r.b > v.vh) throw new Error(`the card is off the screen: ${JSON.stringify(v)}`);
        if (v.overlapsDie || !v.dieOnTop) throw new Error(`the card covers the die: ${JSON.stringify(v)}`);
        if ((await casts()) !== n) throw new Error('the card cast the spell');
        await shot('1-fireball');
      });

      await run.do('Escape closes the card', async () => {
        await page.keyboard.press('Escape');
        await wait(page, () => !document.getElementById('spellcard'));
      });

      await run.do('a manual spell says the DM applies it', async () => {
        await hold(row('prestidigitation'));
        await wait(page, () => !!document.getElementById('spellcard'));
        const v = await cardView();
        if (!/Prestidigitation/.test(v.text) || !/The DM applies it\./.test(v.text) || !/Transmutation cantrip/.test(v.text)) throw new Error(`the card: ${v.text}`);
        if (v.overlapsDie) throw new Error('the card covers the die');
        await shot('2-prestidigitation');
      });

      await run.do('a tap elsewhere closes it', async () => {
        await page.evaluate(() => document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType: 'touch' })));
        await wait(page, () => !document.getElementById('spellcard'));
      });

      await run.do('a spell with clarifications shows the block last, with its label, and the card still fits', async () => {
        await hold(row('see-invisibility'));
        await wait(page, () => !!document.getElementById('spellcard'));
        const v = await cardView();
        const heads = await page.evaluate(() => [...document.querySelectorAll('#spellcard h4')].map((h) => h.textContent));
        if (heads[0] !== 'What the game does' || heads.at(-1) !== 'Clarifications') throw new Error(`the card's blocks: ${heads}`);
        if (!/Clarifications\s*Tables differ, the DM decides: /.test(v.text)) throw new Error(`the clarification has no label: ${v.text}`);
        if (v.r.l < 0 || v.r.t < 0 || v.r.r > v.vw || v.r.b > v.vh || v.overlapsDie) throw new Error(`the card: ${JSON.stringify(v)}`);
        await shot('3-clarifications');
        await page.keyboard.press('Escape');
        await wait(page, () => !document.getElementById('spellcard'));
        await hold(row('prestidigitation'));
        await wait(page, () => !!document.getElementById('spellcard'));
        if ((await page.evaluate(() => document.querySelector('#spellcard').innerText)).includes('Clarifications')) throw new Error('a spell with none shows the block');
        if (!await page.evaluate(() => /What the DM does/.test(document.querySelector('#spellcard').textContent) && document.querySelector('#spellcard .sc-dm').textContent.length > 60)) throw new Error('a spell the DM runs does not say what the DM does');
        await page.keyboard.press('Escape');
        await wait(page, () => !document.getElementById('spellcard'));
      });

      if (!touch) {
        await run.do('the I key on a focused row opens the card, and I again closes it', async () => {
          await page.focus(row('magic-missile'));
          await page.keyboard.press('i');
          await wait(page, () => /Magic Missile/.test(document.getElementById('spellcard')?.innerText ?? ''));
          await page.keyboard.press('i');
          await wait(page, () => !document.getElementById('spellcard'));
          if ((await casts()) !== 0) throw new Error('a key cast a spell');
        });
      }

      await run.do('with spell materials tracked, the card says what the wizard needs (#2380); with the rule off it says nothing', async () => {
        const rule = async (value) => { await page.evaluate((v) => window.hextable.act({ type: 'setting', key: 'spell-materials', value: v }), value); await wait(page, (v) => window.hextable.state.settings['spell-materials'] === v, value); };
        const shut = async () => { if (!touch) await page.mouse.move(640, 5); if (await page.$('#spellcard')) await page.keyboard.press('Escape'); await wait(page, () => !document.getElementById('spellcard')); };      // Escape with no card closes the menu
        const needs = async (id, words, name) => {
          await shut();
          await hold(row(id));
          await wait(page, () => !!document.getElementById('spellcard'));
          const said = await page.evaluate(() => document.querySelector('#spellcard .sc-need')?.textContent ?? '');
          if (!words.test(said)) throw new Error(`the card of ${id} says ${JSON.stringify(said)}`);
          const v = await cardView();
          if (v.r.l < 0 || v.r.t < 0 || v.r.r > v.vw || v.r.b > v.vh || v.overlapsDie) throw new Error(`the card: ${JSON.stringify(v)}`);
          await shot(name);
        };
        await rule('track');
        await needs('continual-flame', /^Needs Ruby Dust worth 50 GP or more, used up\. Wiz does not have enough: ask the DM, or buy more\.$/, '4-priced');
        await needs('fireball', /^Wiz needs a Component Pouch, an Arcane Focus or a Spellbook to cast Fireball\.$/, '5-focus');
        await rule('ignore');
        await needs('fireball', /^$/, '6-off');
        await shut();
      });

      await run.do('a click on the row still casts (the card is only a reading)', async () => {
        await page.click(row('magic-missile'));
        await wait(page, () => window.hextable.mode.kind === 'spell' || window.hextable.state.timeline.some((e) => e.type === 'cast'));
      });
    } finally { await ctx.close(); }
  });
}

// ---------- the sheet on a phone (#1751) ----------
// A wizard with nine spells, among them Hold Person (a creature the caster can see), Fire Bolt and two that take longer than a turn (Geas, Hallow). Out of a fight: the status line's slot counts are the
// short form on a phone and none is cut by the edge (or the row says it scrolls); the name typed in Find a spell is cleared by a cast. Then a fight in the dark, on the wizard's turn: Hold Person is still in
// the Cast list, greyed, and says why (it does not vanish), the spells of a minute or more are not offered and the quick bar offers none of them.
async function sheet(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'desktop';
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage();
      run.watch(page);
      const shot = async (n) => { if (process.env.SMOKE_SHOTS) await page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${tag}-sheet-${n}.png` }); };
      const tap = (sel) => (touch ? page.locator(sel).tap() : page.click(sel));
      let wiz = null;
      await run.do('a wizard with nine spells, the Cast group open', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          h.act({ type: 'addCharacter', record: D.derive({ name: 'Wiz', class: 'wizard', level: 9, abilities: { str: 10, dex: 12, con: 14, int: 16, wis: 10, cha: 10 }, skills: [],
            spells: ['fire-bolt', 'prestidigitation', 'detect-magic', 'mage-armor', 'longstrider', 'magic-missile', 'shield', 'hold-person', 'fireball', 'geas', 'hallow'] }).record, at: { q: 1, r: 2, z: 0 } });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Wiz'));
        wiz = await page.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.name === 'Wiz').id);
        await closePanels(page);
        await page.evaluate((w) => window.hextable.select(w), wiz);
        await panelTab(page, 'spells');
        await wait(page, () => !document.querySelector('#ap-spells [data-find]')?.closest('[hidden]'));
      });

      await run.do('the status line shows each slot count whole: the short form on a phone, and no pill cut by the edge unless the row says it scrolls', async () => {
        const v = await page.evaluate(() => {
          const row = document.getElementById('c-res'), rr = row.getBoundingClientRect();
          const pills = [...row.children].filter((x) => /slots|^L\d/.test(x.textContent.trim()) || x.querySelector('.sl-short')).map((x) => ({ text: x.innerText.trim(), r: x.getBoundingClientRect().right, l: x.getBoundingClientRect().left }));
          return { pills, right: rr.right, left: rr.left, more: row.classList.contains('more-r'), pin: document.getElementById('sheet').classList.contains('pin') };
        });
        if (v.pills.length < 4) throw new Error(`the slot pills: ${JSON.stringify(v)}`);
        if (touch && !v.pills.every((p) => /^L\d \d+\/\d+$/.test(p.text))) throw new Error(`on a phone the counts are not the short form: ${JSON.stringify(v.pills)}`);
        if (!touch && !v.pills.every((p) => /^Level \d slots \d+\/\d+$/.test(p.text))) throw new Error(`on a computer the counts are not whole words: ${JSON.stringify(v.pills)}`);
        const cut = v.pills.filter((p) => p.r > v.right + 1 || p.l < v.left - 1);
        if (cut.length && !v.more) throw new Error(`a pill is cut by the edge and the row does not say it scrolls: ${JSON.stringify(v)}`);
        await shot('1-slots');
      });

      // #1815: the pinned status line wraps; every lasting effect of one's own is a pill that can be reached and tapped, and nothing scrolls sideways (390 wide on the phone run).
      await run.do('four lasting effects on the wizard: the status line wraps, nothing scrolls sideways, and every effect pill is inside the screen once scrolled to', async () => {
        await page.evaluate((w) => {
          const h = window.hextable;
          for (const [spell, slot] of [['detect-magic', 3], ['mage-armor', 1], ['longstrider', 1], ['shield', 1]]) h.act({ type: 'cast', actor: w, spell, slot, target: w });
        }, wiz);
        await wait(page, (w) => (window.hextable.state.effects ?? []).filter((x) => x.source === w).length >= 3, wiz, 10000);
        await wait(page, () => document.querySelectorAll('#c-res [data-how^="fx:"]').length >= 3);
        const v = await page.evaluate(() => {
          const row = document.getElementById('c-res'), rr = row.getBoundingClientRect(), pills = [...row.querySelectorAll('[data-how^="fx:"]')];
          pills.forEach((p) => p.scrollIntoView({ block: 'nearest' }));
          return { sideways: row.scrollWidth > row.clientWidth + 1, docSideways: document.documentElement.scrollWidth > innerWidth + 1, vw: innerWidth, pills: pills.map((p) => { const r = p.getBoundingClientRect(); return { t: p.textContent.trim(), l: r.left, r: r.right, vis: r.top >= rr.top - 1 && r.bottom <= rr.bottom + 1 && r.left >= rr.left - 1 && r.right <= rr.right + 1 }; }) };
        });
        if (v.sideways || v.docSideways) throw new Error(`the status line scrolls sideways: ${JSON.stringify(v)}`);
        if (v.pills.length < 3 || v.pills.some((p) => !p.vis)) throw new Error(`an effect pill cannot be reached: ${JSON.stringify(v)}`);
        await page.locator('#c-res [data-how^="fx:"]').last().click();
        await waitShown(page, '#ap-how');
        await shot('1b-chips');
        await page.locator('#c-res [data-how^="fx:"]').last().click();
      });

      await run.do('the name typed to find a spell is cleared by a cast: the next list is whole', async () => {
        await page.fill('#ap-spells [data-find]', 'detect');
        await wait(page, () => document.querySelectorAll('#ap-spells [data-row^="spell:"]').length === 1);
        await tap('#ap-spells [data-row="spell:detect-magic"]');
        await wait(page, () => window.hextable.mode.kind === 'spell' && window.hextable.mode.id === 'detect-magic');      // armed: the die confirms it
        await tap('#btn-menu');
        await wait(page, () => window.hextable.state.timeline.some((e) => e.type === 'cast' && e.spell === 'detect-magic'));
        await openMenu(page, 'sheet').catch(() => {});
        await panelTab(page, 'spells');
        await wait(page, () => document.querySelector('#ap-spells [data-find]').value === '' && document.querySelectorAll('#ap-spells [data-row^="spell:"]').length >= 8);
      });

      await run.do('in a fight in the dark on the wizard\'s turn, Hold Person stays listed, greyed with its reason; Geas and Hallow are not offered; the quick bar names none of them', async () => {
        await closeMenu(page);
        await page.evaluate(() => {
          const h = window.hextable, S = h.state, lv = S.map.levels[0];
          h.act({ type: 'mapEdit', ops: [{ op: 'level', level: { id: lv.id, light: 'dark' } }] });
          h.act({ type: 'setting', key: 'sight', value: 'light' });
          const foe = Object.values(S.entities).find((e) => e.side === 'foe' && e.hp > 0 && !e.hidden);
          h.act({ type: 'startEncounter', center: foe.pos, radius: 14 });
        });
        await wait(page, () => window.hextable.state.encounter && window.hextable.state.settings.sight === 'light');
        // the other heroes end their turns; the foes play theirs (the DM's autoplay), until the wizard's turn comes round
        const until = Date.now() + 150000;
        while (Date.now() < until) {
          const cur = await page.evaluate(() => { const S = window.hextable.state, id = S.encounter?.order[S.encounter.turn]?.id; return { id, side: S.entities[id]?.side, busy: window.hextable.timeline.busy() }; });
          if (cur.id === wiz && !cur.busy) break;
          if (cur.id !== wiz && cur.side === 'party' && !cur.busy) await page.evaluate((id) => window.hextable.act({ type: 'endTurn', actor: id }), cur.id);
          await sleep(400);
        }
        await wait(page, (w) => { const S = window.hextable.state; return S.encounter && S.encounter.order[S.encounter.turn]?.id === w && !window.hextable.timeline.busy(); }, wiz, 5000);
        await page.evaluate((w) => { window.hextable.select(w); }, wiz);
        await panelTab(page, 'spells');
        const rows = await page.evaluate(() => [...document.querySelectorAll('#ap-spells [data-row^="spell:"]')].map((r) => ({ id: r.dataset.row, off: r.getAttribute('aria-disabled') === 'true', text: r.innerText.replace(/\s+/g, ' ') })));
        const hold = rows.find((r) => r.id === 'spell:hold-person');
        if (!hold || !hold.off || !/can't see anyone within 60 ft .*Hold Person needs a creature the caster can see/.test(hold.text)) throw new Error(`Hold Person: ${JSON.stringify(hold)}; rows ${rows.map((r) => r.id)}`);
        if (rows.some((r) => /spell:(geas|hallow)$/.test(r.id))) throw new Error(`a spell of a minute or more is offered in a fight: ${rows.map((r) => r.id)}`);
        // #2020 (T1b): the quick bar is gone; what it left out is what the Cast list does not offer as usable: nothing enabled among these three.
        const usable = rows.filter((r) => !r.off && /spell:(geas|hallow|hold-person)$/.test(r.id));
        if (usable.length) throw new Error(`a spell that cannot be cast now is offered as usable: ${JSON.stringify(usable)}`);
        await shot('2-dark-fight');
      });
    } finally { await ctx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=spellcard.
export default async function (browser, url) {
  await run1(browser, url, 'the spell card, with the mouse, at 1280x800', { viewport: { width: 1280, height: 800 } });
  await run1(browser, url, 'the spell card, with a long press, at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await sheet(browser, url, 'the sheet on a computer, at 1280x800', { viewport: { width: 1280, height: 800 } });
  await sheet(browser, url, 'the sheet on a phone, at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
