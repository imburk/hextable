// What a player is sent of a creature of the party, and of the table's settings: every field of each is named here and
// classified, in one place (review R5, imburk/hextable#617; docs/specs/hidden-information.md, section 2). view.js builds
// the records a player is sent from these tables, field by field, so a field that is not in them is not sent: a field
// added to a creature or a setting stays private until someone lists it and says what it is. `test/view-fields.test.js`
// fails when a creature or a setting has a field that no table classifies, so it cannot be forgotten.
//
// Three classes:
//   'sent'      sent as it is. It holds numbers, flags, rules ids and text of the creature's own; never another
//               creature's id or name.
//   'scrubbed'  sent, but it can name other creatures (a condition's source, who it follows, what it rides): view.js
//               takes out or renames the ones the party does not know of (`scrub`, and the cases named beside the field).
//   'withheld'  not sent: the DM's bookkeeping, or what only its controller and the DM are sent by another way.
//
// Known gap: `name` and `tpl` of a creature made from a homebrew monster or form can still reach players (DEBT T45). `forViewer` (view.js)
// handles records the viewer does not control; this table does not fix it, and a change that does belongs with T45.
//
// Pure data and two small functions; it imports nothing.

// ---------- a creature of the party ----------
export const PARTY_FIELDS = {
  // Who it is and where it stands.
  id: 'sent', name: 'sent', kind: 'sent', side: 'sent', tpl: 'sent', owner: 'sent', ownerName: 'sent', pos: 'sent', look: 'sent', size: 'sent', type: 'sent',
  level: 'sent', cls: 'sent', classes: 'sent', xp: 'sent', sheet: 'sent', coins: 'sent',
  // Its numbers: defences, speeds, senses, abilities, proficiencies.
  ac: 'sent', acBase: 'sent', acNow: 'sent', acWhy: 'sent', hp: 'sent', maxHp: 'sent', maxLost: 'sent', maxLostHits: 'sent', abilLost: 'sent', tempHp: 'sent', tempFx: 'sent', speed: 'sent', speeds: 'sent', hover: 'sent', senses: 'sent', prof: 'sent', abil: 'sent', initBonus: 'sent',
  saveProf: 'sent', saveBonus: 'sent', skills: 'sent', expertise: 'sent', skillBonus: 'sent', tools: 'sent', resist: 'sent', vuln: 'sent', immune: 'sent', conditionImmune: 'sent',
  prayed: 'sent',              // Prayer of Healing has worked on it since its last Long Rest (engine/rolls.js `restedBySpell`)
  respell: 'sent',             // the window to change spells after a rest (engine/rests.js): after which rest, and how many of its own lists' spells were replaced; it names no creature
  hands: 'sent',               // the weapons it holds, as keys of its own attack records (docs/specs/hands.md, Decision 10)
  loose: 'sent',               // the weapons it dropped and where they lie: keys of its own attack records and cells (docs/specs/hands.md, Decision 5); a party creature's, which the party knows of. (A map object's `loose` is another field, OBJECT_FIELDS.)
  armour: 'sent', shield: 'sent', untrained: 'sent', critOn: 'sent', bonusActs: 'sent',
  // What it can do and what it has left.
  features: 'sent', feats: 'sent', attacks: 'sent', actions: 'sent', spells: 'sent', spellAbil: 'sent', castAbil: 'sent', pact: 'sent', slots: 'sent', slotsMax: 'sent',
  legendary: 'sent', legend: 'sent',            // a party creature's legendary block and what it has spent of it (docs/specs/legendary.md, Decision 9); a foe goes through `seenRecord`, which names its fields one by one and sends neither
  uses: 'sent', charges: 'sent', spent: 'sent', loaded: 'sent', unloaded: 'sent', hitDie: 'sent', hitDice: 'sent', hd: 'sent', hdBy: 'sent', gear: 'sent',
  // Where it is in play: its health, its turn, what it carries and whether it is set aside (`melded`: merged with stone, Meld into Stone: a creature of the party is one its party knows).
  breath: 'sent',              // seconds it has held its breath under water, the Exhaustion levels suffocation gave it, whether it is out of breath, and whether the DM was told the engine cannot judge it: its own, like its Hit Points (a creature that is not the party's is never sent its record at all)
  dice: 'sent',                // the kinds of roll its controller rolls with their own dice (docs/specs/outside-dice.md, Decision 1): public, so the table knows whose numbers are claims; rules words only
  inspired: 'sent', death: 'sent', dead: 'sent', reactionUsed: 'sent', light: 'sent', away: 'sent', vanished: 'sent', remains: 'sent', hidden: 'sent', hiding: 'sent', melded: 'sent', march: 'sent',
  // These can name another creature.
  cond: 'scrubbed',            // a condition's `source`, a grapple's `holds[].by` (renamed 'someone'; its escape numbers only where the grappler is the party's: holdsShown)
  bond: 'scrubbed',            // `to`: the master; a companion's orders
  form: 'scrubbed',            // a Wild Shape form and what the creature kept of itself
  follow: 'scrubbed',          // sent only while the one it follows is a creature the party knows of
  formation: 'scrubbed',       // `slots` by creature id: only the party's own places are sent
  riding: 'scrubbed',          // sent only where both it and its mount are known to the party
  rider: 'scrubbed',           // likewise
  pocket: 'scrubbed',          // a familiar in its master's pocket dimension: a creature record of its own, cut by this same table
  // Not sent.
  speedSet: 'withheld',        // the DM's bookkeeping of `setSpeed`: the speeds themselves are sent
  hitChoices: 'withheld',      // standing instructions for choices after a hit: its controller's and the DM's, sent with the reactions (`viewReactions`)
  reactions: 'withheld',       // standing instructions are their controller's and the DM's (`viewReactions`)
  stealthNoted: 'withheld',    // the DM told once of armour that hinders Stealth: bookkeeping that no player reads
  dmHid: 'withheld',           // the DM hid this creature himself with Hide (dm.js `reveal`, #2093): a staged foe he hid again stays his own when its room is shown. The DM's alone
  enc: 'withheld',             // the campaign id of the module's encounter a creature was staged from (docs/specs/adventure-module.md, Decision 3): the DM's alone, whatever side the creature comes to be on
  swapped: 'withheld',         // the turn a Wild Resurgence swap was last made on (once on each of its creature's turns): bookkeeping that no player reads
  diedAt: 'withheld',          // the game clock (minutes) when it died, kept for Revivify's "within the last minute": the engine judges it, no player is sent when anyone died
  trail: 'withheld',           // the last cells its walks took, keys with height (#1890): the column's followers keep to them (movement.js `march`); a cell it walked is a place it stood, and players are told the leader's moves as they happen, not afterwards
  usesAway: 'withheld',        // uses spent of a subclass whose pack is not loaded: bookkeeping until the pack is
};

