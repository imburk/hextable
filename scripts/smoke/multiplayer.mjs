
import { sleep, scenario, wait, state, shown, waitShown, open, closeMenu, openTab, selectAndMove, diceDuel, openMenu, freeHero } from './lib.mjs';

// ---------- multiplayer ----------
async function multiplayer(browser, url) {
  await scenario('multiplayer: host on a desktop, a phone joins', async (run) => {
    const hostCtx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
    try {
      const host = await hostCtx.newPage(), phone = await phoneCtx.newPage();
      run.watch(host, ' (host)'); run.watch(phone, ' (phone)');
      let code;

      await run.do('host a table', async () => {
        await open(host, url);
        await host.fill('#lobby-name', 'Smoke DM');
        await host.click('#lobby-host');
        await wait(host, () => window.hextable?.state?.entities);
        await wait(host, () => document.querySelector('#dm-table code')?.textContent.length === 6);
        code = await host.evaluate(() => document.querySelector('#dm-table code').textContent);
      });

      await run.do('join from the phone and wait to be let in', async () => {
        await open(phone, url);
        await phone.fill('#lobby-name', 'Smoke Player');
        await phone.fill('#lobby-code', code);
        await phone.click('#lobby-join');
        await wait(phone, () => /waiting for the DM/i.test(document.querySelector('#lobby-msg').textContent));
        const s = await state(phone, (S) => S);
        if (s) throw new Error('the phone was given a game before being let in');
      });

      await run.do('the DM lets the phone in', async () => {
        await openTab(host, 'dm');
        await waitShown(host, '#dm');
        await host.click('#dm-table button:has-text("Let in")');
        await waitShown(phone, '#lobby', false);
        await wait(phone, () => window.hextable.state?.entities?.fighter);
        await closeMenu(host);
      });

      let id, name;
      await run.do('the phone claims a character', async () => {
        const b = await freeHero(phone);
        id = b.id;      // a character's row of the menu's list carries its id
        name = await phone.evaluate((i) => window.hextable.state.entities[i].name, id);
        await b.claim(); await closeMenu(phone);
        await wait(phone, (i) => !!window.hextable.state.entities[i].owner, id);
        await wait(host, (i) => !!window.hextable.state.entities[i].owner, id);
      });

      await run.do('the phone moves it and the DM sees it move', async () => {
        const pos = await selectAndMove(phone, true, id, name);
        await wait(host, ([i, p]) => { const q = window.hextable.state.entities[i].pos; return q.q === p.q && q.r === p.r && q.z === p.z; }, [id, pos]);
      });

      // #1811: a player leads only those who agreed. The phone's Lead takes nobody else's hero; the DM, who plays the heroes nobody plays, is asked.
      await run.do("the phone leads: the DM's heroes are asked on one card, not taken; the DM chooses one, then says Not now", async () => {
        const nobody = await host.evaluate((me) => Object.values(window.hextable.state.entities).filter((x) => x.side === 'party' && x.kind === 'pc' && !x.dead && x.id !== me && !x.owner).map((x) => x.id), id);
        if (nobody.length < 3) throw new Error(`the table has too few heroes nobody plays: ${nobody.length}`);
        const lead = () => phone.evaluate((i) => window.hextable.act({ type: 'partyFollow', leader: i }), id);
        const up = (on) => wait(host, (want) => !document.querySelector('#lead-asks').hidden === want, on);
        await lead();
        await wait(phone, () => /^Asked .* to follow\./.test(document.querySelector('#toast')?.textContent ?? ''));
        await up(true);
        // #2344: the leader reads that the DM is asked, and the DM's card says why, and that nobody moves until the leader walks; nothing lies over it.
        await wait(phone, () => /the DM to follow\./.test(document.querySelector('#toast')?.textContent ?? ''));
        const card = await host.evaluate(() => { const c = document.querySelector('#lead-asks .la-card'), r = c.getBoundingClientRect(); return { text: c.innerText, on: c.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 12)) }; });
        if (!card.on || !/Nobody plays them: you answer\./.test(card.text) || !/They set off when .+ next walks\./.test(card.text)) throw new Error(`the DM's card: ${JSON.stringify(card)}`);
        const left = await host.evaluate((ids) => ids.map((i) => window.hextable.state.entities[i].follow ?? null), nobody);
        if (left.some((f) => f)) throw new Error(`a hero was taken without being asked: ${left}`);
        if ((await phone.locator('#lead-asks .la-card').count()) !== 0) throw new Error('the player who asked was asked as well');
        if ((await host.locator('#lead-asks .la-card').count()) !== 1) throw new Error('not one card for all the heroes asked');
        const text = await host.locator('#lead-asks .la-text').textContent();
        if (!/^Follow .+\?$/.test(text)) throw new Error(`the prompt reads: ${text}`);
        await host.locator('#lead-asks [data-choose]').click();
        const who = host.locator('#lead-asks .la-who');
        if ((await who.count()) !== nobody.length) throw new Error('Choose does not list every hero asked');
        for (let i = 1; i < nobody.length; i++) await who.nth(i).click();
        await host.locator('#lead-asks [data-follow]').click();
        await up(false);
        await wait(phone, ([ids, me]) => ids.filter((i) => window.hextable.state.entities[i].follow === me).length === 1, [nobody, id]);
        // Nobody who was asked is left following when the fight starts: the step below begins it.
        await host.evaluate(([ids, me]) => { for (const i of ids) if (window.hextable.state.entities[i].follow === me) window.hextable.act({ type: 'follow', actor: i, leader: null }); }, [nobody, id]);
        await wait(host, ([ids]) => ids.every((i) => !window.hextable.state.entities[i].follow), [nobody]);
        await lead(); await up(true);
        await host.locator('#lead-asks [data-no]').click(); await up(false);
        await lead(); await up(true);
        await host.evaluate(() => document.getElementById('btn-undo').click()); await up(false);      // the DM's Undo of the lead ends the card
        await lead(); await up(true);      // left up for the fight to put away
      });

      await run.do("dice: the phone throws its attack and the DM sees the dice; a monster's d20 is not shown to the phone", async () => {
        const { pc, foe } = await diceDuel(host, phone, id);
        const n = await host.evaluate(() => window.hextable.state.encounter.budget.action);
        await phone.evaluate(([p, f]) => { const e = window.hextable.state.entities[p]; window.hextable.act({ type: 'attack', actor: p, target: f, attack: e.attacks.find((a) => a.type === 'melee').id }); }, [pc, foe]);
        await waitShown(phone, '#dice-tray');
        await sleep(300);
        if ((await host.evaluate(() => window.hextable.state.encounter.budget.action)) !== n) throw new Error('the attack was applied before the throw');
        await phone.locator('#dice-tray .dt-throw').tap();
        await wait(host, (k) => window.hextable.state.encounter.budget.action === k - 1, n, 15000);
        await wait(host, (p) => window.hextable.thrown.some((g) => g.type === 'attack' && g.side === 'party' && g.dice.some((d) => d.sides === 20)), pc, 15000);
        // The monster attacks the phone's character, its dice thrown for the DM.
        await wait(host, () => window.hextable.waiting === 0, null, 20000);
        await wait(phone, () => window.hextable.waiting === 0, null, 20000);
        // The phone's attack is a real roll and may kill the foe (a goblin has 10 Hit Points). The step is about the dice the monster
        // throws on its turn, so the DM sets the foe's Hit Points back to full here, whatever the roll was: a dead creature in the
        // order is brought back by the same call. What the phone threw is untouched, and nothing here rolls a die.
        await host.evaluate((f) => { const e = window.hextable.state.entities[f]; if (e.dead || e.hp < e.maxHp) window.hextable.act({ type: 'setHp', actor: f, hp: e.maxHp }); }, foe);
        await wait(host, () => window.hextable.waiting === 0, null, 20000);
        for (let i = 0; i < 30; i++) {           // on round the order to the foe's turn
          const cur = await host.evaluate(() => { const S = window.hextable.state; return S.encounter.order[S.encounter.turn].id; });
          if (cur === foe) break;
          await host.evaluate((c) => window.hextable.act({ type: 'endTurn', actor: c }), cur);
          await wait(host, () => window.hextable.waiting === 0, null, 20000);
        }
        const sent = await host.evaluate(async ([p, f]) => {
          const S = window.hextable.state;
          if (S.encounter.order[S.encounter.turn].id !== f) return `not its turn (it is ${S.encounter.order[S.encounter.turn].id}'s; the foe has ${S.entities[f]?.hp} HP, dead: ${!!S.entities[f]?.dead})`;
          const def = S.entities[f].actions?.find((a) => JSON.stringify(a.effects ?? []).includes('"melee"'));
          window.hextable.act(def ? { type: 'act', actor: f, action: def.id, target: p } : { type: 'attack', actor: f, target: p, attack: S.entities[f].attacks[0].id });
          return 'sent';
        }, [pc, foe]);
        if (sent === 'sent') {
          await wait(host, (f) => window.hextable.thrown.some((g) => g.type === 'attack' && g.side === 'foe'), foe, 15000);
          await wait(phone, () => window.hextable.waiting === 0, null, 20000);
          await sleep(500);
        }
        const leaked = await phone.evaluate(() => window.hextable.thrown.filter((g) => (g.type === 'initiative' ? g.ids.some((i) => window.hextable.state.entities[i]?.side !== 'party') : g.side !== 'party' && g.dice.some((d) => d.sides === 20))).map((g) => g.label));
        if (leaked.length) throw new Error(`the phone was shown a monster's d20: ${leaked.join(', ')}`);
        if (sent !== 'sent') throw new Error(`the monster could not attack: ${sent}`);
      });

      await run.do('the asks are put away by themselves once a fight has begun', async () => {
        if ((await host.locator('#lead-asks .la-card').count()) !== 0) throw new Error('a prompt to follow is still up in a fight');
      });
    } finally { await phoneCtx.close(); await hostCtx.close(); }
  });
}

// Registered in scripts/smoke.mjs as SMOKE_ONLY=multiplayer.
export default async function (browser, url) {
  await multiplayer(browser, url);
}
