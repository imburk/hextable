// Which shape a creature stands as when it has no model file (#2111): one table from monster to body plan. Pure data and lookups, no drawing: figures.js builds
// the shapes, render-three.js asks here for each creature.
//
// Only what the viewer was sent of the creature is read: `tpl` (or the form it has taken, `form.block`), `name`, and nothing else; the stat block's type, speeds and
// immunities come from the SRD pack every page has. view-seen.js sends `tpl` for every creature a player sees (the shape taken, for one in a form), so the shape says
// no more than the record does. It is held back all the same where a player reads another name: a creature that is not the party's has a shape on a player's screen only when
// the name he is sent says what it is (figureOf); else it is the plain pawn. The DM's own screen shows every shape.
//
// A spec is { plan, kind, c, c2, ... }: the plan (PLANS), its variant, the main colour and the second, both names of COLOURS, and the options the plan reads.

export const PLANS = ['dragon', 'winged', 'beast', 'biped', 'serpent', 'crawler', 'fish', 'swarm', 'ooze', 'undead', 'spirit', 'humanoid', 'giant', 'fiend', 'elemental', 'construct', 'plant', 'aberration', 'celestial', 'fey'];

export const COLOURS = {
  red: '#c23a2c', crimson: '#8e2430', orange: '#e0762b', gold: '#d9a62e', yellow: '#e2c33f', brass: '#c08a45', bronze: '#97703c', copper: '#b9643c', green: '#4d8f42', moss: '#5d7440', teal: '#3b8f8a', blue: '#3768b8', sky: '#7fb6dc',
  violet: '#7a4fa0', pink: '#d08a96', white: '#e9ecec', silver: '#b7c2cd', bone: '#dcd3b8', cream: '#e3cfa4', sand: '#c9a56c', tan: '#ad8350', brown: '#80552f', umber: '#5a3d28', russet: '#a4532a', grey: '#8b8d90', slate: '#5f6b78', coal: '#3b3d44',
  black: '#2b2a33', ash: '#a9a89f', stone: '#95908a', iron: '#8a949f', pale: '#a9b894', skin: '#cf9f7a', lava: '#ff7a1c', ice: '#a8daee', water: '#4596c8', air: '#cfdfe8', leaf: '#6fa03c', bark: '#6b4c30', blood: '#7c1f26', cloth: '#7c6a55', navy: '#364a78', plum: '#6a3d63',
};

