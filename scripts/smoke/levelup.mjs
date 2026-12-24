import { scenario, wait, state, shown, open, playSolo, closeMenu, closePanels, openTab, waitShown, calm, sleep, openMenu, openSec, freeHero } from './lib.mjs';

// ---------- Level up where the player looks (#672) ----------
// The four starters are built from sheets, so Level up works for them; the button is on the rewards card, on the character card at the bottom of the screen
// and on the sheet, once the XP reaches the next level. Solo (the DM): live buttons that open the level-up screen. A phone player at a table: the same line with
// the button off and the reason in words on the page (not a hover title). Screenshots with SMOKE_SHOTS=<dir>.
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }) : null);
const box = (page, sel) => page.$eval(sel, (e) => { const r = e.getBoundingClientRect(); return { l: r.left, r: r.right, t: r.top, b: r.bottom, w: r.width, h: r.height, vw: innerWidth, vh: innerHeight }; });
const WIN = () => {
  const h = window.hextable;
  const foe = Object.values(h.state.entities).find((e) => e.side === 'foe' && e.hp > 0 && !e.hidden);
  h.act({ type: 'startEncounter', center: foe.pos, radius: 40 });
  for (const e of Object.values(h.state.entities)) if (e.side === 'foe' && e.hp > 0) h.act({ type: 'harm', actor: e.id, amount: 999 });
};

async function solo(browser, url, label, opts, touch) {
  await scenario(label, async (run) => {
    const ctx = await browser.newContext(opts);
    const tag = touch ? 'phone' : 'desktop';
    try {
      const page = await ctx.newPage(); run.watch(page);
      const tap = (sel) => (touch ? page.locator(sel).tap() : page.locator(sel).click());
      await run.do('the starters have sheets; a won fight with 1,200 bonus XP makes all four ready, and the rewards card has a Level up for each', async () => {
        await open(page, url); await playSolo(page); await closePanels(page);
        const sheets = await state(page, (S) => ['fighter', 'rogue', 'cleric', 'wizard'].map((id) => !!S.entities[id].sheet));
        if (sheets.includes(false)) throw new Error(`a starter has no sheet: ${sheets}`);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; });
        await page.evaluate(WIN);
        await wait(page, () => !window.hextable.state.encounter && window.hextable.state.conclusion);
        await page.evaluate(() => { window.hextable.act({ type: 'conclusion', edit: { bonus: [{ amount: 1200, reason: 'Smoke' }] } }); window.hextable.act({ type: 'conclusion', publish: true }); });
        await calm(page);
        await waitShown(page, '#cc .lu');
        const n = await page.$$eval('#cc .lu-go', (b) => b.filter((x) => !x.disabled).length);
        if (n !== 4) throw new Error(`${n} live Level up buttons on the card, not 4`);
        const text = await page.textContent('#cc .lu');
        if (!/\w can reach level 2\./.test(text)) throw new Error(`the line says "${text}"`);
        const m = await box(page, '#cc .lu-go');
        if (m.h < 44) throw new Error(`the button is ${m.h} px high`);
        const c = await box(page, '.cc-card');
        if (c.l < 0 || c.r > c.vw) throw new Error(`the card runs off the side: ${JSON.stringify(c)}`);
        await shot(page, `levelup-${tag}-1-rewards`);
      });
      await run.do('tapping Level up on the card puts the card away and opens the level-up screen; saving makes level 2', async () => {
        await tap('#cc [data-levelup="fighter"]');
        await waitShown(page, '#qb'); await waitShown(page, '#cc', false);
        const title = await page.textContent('#qb h2');
        if (!/Level up Brenna/.test(title)) throw new Error(`the screen says "${title}"`);
        await shot(page, `levelup-${tag}-2-screen`);
        await tap('#qb-save');
        await wait(page, () => window.hextable.state.entities.fighter.level === 2);
        const hp = await state(page, (S) => S.entities.fighter.maxHp);
        if (hp <= 12) throw new Error(`Brenna has ${hp} Hit Points at level 2`);
        await waitShown(page, '#qb', false);
      });
      await run.do('the character card has a Level up chip for a ready hero, and tapping it opens the screen', async () => {
        await closePanels(page);
        await page.evaluate(() => window.hextable.select('rogue'));
        await openMenu(page, 'sheet');                       // M3: the status block (level chip) is the top of the Character screen
        await waitShown(page, '#c-level .lu-go');
        const txt = await page.textContent('#c-level');
        if (!/Level 2 is ready/.test(txt)) throw new Error(`the chip says "${txt}"`);
        const m = await box(page, '#c-level .lu-go');
        if (m.h < 44 || m.b > m.vh) throw new Error(`the chip button is ${JSON.stringify(m)}`);
        await shot(page, `levelup-${tag}-3-card`);
        await tap('#c-level .lu-go');
        await waitShown(page, '#qb');
        if (!/Level up Pip/.test(await page.textContent('#qb h2'))) throw new Error('the screen is not for Pip');
        await tap('#qb-cancel'); await waitShown(page, '#qb', false);
      });
      await run.do('the sheet has the line and the button too; the DM tab says why Level up is off for a hero who is not selected', async () => {
        await openTab(page, 'sheet');
        await waitShown(page, '#sheet-body .lu-go');
        if (!/Pip can reach level 2\./.test(await page.textContent('#sheet-body .lu'))) throw new Error('the sheet line is wrong');
        await shot(page, `levelup-${tag}-4-sheet`);
        await tap('#sheet-body [data-levelup="rogue"]'); await waitShown(page, '#qb');
        await tap('#qb-cancel'); await waitShown(page, '#qb', false);
        await openTab(page, 'dm'); await waitShown(page, '#dm');
        await page.evaluate(() => window.hextable.select(Object.keys(window.hextable.state.entities).find((id) => window.hextable.state.entities[id].side === 'foe')));
        await wait(page, () => document.getElementById('qb-levelup')?.disabled);
        const why = await page.textContent('#qb-levelup-why');
        if (!/Only a character levels up/.test(why) || !(await shown(page, '#qb-levelup-why'))) throw new Error(`the DM tab says "${why}"`);
        await closeMenu(page);
      });
      await run.do('in a fight the chip goes and the sheet and the DM tab say in words that it waits', async () => {
        await page.evaluate(() => {
          const h = window.hextable;
          for (const e of Object.values(h.state.entities)) if (e.side === 'foe') h.act({ type: 'setHp', actor: e.id, hp: e.maxHp });
        });
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.side === 'foe' && e.hp > 0 && !e.hidden));
        await page.evaluate(() => { const h = window.hextable, foe = Object.values(h.state.entities).find((e) => e.side === 'foe' && e.hp > 0 && !e.hidden); h.act({ type: 'startEncounter', center: foe.pos, radius: 40 }); });
        await wait(page, () => !!window.hextable.state.encounter);
        // The first turn's beat selects the hero whose turn it is (app.js, the 'turn' event) once it has played, and the order is rolled: so pick the cleric only after the
        // initiative dice and the beats are done, or a hero who rolled first is picked back over it and the sheet is somebody else's.
        await calm(page);
        await page.evaluate(() => window.hextable.select('cleric'));
        await calm(page);
        if (await shown(page, '#c-level .lu-go')) throw new Error('the chip is on the card in a fight');
        await openTab(page, 'sheet');
        await waitShown(page, '#sheet-body .lu-why');
        if (!/middle of a fight/.test(await page.textContent('#sheet-body .lu-why'))) throw new Error('the sheet does not say it waits');
        if (!(await page.$eval('#sheet-body .lu-go', (b) => b.disabled))) throw new Error('the sheet button is live in a fight');
        await shot(page, `levelup-${tag}-5-fight`);
        await openTab(page, 'dm'); await waitShown(page, '#dm');
        await wait(page, () => /middle of a fight/.test(document.getElementById('qb-levelup-why')?.textContent ?? ''));
      });
    } finally { await ctx.close(); }
  });
}