// ---------- a foe a party caster holds, on the turn its caster commanded (#1703, #1712) ----------
// What the caster's player alone is sent of a foe a Dominate spell holds, on the turn commanded and on no other, laid over the record of a foe they see
// (view.js `thrallView`; docs/specs/companions.md, the Dominate amendment). Every field of the foe that is not named here is not sent: no Hit Points beyond up or down, Armor Class, ability
// scores, saves, senses, traits, `reactionUsed`, bond or order. `test/dominate-turn.test.js` fails when the record has a field that neither this table nor a seen foe's own fields name.
//   'sent'      as the engine keeps it: what plays the turn.
//   'cut'       sent cut down to what the turn can use: `spent` and `charges` to the foe's own actions; `feats` to the features it can use (a spell line or an action of its own, by the keys below,
//               never a trait's modifiers); `uses` to the uses of those features and of the pools they draw on.
//   'made'      not a field of the foe: worked out for the player (`castStats`: the save DC and the spell attack bonus its casts use, as the engine reckons them; no ability score is sent).
export const THRALL_FIELDS = {
  commanded: 'made',           // the mark `true`: a foe's bond is never sent, so the client reads this to know the turn is the player's
  speed: 'sent', speeds: 'sent', actions: 'sent', attacks: 'sent',
  spent: 'cut', charges: 'cut',
  feats: 'cut', uses: 'cut',
  spells: 'sent', slots: 'sent', slotsMax: 'sent', pact: 'sent',
  castStats: 'made',
};
// The keys of a feature that the turn can use, and so are sent: what it is called, what it casts, what it costs and what it does, and its own words.
export const THRALL_FEAT_KEYS = ['id', 'name', 'text', 'freeCast', 'uses', 'action', 'exchange', 'swap', 'repel', 'empowered', 'overchannel', 'markSpread'];