// Set by hand: [kind, colour, second colour, options]. Everything else is worked out from its type (`fallback`).
const HAND = {
  dragon: {
    pseudodragon: ['drake', 'russet', 'cream'], wyvern: ['wyvern', 'umber', 'sand'], 'draconic-spirit': ['drake', 'gold', 'cream'],
  },
  // Feathered or leathery things whose wings are the first thing seen.
  winged: {
    'blood-hawk': ['bird', 'russet', 'cream'], eagle: ['bird', 'umber', 'white'], hawk: ['bird', 'brown', 'cream'], owl: ['owl', 'tan', 'cream'], raven: ['bird', 'black', 'slate'], vulture: ['bird', 'umber', 'pink'], 'giant-vulture': ['bird', 'umber', 'pink'],
    'giant-eagle': ['bird', 'brown', 'white'], 'giant-owl': ['owl', 'ash', 'white'], roc: ['bird', 'sand', 'umber'], bat: ['bat', 'umber', 'coal'], 'giant-bat': ['bat', 'umber', 'coal'], pteranodon: ['ptero', 'tan', 'russet'],
    griffon: ['griffon', 'tan', 'white'], hippogriff: ['griffon', 'sand', 'umber', { hoof: 1 }], pegasus: ['steed', 'white', 'silver'], chimera: ['chimera', 'tan', 'crimson'], manticore: ['manticore', 'russet', 'umber'], 'giant-wasp': ['wasp', 'yellow', 'black'],
    stirge: ['wasp', 'russet', 'pink'], cockatrice: ['bird', 'moss', 'russet'], cloaker: ['ray', 'coal', 'ash'], darkmantle: ['ray', 'slate', 'violet'], 'axe-beak': ['strider', 'slate', 'orange'],
    'sphinx-of-wonder': ['griffon', 'cream', 'gold', { face: 'cat' }], 'sphinx-of-lore': ['griffon', 'sand', 'blue', { face: 'cat' }], 'sphinx-of-valor': ['griffon', 'gold', 'white', { face: 'lion' }],
  },
  beast: {
    wolf: ['wolf', 'grey', 'white'], 'dire-wolf': ['wolf', 'coal', 'grey'], worg: ['wolf', 'umber', 'tan'], 'winter-wolf': ['wolf', 'white', 'ice'], jackal: ['wolf', 'sand', 'cream'], mastiff: ['wolf', 'brown', 'tan', { ear: 'flop' }], hyena: ['wolf', 'sand', 'umber', { hump: 1 }],
    'giant-hyena': ['wolf', 'sand', 'umber', { hump: 1 }], 'blink-dog': ['wolf', 'gold', 'cream'], 'death-dog': ['wolf', 'black', 'blood', { heads: 2 }], 'hell-hound': ['wolf', 'coal', 'lava', { glow: 'lava' }],
    cat: ['cat', 'orange', 'cream'], panther: ['cat', 'black', 'slate'], lion: ['cat', 'sand', 'russet', { mane: 1 }], tiger: ['cat', 'orange', 'black', { stripes: 1 }], 'saber-toothed-tiger': ['cat', 'tan', 'cream', { tusks: 1 }],
    'black-bear': ['bear', 'black', 'tan'], 'brown-bear': ['bear', 'brown', 'tan'], 'polar-bear': ['bear', 'white', 'cream'], badger: ['bear', 'coal', 'white', { stripes: 1 }], 'giant-badger': ['bear', 'coal', 'white', { stripes: 1 }],
    boar: ['boar', 'umber', 'sand'], 'giant-boar': ['boar', 'coal', 'russet'], rhinoceros: ['rhino', 'stone', 'cream'], hippopotamus: ['hippo', 'slate', 'pink'], elephant: ['elephant', 'grey', 'cream'], mammoth: ['elephant', 'russet', 'cream', { shag: 1 }],
    'riding-horse': ['horse', 'russet', 'umber'], pony: ['horse', 'tan', 'cream'], warhorse: ['horse', 'coal', 'crimson', { barding: 1 }], 'draft-horse': ['horse', 'umber', 'cream'], mule: ['horse', 'cloth', 'umber', { ear: 'long' }], camel: ['camel', 'sand', 'brown'],
    'warhorse-skeleton': ['horse', 'bone', 'coal', { bones: 1 }], nightmare: ['horse', 'black', 'lava', { flame: 1, glow: 'lava' }], unicorn: ['horse', 'white', 'gold', { horn: 1 }], 'otherworldly-steed': ['horse', 'silver', 'sky'],
    deer: ['deer', 'tan', 'cream'], elk: ['deer', 'brown', 'cream'], 'giant-elk': ['deer', 'russet', 'cream'], goat: ['goat', 'ash', 'umber'], 'giant-goat': ['goat', 'white', 'umber'],
    rat: ['rat', 'brown', 'pink'], 'giant-rat': ['rat', 'umber', 'pink'], weasel: ['weasel', 'russet', 'cream'], 'giant-weasel': ['weasel', 'russet', 'cream'],
    crocodile: ['croc', 'moss', 'sand'], 'giant-crocodile': ['croc', 'moss', 'sand'], lizard: ['croc', 'green', 'yellow', { slim: 1 }], 'giant-lizard': ['croc', 'teal', 'yellow', { slim: 1 }], basilisk: ['croc', 'slate', 'leaf', { spines: 1, glow: 'leaf' }],
    frog: ['frog', 'leaf', 'yellow'], 'giant-frog': ['frog', 'leaf', 'yellow'], 'giant-toad': ['frog', 'umber', 'sand'], hezrou: ['frog', 'moss', 'pale', { spines: 1, glow: 'yellow' }],
    ankylosaurus: ['ankylo', 'tan', 'umber'], triceratops: ['tricera', 'moss', 'cream'], archelon: ['turtle', 'teal', 'umber'], 'dragon-turtle': ['turtle', 'green', 'bronze', { spines: 1, glow: 'yellow' }],
    bulette: ['ankylo', 'slate', 'iron'], lamia: ['lamia', 'sand', 'russet', { glow: 'yellow' }], gorgon: ['bull', 'iron', 'gold', { glow: 'leaf' }],
  },
  // Beasts and monsters that stand on two legs with no gear.
  biped: {
    ape: ['ape', 'coal', 'grey'], 'giant-ape': ['ape', 'umber', 'tan'], baboon: ['ape', 'cloth', 'pink'], allosaurus: ['rex', 'sand', 'russet', { arms: 1, crest: 1, stripes: 1 }], 'tyrannosaurus-rex': ['rex', 'brown', 'cream'], tarrasque: ['rex', 'umber', 'bone', { spines: 1, horns: 1, arms: 1, glow: 'orange' }],
    owlbear: ['owlbear', 'brown', 'cream'], werebear: ['were', 'brown', 'tan', { snout: 'bear' }], wereboar: ['were', 'umber', 'sand', { snout: 'boar' }], wererat: ['were', 'cloth', 'pink', { snout: 'rat' }], weretiger: ['were', 'orange', 'black', { snout: 'cat' }], werewolf: ['were', 'slate', 'ash', { snout: 'wolf' }],
    'gnoll-warrior': ['were', 'sand', 'umber', { snout: 'wolf', weapon: 'spear' }], 'minotaur-of-baphomet': ['were', 'umber', 'tan', { snout: 'bull', weapon: 'axe' }], 'minotaur-skeleton': ['were', 'bone', 'coal', { snout: 'bull', weapon: 'axe', glow: 'orange' }],
    rakshasa: ['were', 'orange', 'plum', { snout: 'cat', robe: 1 }], troll: ['troll', 'moss', 'umber'], 'troll-limb': ['limb', 'moss', 'umber'],
  },
  serpent: {
    'constrictor-snake': ['snake', 'tan', 'umber'], 'giant-constrictor-snake': ['snake', 'tan', 'umber'], 'venomous-snake': ['snake', 'leaf', 'yellow'], 'giant-venomous-snake': ['snake', 'leaf', 'yellow'], 'flying-snake': ['snake', 'teal', 'yellow', { wings: 'bat' }], couatl: ['snake', 'teal', 'gold', { wings: 'feather' }],
    'spirit-naga': ['naga', 'slate', 'crimson', { glow: 'red', mane: 1 }], 'guardian-naga': ['naga', 'green', 'gold'], 'purple-worm': ['worm', 'violet', 'pink'], grick: ['worm', 'slate', 'sand'], remorhaz: ['worm', 'sky', 'lava', { legs: 1, glow: 'lava' }], behir: ['worm', 'blue', 'sky', { legs: 1, face: 'drake' }],
    hydra: ['hydra', 'teal', 'sand'], marilith: ['torso', 'plum', 'skin', { arms: 6, glow: 'yellow' }], salamander: ['torso', 'red', 'lava', { arms: 2, weapon: 'spear', glow: 'lava' }],
    medusa: ['torso', 'leaf', 'pale', { arms: 2, hair: 'snakes', glow: 'yellow' }],
  },
  crawler: {
    spider: ['spider', 'coal', 'grey'], 'giant-spider': ['spider', 'coal', 'crimson'], 'giant-wolf-spider': ['spider', 'cloth', 'sand'], 'phase-spider': ['spider', 'violet', 'sky', { glow: 'sky' }], drider: ['spider', 'black', 'plum', { rider: 1 }], ettercap: ['spider', 'plum', 'pale'],
    scorpion: ['scorpion', 'sand', 'umber'], 'giant-scorpion': ['scorpion', 'umber', 'russet'], crab: ['crab', 'red', 'cream'], 'giant-crab': ['crab', 'orange', 'cream'], chuul: ['crab', 'teal', 'plum'], 'giant-centipede': ['centipede', 'russet', 'yellow'],
    'giant-fire-beetle': ['beetle', 'coal', 'lava', { glow: 'lava' }], ankheg: ['beetle', 'bronze', 'leaf'], 'rust-monster': ['beetle', 'russet', 'tan'], 'giant-insect': ['beetle', 'moss', 'yellow'],
  },
  fish: {
    'reef-shark': ['shark', 'grey', 'white'], 'hunter-shark': ['shark', 'slate', 'white'], 'giant-shark': ['shark', 'slate', 'white'], 'killer-whale': ['shark', 'black', 'white'], piranha: ['shark', 'silver', 'red'], plesiosaurus: ['plesio', 'teal', 'cream'],
    seahorse: ['seahorse', 'gold', 'orange'], 'giant-seahorse': ['seahorse', 'teal', 'yellow'], 'giant-octopus': ['octopus', 'russet', 'pink'], kraken: ['octopus', 'plum', 'pink', { glow: 'yellow' }], aboleth: ['aboleth', 'teal', 'pink', { glow: 'red' }],
    'merfolk-skirmisher': ['mer', 'teal', 'skin', { weapon: 'spear' }], merrow: ['mer', 'moss', 'pale', { weapon: 'spear', glow: 'yellow' }],
  },
  swarm: {
    'swarm-of-bats': ['fly', 'umber', 'coal'], 'swarm-of-ravens': ['fly', 'black', 'slate'], 'swarm-of-insects': ['bug', 'coal', 'russet'], 'swarm-of-piranhas': ['fin', 'silver', 'red'], 'swarm-of-rats': ['rat', 'umber', 'pink'], 'swarm-of-venomous-snakes': ['wriggle', 'leaf', 'yellow'], 'swarm-of-crawling-claws': ['claw', 'pale', 'bone'],
  },
  ooze: { 'black-pudding': ['mound', 'black', 'slate'], 'gelatinous-cube': ['cube', 'ice', 'teal'], 'gray-ooze': ['mound', 'grey', 'ash'], 'ochre-jelly': ['mound', 'gold', 'yellow'], lemure: ['mound', 'pink', 'blood', { face: 1 }], 'gibbering-mouther': ['mound', 'skin', 'blood', { mouths: 1 }] },
  undead: {
    zombie: ['shambler', 'pale', 'cloth'], 'ogre-zombie': ['shambler', 'pale', 'umber', { big: 1 }], ghoul: ['ghoul', 'ash', 'umber'], ghast: ['ghoul', 'pale', 'coal'], skeleton: ['bones', 'bone', 'umber', { weapon: 'sword', shield: 1 }], wight: ['bones', 'ash', 'coal', { weapon: 'sword', armour: 1, glow: 'sky' }],
    mummy: ['wrapped', 'cream', 'tan'], 'mummy-lord': ['wrapped', 'cream', 'gold', { crown: 1 }], lich: ['robed', 'plum', 'bone', { crown: 1, weapon: 'staff', glow: 'leaf' }], vampire: ['robed', 'black', 'crimson', { cape: 1, face: 'pale' }], 'vampire-spawn': ['ghoul', 'silver', 'crimson'],
  },
  spirit: { ghost: ['ghost', 'ice', 'white'], specter: ['ghost', 'slate', 'ice'], shadow: ['ghost', 'black', 'violet'], wraith: ['ghost', 'coal', 'red', { hood: 1 }], 'will-o-wisp': ['wisp', 'ice', 'yellow'], 'invisible-stalker': ['ghost', 'air', 'white'], 'unseen-servant': ['ghost', 'air', 'white'] },
  humanoid: {
    commoner: ['folk', 'cloth', 'tan', { weapon: 'none' }], bandit: ['folk', 'brown', 'russet', { hood: 1, weapon: 'sword' }], 'bandit-captain': ['folk', 'crimson', 'umber', { hat: 'brim', weapon: 'sword', cape: 1 }], assassin: ['folk', 'black', 'plum', { hood: 1, cape: 1, weapon: 'daggers' }], spy: ['folk', 'slate', 'coal', { hood: 1, weapon: 'daggers' }],
    berserker: ['folk', 'skin', 'umber', { bare: 1, hair: 'russet', weapon: 'axe' }], cultist: ['robed', 'crimson', 'coal', { hood: 1, weapon: 'daggers' }], 'cultist-fanatic': ['robed', 'blood', 'gold', { hood: 1, weapon: 'staff' }], archmage: ['robed', 'violet', 'gold', { hat: 'point', weapon: 'staff', beard: 1 }], mage: ['robed', 'navy', 'sky', { hat: 'point', weapon: 'staff' }],
    druid: ['robed', 'moss', 'umber', { hood: 1, weapon: 'staff' }], priest: ['robed', 'white', 'gold', { weapon: 'mace' }], 'priest-acolyte': ['robed', 'cream', 'blue', { weapon: 'mace' }], pirate: ['folk', 'navy', 'red', { hat: 'scarf', weapon: 'sword' }], 'pirate-captain': ['folk', 'crimson', 'gold', { hat: 'brim', weapon: 'sword', cape: 1 }],
    scout: ['folk', 'moss', 'umber', { hood: 1, weapon: 'bow' }], tough: ['folk', 'umber', 'cloth', { weapon: 'mace', wide: 1 }], 'tough-boss': ['folk', 'coal', 'crimson', { weapon: 'mace', wide: 1, hat: 'brim' }], 'vampire-familiar': ['folk', 'black', 'crimson', { weapon: 'daggers' }], noble: ['folk', 'plum', 'gold', { hat: 'crown', cape: 1, weapon: 'sword' }],
    guard: ['armed', 'navy', 'iron', { weapon: 'spear', shield: 1 }], 'guard-captain': ['armed', 'crimson', 'silver', { weapon: 'sword', shield: 1, plume: 1 }], 'warrior-infantry': ['armed', 'tan', 'iron', { weapon: 'spear', shield: 1 }], 'warrior-veteran': ['armed', 'slate', 'iron', { weapon: 'greatsword' }], knight: ['armed', 'blue', 'silver', { weapon: 'greatsword', plume: 1, cape: 1 }], gladiator: ['armed', 'russet', 'gold', { weapon: 'spear', shield: 1, plume: 1 }],
    // The goblin kind are Fey in SRD 5.2.1 and stand as armed folk; so do a few monsters that carry a weapon like one.
    'goblin-warrior': ['folk', 'umber', 'leaf', { ears: 1, face: 'leaf', weapon: 'sword', shield: 1, low: 1 }], 'goblin-minion': ['folk', 'cloth', 'leaf', { ears: 1, face: 'leaf', weapon: 'daggers', low: 1 }], 'goblin-boss': ['folk', 'crimson', 'leaf', { ears: 1, face: 'leaf', weapon: 'sword', shield: 1, low: 1, hat: 'crown' }],
    'hobgoblin-warrior': ['armed', 'crimson', 'iron', { ears: 1, face: 'orange', weapon: 'sword', shield: 1 }], 'hobgoblin-captain': ['armed', 'coal', 'gold', { ears: 1, face: 'orange', weapon: 'greatsword', plume: 1, cape: 1 }], 'bugbear-warrior': ['folk', 'brown', 'umber', { ears: 1, face: 'tan', weapon: 'mace', wide: 1 }], 'bugbear-stalker': ['folk', 'umber', 'coal', { ears: 1, face: 'tan', weapon: 'mace', wide: 1, hood: 1 }],
    'kobold-warrior': ['folk', 'russet', 'cloth', { snout: 1, face: 'russet', tail: 1, weapon: 'daggers', low: 1 }], 'half-dragon': ['armed', 'red', 'iron', { snout: 1, face: 'red', tail: 1, weapon: 'greatsword' }], 'sahuagin-warrior': ['folk', 'teal', 'moss', { snout: 1, face: 'teal', tail: 1, fin: 1, weapon: 'spear', glow: 'yellow' }],
    grimlock: ['folk', 'ash', 'umber', { face: 'ash', bare: 1, weapon: 'mace', blind: 1 }], doppelganger: ['folk', 'ash', 'silver', { face: 'silver', weapon: 'none', glow: 'yellow' }], 'azer-sentinel': ['armed', 'bronze', 'brass', { face: 'bronze', beard: 'lava', hair: 'lava', weapon: 'mace', shield: 1, low: 1, wide: 1, glow: 'lava' }],
  },
  giant: {
    'hill-giant': ['giant', 'skin', 'brown', { weapon: 'club', belly: 1 }], 'stone-giant': ['giant', 'stone', 'slate', { weapon: 'rock' }], 'frost-giant': ['giant', 'sky', 'silver', { weapon: 'axe', beard: 'white', helm: 1 }], 'fire-giant': ['giant', 'umber', 'iron', { weapon: 'greatsword', beard: 'lava', armour: 1 }],
    'cloud-giant': ['giant', 'silver', 'sky', { weapon: 'mace', beard: 'white', robe: 1 }], 'storm-giant': ['giant', 'violet', 'gold', { weapon: 'greatsword', beard: 'white', robe: 1 }], ogre: ['giant', 'pale', 'umber', { weapon: 'club', belly: 1 }], ettin: ['giant', 'tan', 'umber', { weapon: 'club', heads: 2 }], oni: ['giant', 'blue', 'crimson', { weapon: 'greatsword', horns: 1, glow: 'yellow' }],
  },
  fiend: {
    balor: ['fiend', 'crimson', 'lava', { wings: 1, flame: 1, weapon: 'sword', big: 1 }], 'pit-fiend': ['fiend', 'red', 'umber', { wings: 1, weapon: 'mace', big: 1 }], 'horned-devil': ['fiend', 'russet', 'coal', { wings: 1, weapon: 'spear', big: 1 }], 'bone-devil': ['fiend', 'bone', 'umber', { wings: 1, sting: 1, thin: 1 }], 'ice-devil': ['fiend', 'ice', 'sky', { weapon: 'spear', sting: 1, glow: 'white' }],
    'barbed-devil': ['fiend', 'moss', 'umber', { spikes: 1 }], 'bearded-devil': ['fiend', 'plum', 'coal', { weapon: 'spear', beard: 'coal' }], 'chain-devil': ['fiend', 'iron', 'coal', { chains: 1 }], erinyes: ['fiend', 'skin', 'crimson', { wings: 'feather', weapon: 'sword', armour: 1 }], imp: ['fiend', 'red', 'coal', { wings: 1, sting: 1, low: 1 }], quasit: ['fiend', 'moss', 'coal', { low: 1 }],
    dretch: ['fiend', 'pale', 'umber', { low: 1, wide: 1 }], glabrezu: ['fiend', 'crimson', 'black', { claws: 1, big: 1 }], nalfeshnee: ['fiend', 'pink', 'umber', { wings: 'feather', wide: 1, big: 1 }], vrock: ['fiend', 'slate', 'ash', { wings: 'feather', beak: 1 }], succubus: ['fiend', 'plum', 'skin', { wings: 1 }], incubus: ['fiend', 'navy', 'skin', { wings: 1 }],
  },
  elemental: {
    'air-elemental': ['air', 'air', 'sky'], 'earth-elemental': ['earth', 'bark', 'stone'], 'fire-elemental': ['fire', 'lava', 'yellow'], 'water-elemental': ['water', 'water', 'ice'], djinni: ['genie', 'sky', 'gold'], efreeti: ['genie', 'red', 'gold'], xorn: ['earth', 'stone', 'umber', { maw: 1 }], magmin: ['fire', 'coal', 'lava', { small: 1 }],
    'dust-mephit': ['mephit', 'sand', 'tan'], 'ice-mephit': ['mephit', 'ice', 'white'], 'magma-mephit': ['mephit', 'coal', 'lava', { glow: 'lava' }], 'steam-mephit': ['mephit', 'air', 'sky'],
  },
  construct: {
    'animated-armor': ['golem', 'silver', 'coal', { armour: 1, weapon: 'greatsword' }], 'animated-flying-sword': ['blade', 'silver', 'gold'], 'animated-rug-of-smothering': ['rug', 'crimson', 'gold'], 'clay-golem': ['golem', 'russet', 'umber', { glow: 'yellow' }], 'stone-golem': ['golem', 'stone', 'slate', { glow: 'sky' }], 'iron-golem': ['golem', 'iron', 'coal', { glow: 'lava', weapon: 'sword' }],
    'flesh-golem': ['golem', 'pale', 'umber', { stitched: 1, glow: 'yellow' }], 'shield-guardian': ['golem', 'bronze', 'iron', { glow: 'sky', shield: 1 }], homunculus: ['mephit', 'tan', 'umber'], gargoyle: ['mephit', 'slate', 'stone', { heavy: 1 }], mimic: ['chest', 'brown', 'gold'], 'spiritual-weapon': ['blade', 'sky', 'white'], 'mage-hand': ['hand', 'sky', 'white'],
  },
  plant: { 'awakened-shrub': ['shrub', 'leaf', 'bark'], 'awakened-tree': ['tree', 'green', 'bark'], treant: ['tree', 'moss', 'bark', { face: 1 }], 'shrieker-fungus': ['fungus', 'plum', 'cream'], 'violet-fungus': ['fungus', 'violet', 'pink', { arms: 1 }], 'shambling-mound': ['mound', 'moss', 'bark'] },
  aberration: { otyugh: ['maw', 'umber', 'pink'], roper: ['spire', 'stone', 'yellow'] },
  celestial: { deva: ['angel', 'cream', 'white', { weapon: 'mace' }], planetar: ['angel', 'teal', 'white', { weapon: 'greatsword' }], solar: ['angel', 'gold', 'white', { weapon: 'greatsword', four: 1 }] },
  fey: { dryad: ['wood', 'leaf', 'bark'], satyr: ['goat', 'tan', 'umber'], sprite: ['wing', 'leaf', 'sky'], 'fey-spirit': ['wing', 'violet', 'sky'], 'sea-hag': ['hag', 'teal', 'moss'], 'green-hag': ['hag', 'moss', 'umber'], 'night-hag': ['hag', 'violet', 'black'], 'centaur-trooper': ['centaur', 'brown', 'skin'], harpy: ['harpy', 'umber', 'skin'] },
};
const BY_ID = new Map();
for (const [plan, list] of Object.entries(HAND)) for (const [id, [kind, c, c2, more]] of Object.entries(list)) BY_ID.set(id, Object.freeze({ plan, kind, c, c2, ...more }));
// The ids set by hand, sorted (the test and the pull request list them).
export const HAND_SET = [...BY_ID.keys()].sort();

