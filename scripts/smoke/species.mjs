import { mkdirSync } from 'node:fs';
import { scenario, wait, state, shown, open, openTab, playSolo, openSec, fighterBasics, waitShown, closeMenu, calm } from './lib.mjs';

// ---------- The species picker in the build screen (docs/specs/species.md, SP9, Decision 7) ----------
// At 1280x800 and at 390x844 with touch, in a solo game: the DM tab's Build from class opens the build screen; the Species section offers "None (typed in)" and the SRD nine;
// a player builds a Tiefling, picks the Fiendish Legacy, the ability its spells use and a size (the first two are asked for until they are made: the Save line says so), and sees
// the traits with their tiers; Add to the table makes a character with that species and size. A homebrew species of the table (a pack added in the pack manager) is in the list marked
// "(this table's)", with its own note and size choice. Nothing runs past the side of the screen, every target is 44 px, no page error. SMOKE_SHOTS=<dir> saves screenshots.

const PACK = JSON.stringify({ format: 'hextable-pack', v: 1, pack: { id: 'ember-folk', name: 'Ember Folk', version: 1, license: 'CC0, by the author', attribution: 'Written for a smoke test.' },
  species: [{ id: 'hb-ember-folk-lampwing', name: 'Lampwing', source: 'homebrew:ember-folk', checked: false, tier: 'auto', type: 'fey', sizes: ['small', 'medium'], speed: 30, text: 'Small bright folk of the lamp-lit woods.',
    features: [{ id: 'hb-ember-folk-glow-sight', name: 'Glow Sight', level: 1, tier: 'auto', checked: false, text: 'You see in the dark out to 30 feet.', grants: { senses: { darkvision: 30 } } }] }] });
const file = (name, text) => ({ name, mimeType: 'application/json', buffer: Buffer.from(text) });
const noSideways = (page, sel) => page.$eval(sel, (e) => { if (e.scrollWidth > e.clientWidth + 1) throw new Error(`${sel} scrolls sideways: ${e.scrollWidth} > ${e.clientWidth}`); });