async function levelCard(browser, url, label, opts, touch) {
  await scenario(label, async (run) => {
    const ctx = await browser.newContext(opts);
    const tag = touch ? 'phone' : 'desktop';
    try {
      const page = await ctx.newPage(); run.watch(page);
      const tap = (sel) => (touch ? page.locator(sel).tap() : page.locator(sel).click());
      await run.do('solo: Done on the rewards form puts no card up (that is why the playtest saw a log line), and the level card stays on the map instead', async () => {
        await open(page, url); await playSolo(page); await closePanels(page);
        await page.evaluate(() => { document.getElementById('dm-auto').checked = false; });
        await page.evaluate(WIN);
        await wait(page, () => !window.hextable.state.encounter && window.hextable.state.conclusion);
        await page.evaluate(() => window.hextable.act({ type: 'conclusion', edit: { bonus: [{ amount: 1200, reason: 'Smoke' }] } }));
        if (!(await shown(page, '#cc [data-cc="publish"]'))) await page.evaluate(() => document.getElementById('cc-chip').click());      // the form waits as a line at first
        await waitShown(page, '#cc [data-cc="publish"]');
        await tap('#cc [data-cc="publish"]');
        await calm(page);
        await waitShown(page, '#level-card .lu-go');
        if (await shown(page, '#cc')) throw new Error('the rewards card is up in solo after Done');
        const n = await page.$$eval('#level-card .lu-go', (b) => b.filter((x) => !x.disabled && x.getBoundingClientRect().height >= 44).length);
        if (n !== 4) throw new Error(`${n} live Level up buttons of 44 px on the level card, not 4`);
        const c = await box(page, '#level-card');
        if (c.l < 0 || c.r > c.vw || c.t < 0 || c.b > c.vh) throw new Error(`the level card is off the screen: ${JSON.stringify(c)}`);
        await shot(page, `levelcard-${tag}-1`);
      });
      await run.do('a menu takes the card away and closing it brings it back; Level up opens the screen with the card out of the way', async () => {
        await openMenu(page, 'sheet');
        if (await shown(page, '#level-card')) throw new Error('the level card is over the drawer');
        await closeMenu(page);
        await waitShown(page, '#level-card');
        await tap('#level-card [data-levelup="fighter"]');
        await waitShown(page, '#qb');
        if (await shown(page, '#level-card')) throw new Error('the level card is over the level-up screen');
        await tap('#qb-save');
        await wait(page, () => window.hextable.state.entities.fighter.level === 2);
        await waitShown(page, '#qb', false);
        await waitShown(page, '#level-card');
        const left = await page.$$eval('#level-card .lu-go', (b) => b.length);
        if (left !== 3) throw new Error(`${left} rows left, not 3`);
      });
      await run.do('the x puts it away until another level is ready', async () => {
        await tap('#level-card [data-lc="close"]');
        await waitShown(page, '#level-card', false);
      });
    } finally { await ctx.close(); }
  });
}

