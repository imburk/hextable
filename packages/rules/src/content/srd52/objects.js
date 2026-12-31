// Things on a map that are not creatures: doors and the like. Data only.
// Entries with source 'Hextable' are our own definitions of ordinary objects, not SRD text.
// Entries with source 'SRD 5.2.1' are the sample traps from the SRD's Gameplay Toolbox, at the
// tier the closed vocabulary allows. Difficulty Classes are defaults; the DM sets them per object
// on the map.
// The Poisoned Needle's sting, run by a failed disarm and by opening its lock wrongly: one list of steps, so the two cannot differ.
const NEEDLE_STING = [{ save: 'con', half: true, onFail: [{ damage: '1d10', type: 'poison' }, { condition: 'poisoned', ends: { after: '1 hour' } }] }];
export const objects = [
  {
    id: 'door-wooden', name: 'Wooden door', kind: 'door', source: 'Hextable', tier: 'auto', checked: false,
    states: {
      closed: { name: 'closed', blocks: ['move', 'sight'] },
      open: { name: 'open', blocks: [] },
      locked: { name: 'locked', blocks: ['move', 'sight'] },
      broken: { name: 'broken open', blocks: [] },
    },
    initial: 'closed',
    use: [
      { id: 'open', name: 'Open', from: ['closed'], to: 'open', time: 'free' },
      { id: 'close', name: 'Close', from: ['open'], to: 'closed', time: 'free' },
      { id: 'lock', name: 'Lock', from: ['closed'], to: 'locked', time: 'action', key: true },
      { id: 'unlock', name: 'Unlock', from: ['locked'], to: 'closed', time: 'action', key: true },
      { id: 'pick', name: 'Pick the lock', from: ['locked'], to: 'closed', time: 'action', check: { ability: 'dex', skill: 'sleight-of-hand', tool: 'thieves-tools', dc: 15 } },
      { id: 'force', name: 'Force open', from: ['locked'], to: 'broken', time: 'action', check: { ability: 'str', skill: 'athletics', dc: 15 } },
    ],
    text: 'An ordinary door. Closed or locked it blocks movement and sight.',
  },
  {
    id: 'portcullis', name: 'Portcullis', kind: 'door', source: 'Hextable', tier: 'auto', checked: false,
    states: {
      lowered: { name: 'lowered', blocks: ['move'] },
      raised: { name: 'raised', blocks: [] },
    },
    initial: 'lowered',
    use: [
      { id: 'lift', name: 'Lift', from: ['lowered'], to: 'raised', time: 'action', check: { ability: 'str', skill: 'athletics', dc: 20 } },
    ],
    text: 'An iron grille. Lowered it blocks movement but can be seen through. It is usually worked from a lever or winch elsewhere.',
  },
  {
    id: 'secret-door', name: 'Secret door', kind: 'door', source: 'Hextable', tier: 'auto', checked: false,
    states: {
      secret: { name: 'undiscovered', blocks: ['move', 'sight'], hidden: true },
      closed: { name: 'closed', blocks: ['move', 'sight'] },
      open: { name: 'open', blocks: [] },
    },
    initial: 'secret', find: { to: 'closed' }, dc: { find: 15 },
    use: [
      { id: 'open', name: 'Open', from: ['closed'], to: 'open', time: 'free' },
      { id: 'close', name: 'Close', from: ['open'], to: 'closed', time: 'free' },
    ],
    text: 'A door made to pass for wall. Until it is found, players are shown a wall.',
  },
  {
    id: 'lever', name: 'Lever', kind: 'thing', source: 'Hextable', tier: 'auto', checked: false,
    states: { up: { name: 'up', blocks: [] }, down: { name: 'down', blocks: [] } },
    initial: 'up',
    use: [
      { id: 'pull', name: 'Pull', from: ['up'], to: 'down', time: 'free' },
      { id: 'push', name: 'Push back', from: ['down'], to: 'up', time: 'free' },
    ],
    text: 'A lever. What it works is set where it is placed on the map.',
  },
  {
    id: 'pressure-plate', name: 'Pressure plate', kind: 'thing', source: 'Hextable', tier: 'auto', checked: false,
    states: {
      hidden: { name: 'unnoticed', blocks: [], hidden: true },
      found: { name: 'spotted', blocks: [] },
      pressed: { name: 'pressed', blocks: [] },
    },
    initial: 'hidden', find: { to: 'found' }, dc: { find: 15 },
    use: [],
    triggers: [{ on: 'enter', from: ['hidden', 'found'], to: 'pressed' }, { on: 'leave', from: ['pressed'], to: 'found' }],
    text: 'A plate in the floor that gives under a foot. What it works is set where it is placed on the map.',
  },
  {
    id: 'pit-trap', name: 'Pit trap', kind: 'thing', source: 'Hextable', tier: 'auto', checked: false,
    states: {
      hidden: { name: 'covered', blocks: [], hidden: true },
      found: { name: 'spotted', blocks: [] },
      open: { name: 'open', blocks: [] },
      safe: { name: 'wedged shut', blocks: [] },
    },
    initial: 'hidden', find: { to: 'found' }, dc: { find: 15, save: 15 },
    use: [{ id: 'disarm', name: 'Wedge it shut', from: ['found'], to: 'safe', time: 'action', check: { ability: 'dex', tool: 'thieves-tools', dc: 15 } }],
    triggers: [
      { on: 'enter', from: ['hidden', 'found'], to: 'open', effects: [{ save: 'dex', onFail: [{ fall: 10 }] }] },
      { on: 'enter', from: ['open'], effects: [{ fall: 10 }] },
    ],
    text: 'A covered pit, 10 feet deep. Whoever steps on the cover must leap clear or fall in. Once it is spotted it can be walked around. A creature that falls in is at the bottom, and climbs out only with a Climb Speed, a Climber\'s Kit, or flying or other magic; a rope lowered from the top is the DM\'s.',
  },
  {
    id: 'arrow-trap', name: 'Arrow trap', kind: 'thing', source: 'Hextable', tier: 'auto', checked: false,
    states: {
      hidden: { name: 'unnoticed', blocks: [], hidden: true },
      found: { name: 'spotted', blocks: [] },
      sprung: { name: 'sprung', blocks: [] },
      safe: { name: 'disarmed', blocks: [] },
    },
    initial: 'hidden', find: { to: 'found' }, dc: { find: 15 },
    use: [{ id: 'disarm', name: 'Disarm', from: ['found'], to: 'safe', time: 'action', check: { ability: 'dex', tool: 'thieves-tools', dc: 15 } }],
    triggers: [{ on: 'enter', from: ['hidden', 'found'], to: 'sprung', effects: [{ attack: 'ranged', kind: 'weapon', bonus: 6, onHit: [{ damage: '1d8', type: 'piercing' }] }] }],
    text: 'A tripwire that looses an arrow at whoever crosses it.',
  },
  {
    id: 'ladder', name: 'Ladder', kind: 'thing', connects: true, source: 'Hextable', tier: 'auto', checked: false,
    states: { there: { name: 'in place', blocks: [] } },
    initial: 'there', use: [],
    text: 'A ladder, a rope or a climbable trunk: it joins the hex it stands in to another place, set where it is put on the map. Going up or down it is climbing.',
  },

  // ---- Sample traps from the SRD 5.2.1 (CC-BY-4.0), Gameplay Toolbox, "Traps". Level 1-4 numbers. ----
  // Where the vocabulary cannot say a part (a cone, a number of darts, an Intelligence search),
  // a manual step or the text hands it to the DM and the entry is 'assist' or 'manual'.
  {
    id: 'collapsing-roof', name: 'Collapsing Roof', kind: 'thing', source: 'SRD 5.2.1', tier: 'assist', checked: true,
    states: {
      hidden: { name: 'unnoticed', blocks: [], hidden: true },
      found: { name: 'spotted', blocks: [] },
      sprung: { name: 'collapsed', blocks: [] },
      safe: { name: 'cut', blocks: [] },
    },
    initial: 'hidden', find: { to: 'found' }, dc: { find: 11, save: 13 },
    use: [{ id: 'cut', name: 'Cut the trip wire', from: ['found'], to: 'safe', time: 'action' }],
    triggers: [{
      on: 'enter', from: ['hidden', 'found'], to: 'sprung',
      effects: [
        { save: 'dex', half: true, onFail: [{ damage: '2d10', type: 'bludgeoning' }] },
        { manual: 'Every other creature beneath the collapsing ceiling section makes the same save. The rubble is Difficult Terrain.' },
      ],
    }],
    text: 'A trip wire between weak supports brings down a section of ceiling. DC 13 Dexterity save or 2d10 Bludgeoning (half on a save). Deadly at levels 1-4.',
  },
  {
    id: 'falling-net', name: 'Falling Net', kind: 'thing', source: 'SRD 5.2.1', tier: 'assist', checked: true,
    // The Net (SRD, Adventuring Gear: AC 10, 5 Hit Points, Immune to Bludgeoning, Poison and Psychic damage): destroying it frees the creature in it. `hp` and `breaks` let an area's damage to objects tear it, and the
    // engine frees whoever it held when the object is in `torn` (`settleHolds`); an attack roll at the Net is the DM's (the engine makes none at a map object), and so is its Immunity to Bludgeoning.
    hp: 5, breaks: 'torn',
    states: {
      hidden: { name: 'unnoticed', blocks: [], hidden: true },
      found: { name: 'spotted', blocks: [] },
      sprung: { name: 'fallen', blocks: [] },
      safe: { name: 'cut', blocks: [] },
      torn: { name: 'destroyed', blocks: [] },
    },
    initial: 'hidden', find: { to: 'found' }, dc: { find: 11, save: 10 },
    use: [{ id: 'cut', name: 'Cut the trip wire', from: ['found'], to: 'safe', time: 'action' }],
    triggers: [{
      on: 'enter', from: ['hidden', 'found'], to: 'sprung',
      effects: [
        // "Restrained until it escapes": the target, or a creature within 5 feet of it, takes an action for a Strength (Athletics) check against the same DC 10 (the object's `dc.save`), and a success frees it. A Huge or larger
        // creature "succeeds automatically": it is never Restrained (`largest`), though its save is rolled first (the vocabulary has no save that a size passes without rolling).
        { save: 'dex', onFail: [{ condition: 'restrained', largest: 'large', escape: { skill: 'athletics', ends: 'spell', helpers: 'reach' } }] },
        { manual: 'If a creature attacks the Net (AC 10, 5 Hit Points, Immune to Bludgeoning, Poison and Psychic damage), the DM rolls it. At 0 Hit Points the Net is destroyed: the DM sets it to its destroyed state, and every creature in it is freed.' },
      ],
    }],
    text: 'A trip wire drops a weighted 10-foot-square net on the first creature across. DC 10 Dexterity save or Restrained, until it escapes; a Huge or larger creature is never held. The target, or a creature within 5 feet of it, takes an action for a DC 10 Strength (Athletics) check to free it. Destroying the Net (AC 10, 5 Hit Points, Immune to Bludgeoning, Poison and Psychic damage) frees it too: an area\'s damage to objects tears it, an attack on it is the DM\'s. A Nuisance at levels 1-4.',
  },
  {
    id: 'fire-casting-statue', name: 'Fire-Casting Statue', kind: 'thing', source: 'SRD 5.2.1', tier: 'assist', checked: true,
    states: {
      hidden: { name: 'unnoticed', blocks: [], hidden: true },
      found: { name: 'spotted', blocks: [] },
      traced: { name: 'glyph found', blocks: [] },
      pressed: { name: 'pressed', blocks: [] },
      safe: { name: 'disarmed', blocks: [] },
    },
    // The plate is found by a Search (Perception, DC 15). The glyph on the statue is a second find (`then`, #1665): a Search, DC 10 Perception, within 5 feet, once the plate is found. Reading it is a Study (Arcana, DC 15: the use `read`, which
    // tells the reader what it means) and is not needed to deface it (`deface`, one action, which disarms the trap). The glyph is found from the plate, which is the object: the statue itself is not placed on the map.
    initial: 'hidden', dc: { find: 15, save: 15 }, magic: true,
    find: {
      to: 'found', action: 'search', skill: 'perception',
      then: { to: 'traced', action: 'search', skill: 'perception', feet: 5, dc: 10, note: 'Glyph found. The engine asks for no tool to deface it: a sharp tool is the SRD\'s, so the DM may refuse it if the creature has none.' },
    },
    // "Instantaneous, and the trap resets at the start of the next turn": it stays pressed until the next turn of the fight begins (`reset`), and then fires again for a creature that starts its turn on the plate (`on: 'turn'`).
    // Outside a fight there are no turns: the plate comes up when the creature steps off it (`calm`). The Cone is 15 feet, from the object toward the hex the placed object faces (`aim` on the map).
    reset: { from: 'pressed', to: 'found' },
    use: [
      { id: 'wedge', name: 'Wedge an Iron Spike under the plate', from: ['found', 'traced'], to: 'safe', time: 'action', cost: { item: 'Iron Spike', bundle: 10 } },
      { id: 'read', name: 'Study the glyph', from: ['traced'], time: 'action', check: { ability: 'int', skill: 'arcana', dc: 15 }, tells: 'The glyph means "fire".' },
      { id: 'deface', name: 'Deface the glyph with a sharp tool', from: ['traced'], to: 'safe', time: 'action' },
    ],
    triggers: [
      { on: 'enter', from: ['hidden', 'found', 'traced'], to: 'pressed', cone: 15, effects: [{ save: 'dex', half: true, onFail: [{ damage: '2d10', type: 'fire' }] }] },
      { on: 'turn', from: ['hidden', 'found', 'traced'], to: 'pressed', cone: 15, effects: [{ save: 'dex', half: true, onFail: [{ damage: '2d10', type: 'fire' }] }] },
      { on: 'leave', from: ['pressed'], to: 'found', calm: true },
    ],
    text: 'A pressure plate makes a nearby statue exhale a 15-foot Cone of magical flame, when a creature moves onto the plate for the first time on a turn or starts its turn there; the trap resets at the start of the next turn. Each creature in the Cone makes a DC 15 Dexterity save, taking 2d10 Fire on a failed save or half as much on a success. The engine lays the Cone from the object toward the hex the map says it faces and catches every creature the party knows of in it; with no direction on the map it applies the fire to the creature on the plate and tells the DM to add the others. The plate is found by a Search (DC 15 Perception). The statue bears a glyph: a Search (DC 10 Perception, within 5 feet) finds it once the plate is found, a Study (DC 15 Arcana) reads it and tells the reader what it means, and defacing it as an action disarms the trap. The engine asks for no tool to deface it (the SRD says a sharp one), so the DM may refuse it if the creature has none; reading it is not needed. The glyph is looked for from the plate, and a plate that goes off and comes back is found again but its glyph is not. Wedging an Iron Spike under the plate prevents it, and the engine takes the spike from the user\'s gear; wedging something else is the DM\'s. Deadly at levels 1-4.',
  },
  {
    id: 'hidden-pit', name: 'Hidden Pit', kind: 'thing', source: 'SRD 5.2.1', tier: 'assist', checked: true,
    states: {
      hidden: { name: 'covered', blocks: [], hidden: true },
      found: { name: 'spotted', blocks: [] },
      open: { name: 'open', blocks: [] },
      safe: { name: 'wedged shut', blocks: [] },
    },
    initial: 'hidden', find: { to: 'found', action: 'study', skill: 'investigation', feet: 5 }, dc: { find: 15 },
    use: [{ id: 'wedge', name: 'Wedge an Iron Spike under the lid', from: ['found'], to: 'safe', time: 'action', cost: { item: 'Iron Spike', bundle: 10 } }],
    triggers: [
      { on: 'enter', from: ['hidden', 'found'], to: 'open', effects: [{ fall: 10 }] },
      { on: 'enter', from: ['open'], effects: [{ fall: 10 }] },
    ],
    text: 'A lid over a 10-foot-deep pit swings open under a foot; the creature falls for 1d6 Bludgeoning and the lid stays open. It is found by a Study action (an Intelligence (Investigation) check, DC 15, from within 5 feet): a Search does not find it. Wedging an Iron Spike between the lid and the floor makes it safe to cross, and the engine takes the spike from the user\'s gear; holding the lid shut with Arcane Lock or similar magic, or wedging something else, is the DM\'s. Nuisance at levels 1-4. The creature is at the bottom of the pit, and its smooth walls are climbed only with a Climb Speed (its own or Spider Climb), a Climber\'s Kit it carries or flying or other magic; a rope lowered by someone at the top is the DM\'s.',
  },
  {
    id: 'spiked-pit', name: 'Spiked Pit', kind: 'thing', source: 'SRD 5.2.1', tier: 'assist', checked: true,
    states: {
      hidden: { name: 'covered', blocks: [], hidden: true },
      found: { name: 'spotted', blocks: [] },
      open: { name: 'open', blocks: [] },
      safe: { name: 'wedged shut', blocks: [] },
    },
    initial: 'hidden', find: { to: 'found', action: 'study', skill: 'investigation', feet: 5 }, dc: { find: 15 },
    use: [{ id: 'wedge', name: 'Wedge an Iron Spike under the lid', from: ['found'], to: 'safe', time: 'action', cost: { item: 'Iron Spike', bundle: 10 } }],
    triggers: [
      { on: 'enter', from: ['hidden', 'found'], to: 'open', effects: [{ fall: 10 }, { damage: '2d8', type: 'piercing' }] },
      { on: 'enter', from: ['open'], effects: [{ fall: 10 }, { damage: '2d8', type: 'piercing' }] },
    ],
    text: 'A lid over a 10-foot-deep pit lined with spikes: 1d6 Bludgeoning from the fall and 2d8 Piercing from the spikes. It is found by a Study action (an Intelligence (Investigation) check, DC 15, from within 5 feet): a Search does not find it. Wedging an Iron Spike between the lid and the floor makes it safe to cross, and the engine takes the spike from the user\'s gear; holding the lid shut with Arcane Lock or similar magic, or wedging something else, is the DM\'s. Deadly at levels 1-4. The creature is at the bottom of the pit, and its smooth walls are climbed only with a Climb Speed (its own or Spider Climb), a Climber\'s Kit it carries or flying or other magic; a rope lowered by someone at the top is the DM\'s.',
  },
  {
    id: 'poisoned-darts', name: 'Poisoned Darts', kind: 'thing', source: 'SRD 5.2.1', tier: 'assist', checked: true,
    states: {
      hidden: { name: 'unnoticed', blocks: [], hidden: true },
      found: { name: 'spotted', blocks: [] },
      traced: { name: 'holes found', blocks: [] },
      pressed: { name: 'pressed', blocks: [] },
      safe: { name: 'disarmed', blocks: [] },
    },
    // The plate is found by a Search (Perception, DC 15). The holes in the walls are a second Search (`then`, #1665), also DC 15 Perception, from within 15 feet ("examine the walls": the SRD gives no distance), once the plate is found; plugging every one (`plug`, one action) disarms the trap.
    initial: 'hidden', dc: { find: 15, save: 13 },
    find: {
      to: 'found', action: 'search', skill: 'perception', note: 'Plate found. The SRD gives the darts no path: when the trap goes off, the DM judges who besides the creature on the plate is struck.',
      then: { to: 'traced', action: 'search', skill: 'perception', dc: 15, note: 'Holes found. The engine asks for no wax, cloth or detritus to plug them, and counts no holes: one action plugs them all, and the DM may refuse it if the creature has nothing to plug them with.' },
    },
    // "Resets at the start of the next turn if it has activated fewer than three times": `reset` with `times`, counted on the placed object. A failed save is struck by 1d3 darts of 1d6 Poison each (`times` is the dice, rolled for each creature that fails its save: #1577).
    reset: { from: 'pressed', to: 'found', times: 3 },
    use: [
      { id: 'wedge', name: 'Wedge an Iron Spike under the plate', from: ['found', 'traced'], to: 'safe', time: 'action', cost: { item: 'Iron Spike', bundle: 10 } },
      { id: 'plug', name: 'Plug every dart hole', from: ['traced'], to: 'safe', time: 'action' },
    ],
    triggers: [
      {
        on: 'enter', from: ['hidden', 'found', 'traced'], to: 'pressed',
        effects: [
          { save: 'dex', onFail: [{ damage: '1d6', type: 'poison', times: '1d3' }] },
          { manual: 'The SRD says each creature in the darts\' path makes the same save, and gives no path. The engine applied it to the creature on the plate; the DM judges who else is in the path and has them save.' },
        ],
      },
      { on: 'leave', from: ['pressed'], to: 'found', calm: true },
    ],
    text: 'Darts fly from holes in the walls when a plate is stepped on for the first time on a turn. DC 13 Dexterity save or 1d3 darts of 1d6 Poison each (each creature struck rolls its own number of darts, after its save, and each dart is its own 1d6). It resets at the start of the next turn if it has gone off fewer than three times; the engine counts. The plate is found by a Search (DC 15 Perception). A second Search of the walls (DC 15 Perception) finds the dart holes once the plate is found, and plugging them all disarms it: the engine asks for nothing to plug them with and counts no holes, so one action plugs them all and the DM may refuse it if the creature has nothing for it. A plate that goes off and comes back is found again but its holes are not. Wedging an Iron Spike under the plate prevents it, and the engine takes the spike from the user\'s gear; wedging something else is the DM\'s. Deadly at levels 1-4.',
  },
  {
    id: 'poisoned-needle', name: 'Poisoned Needle', kind: 'thing', source: 'SRD 5.2.1', tier: 'auto', checked: true,
    states: {
      hidden: { name: 'unnoticed', blocks: [], hidden: true },
      found: { name: 'spotted', blocks: [] },
      sprung: { name: 'sprung', blocks: [] },
      safe: { name: 'disarmed', blocks: [] },
    },
    initial: 'hidden', dc: { find: 15, save: 11 },
    // The SRD's first trigger, "opens the lock with any object other than the proper key", is a link of the lock (#1585): the map gives the lock a link to this needle that fires and names the use that sets it off (`uses: ['pick']`,
    // docs/specs/maps-and-objects.md, "Build notes: a lock that sets a needle off"). `open-lock` is the use a link fires (it asks nothing of the creature: no check, key or cost), and the one a player or the DM works by hand on a needle no lock is linked to.
    find: { to: 'found', action: 'search', skill: 'perception', note: 'Needle found. The map links it to its lock: a pick that opens it sets it off, a key or Knock does not. With no link, a pick on the lock is the DM\'s: use Open the lock without the key.' },
    use: [
      // "A successful DC 15 Dexterity (Sleight of Hand) check" disarms it, and "on a failed check, the creature triggers the trap": `onFail` goes to `sprung` and runs the same save as opening the lock does (#1577).
      {
        id: 'disarm', name: 'Disarm', from: ['found'], to: 'safe', time: 'action', check: { ability: 'dex', skill: 'sleight-of-hand', dc: 15 },
        onFail: { to: 'sprung', effects: NEEDLE_STING },
      },
      // "On a failed save, the creature takes 5 (1d10) Poison damage and has the Poisoned condition for 1 hour. On a successful save, the creature takes half as much damage only." The hour is the engine's (`ends.after` on a trap's step).
      // The same steps run when a lock's link fires the needle (#1585: a use with no check, key or cost), for the creature that opened the lock.
      { id: 'open-lock', name: 'Open the lock without the key', from: ['hidden', 'found'], to: 'sprung', time: 'action', effects: NEEDLE_STING },
    ],
    text: 'A needle in a lock. When a creature opens the lock with anything but its key (a pick: Thieves\' Tools), the needle stabs it: DC 11 Constitution save or 1d10 Poison and Poisoned for 1 hour (half damage on a save, and none of the condition); the engine keeps the hour. The map links the needle to its lock to say which lock it is in; a key and a Knock (no object is used) do not set it off, and neither does forcing the lock, which opens nothing with an object. A creature that picks the lock and fails the check has not opened it, so the needle does not spring. A failed attempt to disarm it (a DC 15 Dexterity (Sleight of Hand) check, once the needle is found) sets it off as well. A needle placed with no lock linked still works by its "Open the lock without the key" use, which the DM or a player who found it takes. A Nuisance at levels 1-4.',
  },
  {
    id: 'rolling-stone', name: 'Rolling Stone', kind: 'thing', source: 'SRD 5.2.1', tier: 'manual', checked: true,
    states: {
      hidden: { name: 'unnoticed', blocks: [], hidden: true },
      found: { name: 'spotted', blocks: [] },
      rolling: { name: 'rolling', blocks: [] },
      safe: { name: 'wedged', blocks: [] },
    },
    initial: 'hidden', find: { to: 'found', action: 'study', skill: 'investigation', feet: 5 }, dc: { find: 15, save: 15 },
    use: [{ id: 'wedge', name: 'Wedge an Iron Spike under the plate', from: ['found'], to: 'safe', time: 'action', cost: { item: 'Iron Spike', bundle: 10 } }],
    triggers: [{
      on: 'enter', from: ['hidden', 'found'], to: 'rolling',
      effects: [{ manual: 'A stone with a 5-foot radius rolls. It and nearby creatures roll Initiative; the stone has +8. On its turn it moves 60 feet in a line. A creature it enters the space of, or that enters its space, makes a DC 15 Dexterity save or takes 10d10 Bludgeoning and is Prone. The stone moves through other creatures\' spaces and they through its space, counting it as Difficult Terrain; it stops at a wall. It is a Large object, AC 17, 100 HP, Damage Threshold 10, Immune to Poison and Psychic. An action and a DC 20 Strength (Athletics) check slows it by 15 feet.' }],
    }],
    text: 'A hidden plate sets a great stone rolling down the corridor. The engine cannot run it, so the DM does; the rules are in the step. The plate is found by a Study action (an Intelligence (Investigation) check, DC 15, from within 5 feet). Wedging an Iron Spike under the plate prevents it, and the engine takes the spike from the user\'s gear. Deadly at levels 11-16, or a Nuisance at levels 17-20.',
  },

  // ---- Hextable's own furniture ----
  {
    id: 'door-iron', name: 'Iron door', kind: 'door', source: 'Hextable', tier: 'auto', checked: false,
    states: {
      closed: { name: 'closed', blocks: ['move', 'sight'] },
      open: { name: 'open', blocks: [] },
      locked: { name: 'locked', blocks: ['move', 'sight'] },
      broken: { name: 'broken open', blocks: [] },
    },
    initial: 'closed',
    use: [
      { id: 'open', name: 'Open', from: ['closed'], to: 'open', time: 'free' },
      { id: 'close', name: 'Close', from: ['open'], to: 'closed', time: 'free' },
      { id: 'lock', name: 'Lock', from: ['closed'], to: 'locked', time: 'action', key: true },
      { id: 'unlock', name: 'Unlock', from: ['locked'], to: 'closed', time: 'action', key: true },
      { id: 'pick', name: 'Pick the lock', from: ['locked'], to: 'closed', time: 'action', check: { ability: 'dex', skill: 'sleight-of-hand', tool: 'thieves-tools', dc: 20 } },
      { id: 'force', name: 'Force open', from: ['locked'], to: 'broken', time: 'action', check: { ability: 'str', skill: 'athletics', dc: 25 } },
    ],
    text: 'A heavy iron door. Closed or locked it blocks movement and sight. Harder to pick or force than a wooden one.',
  },
  {
    id: 'trapdoor', name: 'Trapdoor', kind: 'thing', source: 'Hextable', tier: 'auto', checked: false,
    states: { closed: { name: 'closed', blocks: [] }, open: { name: 'open', blocks: [] } },
    initial: 'closed',
    use: [
      { id: 'open', name: 'Open', from: ['closed'], to: 'open', time: 'action' },
      { id: 'close', name: 'Close', from: ['open'], to: 'closed', time: 'action' },
    ],
    text: 'A hatch in the floor. What lies below is set by the map.',
  },
  {
    id: 'chest', name: 'Chest', kind: 'thing', source: 'Hextable', tier: 'auto', checked: false,
    // SRD 5.2.1, Object Hit Points: a Small object (chest), Resilient, 10 (3d6). Broken, it is the state it was forced into.
    hp: 10, size: 'small', breaks: 'broken', loose: true,
    states: {
      closed: { name: 'closed', blocks: ['move'] },
      open: { name: 'open', blocks: ['move'] },
      locked: { name: 'locked', blocks: ['move'] },
      broken: { name: 'broken open', blocks: ['move'] },
    },
    initial: 'closed',
    use: [
      { id: 'open', name: 'Open', from: ['closed'], to: 'open', time: 'action' },
      { id: 'close', name: 'Close', from: ['open'], to: 'closed', time: 'action' },
      { id: 'lock', name: 'Lock', from: ['closed'], to: 'locked', time: 'action', key: true },
      { id: 'unlock', name: 'Unlock', from: ['locked'], to: 'closed', time: 'action', key: true },
      { id: 'pick', name: 'Pick the lock', from: ['locked'], to: 'closed', time: 'action', check: { ability: 'dex', skill: 'sleight-of-hand', tool: 'thieves-tools', dc: 15 } },
      { id: 'force', name: 'Force open', from: ['locked'], to: 'broken', time: 'action', check: { ability: 'str', skill: 'athletics', dc: 15 } },
    ],
    text: 'A chest. Locked, it opens with its key, a pick or force. What is inside is for the DM to hand out.',
  },
  {
    id: 'statue', name: 'Statue', kind: 'thing', source: 'Hextable', tier: 'auto', checked: false,
    states: { standing: { name: 'standing', blocks: ['move'] } },
    initial: 'standing', use: [],
    text: 'A statue. It fills its hex and blocks movement.',
  },
  {
    id: 'crate', name: 'Barrel or crate', kind: 'thing', source: 'Hextable', tier: 'auto', checked: false,
    // SRD 5.2.1, Object Hit Points: a Medium object (barrel), Resilient, 18 (4d8).
    hp: 18, size: 'medium', breaks: 'broken', loose: true,
    states: { standing: { name: 'standing', blocks: ['move'] }, broken: { name: 'smashed', blocks: [] } },
    initial: 'standing', use: [],
    text: 'A barrel or crate. It fills its hex and blocks movement.',
  },
  {
    id: 'campfire', name: 'Campfire', kind: 'thing', source: 'Hextable', tier: 'auto', checked: false, loose: true,
    states: { lit: { name: 'burning', blocks: [], light: { bright: 20, dim: 20 } }, out: { name: 'out', blocks: [] } },
    initial: 'lit',
    use: [
      { id: 'douse', name: 'Put out', from: ['lit'], to: 'out', time: 'action' },
      { id: 'light', name: 'Light', from: ['out'], to: 'lit', time: 'action' },
    ],
    text: 'A campfire. It lights the camp as a torch does (Bright Light for 20 feet, Dim Light for 20 more) and warms it. The DM rules on standing in the flames.',
  },
  {
    id: 'brazier', name: 'Brazier', kind: 'thing', source: 'Hextable', tier: 'auto', checked: false, loose: true,
    states: { lit: { name: 'burning', blocks: [], light: { bright: 20, dim: 20 } }, out: { name: 'out', blocks: [] } },
    initial: 'lit',
    use: [
      { id: 'douse', name: 'Put out', from: ['lit'], to: 'out', time: 'action' },
      { id: 'light', name: 'Light', from: ['out'], to: 'lit', time: 'action' },
    ],
    text: 'A bowl of coals on a stand. Burning, it sheds light as a torch does: Bright Light for 20 feet and Dim Light for 20 more. The DM rules on touching the flames.',
  },
  {
    id: 'winch', name: 'Winch', kind: 'thing', source: 'Hextable', tier: 'auto', checked: false,
    states: { slack: { name: 'slack', blocks: [] }, wound: { name: 'wound', blocks: [] } },
    initial: 'slack',
    use: [
      { id: 'wind', name: 'Wind', from: ['slack'], to: 'wound', time: 'action' },
      { id: 'release', name: 'Release', from: ['wound'], to: 'slack', time: 'free' },
    ],
    text: 'A crank and drum. What it works is set where it is placed on the map.',
  },
  {
    // What creatures drop (the `drop` action) or the DM lays down: the items are the placed object's `contents`
    // (docs/specs/maps-and-objects.md, E17). Taken with `pickUp`; it goes from the map when it is empty.
    id: 'pile', name: 'Items on the ground', kind: 'pile', source: 'Hextable', tier: 'auto', checked: false, loose: true,
    states: { lying: { name: 'lying here', blocks: [] } },
    initial: 'lying', use: [],
    text: 'Things lying on the ground. Anyone beside them can pick them up; in a fight that is an object interaction.',
  },
  {
    // A glyph a spell inscribed (Glyph of Warding; docs/specs/rules-expansion.md, "Build notes: manual spells C3"). One definition for every glyph: what it does, its DC, how near it goes off and for whom are the
    // instance's (`glyph`, `dc`), set by the cast, and the effect is held by the lasting effect the instance names (`glyph.fx`). The triggers below are only for the path-finding that reads them (`trip` runs the
    // spell's own effect instead of these steps); `near` here stands for the nearest a glyph can be set to.
    id: 'glyph', name: 'Glyph', kind: 'thing', source: 'Hextable', tier: 'assist', checked: false,
    states: {
      hidden: { name: 'unseen', blocks: [], hidden: true },
      found: { name: 'spotted', blocks: [] },
      spent: { name: 'spent', blocks: [] },
    },
    initial: 'hidden', find: { to: 'found' }, dc: { find: 15, save: 15 }, magic: true,
    use: [],
    triggers: [
      { on: 'enter', from: ['hidden', 'found'], to: 'spent', effects: [{ manual: 'The glyph goes off: what it does is the spell that inscribed it.' }] },
      { on: 'near', feet: 5, from: ['hidden', 'found'], to: 'spent', effects: [{ manual: 'The glyph goes off: what it does is the spell that inscribed it.' }] },
    ],
    text: 'A glyph inscribed by a spell on the ground or inside a closable container. It waits, nearly imperceptible, until something sets it off; what it does is held by the spell that made it.',
  },
  {
    // The mouth of a Teleportation Circle (docs/specs/rules-expansion.md, C4). A generic Hextable definition, not SRD text: the spell lays
    // these, one object to a cell, all naming one lasting effect. It is a gate out: nothing comes back through it. The step is a
    // placeholder so that path-finding treats the cell as a known place of danger; the engine takes whoever steps in to the circle
    // the sigil names (Engine 2), and until that is built the DM sends them with `place`.
    id: 'portal', name: 'Portal', kind: 'thing', source: 'Hextable', tier: 'assist', checked: false,
    states: { hidden: { name: 'unseen', blocks: [], hidden: true }, open: { name: 'open', blocks: [] }, closed: { name: 'closed', blocks: [] } },
    initial: 'open', find: { to: 'open' }, dc: { find: 15 }, magic: true,
    use: [],
    triggers: [{ on: 'enter', from: ['open', 'hidden'], effects: [{ manual: 'A creature that steps into the portal is taken to the circle its sigil names and set down within 5 feet of it, or in the nearest unoccupied space.' }] }],
    text: 'A shimmering disc that stands where a Teleportation Circle was cast. A creature that steps into it appears at the circle on the far side. It opens only one way.',
  },
  {
    // A permanent circle (docs/specs/rules-expansion.md, C4): the object a `circle` entry of a map names, whose sigil the DM writes on the entry.
    id: 'teleportation-circle', name: 'Teleportation circle', kind: 'thing', source: 'Hextable', tier: 'auto', checked: false,
    states: { inscribed: { name: 'inscribed', blocks: [] } },
    initial: 'inscribed', magic: true,
    use: [],
    text: 'A permanent circle of inscribed sigils, 5 feet in radius, that a Teleportation Circle spell can open a portal to. Its sigils are written on the map entry that names it.',
  },
  // Vehicles (travel.md, Decision 8, stage W11): the DM moves them, and whoever stands on the deck goes along.
  {
    id: 'cart', name: 'Cart', kind: 'thing', carries: true, deck: 'large', source: 'Hextable', tier: 'auto', checked: false,
    states: { standing: { name: 'standing', blocks: [] } }, initial: 'standing', use: [],
    text: 'A cart. Creatures on its bed go where it goes when the DM moves it.',
  },
  {
    id: 'rowboat', name: 'Rowboat', kind: 'thing', carries: true, deck: 'large', floats: true, source: 'Hextable', tier: 'auto', checked: false,
    states: { afloat: { name: 'afloat', blocks: [] } }, initial: 'afloat', use: [],
    text: 'A rowboat on water. Creatures in it go where it goes when the DM moves it.',
  },
];