async function pass(browser, url, label, opts) {
  await scenario(label, async (run) => {
    const touch = !!opts.hasTouch, tag = touch ? 'phone' : 'wide';
    const dir = process.env.SMOKE_SHOTS; if (dir) mkdirSync(dir, { recursive: true });
    const ctx = await browser.newContext(opts);
    try {
      const page = await ctx.newPage(); run.watch(page);
      const shot = (n) => (dir ? page.screenshot({ path: `${dir}/species-${n}-${tag}.png` }).catch(() => {}) : null);
      const tap = (sel) => (touch ? page.locator(sel).tap() : page.locator(sel).click());
      const high = async (sel) => { const h = await page.$eval(sel, (e) => e.getBoundingClientRect().height); if (h < 43.5) throw new Error(`${sel} is ${h}px high`); };
      const saveOff = () => page.$eval('#qb-save', (b) => b.disabled);
      const why = () => page.$eval('#qb-save-why', (p) => p.textContent);

      await run.do('the DM tab opens the build screen; the Species section lists none, the SRD nine, in one column', async () => {
        await open(page, url); await playSolo(page);
        await page.evaluate(() => window.hextable.act({ type: 'setting', key: 'autoEngage', value: false }));
        await calm(page); await closeMenu(page);
        await openTab(page, 'dm'); await waitShown(page, '#qb-add'); await tap('#qb-add'); await waitShown(page, '#qb');
        await page.fill('#qb-name', 'Zora Vane'); await page.selectOption('#qb-class', 'fighter'); await fighterBasics(page);
        await openSec(page, 'species'); await waitShown(page, '#qb-species');
        const opts = await page.$$eval('#qb-species option', (l) => l.map((o) => [o.value, o.textContent]));
        if (opts.length !== 10 || opts[0].join() !== ',None (typed in)' || !opts.some(([v, t]) => v === 'tiefling' && t === 'Tiefling')) throw new Error(`the list: ${JSON.stringify(opts)}`);
        if (opts.some(([, t]) => /this table/.test(t))) throw new Error('a species is marked before any pack');
        await high('#qb-species'); await noSideways(page, '#qb');
        const b = await (await page.$('#qb-species')).boundingBox();
        if (b.x < 0 || b.x + b.width > (touch ? 390 : 1280) + 1) throw new Error(`the list is off the screen: ${JSON.stringify(b)}`);
      });

      await run.do('Tiefling: Save is greyed and the line says the legacy and the spell ability are still to choose; the traits show their tiers', async () => {
        await page.selectOption('#qb-species', 'tiefling');
        await wait(page, () => document.querySelector('#qb-sp-lineage') && document.querySelector('#qb-sp-traits'));
        if (!(await saveOff())) throw new Error('Save is on with the legacy open');
        const w = await why();
        if (!/Fiendish Legacy/.test(w) || !/spell ability/.test(w)) throw new Error(`the Save line says "${w}"`);
        const lineages = await page.$$eval('#qb-sp-lineage [data-option]', (l) => l.map((x) => x.dataset.option).join());
        if (lineages !== 'abyssal,chthonic,infernal') throw new Error(`the legacies: ${lineages}`);
        const traits = await page.$$eval('#qb-sp-traits [data-row]', (l) => l.map((r) => `${r.querySelector('.nm').textContent}:${r.querySelector('.chip.tier')?.textContent}`));
        if (traits.join() !== 'Darkvision:auto,Otherworldly Presence:auto') throw new Error(`traits ${traits}`);
        if (!(await page.$('#qb-sp-size'))) throw new Error('no size choice for a species of two sizes');
        await shot('1-tiefling');
      });

      await run.do('by touch: the Infernal legacy, Charisma and Small; the legacy\'s traits come, with the level 3 and 5 spells marked; Save comes on', async () => {
        await tap('[data-row="qb-lineage--infernal"] label'); await wait(page, () => document.querySelector('#qb-trait-fire-bolt'));
        await tap('#qb-sp-ability-o-cha >> xpath=..'); await tap('#qb-sp-size-o-small >> xpath=..');
        await wait(page, () => !document.querySelector('#qb-save').disabled);
        const traits = await page.$$eval('#qb-sp-traits [data-row]', (l) => l.map((r) => `${r.querySelector('.nm').textContent}:${r.querySelector('.chip.tier')?.textContent}${r.querySelector('.chip.when') ? `:${r.querySelector('.chip.when').textContent}` : ''}`));
        const want = ['Darkvision:auto', 'Otherworldly Presence:auto', 'Infernal Resistance:auto', 'Fire Bolt:auto', 'Hellish Rebuke:auto:level 3', 'Darkness:auto:level 5'];
        if (traits.join() !== want.join()) throw new Error(`traits ${traits.join()}`);
        for (const sel of ['#qb-sp-ability-o-cha >> xpath=..', '#qb-sp-size-o-small >> xpath=..', '[data-row="qb-lineage--infernal"] label']) await high(sel);
        const win = touch ? 390 : 1280;
        for (const sel of ['#qb-sp-size', '#qb-sp-ability', '#qb-sp-traits']) { const b = await (await page.$(sel)).boundingBox(); if (b.x < 0 || b.x + b.width > win + 1) throw new Error(`${sel} is off the screen: ${JSON.stringify(b)}`); }
        await noSideways(page, '#qb');
        if (!touch) {       // the live sheet is a strip on a phone: its species line is on the wide screen only
          const t = await page.textContent('#qb-live-species');
          if (!/Tiefling \(Fiendish Legacy: Infernal\)/.test(t)) throw new Error(`live species: ${t}`);
        }
        const note = await page.textContent('#qb-species-why');
        if (!/Small, Speed 30 ft/.test(note) || !/Charisma/.test(note)) throw new Error(`why: ${note}`);
        await shot('2-chosen');
      });

      await run.do('Add to the table: the character has the species, the legacy, the ability and the size on its sheet', async () => {
        await tap('#qb-save'); await waitShown(page, '#qb', false);
        await wait(page, () => Object.values(window.hextable.state.entities).some((e) => e.name === 'Zora Vane'));
        const sp = await state(page, (S) => { const e = Object.values(S.entities).find((x) => x.name === 'Zora Vane'); return { species: e.sheet.species, size: e.sheet.size, speed: e.sheet.speed, esize: e.size }; });
        if (JSON.stringify(sp.species) !== JSON.stringify({ id: 'tiefling', lineage: 'infernal', ability: 'cha' }) || sp.size !== 'small' || sp.speed !== undefined) throw new Error(JSON.stringify(sp));
      });

      await run.do('a pack with a species is added; the list marks it "(this table\'s)" and gives its note and its sizes', async () => {
        await closeMenu(page); await openTab(page, 'dm'); await waitShown(page, '#pm-open'); await page.click('#pm-open'); await waitShown(page, '#pm');
        await page.setInputFiles('#pm-file', file('ember-folk.json', PACK)); await waitShown(page, '#pm-review');
        await page.click('#pm-go'); await waitShown(page, '.pm-pack[data-pack="ember-folk"]');
        await page.click('#pm .pm-close'); await waitShown(page, '#pm', false); await closeMenu(page);
        await openTab(page, 'dm'); await waitShown(page, '#qb-add'); await tap('#qb-add'); await waitShown(page, '#qb');
        await openSec(page, 'species');
        const last = await page.$$eval('#qb-species option', (l) => l.map((o) => [o.value, o.textContent]).at(-1));
        if (last.join() !== "hb-ember-folk-lampwing,Lampwing (this table's)") throw new Error(`the last entry: ${last}`);
        await page.selectOption('#qb-species', 'hb-ember-folk-lampwing');
        await wait(page, () => document.querySelector('#qb-species-note'));
        const note = await page.textContent('#qb-species-note');
        if (!/Homebrew species of this table, from the pack ember-folk\. Small bright folk/.test(note)) throw new Error(note);
        const sizes = await page.$$eval('#qb-sp-size input', (l) => l.map((i) => i.id).join());
        if (sizes !== 'qb-sp-size-o-small,qb-sp-size-o-medium') throw new Error(`sizes ${sizes}`);
        const trait = await page.textContent('#qb-trait-hb-ember-folk-glow-sight');
        if (!/Glow Sight/.test(trait) || !/auto/.test(trait)) throw new Error(trait);
        await noSideways(page, '#qb'); await shot('3-homebrew');
        await page.selectOption('#qb-species', '');
        await wait(page, () => document.querySelector('#qb-species-none'));
        await tap('#qb-close'); await waitShown(page, '#qb', false);
      });
    } finally { await ctx.close(); }
  });
}
export default async function (browser, url) {
  await pass(browser, url, 'the species picker at 1280x800', { viewport: { width: 1280, height: 800 } });
  await pass(browser, url, 'the species picker at 390x844 with touch', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
}