// A dragon's colour is a word of its name; its second colour is the wings' and the belly's.
const DRAGON = { black: ['black', 'violet'], blue: ['blue', 'sky'], brass: ['brass', 'cream'], bronze: ['bronze', 'leaf'], copper: ['copper', 'orange'], gold: ['gold', 'cream'], green: ['green', 'leaf'], red: ['red', 'orange'], silver: ['silver', 'white'], white: ['white', 'ice'] };
// What a damage immunity says of an elemental's stuff.
const STUFF = [['fire', ['fire', 'lava', 'yellow']], ['cold', ['water', 'ice', 'white']], ['acid', ['water', 'leaf', 'yellow']], ['lightning', ['air', 'sky', 'yellow']], ['thunder', ['air', 'air', 'sky']], ['poison', ['earth', 'bark', 'stone']]];
const BY_TYPE = {
  aberration: ['aberration', 'maw', 'plum', 'pink'], beast: ['beast', 'wolf', 'brown', 'tan'], celestial: ['celestial', 'angel', 'cream', 'white'], construct: ['construct', 'golem', 'iron', 'coal'], dragon: ['dragon', 'dragon', 'russet', 'sand'], elemental: ['elemental', 'earth', 'bark', 'stone'],
  fey: ['fey', 'wood', 'leaf', 'bark'], fiend: ['fiend', 'fiend', 'crimson', 'coal'], giant: ['giant', 'giant', 'skin', 'brown'], humanoid: ['humanoid', 'folk', 'cloth', 'brown'], monstrosity: ['beast', 'bear', 'umber', 'sand'], ooze: ['ooze', 'mound', 'leaf', 'yellow'], plant: ['plant', 'mound', 'moss', 'bark'], undead: ['undead', 'shambler', 'pale', 'cloth'],
};
const immune = (m, t) => (Array.isArray(m.immune) ? m.immune : []).includes(t);