async function player(browser, url) {
  await scenario('level up for a phone player at a table: the line and the reason on the page, no button', async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      let id;
      await run.do('a DM hosts, a phone player joins and plays Brenna; the DM wins a fight with 1,200 bonus XP and shows the rewards', async () => {
        await open(host, url);
        await host.fill('#lobby-name', 'Smoke DM'); await host.click('#lobby-host');
        await wait(host, () => window.hextable?.state?.entities);
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(phone, url);
        await phone.fill('#lobby-name', 'Smoke Player'); await phone.fill('#lobby-code', code); await phone.click('#lobby-join');
        await wait(phone, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(host, 'dm');
        await host.click('#dm-table button:has-text("Let in")');
        await waitShown(phone, '#lobby', false);
        await wait(phone, () => window.hextable.state?.entities?.fighter);
        await closeMenu(host);
        const b = await freeHero(phone);
        id = await phone.evaluate((n) => Object.values(window.hextable.state.entities).find((e) => e.name === n).id, b.name);
        await b.claim(); await closeMenu(phone);
        await wait(host, (i) => !!window.hextable.state.entities[i].owner, id);
        await host.evaluate(() => { document.getElementById('dm-auto').checked = false; });
        await host.evaluate(WIN);
        await wait(host, () => !window.hextable.state.encounter && window.hextable.state.conclusion);
        await host.evaluate(() => { window.hextable.act({ type: 'conclusion', edit: { bonus: [{ amount: 1200, reason: 'Smoke' }] } }); window.hextable.act({ type: 'conclusion', publish: true }); });
        await calm(host); await calm(phone);
        await waitShown(phone, '#cc .lu');
      });
      await run.do('the phone card says the character can reach level 2 and why only the DM does it, in text, with no button; nothing is cut off', async () => {
        const mine = await phone.evaluate((i) => window.hextable.state.entities[i].name, id);
        const text = await phone.textContent(`#cc .lu[data-lu="${id}"]`);
        if (!new RegExp(`${mine} can reach level 2\\.`).test(text)) throw new Error(`the line says "${text}"`);
        const live = await phone.$$eval('#cc .lu-go', (b) => b.length);
        if (live) throw new Error(`${live} Level up buttons for a player (#1911: the words stay, the button goes)`);
        const why = await phone.textContent('#cc .lu-why');
        if (!/Only the DM levels a character up at this table\. Ask your DM\./.test(why)) throw new Error(`the reason says "${why}"`);
        if (!(await shown(phone, '#cc .lu-why'))) throw new Error('the reason is not on screen');
        const c = await box(phone, '.cc-card');
        if (c.l < 0 || c.r > c.vw || c.t < 0 || c.b > c.vh) throw new Error(`the card is off the screen: ${JSON.stringify(c)}`);
        await shot(phone, 'levelup-phone-6-player-rewards');
        await phone.locator('#cc [data-cc="continue"]').tap(); await waitShown(phone, '#cc', false);
      });
      await run.do('the player\'s character card has the chip with the reason; the DM\'s own card has a live button', async () => {
        await phone.evaluate((i) => window.hextable.select(i), id);
        await openMenu(phone, 'sheet');                      // M3: the level chip is in the Character screen
        await waitShown(phone, '#c-level .lu-why');
        if (!/Ask your DM/.test(await phone.textContent('#c-level .lu-why'))) throw new Error('no reason on the card');
        if (await phone.$('#c-level .lu-go') || await phone.$('#level-card .lu-go')) throw new Error('a player has a Level up button that does nothing (#1911)');
        const m = await box(phone, '#c-level');
        if (m.r > m.vw || m.l < 0) throw new Error(`the chip is cut off: ${JSON.stringify(m)}`);
        await shot(phone, 'levelup-phone-7-player-card');
        await host.evaluate((i) => window.hextable.select(i), id);
        await openMenu(host, 'sheet');
        await waitShown(host, '#c-level .lu-go');
        if (await host.$eval('#c-level .lu-go', (b) => b.disabled)) throw new Error('the DM\'s button is off');
      });
    } finally { await phoneCtx.close(); await hostCtx.close(); }
  });
}

