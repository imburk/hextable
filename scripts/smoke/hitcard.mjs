import { scenario, wait, calm, state, shown, open, playSolo, closeMenu, passTo, placeBeside, spawnNear, sleep } from './lib.mjs';

// Run by scripts/smoke/reactions.mjs (SMOKE_ONLY=reactions): the registry in scripts/smoke.mjs is not among the files of #1819.
// ---------- the question after a hit, and the DM's card for a lasting area (#1819, playtest 14 Dec, items 14, 17 and 18) ----------
// A paladin beside an ogre it cannot miss (Armor Class 1, many Hit Points). Its hit asks about Divine Smite: the question is a compact card at the foot of the screen that leaves the map in view
// (a tap above it lands on the map), says what the hit has dealt so far, and has Not now, Not this turn and "Only on a critical hit". Not this turn puts off the next question of the same turn
// without showing it; Only on a critical hit sets the standing instruction. Where the hit alone puts a foe the party knows of down, nothing is asked. Then Moonbeam is cast: its card is one line
// ("Move the column ... if the caster asks. The game rolled the saves and the damage.") with the description folded under More.
// At 1280x800 and at 390x844 with touch. No page errors. SMOKE_SHOTS=<dir> saves screenshots.
const shot = (page, name) => (process.env.SMOKE_SHOTS ? page.screenshot({ path: `${process.env.SMOKE_SHOTS}/${name}.png` }).catch(() => {}) : null);
const SIZES = [['1280x800', { viewport: { width: 1280, height: 800 } }], ['390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }]];

export default async function hitcard(browser, url) {
  for (const [name, opts] of SIZES) {
    await scenario(`the question after a hit and a lasting area's card at ${name}`, async (run) => {
      const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide', ctx = await browser.newContext(opts);
      try {
        const page = await ctx.newPage(); run.watch(page);
        const tap = (sel) => (touch ? page.tap(sel) : page.click(sel));
        const asked = () => page.evaluate(() => !!window.hextable.state.pending);
        // One attack with the longsword. It misses on a natural 1 even against Armor Class 1, so it says what came of it: { asked } (a question waits) or { missed }.
        const strike = async () => {
          const n0 = await state(page, (S) => S.timeline.length);
          await page.evaluate(({ hero, foe }) => window.hextable.act({ type: 'attack', actor: hero, target: foe, attack: 'longsword' }), ids);
          await wait(page, (n) => { const h = window.hextable, S = h.state; return !!S.pending || (S.timeline.length > n && h.waiting === 0 && !h.timeline.busy()); }, n0, 15000);
          return page.evaluate((n) => { const S = window.hextable.state; return { asked: !!S.pending, missed: S.timeline.slice(n).some((e) => e.type === 'attack' && e.hit === false) }; }, n0);
        };
        const nextTurn = async () => { await passTo(page, hero, { leave: true }); await calm(page); };
        // Strikes, a turn at a time, until a hit asks its question (a miss asks none).
        const strikeAsked = async () => { for (let i = 0; i < 8; i++) { const r = await strike(); if (r.asked) return; await nextTurn(); } throw new Error('eight turns of attacks and no hit asked a question'); };
        const ids = { hero: null, foe: null };
        let hero, foe;

        await run.do('a level 5 paladin beside an ogre it cannot miss, in a fight on its turn', async () => {
          await open(page, url); await playSolo(page); await closeMenu(page); await calm(page);
          await page.evaluate(async () => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            const rec = D.derive({ name: 'Ka', class: 'paladin', level: 5, subclass: 'devotion', abilities: { str: 16, dex: 10, con: 14, int: 8, wis: 12, cha: 16 }, skills: ['athletics', 'religion'],
              choices: { 'fighting-style': 'defense' }, armour: 'chain-mail', weapons: ['longsword'] }).record;
            h.act({ type: 'addCharacter', record: rec, at: { q: -4, r: 3, z: 0 } });
          });
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ka'));
          hero = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Ka').id);
          foe = await spawnNear(page, 'ogre', { near: hero, radius: 8, min: 3, sightFrom: hero, name: 'Brute' });
          ids.hero = hero; ids.foe = foe;
          await placeBeside(page, hero, foe);
          await page.evaluate((f) => { document.getElementById('dm-auto').checked = false; window.hextable.act({ type: 'setAc', actor: f, ac: 1 }); }, foe);
          await wait(page, (f) => window.hextable.state.entities[f].ac === 1, foe);
          await page.evaluate((f) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[f].pos, radius: 14 }), foe);
          await calm(page);
          await passTo(page, hero);
          await calm(page);
        });

        await run.do('a hit that leaves the foe up asks in a compact card: the map is in view, the hit so far is told, and the three answers are there', async () => {
          await strikeAsked();
          await wait(page, () => !document.getElementById('rp').hidden, null, 12000);
          await page.waitForTimeout(500);                                     // the card's own entrance is over
          await shot(page, `hitcard-${tag}-ask`);
          const c = await page.evaluate(() => {
            const rp = document.getElementById('rp'), card = rp.querySelector('.rp-card'), r = card.getBoundingClientRect(), why = document.getElementById('rp-why').textContent;
            const probe = document.elementFromPoint(innerWidth / 2, Math.max(8, r.top / 2));
            const btn = (sel) => { const b = rp.querySelector(sel); const x = b?.getBoundingClientRect(); return b ? { text: b.textContent.trim(), h: Math.round(x.height), w: Math.round(x.width), inside: x.left >= -1 && x.right <= innerWidth + 1 && x.bottom <= innerHeight + 1 } : null; };
            return { compact: rp.classList.contains('rp-low'), top: r.top, bottom: r.bottom, h: r.height, vh: innerHeight, why, probe: probe?.id ?? probe?.tagName, bg: getComputedStyle(rp).backgroundColor,
              now: btn('.rp-foot [data-take=""]'), turn: btn('[data-quiet="turn"]'), crit: btn('[data-crit]'), pending: window.hextable.state.pending?.ask };
          });
          if (!c.compact) throw new Error('the question is not the compact card');
          if (c.h > c.vh * 0.55) throw new Error(`the card covers ${Math.round(100 * c.h / c.vh)}% of the screen`);
          if (c.probe !== 'gl') throw new Error(`the map is not in view above the card: ${c.probe}`);
          if (!/^rgba\(0, 0, 0, 0\)|transparent/.test(c.bg)) throw new Error(`the screen is dimmed behind the card: ${c.bg}`);
          if (!/So far it deals \d+ [a-z]+ damage; a smite adds to that\./.test(c.why)) throw new Error(`the card does not say what the hit dealt: "${c.why}"`);
          if (c.pending.total > 0 === false) throw new Error('the question carries no damage');
          if (c.now?.text !== 'Not now' || c.turn?.text !== 'Not this turn' || !/^Only on a critical hit$/.test(c.crit?.text ?? '')) throw new Error(`buttons: ${JSON.stringify([c.now, c.turn, c.crit])}`);
          for (const b of [c.now, c.turn]) if (!b.inside || b.h < 44 || b.w < 80) throw new Error(`a button is too small or off the screen: ${JSON.stringify(b)}`);
          if (!c.crit.inside || c.crit.h < 40) throw new Error(`the third button: ${JSON.stringify(c.crit)}`);
        });

        await run.do('the foe just struck stands in the map clear of the card, on a desk as on a phone (#1868)', async () => {
          const g = await page.evaluate((f) => {
            const h = window.hextable, c = document.querySelector('#rp .rp-card')?.getBoundingClientRect(), p = h.R.bodyOf(f) ?? h.R.screenOf(h.state.entities[f].pos);
            return { p, card: c && { l: c.left, r: c.right, t: c.top, b: c.bottom }, w: innerWidth, vh: innerHeight, inset: h.R.inset };
          }, foe);
          await shot(page, `hitcard-${tag}-foe-clear`);
          if (!g.p || !g.card) throw new Error(`no place for the foe or no card: ${JSON.stringify(g)}`);
          const under = g.p.x > g.card.l - 12 && g.p.x < g.card.r + 12 && g.p.y > g.card.t - 12 && g.p.y < g.card.b + 12;
          if (under) throw new Error(`the foe struck stands under the card: ${JSON.stringify(g)}`);
          if (g.p.x < 0 || g.p.x > g.w || g.p.y < 40 || g.p.y > g.vh) throw new Error(`the foe struck is off the screen: ${JSON.stringify(g)}`);
        });

        await run.do('Not this turn answers this question and puts the next one of the turn off without showing it', async () => {
          // The card is up from the step before. Its answer, then the paladin's other attack of the turn: if that one hits, its question is answered by itself and never shown. (A miss asks nothing:
          // the turn is passed and it is tried again on the next, where the first hit asks afresh.)
          for (let turn = 0; turn < 8; turn++) {
            if (!(await asked())) { const r1 = await strike(); if (!r1.asked) { await nextTurn(); continue; } }
            await wait(page, () => !document.getElementById('rp').hidden, null, 8000);
            await page.waitForTimeout(700);                                    // the card is armed a moment after it appears
            await tap('#rp [data-quiet="turn"]');
            await wait(page, () => !window.hextable.state.pending, null, 8000);
            await calm(page);
            const hp1 = await state(page, (S, f) => S.entities[f].hp, foe);
            const n0 = await state(page, (S) => S.timeline.length);
            await page.evaluate(({ hero, foe }) => window.hextable.act({ type: 'attack', actor: hero, target: foe, attack: 'longsword' }), ids);       // the second attack of the turn
            let sawCard = false;
            for (let i = 0; i < 60; i++) {
              if (await page.evaluate(() => { const rp = document.getElementById('rp'); return !rp.hidden && !!rp.querySelector('.rp-card'); })) sawCard = true;
              const done = await page.evaluate((n) => { const h = window.hextable; return !h.state.pending && h.waiting === 0 && h.state.timeline.length > n; }, n0);
              if (done) break;
              await sleep(100);
            }
            await calm(page);
            if (sawCard) throw new Error('the second question of the turn was shown');
            if (await asked()) throw new Error('the second question of the turn is still waiting');
            const missed = await page.evaluate((n) => window.hextable.state.timeline.slice(n).some((e) => e.type === 'attack' && e.hit === false), n0);
            if (missed) { await nextTurn(); continue; }
            const hp2 = await state(page, (S, f) => S.entities[f].hp, foe);
            if (!(hp2 < hp1)) throw new Error(`the second attack was not dealt (${hp1} then ${hp2}): it must have gone unanswered`);
            return;
          }
          throw new Error('eight turns and no turn had two hits');
        });

        await run.do('the next turn asks again; "Only on a critical hit" answers it and sets the standing instruction', async () => {
          await nextTurn();
          await strikeAsked();
          await wait(page, () => !document.getElementById('rp').hidden, null, 12000);
          await page.waitForTimeout(700);
          await tap('#rp [data-crit]');
          await wait(page, () => !window.hextable.state.pending, null, 8000);
          await wait(page, (id) => { const S = window.hextable.state, e = S.entities[id]; return (e.hitChoices ?? S.reactions?.[id])?.['divine-smite'] === 'crit'; }, hero, 8000);
          await calm(page);
        });

        await run.do('a hit that alone puts a known foe down asks nothing and the foe is down in the log', async () => {
          await page.evaluate((id) => window.hextable.act({ type: 'hitChoices', actor: id, set: { 'divine-smite': 'ask' } }), hero);
          await wait(page, (id) => { const S = window.hextable.state, e = S.entities[id]; return (e.hitChoices ?? S.reactions?.[id])?.['divine-smite'] === 'ask'; }, hero, 8000);
          await nextTurn();
          await page.evaluate((f) => window.hextable.act({ type: 'setHp', actor: f, hp: 1 }), foe);
          await wait(page, (f) => window.hextable.state.entities[f].hp === 1, foe);
          for (let i = 0; i < 8; i++) {
            const r = await strike();
            if (r.asked) throw new Error('a question was asked of a hit that left a foe on 1 Hit Point to be put down');
            if (!r.missed) break;
            await nextTurn();
          }
          if (!(await state(page, (S, f) => S.entities[f].dead || S.entities[f].hp <= 0, foe))) throw new Error('the foe is still up');
          if (await asked()) throw new Error('a question was asked of a hit that put the foe down');
          if (await shown(page, '#rp .rp-card')) throw new Error('a card is up');
        });

        await run.do('Moonbeam: the DM\'s card is one line and a fold called More', async () => {
          await page.evaluate(async (h0) => {
            const D = await import('./shared/derive.js'), h = window.hextable;
            const rec = D.derive({ name: 'Ula', class: 'druid', level: 5, abilities: { str: 8, dex: 14, con: 14, int: 10, wis: 18, cha: 10 }, skills: [], spells: ['moonbeam'] }).record;
            h.act({ type: 'addCharacter', record: rec, at: { q: -5, r: 4, z: 0 } });
          }, hero);
          await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Ula'));
          const ula = await state(page, (S) => Object.values(S.entities).find((e) => e.name === 'Ula').id);
          await calm(page);
          const at = await state(page, (S, id) => S.entities[id].pos, ula);
          await page.evaluate((u) => window.hextable.act({ type: 'startEncounter', center: window.hextable.state.entities[u].pos, radius: 14 }), ula);      // a lasting area is cast in a fight, on its caster's turn
          await calm(page);
          await passTo(page, ula);
          await calm(page);
          await page.evaluate(([u, p]) => window.hextable.act({ type: 'cast', actor: u, spell: 'moonbeam', hex: { q: p.q + 2, r: p.r } }), [ula, at]);
          await wait(page, () => window.hextable.state.todo?.cards?.some((c) => c.name === 'Moonbeam'), null, 12000);
          await calm(page);
          await page.evaluate(() => { document.getElementById('btn-menu').click(); });
          await closeMenu(page);
          await page.evaluate(async () => { const m = document.getElementById('todo-mount'); m.closest('details')?.setAttribute('open', ''); });
          const card = await page.evaluate(() => {
            const m = document.getElementById('todo-mount'), c = [...m.querySelectorAll('.todo-card')].find((x) => /Moonbeam/.test(x.querySelector('header')?.textContent ?? ''));
            if (!c) return null;
            const more = c.querySelector('details.todo-fold[data-fold$=":text"]');
            return { line: c.querySelector('.todo-left')?.textContent ?? null, more: more ? { open: more.open, summary: more.querySelector('summary').textContent, long: more.textContent.length } : null,
              lines: c.querySelectorAll('.todo-text').length, shownText: [...c.querySelectorAll('.todo-text')].filter((p) => !p.closest('details')).map((p) => p.textContent) };
          });
          if (!card) throw new Error('no Moonbeam card in the tray');
          if (!/^Move the column up to 60 feet if the caster asks\. The game rolled the saves and the damage\.$/.test(card.line ?? '')) throw new Error(`the card's line: ${JSON.stringify(card.line)}`);
          if (!card.more || card.more.summary !== 'More' || card.more.open || card.more.long < 200) throw new Error(`the fold: ${JSON.stringify(card.more)}`);
          if (card.shownText.length !== 1) throw new Error(`more than one line is shown above the fold: ${JSON.stringify(card.shownText)}`);
        });
      } finally { await ctx.close(); }
    });
  }
}