// The shape of a stat block the table above does not name: by its type, then what its speeds and immunities say. null when it has no type this knows.
export function fallback(m) {
  const type = typeof m?.type === 'string' ? m.type : '';
  if (/^swarm/.test(type)) return { plan: 'swarm', kind: 'bug', c: 'coal', c2: 'russet' };
  const row = Object.hasOwn(BY_TYPE, type) ? BY_TYPE[type] : null;
  if (!row) return null;
  const [plan, kind, c, c2] = row, s = m.speed && typeof m.speed === 'object' ? m.speed : {}, fly = s.fly > 0, swim = s.swim > 0, walk = s.walk ?? 0;
  if (type === 'dragon') {
    const word = String(m.id ?? '').split('-').find((w) => Object.hasOwn(DRAGON, w)), [a, b] = word ? DRAGON[word] : [c, c2];
    const age = /wyrmling/.test(m.id) ? 'wyrmling' : /^ancient/.test(m.id) ? 'ancient' : /^adult/.test(m.id) ? 'adult' : 'young';
    return { plan, kind, c: a, c2: b, age };
  }
  if (type === 'elemental') { const f = STUFF.find(([t]) => immune(m, t)); if (f) return { plan, kind: f[1][0], c: f[1][1], c2: f[1][2] }; }
  if (type === 'beast' || type === 'monstrosity') {
    if (swim && walk <= 5) return { plan: 'fish', kind: 'shark', c: 'slate', c2: 'white' };
    if (fly) return { plan: 'winged', kind: type === 'beast' ? 'bird' : 'griffon', c: 'brown', c2: 'cream' };
  }
  if (type === 'fiend' && fly) return { plan, kind, c, c2, wings: 1 };
  return { plan, kind, c, c2 };
}