// ---------- Multiclass characters on the build and level-up screens (#1361, DEBT C12 client) ----------
// A sheet with `classes` is shown whole and kept whole; a level-up asks which class takes the level; a second class added at a level-up turns the sheet into `classes`; a
// class the character may not take is refused in the engine's own words (derive.js `validate`: 13 in the primary ability). The engine decides, the screen shows its words.
const VEX = { name: 'Vex', classes: [{ class: 'fighter', level: 4, subclass: 'champion' }, { class: 'wizard', level: 3, subclass: 'evoker', spells: ['fire-bolt', 'light', 'mage-hand', 'shield', 'magic-missile', 'sleep'] }],
  abilities: { str: 16, dex: 12, con: 14, int: 14, wis: 10, cha: 8 }, skills: ['athletics', 'perception'], extraSkills: ['history', 'insight'], choices: { 'fighting-style': 'archery' },
  armour: 'chain-mail', shield: true, weapons: ['longsword'], look: { color: '#5b6fb5' } };
// A Fighter 3 / Rogue 2 (taken in that order) for the order controls, and a three-class sheet with two casting classes (Wizard and Cleric) for the spell blocks (#1365).
const RHO = { name: 'Rho', classes: [{ class: 'fighter', level: 3, subclass: 'champion' }, { class: 'rogue', level: 2 }], abilities: { str: 16, dex: 14, con: 14, int: 14, wis: 14, cha: 8 }, skills: ['athletics', 'perception', 'stealth'],
  choices: { 'fighting-style': 'archery' }, armour: 'chain-mail', shield: true, weapons: ['longsword'], look: { color: '#5b6fb5' } };
// A Cleric with a level kept for each spell (#2127), for the one list of spells at a level-up.
const LYR = { name: 'Lyr', class: 'cleric', level: 1, abilities: { str: 14, dex: 12, con: 14, int: 10, wis: 16, cha: 8 }, skills: ['insight', 'religion'], choices: { 'divine-order': 'protector' }, look: { color: '#5b6fb5' },
  spells: ['guidance', 'sacred-flame', 'thaumaturgy', 'bless', 'command', 'healing-word', 'guiding-bolt'], spellsAt: Object.fromEntries(['guidance', 'sacred-flame', 'thaumaturgy', 'bless', 'command', 'healing-word', 'guiding-bolt'].map((id) => [id, 1])) };
// Brings an element to the middle of its list and lets the scroll land.
const settle = async (page, sel) => { await page.$eval(sel, (e) => e.scrollIntoView({ block: 'center' })); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); };
const TRI = { name: 'Tri', classes: [{ class: 'wizard', level: 3, subclass: 'evoker', spells: ['fire-bolt', 'light', 'mage-hand', 'shield', 'magic-missile', 'sleep'] }, { class: 'cleric', level: 2, spells: ['guidance', 'sacred-flame', 'bless'] }, { class: 'fighter', level: 1 }],
  abilities: { str: 14, dex: 12, con: 14, int: 16, wis: 14, cha: 8 }, skills: ['arcana', 'history'], choices: { 'divine-order': 'protector', 'fighting-style': 'archery' }, look: { color: '#5b6fb5' } };
const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v);