// ---------- a map object ----------
// What a player is sent of an object on the map (view.js `shownMap` builds the record field by field: an allow list, so a field not named there is not sent). This says so in one place; `test/object-damage.test.js`
// fails when an object has a field this table does not classify, or when a field it calls withheld is sent.
//   'sent'      the object as anyone who sees it knows it.
//   'scrubbed'  `outlined` as its colour alone, and only while the object is in view; `to` only once the place it leads to is one they have; `contents` only while the pile is in view and never charges;
//               `fall` (the feet, the definition's where the pit has none of its own) only of a pit that stands open and is in view: what the open pit shows.
//   'withheld'  the DM's: what it is wired to, its DCs, a glyph's record, its Hit Points (a number says what a blow did), and what the engine may do to it (loose, held, magical, its size).
export const OBJECT_FIELDS = {
  id: 'sent', def: 'sent', level: 'sent', at: 'sent', state: 'sent', edge: 'sent', seg: 'sent', name: 'sent', key: 'sent',
  outlined: 'scrubbed',
  to: 'scrubbed', contents: 'scrubbed', fall: 'scrubbed',
  links: 'withheld', dc: 'withheld', glyph: 'withheld', hp: 'withheld', maxHp: 'withheld', loose: 'withheld', held: 'withheld', magical: 'withheld', size: 'withheld',
};

// ---------- the table's settings ----------
// Every setting is a rule of the table that the players play by, and the client shows or reads each one, so each is sent. A new setting is
// not sent until it is listed here.
export const SETTING_FIELDS = {
  encumbrance: 'sent',         // a declared table rule (content/srd52/table-rules.js): a rule the players play by
  'spell-materials': 'sent',   // the same
  night: 'sent',               // how light a night outdoors is (docs/specs/travel.md, Decision 14): a rule the players play by
  sight: 'sent', diagonals: 'sent', squareRange: 'sent', areaFill: 'sent', squareCover: 'sent', autoEngage: 'sent', passiveFind: 'sent', vertical: 'sent', climbing: 'sent',
  cover: 'sent', creatureCover: 'sent', engageRange: 'sent', unseenTurns: 'sent', foeHealth: 'sent', diceThrow: 'sent', pace: 'sent', conclusion: 'sent', xpShare: 'sent', watching: 'sent',
  atlasMoves: 'sent',          // who moves on a navigation map (docs/specs/travel.md, Decision 4): a rule the players play by
  strikeFirst: 'sent', away: 'sent', breaks: 'sent', scoreReroll: 'sent', scoreRerollBelow: 'sent', scoreRerollResult: 'sent', hpMethod: 'sent', hpRollLow: 'sent',
  loadBesideShield: 'sent',    // the house rule that a Sling or Hand Crossbow may be loaded beside a Shield (docs/specs/hands.md): a rule the players play by
  weaponsInHand: 'sent',       // whether attacks are held to the weapons in hand (docs/specs/hands.md): a rule the players play by
  outsideDice: 'sent', outsideWait: 'sent', outsideLapse: 'sent', outsideCheck: 'sent',     // outside dice (docs/specs/outside-dice.md, Decision 1): rules the players play by, and a joining player is told of them
  askWait: 'sent',             // how long a question to a player waits (docs/specs/prompts.md, Q5): the players answer under it
  moreHeroes: 'sent',          // whether a player may play more than one hero (#2340): the player's menu shows "Play another hero" by it
  legendaryWindows: 'sent', legendaryResistance: 'sent', characters: 'sent', level: 'sent', takeaway: 'sent',     // that a table takes characters people bring, and the adventure's levels, are no secret (portable-characters.md, Decision 5)
};