// The spec of a stat block: the table, then the fallback. `lookup(id)` gives the block ({ id, type, speed, immune, name }) or undefined.
export function planOf(id, lookup) {
  const own = BY_ID.get(id);
  if (own) return own;
  const m = lookup?.(id);
  return m ? fallback({ id, ...m }) : null;
}
// Does a name say what the creature is: the block's own name, or one that ends with it as whole words, with or without a number after it ("Goblin Warrior 2", "Captain Skeleton 1", "Ria's owl")?
// Not a part of a word ("Monica" is no oni), nor a name that only holds it ("Vampire hunter"). A summon block may have a name for each of its variants: any of them will do.
export function saysWhat(name, own) {
  const names = typeof own === 'string' ? [own] : own && typeof own === 'object' ? Object.entries(own).filter(([k, v]) => k !== 'by' && typeof v === 'string').map(([, v]) => v) : [];
  const said = String(name ?? '').trim().replace(/\s+\d+$/, '').replace(/\s+/g, ' ').toLowerCase();
  return names.some((n) => said === n.toLowerCase() || said.endsWith(` ${n.toLowerCase()}`));
}
// The stat block a name says, by its last words, the longest that is one ("Old Minotaur Skeleton 2" is minotaur-skeleton, not skeleton); null when it says none.
export function namedBlock(name, lookup) {
  const words = String(name ?? '').trim().replace(/\s+\d+$/, '').toLowerCase().split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const id = words.slice(i).join('-').replace(/[^a-z0-9-]/g, ''), m = id && lookup?.(id);
    if (m && saysWhat(name, m.name)) return id;
  }
  return null;
}
// The spec a creature is drawn by, from the record the viewer holds; null is the pawn (a character, a stat block this page does not have, a type it does not know). A player's screen draws
// a creature that is not the party's as its shape only when the name he is sent says what it is (`saysWhat`): a "Hooded stranger" is a pawn whatever it is. `dm`: the DM's own screen shows it always.
export function figureOf(e, lookup, { dm = false } = {}) {
  const id = typeof e?.form?.block === 'string' ? e.form.block : e?.tpl;
  if (typeof id !== 'string') return null;
  if (!dm && e.side !== 'party') {       // the name decides, not the block: a doppelganger called "Commoner 3" stands among commoners as one of them
    const said = namedBlock(e.name, lookup);
    if (said) return planOf(said, lookup);
    if (!saysWhat(e.name, lookup?.(id)?.name)) return null;
  }
  // A summoned Giant Insect is one of three, and its name says which.
  if (id === 'giant-insect') { const kind = /spider|wasp|centipede/i.exec(String(e.name ?? ''))?.[0].toLowerCase(); if (kind) return planOf(`giant-${kind}`, lookup); }
  return planOf(id, lookup);
}