export async function multiclass(browser, url, label, opts, touch) {
  await scenario(label, async (run) => {
    const ctx = await browser.newContext(opts);
    const tag = touch ? 'phone' : 'desktop';
    try {
      const page = await ctx.newPage(); run.watch(page);
      const tap = (sel) => (touch ? page.locator(sel).tap() : page.locator(sel).click());
      const val = (sel) => page.$eval(sel, (e) => e.value);
      const sheetOf = (id) => state(page, (S, i) => S.entities[i].sheet, id);
      const dmOpen = async (id, button) => {
        await closePanels(page);
        await page.evaluate((i) => window.hextable.select(i), id);
        await openTab(page, 'dm'); await waitShown(page, '#dm');
        await tap(button); await waitShown(page, '#qb');
      };
      let vex;
      await run.do('a two-class hero opens in Edit sheet with both classes, levels and subclasses, and saved unchanged keeps the sheet as it was', async () => {
        await open(page, url); await playSolo(page); await closePanels(page);
        await page.evaluate((sh) => window.hextable.act({ type: 'setSheet', sheet: sh }), VEX);
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Vex'));
        vex = await page.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.name === 'Vex').id);
        await dmOpen(vex, '#qe-edit');
        const got = await page.evaluate(() => ['qb-class', 'qb-levelsel', 'qb-subclass', 'qb-class-2', 'qb-levelsel-2', 'qb-subclass-2'].map((i) => document.getElementById(i)?.value));
        if (got.join() !== 'fighter,4,champion,wizard,3,evoker') throw new Error(`the Who section shows ${got}`);
        if (!touch && !/Fighter \(Champion\) 4 \/ Wizard \(Evoker\) 3/.test(await page.textContent('#qb-derived'))) throw new Error('the live sheet does not name both classes');      // the phone's strip has no heading; its Who bar names them
        await shot(page, `multiclass-${tag}-1-edit`);
        await tap('#qb-save');
        await waitShown(page, '#qb', false);
        // What the screen always normalises (and a sheet that was already so shows no change): `look` is kept as { color }, empty lists (`expertise`, `feats`, a class's `spells`) are dropped, and `skills` is always present.
        const after = await sheetOf(vex);
        if (JSON.stringify(sorted(after)) !== JSON.stringify(sorted(VEX))) throw new Error(`the sheet changed: ${JSON.stringify(sorted(after))}`);
      });
      await run.do('Level up asks which class takes the level; a level in the second class keeps the first class, both subclasses and the spells, and shows the Hit Point Dice the engine works out', async () => {
        await dmOpen(vex, '#qb-levelup');
        await waitShown(page, '#qb-take');
        const chips = await page.$$eval('#qb-take label', (l) => l.map((x) => x.textContent.trim()));
        if (chips.join('|') !== 'Fighter 4 to 5|Wizard 3 to 4|A new class') throw new Error(`the choice is ${chips}`);
        await shot(page, `multiclass-${tag}-2-which`);
        await tap('#qb-take label:has(#qb-take-o-1)');
        await wait(page, () => /Wizard goes from level 3 to 4/.test(document.getElementById('qb-take-note')?.textContent ?? ''));
        const gain = await page.textContent('#qb-gain');
        if (!/Level 7 to 8/.test(gain) || !/Hit Point Dice 4d10 \+ 3d6 to 4d10 \+ 4d6/.test(gain)) throw new Error(`what the level brings says "${gain.slice(0, 300)}"`);
        await shot(page, `multiclass-${tag}-3-wizard`);
        await openSec(page, 'who');
        const lv = await page.evaluate(() => ['qb-levelsel', 'qb-levelsel-2'].map((i) => [document.getElementById(i).value, document.getElementById(i).disabled]));
        if (JSON.stringify(lv) !== '[["4",true],["4",true]]') throw new Error(`the levels are ${JSON.stringify(lv)}`);
        if (!/Level up to 8/.test(await page.textContent('#qb-save'))) throw new Error('the button does not say level 8');
        await shot(page, `multiclass-${tag}-3b-who`);
        await tap('#qb-save');
        await wait(page, (i) => window.hextable.state.entities[i].level === 8, vex);
        await waitShown(page, '#qb', false);
        const sh = await sheetOf(vex);
        const want = { ...VEX, classes: [VEX.classes[0], { ...VEX.classes[1], level: 4, book: ['shield', 'magic-missile', 'sleep'].map((id) => ({ id })) }] };       // a Wizard from before spellbooks
        if (JSON.stringify(sorted(sh)) !== JSON.stringify(sorted(want))) throw new Error(`the sheet is ${JSON.stringify(sorted(sh))}`);
      });
      await run.do('a single-class hero takes a second class at a level-up: the sheet turns into `classes`, and the skill the new class gives is asked for', async () => {
        await dmOpen('fighter', '#qb-levelup');
        await waitShown(page, '#qb-take');
        const chips = await page.$$eval('#qb-take label', (l) => l.map((x) => x.textContent.trim()));
        if (chips.join('|') !== 'Fighter 1 to 2|A new class') throw new Error(`the choice is ${chips}`);
        await tap('#qb-take label:has(#qb-take-o-new)');
        await waitShown(page, '#qb-take-new');
        const classes = await page.$$eval('#qb-take-new option', (o) => o.map((x) => x.value));
        if (classes.includes('fighter') || !classes.includes('rogue')) throw new Error(`the new class list is ${classes}`);
        await page.selectOption('#qb-take-new', 'rogue');
        await wait(page, () => /Rogue starts at level 1/.test(document.getElementById('qb-take-why')?.textContent ?? ''));
        if (!(await page.$eval('#qb-save', (b) => b.disabled))) throw new Error('Save is on before the Rogue skill is chosen');
        if (!/1 skill/.test(await page.textContent('#qb-save-why'))) throw new Error(`the screen says "${await page.textContent('#qb-save-why')}"`);
        await shot(page, `multiclass-${tag}-4-new-class`);
        await openSec(page, 'skills');
        // A later Rogue gives one skill from the Rogue's own list (the pack's `skills.from`), not from any skill: its block offers those and no others, apart from the Fighter's own list above it.
        const lists = await page.evaluate(async () => {
          const { CONTENT } = await import('./shared/content/index.js');
          return { rogue: [...CONTENT.classes.rogue.skills.from].sort(), later: [...document.querySelectorAll('#qb-skills-c2 input')].map((i) => i.id.replace('qb-skill-c2-', '')).sort(), fighter: [...document.querySelectorAll('#qb-skills-class input')].map((i) => i.id.replace('qb-skill-', '')).sort(), fighterOwn: [...CONTENT.classes.fighter.skills.from].sort() };
        });
        if (JSON.stringify(lists.later) !== JSON.stringify(lists.rogue)) throw new Error(`the Rogue's block offers ${lists.later}, not ${lists.rogue}`);
        if (JSON.stringify(lists.fighter) !== JSON.stringify(lists.fighterOwn)) throw new Error(`the Fighter's block offers ${lists.fighter}`);
        if (lists.later.includes('survival') || lists.later.includes('history')) throw new Error('the Rogue block offers a skill that is not on its list');
        if (!/Rogue list, taken later/.test(await page.textContent('#qb'))) throw new Error('the Rogue block is not named');
        await page.locator('#qb-skills-c2').scrollIntoViewIfNeeded();
        await shot(page, `multiclass-${tag}-4b-rogue-skills`);
        await tap('label:has(#qb-skill-c2-stealth)');
        await wait(page, () => !document.getElementById('qb-save').disabled);
        await tap('#qb-save');
        await wait(page, () => window.hextable.state.entities.fighter.level === 2);
        await waitShown(page, '#qb', false);
        const sh = await sheetOf('fighter');
        if (sh.class !== undefined || sh.level !== undefined || JSON.stringify(sh.classes.map((k) => [k.class, k.level])) !== '[["fighter",1],["rogue",1]]') throw new Error(`the sheet is ${JSON.stringify(sh)}`);
        if (!sh.skills.includes('stealth')) throw new Error('the Rogue skill is not on the sheet');
      });
      await run.do('a class the hero may not take is refused in the engine\'s words, on the screen and when the sheet is sent', async () => {
        await dmOpen('cleric', '#qb-levelup');
        await waitShown(page, '#qb-take');
        await tap('#qb-take label:has(#qb-take-o-new)');
        await waitShown(page, '#qb-take-new');
        await page.selectOption('#qb-take-new', 'wizard');
        await wait(page, () => /of 13 or more/.test(document.getElementById('qb-take-why')?.textContent ?? ''));
        const why = (await page.textContent('#qb-take-why')).trim();
        if (!/Intelligence of 13 or more/.test(why)) throw new Error(`the words are "${why}"`);
        if (!(await page.$eval('#qb-save', (b) => b.disabled))) throw new Error('Save is on for a class the hero may not take');
        if (!(await page.textContent('#qb-problems')).includes(why)) throw new Error('the problems list does not say it');
        await shot(page, `multiclass-${tag}-5-refused`);
        // The engine says the same when the sheet is sent.
        const said = await page.evaluate(() => {
          const h = window.hextable, e = h.state.entities.cleric, s = structuredClone(e.sheet), first = { class: s.class, level: s.level, ...(s.subclass ? { subclass: s.subclass } : {}), ...(s.spells ? { spells: s.spells } : {}) };
          delete s.class; delete s.level; delete s.subclass; delete s.spells; s.classes = [first, { class: 'wizard', level: 1 }];
          h.act({ type: 'levelUp', actor: 'cleric', sheet: s });
          return null;
        });
        void said;
        await wait(page, (w) => document.getElementById('toast')?.textContent.includes(w), why);
        if (await state(page, (S) => S.entities.cleric.level) !== 1) throw new Error('the refused sheet changed the cleric');
        await tap('#qb-cancel'); await waitShown(page, '#qb', false);
      });
      let rho;
      await run.do('the classes of a two-class sheet are moved up and down; the first class is named in plain words, the engine\'s words show what the new order needs, and the saved order is kept', async () => {
        await page.evaluate((sh) => window.hextable.act({ type: 'setSheet', sheet: sh }), RHO);
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Rho'));
        rho = await page.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.name === 'Rho').id);
        await dmOpen(rho, '#qe-edit');
        const note = await page.textContent('#qb-order-note');
        if (!/Fighter is the first class: the one Rho started with, so its saving throws and its starting proficiencies/.test(note)) throw new Error(`the note says "${note}"`);
        const ids = await page.$$eval('.qb-cls-move', (b) => b.map((x) => x.id));
        if (ids.join() !== 'qb-class-down-1,qb-class-up-2') throw new Error(`the move buttons are ${ids}`);
        const h = await page.$$eval('.qb-cls-move', (b) => b.map((x) => x.getBoundingClientRect().height));
        if (h.some((x) => x < 44)) throw new Error(`a move button is ${h} px high`);
        await shot(page, `multiclass-${tag}-6-order`);
        await tap('#qb-class-up-2');
        await wait(page, () => document.getElementById('qb-class')?.value === 'rogue');
        const got = await page.evaluate(() => ['qb-class', 'qb-levelsel', 'qb-class-2', 'qb-levelsel-2', 'qb-subclass-2'].map((i) => document.getElementById(i)?.value));
        if (got.join() !== 'rogue,2,fighter,3,champion') throw new Error(`after the move: ${got}`);
        if (!/Rogue is now the first class/.test(await page.textContent('#qb-order-moved'))) throw new Error('the move is not said');
        if (!/Rogue is the first class/.test(await page.textContent('#qb-order-note'))) throw new Error('the note still names the Fighter');
        if (!(await page.$eval('#qb-save', (b) => b.disabled))) throw new Error('Save is on with too few skills for the new first class');
        const said = await page.textContent('#qb-problems');
        if (!/This character chooses 4 skills \(4 from the Rogue list\); 3 are ticked\./.test(said)) throw new Error(`the engine's words are "${said}"`);
        await shot(page, `multiclass-${tag}-7-moved`);
        await openSec(page, 'skills');
        await tap('label:has(#qb-skill-acrobatics)');
        await wait(page, () => !document.getElementById('qb-save').disabled);
        await tap('#qb-save');
        await waitShown(page, '#qb', false);
        const sh = await sheetOf(rho);
        if (JSON.stringify(sh.classes.map((k) => [k.class, k.level, k.subclass ?? null])) !== '[["rogue",2,null],["fighter",3,"champion"]]') throw new Error(`the saved order is ${JSON.stringify(sh.classes)}`);
        if (!sh.skills.includes('acrobatics')) throw new Error('the new skill is not on the sheet');
      });
      await run.do('at a level-up the order is not offered, and the engine refuses a sheet that changes it, in its own words', async () => {
        await dmOpen(rho, '#qb-levelup');
        await waitShown(page, '#qb-take');
        await openSec(page, 'who');
        if (await page.$('.qb-cls-move')) throw new Error('a level-up offers to move a class');
        if (!/stay in the order they were taken/.test(await page.textContent('#qb-order-note'))) throw new Error('the level-up does not say the order stays');
        await tap('#qb-cancel'); await waitShown(page, '#qb', false);
        await page.evaluate(() => {
          const h = window.hextable, s = structuredClone(h.state.entities.rho ? h.state.entities.rho.sheet : Object.values(h.state.entities).find((e) => e.name === 'Rho').sheet);
          s.classes = [s.classes[1], { ...s.classes[0], level: s.classes[0].level + 1 }];
          h.act({ type: 'levelUp', actor: Object.values(h.state.entities).find((e) => e.name === 'Rho').id, sheet: s });
        });
        await wait(page, () => /in the order taken/.test(document.getElementById('toast')?.textContent ?? ''));
        if ((await sheetOf(rho)).classes[0].class !== 'rogue' || (await state(page, (S, i) => S.entities[i].level, rho)) !== 5) throw new Error('the refused sheet changed the character');
      });
      await run.do('a level-up offers one list: an earlier spell holds its level, a new one the new level on gold, a tap moves nothing, a refusal is words, and the engine takes what was chosen (#2127)', async () => {
        await page.evaluate((sh) => window.hextable.act({ type: 'setSheet', sheet: sh }), LYR);
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Lyr'));
        const lyr = await page.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.name === 'Lyr').id);
        await dmOpen(lyr, '#qb-levelup');
        await openSec(page, 'spells'); await waitShown(page, '#qb-spell-need');
        const box = (id) => page.$eval(`#qb-spell-${id}`, (e) => [e.querySelector('.box').className, e.querySelector('.box').textContent].join(' '));
        const layout = () => page.evaluate(() => { const b = document.querySelector('#qb .acc-body'); return JSON.stringify([b.scrollTop, b.scrollHeight, ...[...b.querySelectorAll('.sp-row, h3, .rule, .sp-bar')].map((x) => { const r = x.getBoundingClientRect(); return [r.top, r.height]; })]); });
        const press = async (id) => { await settle(page, `#qb-spell-${id}`); const was = await layout(); await tap(`#qb-spell-${id}`); await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))); if ((await layout()) !== was) throw new Error(`a tap on ${id} moved the list`); };
        if (await box('guidance') !== 'box old 1') throw new Error(`Guidance's box: ${await box('guidance')}`);
        await press('command'); if (await box('command') !== 'box old 1' || !/Prepared spells change after a Long Rest/.test(await page.textContent('#qb-spell-msg'))) throw new Error('a prepared spell of a Cleric was given up at a level-up');
        await press('guidance'); if (await box('guidance') !== 'box gone ') throw new Error(`given up: ${await box('guidance')}`);
        await press('sacred-flame'); if (!/That swap is used/.test(await page.textContent('#qb-spell-msg'))) throw new Error('a second swap was let through');
        await press('light'); await press('sanctuary');
        if (await box('light') !== 'box new 2' || await box('sanctuary') !== 'box new 2') throw new Error(`new: ${await box('light')}, ${await box('sanctuary')}`);
        if (await page.textContent('#qb-spell-need') !== 'All chosen') throw new Error(`the bar says ${await page.textContent('#qb-spell-need')}`);
        await shot(page, `levelup-${tag}-spell-list`);
        await tap('#qb-save'); await waitShown(page, '#qb', false);
        const sh = await sheetOf(lyr);
        if (sh.level !== 2 || sh.spells.includes('guidance') || sh.spellsAt.light !== 2 || sh.spellsAt.sanctuary !== 2 || sh.spellsAt.command !== 1) throw new Error(`the sheet is ${JSON.stringify([sh.level, sh.spells, sh.spellsAt])}`);
      });
      await run.do('a three-class sheet with two casting classes shows a spell block for each, one under the other, and none for the class that does not cast', async () => {
        await page.evaluate((sh) => window.hextable.act({ type: 'setSheet', sheet: sh }), TRI);
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Tri'));
        const tri = await page.evaluate(() => Object.values(window.hextable.state.entities).find((e) => e.name === 'Tri').id);
        await dmOpen(tri, '#qe-edit');
        await openSec(page, 'spells');
        await waitShown(page, '#sp-g-class-wizard'); await waitShown(page, '#sp-g-class-cleric');
        const heads = await page.$$eval('#qb-spells .sp-grp > h3 .ttl', (h) => h.map((x) => x.textContent));
        if (heads.slice(0, 3).join() !== 'Cantrips,Prepared spells · Cleric,Spellbook · Wizard' && heads.slice(0, 3).join() !== 'Cantrips,Spellbook · Wizard,Prepared spells · Cleric') throw new Error(`the groups are ${heads}`);
        const own = await page.evaluate(() => ({ w: !!document.querySelector('#sp-g-class-wizard [data-sprow$="/burning-hands"]') && !document.querySelector('#sp-g-class-wizard [data-sprow$="/bless"]'), c: !!document.querySelector('#sp-g-class-cleric [data-sprow$="/bless"]') && !document.querySelector('#sp-g-class-cleric [data-sprow$="/burning-hands"]') }));
        if (!own.w || !own.c) throw new Error(`each group should hold its own class's list: ${JSON.stringify(own)}`);
        const count = (g) => page.textContent(`#sp-g-class-${g} > h3`);
        if (!/3 of \d+$/.test(await count('wizard')) || !/1 of \d+$/.test(await count('cleric'))) throw new Error(`the counts say ${await count('wizard')} and ${await count('cleric')}`);
        if (!/Spell slots.*Level 1/.test(await page.textContent('#qb-spell-slots'))) throw new Error('the shared slots are not said');
        await settle(page, '#qb-spell-cleric-bless');
        await shot(page, `multiclass-${tag}-8-spells`);
        await tap('#qb-spell-cleric-bless');
        await wait(page, () => /0 of/.test(document.querySelector('#sp-g-class-cleric > h3').textContent));
        if (!/3 of \d+$/.test(await count('wizard'))) throw new Error('the Wizard count moved with the Cleric spell');
        await tap('#qb-cancel'); await waitShown(page, '#qb', false);
      });
    } finally { await ctx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=levelup.
export default async function (browser, url) {
  await solo(browser, url, 'level up in solo at 1280x800 with a mouse', { viewport: { width: 1280, height: 800 } }, false);
  await solo(browser, url, 'level up in solo at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, true);
  await levelCard(browser, url, 'the level card in solo at 1280x800 with a mouse', { viewport: { width: 1280, height: 800 } }, false);
  await levelCard(browser, url, 'the level card in solo at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, true);
  await player(browser, url);
  await multiclass(browser, url, 'multiclass build and level-up in solo at 1280x800 with a mouse', { viewport: { width: 1280, height: 800 } }, false);
  await multiclass(browser, url, 'multiclass build and level-up in solo at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }, true);
}