// ---------- a lasting zone (`fx.zone`, zones.js) ----------
// What a player is sent of an area that lasts (Moonbeam, Spirit Guardians, Flaming Sphere, Magic Circle, a Conjure Animals pack): the zone's shape,
// as anyone looking at it would see it, and nothing of how it works or whose numbers it runs on (#842; docs/specs/hidden-information.md). view.js
// (`zoneView`) builds the record from this table: a field not listed is not sent. `test/view-fields.test.js` fails when a zone has a field that
// this table does not classify.
//   'sent'      the cells and the shape: only the cells that are sent of the map (an unexplored region, or under los and light a place not in
//               view, shows no cell of it), and for the cells a derived tint `look` that is added beside (the damage type its steps deal).
//   'scrubbed'  sent in another form: `follows` is never sent (it would let players track a creature as it moves): an Emanation is sent as the
//               cells it covers now, and not at all while the creature it surrounds is one the party does not know of; `origin` is sent whole only
//               where its cell is one that is sent, else its height alone; `area` and `ward` are cut to the fields below.
//   'withheld'  not sent: how the zone works, and anything that names a creature or holds the caster's numbers.
export const ZONE_FIELDS = {
  area: 'scrubbed',            // shape, space, placed, and size, height, width only when every cell of the zone is sent; never `range`, `types`, `exceptCaster` (how it was aimed, or whom it works on)
  hexes: 'sent',               // the laid-out cells, only those sent of the map
  body: 'sent',                // a pack's own cells (`area.space`), likewise
  band: 'sent',                // Wall of Fire's burning side (#1360): the cells of `area.band` (zones.js `bandOf`), likewise only those sent of the map on the zone's level, and only with a zone that is sent; never `area.side` (the word)
  origin: 'scrubbed',          // the place and height it was laid out at, where its cell is sent; else the height of the lowest surface of a sent cell
  follows: 'scrubbed',         // who an Emanation moves with: never sent, the cells it covers now are
  ward: 'sent',                // Magic Circle: the types it bars and whether reversed; the runes glow on the floor
  move: 'sent',                // how far it can be rolled (Flaming Sphere): the caster's player is offered the roll
  on: 'withheld',              // when it goes off: found out by playing, not told
  once: 'withheld',            // how often it goes off
  seen: 'withheld',            // whom its caster can make it work on
  foes: 'withheld',            // likewise
  with: 'withheld',            // whether it moves with its caster's move
  still: 'withheld',           // whether only a creature that moves itself sets it off (not the area coming to it)
  beside: 'withheld',          // a modifier its caster has near it
  spare: 'withheld',           // the creatures its caster spares: ids that may name creatures the party does not know of
  steps: 'withheld',           // the spell's effect steps, its numbers and its caster's choices
  src: 'withheld',             // its caster's Spell Save DC, attack and the like
  last: 'withheld',            // which creatures it went off on, and when
  budget: 'withheld',          // Guardian of Faith: how much damage it has in it
  spent: 'withheld',           // and how much it has dealt
  drift: 'scrubbed',           // only for a zone of a party creature the party knows (view.js zoneRecord), so its player can choose the drift; how far it drifts at the start of its caster's turns, and whether the caster picks the way (Cloudkill, Incendiary Cloud)
  due: 'scrubbed',             // as `drift`: that the caster has a drift to make this turn
  wane: 'withheld',            // how a wall shrinks each turn it moves (Tsunami)
  phases: 'withheld',          // what a zone does at the start of its caster's turns, turn by turn, and the ground it lays then (Storm of Vengeance)
  bolts: 'withheld',           // the bolts its caster may still call this turn (Storm of Vengeance): whether the window is open or spent is not the players' to know
  turn: 'withheld',            // which of its caster's turns it is (the count `phases` go by)
  movedOn: 'withheld',         // the turn it was last rolled on
};
// What the zone's steps look like, for a tint: the first kind of damage they deal, or nothing.
export const ZONE_AREA_FIELDS = ['shape', 'size', 'height', 'width', 'space', 'placed'];

// A lasting spell's ground and air (`fx.terrain`, terrain.js: Fog Cloud, Grease, Darkness, Sleet Storm, Silence) as players are sent it (#1946): on the effect's entry, `terrain`, by the rule a zone is sent by (vision.js `terrainSent`, view-zones.js
// `terrainRecord`). A field not listed here is not sent; `test/view-terrain.test.js` fails when the engine writes a terrain field that this table does not classify.
//   'sent'      anyone looking sees it: the cells (only those sent of the map), whether the air is obscured, dark or a gas.
//   'scrubbed'  sent in another form: `area` and `origin` as a zone's (ZONE_FIELDS); `follows` never (an Emanation is sent as the cells it covers now, and not at all while its creature is one the party does not know of); `difficult` as `true`
//               (whether it is for foes alone is how it works); `silence` only where the caster is of the party (a Sphere of Silence cannot be seen).
//   'withheld'  not sent: how the ground works (what it costs, which way, what it disperses), light that other views already tell of, and the map object a light was set on.
export const TERRAIN_FIELDS = {
  area: 'scrubbed',            // as a zone's (`ZONE_AREA_FIELDS`): size, height and width only when every cell of it is sent
  hexes: 'sent',               // the laid-out cells, only those sent of the map
  origin: 'scrubbed',          // as a zone's: the place and height where its cell is sent, else the height alone
  follows: 'scrubbed',         // who an Emanation moves with: never sent
  obscured: 'sent',            // 'heavy' or 'light': fog, Darkness, hail
  dark: 'sent',                // Darkness
  gas: 'sent',                 // a cloud
  difficult: 'scrubbed',       // `true`, whether it is difficult for everyone or only for the caster's foes
  silence: 'scrubbed',         // only where its caster is of the party
  light: 'withheld',           // a lit sphere (Daylight): the light is told by what the party sees (sight.js)
  bright: 'withheld',          // likewise
  globe: 'withheld',           // Globe of Invulnerability: how it works
  shell: 'withheld',           // Antilife Shell: how it works
  cost: 'withheld',            // what a foot moved in it costs (Wall of Thorns, Gust of Wind): found out by playing
  toward: 'withheld',          // and whether only toward its caster
  disperses: 'withheld',       // Gust of Wind: what it disperses
  noRanged: 'withheld',        // Storm of Vengeance: that ranged weapon attacks are barred
  object: 'withheld',          // the map object a light was set on
  emanates: 'withheld',        // the whole area goes with that object (Darkness, Daylight): how it works
  map: 'withheld',             // and the map it is on
};

