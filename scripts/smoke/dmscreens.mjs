import { scenario, wait, state, shown, waitShown, open, closeMenu, openTab, openMenu, openFold, spotsFor, spawnNear, placeBeside, calm } from './lib.mjs';

// ---------- the DM's screens for hidden creatures and handouts (#1161) ----------
// A hosted table with a DM window and a player window, each in a browser context of its own. Run twice, so each screen is used at 1280x800 with a mouse
// and at 390x844 with touch (the DM on one, the player on the other). Everything is read from `window.hextable.state` of each window: the player's state is
// the view the server sends it, so a creature or handout the player must not know is simply absent there.
const DESK = { viewport: { width: 1280, height: 800 } }, PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
const press = (page, touch, sel) => (touch ? page.locator(sel).tap() : page.locator(sel).click());

async function table(browser, url, label, dmOpts, plOpts) {
  await scenario(label, async (run) => {
    const dmTouch = !!dmOpts.hasTouch, plTouch = !!plOpts.hasTouch;
    const dmCtx = await browser.newContext(dmOpts), plCtx = await browser.newContext(plOpts);
    try {
      const dm = await dmCtx.newPage(), pl = await plCtx.newPage();
      run.watch(dm, ' (dm)'); run.watch(pl, ' (player)');
      let id = null;
      const known = (page, i) => page.evaluate((x) => !!window.hextable.state.entities[x], i);

      await run.do('the DM hosts a table and a player is let in', async () => {
        await open(dm, url); await dm.fill('#lobby-name', 'Screens DM'); await dm.click('#lobby-host');
        await wait(dm, () => window.hextable?.state?.entities);
        await wait(dm, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        const code = await dm.evaluate(() => document.querySelector('#dm-table code').textContent);
        await open(pl, url); await pl.fill('#lobby-name', 'Screens Player'); await pl.fill('#lobby-code', code); await pl.click('#lobby-join');
        await wait(pl, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        await openTab(dm, 'dm'); await waitShown(dm, '#dm');
        await dm.locator('#dm-table button:has-text("Let in")').click();
        await waitShown(pl, '#lobby', false);
        await wait(pl, () => window.hextable.state?.entities?.fighter);
        await closeMenu(dm);
      });

      await run.do('hidden creatures: with Add hidden ticked, a monster placed by a tap on the map is there for the DM and not in the player\'s state', async () => {
        await openMenu(dm, 'dm/creatures'); await openFold(dm, 'creatures');
        await dm.locator('#dm-hidden').scrollIntoViewIfNeeded();
        await dm.locator('#dm-hidden').check();
        if (!(await dm.locator('#dm-hidden').isChecked())) throw new Error('Add hidden would not stay ticked');
        await dm.locator('#dm-spawn [data-monster="goblin-warrior"]').scrollIntoViewIfNeeded();
        await press(dm, dmTouch, '#dm-spawn [data-monster="goblin-warrior"]');
        await waitShown(dm, '#drawer', false);
        await wait(dm, () => window.hextable.mode.kind === 'spawn');
        const { spots, error } = await spotsFor(dm, 'goblin-warrior', { near: 'fighter', extra: { hidden: true } });
        if (!spots.length) throw new Error(`no hex takes a goblin warrior: ${error}`);
        const before = await dm.evaluate(() => Object.keys(window.hextable.state.entities));
        await dm.evaluate((hex) => window.hextable.R.onTap({ hex, id: null }), spots[0]);
        await wait(dm, (b) => Object.keys(window.hextable.state.entities).some((k) => !b.includes(k)), before);
        id = await dm.evaluate((b) => Object.keys(window.hextable.state.entities).find((k) => !b.includes(k)), before);
        if (!(await state(dm, (S, i) => S.entities[i].hidden === true, id))) throw new Error('the DM\'s creature is not marked hidden');
        // the player has had every update the DM has: a later change of the DM's reaches the player, and the creature is still not in what it was sent
        await dm.evaluate(() => window.hextable.act({ type: 'setHp', actor: 'fighter', hp: 3 }));
        await wait(pl, () => window.hextable.state.entities.fighter.hp === 3);
        if (await known(pl, id)) throw new Error('the player was sent the hidden creature');
        await dm.locator('#dm-hidden').evaluate((e) => { e.checked = false; });
      });

      await run.do('hidden creatures: the DM selects it, the button says Reveal selected, and a tap on it shows the creature to the player', async () => {
        await dm.evaluate((i) => window.hextable.select(i), id);
        await openMenu(dm, 'dm/creatures'); await openFold(dm, 'creatures');
        await dm.locator('#dm-hide').scrollIntoViewIfNeeded();
        await wait(dm, () => /Reveal selected/.test(document.getElementById('dm-hide').textContent) && !document.getElementById('dm-hide').disabled);
        await press(dm, dmTouch, '#dm-hide');
        await wait(pl, (i) => !!window.hextable.state.entities[i], id);
        if (await state(pl, (S, i) => S.entities[i].hidden === true, id)) throw new Error('the player still sees it as hidden');
        if (!(await state(dm, (S, i) => !S.entities[i].hidden, id))) throw new Error('the DM\'s creature is still hidden');
        await wait(dm, () => /Hide selected/.test(document.getElementById('dm-hide').textContent));
      });

      await run.do('hidden creatures: Hide selected takes it out of the player\'s state again', async () => {
        await press(dm, dmTouch, '#dm-hide');
        await wait(pl, (i) => !window.hextable.state.entities[i], id);
        if (!(await state(dm, (S, i) => S.entities[i]?.hidden === true, id))) throw new Error('the DM\'s creature is not hidden again');
        await wait(dm, () => /Reveal selected/.test(document.getElementById('dm-hide').textContent));
        await closeMenu(dm);
      });

      await run.do('handouts: the DM makes one on the Scenes and handouts screen; the player is not shown it yet', async () => {
        await openMenu(dm, 'dm/scenes');
        await dm.locator('#ho-title').scrollIntoViewIfNeeded();
        await dm.fill('#ho-title', 'A torn letter'); await dm.fill('#ho-text', 'Meet me at the old mill at dusk.');
        await press(dm, dmTouch, '#ho-add');
        await wait(dm, () => (window.hextable.state.handouts ?? []).some((h) => h.title === 'A torn letter'));
        await dm.locator('#ho-list li[data-id]').first().waitFor();
        await new Promise((r) => setTimeout(r, 300));
        if ((await state(pl, (S) => (S.handouts ?? []).length)) !== 0) throw new Error('the player was given a handout nobody showed');
        if (await shown(pl, '#handouts')) throw new Error('the player has a Handouts list with nothing shown');
      });

      await run.do('handouts: Show to Everyone puts it in the player\'s list, and opening it shows its text', async () => {
        await dm.locator('#ho-list [data-show]').first().selectOption('all');
        await wait(pl, () => (window.hextable.state.handouts ?? []).some((h) => h.title === 'A torn letter'));
        // #2336: a short notice names it and one tap opens it.
        await wait(pl, () => !document.getElementById('toast').hidden && document.getElementById('toast').textContent === 'New handout: A torn letter. Tap to open it.');
        const n = await pl.evaluate(() => { const r = document.getElementById('toast').getBoundingClientRect(); return { in: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, over: document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.id }; });
        if (!n.in || n.over !== 'toast') throw new Error(`the notice cannot be tapped: ${JSON.stringify(n)}`);
        if (process.env.SMOKE_SHOTS) await pl.screenshot({ path: `${process.env.SMOKE_SHOTS}/${plTouch ? 'phone' : 'desktop'}-handout-notice.png` });
        await press(pl, plTouch, '#toast');
        await waitShown(pl, '#viewer');
        if ((await pl.textContent('#viewer-title')).trim() !== 'A torn letter') throw new Error('the notice opened another handout');
        await press(pl, plTouch, '#viewer-close');
        await waitShown(pl, '#viewer', false);
        // A reload is told of nothing old.
        await pl.reload();
        await wait(pl, () => (window.hextable?.state?.handouts ?? []).some((h) => h.title === 'A torn letter'), null, 25000);
        await pl.waitForTimeout(1500);
        if (await pl.evaluate(() => [document.getElementById('toast'), document.getElementById('lastline')].some((e) => !e.hidden && /New handout/.test(e.textContent)))) throw new Error('a reload tells an old handout again');
        await openMenu(pl, 'handouts');
        await waitShown(pl, '#handouts');
        await wait(pl, () => document.querySelectorAll('#handouts-list [data-open]').length === 1);
        const t = await pl.locator('#handouts-list [data-open]').first().textContent();
        if (!t.includes('A torn letter')) throw new Error(`the list says "${t}"`);
        await press(pl, plTouch, '#handouts-list [data-open]');
        await waitShown(pl, '#viewer');
        if ((await pl.textContent('#viewer-title')).trim() !== 'A torn letter') throw new Error('the viewer has another title');
        if (!(await shown(pl, '#viewer-text')) || (await pl.textContent('#viewer-text')) !== 'Meet me at the old mill at dusk.') throw new Error('the viewer does not show the text');
        if (await pl.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error('the player\'s page scrolls sideways');
        await press(pl, plTouch, '#viewer-close');
        await waitShown(pl, '#viewer', false);
      });

      await run.do('handouts: the DM hides it, and it leaves the player\'s list', async () => {
        await press(dm, dmTouch, '#ho-list [data-hide]');
        await wait(pl, () => (window.hextable.state.handouts ?? []).length === 0);
        await waitShown(pl, '#handouts', false);      // the section goes with its last handout (its stale rows are not redrawn while it is hidden, and are not visible)
        if (!(await state(dm, (S) => (S.handouts ?? []).length === 1))) throw new Error('hiding removed the DM\'s handout');
      });

      // #2333: "My notes", the DM's own notebook
      await run.do('my notes: the DM adds, edits and deletes a note; a draft stays through an update; the player is sent nothing', async () => {
        await closeMenu(dm); await openMenu(dm, 'dm/notes');
        await dm.locator('#dmn-title').scrollIntoViewIfNeeded();
        await dm.fill('#dmn-title', 'The miller lies'); await dm.fill('#dmn-text', 'He has the key.\n<b>not bold</b>');
        await press(dm, dmTouch, '#dmn-save');
        await wait(dm, () => window.hextable.state.notebook?.length === 1 && document.querySelectorAll('#dmn-list li[data-id]').length === 1 && !document.querySelector('#dmn-title').value);
        if ((await dm.locator('#dmn-list li p').textContent()) !== 'He has the key.\n<b>not bold</b>') throw new Error('the note\'s words are not shown as typed');
        await dm.fill('#dmn-title', 'Half written');
        await dm.evaluate(() => window.hextable.act({ type: 'setHp', actor: 'fighter', hp: 5 }));
        await wait(pl, () => window.hextable.state.entities.fighter.hp === 5);
        await wait(dm, () => window.hextable.state.entities.fighter.hp === 5);
        if ((await dm.inputValue('#dmn-title')) !== 'Half written') throw new Error('the draft was lost when the panel refreshed');
        await press(dm, dmTouch, '#dmn-list [data-act="edit"]');
        await wait(dm, () => document.querySelector('#dmn-list [data-act="edit"]').textContent === 'Tap again: drop what you wrote');
        if ((await dm.inputValue('#dmn-title')) !== 'Half written') throw new Error('one tap on Edit dropped the draft');
        await press(dm, dmTouch, '#dmn-list [data-act="edit"]');
        await wait(dm, () => document.querySelector('#dmn-title').value === 'The miller lies' && document.querySelector('#dmn-save').textContent === 'Save changes' && !document.querySelector('#dmn-save').disabled);
        await dm.fill('#dmn-title', 'The miller lied');
        await press(dm, dmTouch, '#dmn-save');
        await wait(dm, () => window.hextable.state.notebook?.[0]?.title === 'The miller lied' && document.querySelector('#dmn-save').textContent === 'Add note');
        const small = await dm.evaluate(() => [...document.querySelectorAll('#dm-notes input, #dm-notes textarea, #dm-notes button')].filter((e) => e.offsetParent && e.getBoundingClientRect().height < 43.5).map((e) => e.id || e.textContent));
        if (small.length) throw new Error(`smaller than 44 px: ${small}`);
        if (await dm.evaluate(() => document.documentElement.scrollWidth > innerWidth)) throw new Error('the DM\'s page scrolls sideways');
        if (await pl.evaluate(() => 'notebook' in window.hextable.state)) throw new Error('the player was sent the notes');
        await press(dm, dmTouch, '#dmn-list [data-act="delete"]'); await press(dm, dmTouch, '#dmn-list [data-act="delete"]');
        await wait(dm, () => window.hextable.state.notebook?.length === 0 && !document.querySelector('#dmn-list li[data-id]'));
        await closeMenu(dm);
      });

      // #1227: a tap on a monster during a hero the DM does not play selects the monster (the hero does not attack it), and the condition tool reads that selection
      await run.do('a fight: the DM taps a monster on a hero\'s turn; it is selected, the hero does not attack, and Prone lands on the monster', async () => {
        const g = await spawnNear(dm, 'goblin-warrior', { near: 'fighter' });
        const up = () => dm.evaluate(() => { const s = window.hextable.state, c = s.encounter?.order[s.encounter.turn]?.id; return c && s.entities[c]?.kind === 'pc' ? c : null; });
        await dm.evaluate((i) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[i].pos }), g);
        await wait(dm, () => !!window.hextable.state.encounter);
        await wait(dm, () => { const s = window.hextable.state, c = s.encounter?.order[s.encounter.turn]?.id; return !!c && s.entities[c]?.kind === 'pc' && window.hextable.waiting === 0 && !window.hextable.timeline.busy(); }, null, 60000);
        const hero = await up(), hp0 = await state(dm, (S, i) => S.entities[i].hp, g), act0 = await state(dm, (S) => JSON.stringify([S.encounter.budget.action, S.encounter.budget.attacks ?? null]));
        await dm.evaluate((i) => window.hextable.R.onTap({ hex: window.hextable.state.entities[i].pos, id: i }), g);
        await new Promise((r) => setTimeout(r, 700));
        // #2198: a foe nothing of the hero's reaches is told so first, and the hero stays selected; the same foe tapped again is selected.
        if (await dm.evaluate((i) => { const R = window.hextable.R; return (R.inner?.hl?.selected ?? R.hl?.selected) !== i; }, g)) {
          await dm.evaluate((i) => window.hextable.R.onTap({ hex: window.hextable.state.entities[i].pos, id: i }), g);
          await new Promise((r) => setTimeout(r, 700));
        }
        if ((await state(dm, (S, i) => S.entities[i].hp, g)) !== hp0 || (await state(dm, (S) => JSON.stringify([S.encounter.budget.action, S.encounter.budget.attacks ?? null]))) !== act0) throw new Error('the hero attacked the monster the DM tapped');
        await openMenu(dm, 'dm/creatures'); await openFold(dm, 'creatures');
        await dm.locator('#dm-cond').scrollIntoViewIfNeeded(); await dm.selectOption('#dm-cond', 'prone');
        await dm.locator('#dm-cond-set').scrollIntoViewIfNeeded(); await press(dm, dmTouch, '#dm-cond-set');
        await wait(dm, ([i]) => !!window.hextable.state.entities[i].cond?.prone, [g]);
        if (await state(dm, (S, h) => !!S.entities[h].cond?.prone, hero)) throw new Error('Prone landed on the hero');
        await closeMenu(dm);
      });

      // #1390: the Turns list is not rebuilt under a finger. The mouse goes down on a row's Damage button, an update arrives (another creature's Hit Points change), the mouse comes up: the tap lands.
      await run.do('the Turns list: a Damage tap lands although an update arrives while the pointer is down on the row', async () => {
        await openTab(dm, 'turns'); await waitShown(dm, '#tracker');
        if (await shown(dm, '#tr-edit') && (await dm.locator('#tr-edit').getAttribute('aria-pressed')) !== 'true') await dm.locator('#tr-edit').click();
        const foe = await dm.evaluate(() => { const s = window.hextable.state; return s.encounter.order.map((o) => s.entities[o.id]).find((e) => e && e.side === 'foe' && e.hp > 1)?.id; });
        if (!foe) throw new Error('no foe with Hit Points to hit in the fight');
        await dm.fill('#tr-amt', '1');
        // The list is redrawn by any update (the fight's own turns too): wait until it has stood still, find the button right before the press, and if a redraw came between finding it and the pointer going down (the hold only
        // starts at the pointer), let go and try again. A press that is held must then keep the very same row through the update below.
        const settled = () => dm.evaluate(() => new Promise((done) => {
          const l = document.querySelector('#tr-list'); let t = setTimeout(fin, 500);
          const mo = new MutationObserver(() => { clearTimeout(t); t = setTimeout(fin, 500); });
          function fin() { mo.disconnect(); requestAnimationFrame(() => requestAnimationFrame(() => done(!window.hextable.timeline.busy()))); }
          mo.observe(l, { childList: true, subtree: true, characterData: true, attributes: true });
        }));
        let pressed = false, hp0 = null;
        for (let tries = 0; tries < 8 && !pressed; tries++) {
          if (!(await settled())) continue;
          hp0 = await state(dm, (S, i) => S.entities[i]?.hp, foe);
          const at = await dm.evaluate((i) => { const b = document.querySelector(`#tr-list li[data-id="${i}"] [data-do="dmg"]`); if (!b) return null; b.scrollIntoView({ block: 'center' }); const r = b.getBoundingClientRect(); return r.width && r.height ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null; }, foe);
          if (!at) continue;
          await dm.mouse.move(at.x, at.y); await dm.mouse.down();
          pressed = await dm.evaluate(([x, y, i]) => { const li = document.elementFromPoint(x, y)?.closest('[data-do="dmg"]')?.closest('li'); if (!li || li.dataset.id !== i || !li.isConnected) return false; window.__rowsBefore = li; return true; }, [at.x, at.y, foe]);
          if (!pressed) await dm.mouse.up();
        }
        if (!pressed) throw new Error('the Damage button could not be pressed: the list kept changing');
        await dm.evaluate(() => window.hextable.act({ type: 'setHp', actor: 'fighter', hp: 4 }));      // an update the DM's tracker draws
        await wait(dm, () => window.hextable.state.entities.fighter.hp === 4);
        await new Promise((r) => setTimeout(r, 200));
        if (!(await dm.evaluate(() => document.querySelector('#tr-list').contains(window.__rowsBefore)))) throw new Error('the list was rebuilt while the pointer was down');
        await dm.mouse.up();
        await wait(dm, ([i, h]) => window.hextable.state.entities[i].hp < h, [foe, hp0]);
      });

      // #1663 (DEBT T367 (3)): a Reaction question for a hero nobody has claimed goes to the DM's screen (#1635). The wizard is added by the DM and no player takes her; Shield is set to ask.
      await run.do('a Shield question for an unclaimed hero: the DM sees it, answers it, and the table does not wait', async () => {
        await dm.evaluate(() => window.hextable.act({ type: 'endEncounter' }));
        await wait(dm, () => !window.hextable.state.encounter && window.hextable.waiting === 0);
        await dm.evaluate(async () => {
          const D = await import('./shared/derive.js'), h = window.hextable;
          const rec = D.derive({ name: 'Wren', class: 'wizard', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 16, wis: 12, cha: 10 }, skills: ['arcana', 'history'], spells: ['shield'] }).record;
          h.act({ type: 'addCharacter', record: rec, at: { q: 0, r: 0, z: 0 } });
        });
        await wait(dm, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Wren'));
        const wren = await state(dm, (S) => Object.values(S.entities).find((e) => e.name === 'Wren').id);
        const foe = await spawnNear(dm, 'goblin-warrior', { near: 'fighter' });
        await placeBeside(dm, wren, foe);
        await dm.evaluate((W) => window.hextable.act({ type: 'reactions', actor: W, set: { shield: 'ask' } }), wren);
        await wait(dm, (W) => window.hextable.state.entities[W].reactions?.shield === 'ask', wren);
        if (await state(dm, (S, W) => !!S.entities[W].owner, wren)) throw new Error('a player holds the wizard');
        await dm.evaluate((f) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[f].pos }), foe);
        await wait(dm, () => !!window.hextable.state.encounter && window.hextable.waiting === 0 && !window.hextable.timeline.busy(), null, 60000);
        let asked = false;
        for (let i = 0; i < 16 && !asked; i++) {
          for (let k = 0; k < 40; k++) {                                          // walk the order round to the goblin's turn
            const cur = await state(dm, (S) => S.encounter?.order[S.encounter.turn]?.id);
            if (cur === foe) break;
            await dm.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur); await calm(dm, 60000);
          }
          await dm.evaluate(([f, w]) => {
            const S = window.hextable.state, def = S.entities[f].actions.find((a) => a.effects?.[0]?.attack === 'melee');
            window.hextable.act({ type: 'act', actor: f, action: def.id, target: w });
          }, [foe, wren]);
          await calm(dm, 60000);
          asked = await state(dm, (S) => !!S.pending);
          if (!asked) { await dm.evaluate((f) => window.hextable.act({ type: 'endTurn', actor: f }), foe); await calm(dm, 60000); }
        }
        if (!asked) throw new Error('the goblin never hit her, so no question was asked');
        await waitShown(dm, '#rp .rp-card');
        const title = (await dm.textContent('#rp-title')).trim(), why = (await dm.textContent('#rp-why')).trim(), note = (await dm.textContent('#rp .rp-dm')).trim();
        if (!/^Wren can use a reaction$/.test(title)) throw new Error(`the question's title reads: ${title}`);
        if (!/ attacks Wren/.test(why)) throw new Error(`the question reads: ${why}`);
        if (!/whom no player controls/.test(note)) throw new Error(`the DM's note reads: ${note}`);
        if (!(await dm.locator('#rp [data-take="shield"]').count())) throw new Error('no Use Shield button');
        if (await dm.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) throw new Error('the DM\'s page scrolls sideways');
        const box = await dm.evaluate(() => [...document.querySelectorAll('#rp button')].map((b) => { const r = b.getBoundingClientRect(); return { h: r.height, in: r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth }; }));
        if (box.some((b) => b.h < 43 || !b.in)) throw new Error(`a button is under 44 px or out of reach: ${JSON.stringify(box)}`);
        if (process.env.SMOKE_SHOTS) await dm.screenshot({ path: `${process.env.SMOKE_SHOTS}/${dmTouch ? 'phone' : 'desktop'}-dm-shield.png` });
        if (await shown(pl, '#rp .rp-card')) throw new Error('the player was shown the DM\'s question');
        await dm.waitForTimeout(800);                                             // ARM_MS: an early tap answers nothing
        await press(dm, dmTouch, '#rp [data-take="shield"]');
        await waitShown(dm, '#rp', false);
        await calm(dm, 60000);
        if (await state(dm, (S) => !!S.pending)) throw new Error('the question is still waiting after the answer');
        if (!(await state(dm, (S, W) => S.entities[W].reactionUsed === true, wren))) throw new Error('Shield was not used');
        await dm.evaluate((f) => window.hextable.act({ type: 'endTurn', actor: f }), foe);      // the table goes on
        await calm(dm, 60000);
      });
    } finally { await dmCtx.close(); await plCtx.close(); }
  });
}

export default async function (browser, url) {
  await table(browser, url, 'dmscreens: hidden creatures and handouts, the DM at 1280x800 with a mouse and the player on a phone', DESK, PHONE);
  await table(browser, url, 'dmscreens: hidden creatures and handouts, the DM on a phone with touch and the player at 1280x800', PHONE, DESK);
}