// ---------- what the state holds beside the creatures and the settings ----------
// A field of the state that only the DM is sent. `playerView` (view.js) is built from named parts, so a field not named there is not sent anyway; this
// says so in one place, and `test/portable-admit.test.js` fails if it is sent.
export const STATE_FIELDS = {
  'world.sigils': 'withheld',  // the permanent circles each creature knows the sigil of, `s.world.sigils` (known.js), raw: pack ids. `atlasView` (view.js) sends every party player the party creatures' lists alone, as the ids they were given; a monster's is the DM's
  'world.familiar': 'withheld',     // how well each creature knows each place (engine/knowing.js, W8): what it makes of a Teleport's roll is the DM's
  'world.links': 'withheld',        // what each has taken from a place, and when
  'world.sanctuary': 'withheld',    // where Word of Recall takes each: raw, pack ids
  'world.falsePlaces': 'withheld',  // the places that are not what they seem: never told, nor that a roll was made on that row
  restOpen: 'sent',            // an open Short Rest (engine/rests.js): who may still spend Hit Point Dice; view.js sends only the creatures the party knows of
  brought: 'withheld',         // which character came with which homebrew companion (homebrew.js `mastersIn`): the table server judges by it, and a player is not told whose it is
  offers: 'withheld',          // characters players have offered and the DM has not answered (engine/characters.js, offer): a sheet is the player's and the DM's until it is admitted
};

// The fields of `rec` that `table` sends, in the record's own order, each copied. A field the table does not list, or lists as 'withheld',
// is left out. Returns the copy and leaves `rec` as it was.
export function sentFields(rec, table) {
  const out = {};
  for (const k of Object.keys(rec)) if (Object.hasOwn(table, k) && table[k] !== 'withheld') out[k] = structuredClone(rec[k]);
  return out;
}

// A creature of the party as a player is sent it, before the cases view.js settles (what it follows, rides, holds). A familiar in its
// master's pocket dimension is a record too, and goes through the same table.
export function partyFields(rec) {
  const out = sentFields(rec, PARTY_FIELDS);
  // An item's `from` (the lasting effect that made it, a `grant` step) is the engine's bookkeeping: it names an effect, so a player is not sent it.
  if (Array.isArray(out.sheet?.items)) out.sheet.items = out.sheet.items.map((x) => { if (!x || typeof x !== 'object' || !('from' in x)) return x; const { from: _from, ...rest } = x; return rest; });
  if (out.pocket && typeof out.pocket === 'object' && !Array.isArray(out.pocket)) {
    for (const [id, c] of Object.entries(rec.pocket)) out.pocket[id] = c && typeof c === 'object' && !Array.isArray(c) ? partyFields(c) : out.pocket[id];
  }
  return out;
}

// ---------- the shell of a building (#2034) ----------
// What a player is sent of a building they can be outside of (view-map.js `shellOf`, `map.shell`): its outside and nothing of what is in it. view-map.js builds the record field by
// field; `test/view-shell.test.js` fails when a shell record has a field other than those below and when a name or kind of what is withheld is in it.
//   'sent'      what anyone standing outside sees: the columns of the footprint with the building's one ground and one top, and the outer walls from the ground to the top.
//               On a map with a backdrop (#2072, the outer shell) every building on it, and each column's own top (what is seen from above), the walls to the top of their own column.
//   'withheld'  never: the tiles' types and lift, their region and its name, every level's name, the walls inside the footprint, doors that are sent, objects, creatures.
export const SHELL_FIELDS = {
  tiles: 'sent',      // { k, base, top, b } for each column of the footprint
  walls: 'sent',      // { a, b, z0, z1, kind, bld } for each outer piece of wall, a door not sent as an object included as a wall
  type: 'withheld', t: 'withheld', lift: 'withheld', level: 'withheld', region: 'withheld', name: 'withheld', objects: 'withheld', entities: 'withheld', interior: 'withheld',
};
