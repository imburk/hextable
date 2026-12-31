// Ordinary gear from the SRD 5.2.1 Equipment chapter: the Adventuring Gear table and its sub-tables (Ammunition,
// Arcane Focuses, Druidic Focuses, Holy Symbols), and the weight and cost of every tool. Data only.
// `weight` is in pounds (0 where the table marks none); `cost` as in equipment.js. `bundle` says how many the weight and
// cost are for (Ammunition; Iron Spikes come in tens). A pack has the table's own weight and cost, and `contents`.
// A line the table marks "Varies" is not an entry: the family's own forms are. Compared with reference/srd52/srd52-flow.txt
// and, for the two-column tables, srd52.txt (test/gear.test.js reads the Adventuring Gear table from it).
export const adventuringGear = [
  { id: "acid", name: "Acid", weight: 1, cost: "25 GP", source: "SRD 5.2.1", checked: true },
  { id: "alchemists-fire", name: "Alchemist's Fire", weight: 1, cost: "50 GP", source: "SRD 5.2.1", checked: true },
  { id: "antitoxin", name: "Antitoxin", weight: 0, cost: "50 GP", source: "SRD 5.2.1", checked: true },
  { id: "backpack", name: "Backpack", weight: 5, cost: "2 GP", source: "SRD 5.2.1", checked: true },
  { id: "ball-bearings", name: "Ball Bearings", weight: 2, cost: "1 GP", source: "SRD 5.2.1", checked: true },
  { id: "barrel", name: "Barrel", weight: 70, cost: "2 GP", source: "SRD 5.2.1", checked: true },
  { id: "basket", name: "Basket", weight: 2, cost: "4 SP", source: "SRD 5.2.1", checked: true },
  { id: "bedroll", name: "Bedroll", weight: 7, cost: "1 GP", source: "SRD 5.2.1", checked: true },
  { id: "bell", name: "Bell", weight: 0, cost: "1 GP", source: "SRD 5.2.1", checked: true },
  { id: "blanket", name: "Blanket", weight: 3, cost: "5 SP", source: "SRD 5.2.1", checked: true },
  { id: "block-and-tackle", name: "Block and Tackle", weight: 5, cost: "1 GP", source: "SRD 5.2.1", checked: true },
  { id: "book", name: "Book", weight: 5, cost: "25 GP", source: "SRD 5.2.1", checked: true },
  { id: "glass-bottle", name: "Glass Bottle", weight: 2, cost: "2 GP", source: "SRD 5.2.1", checked: true },
  { id: "bucket", name: "Bucket", weight: 2, cost: "5 CP", source: "SRD 5.2.1", checked: true },
  { id: "burglars-pack", name: "Burglar's Pack", weight: 42, cost: "16 GP", contents: [{ item: "backpack", count: 1 }, { item: "ball-bearings", count: 1 }, { item: "bell", count: 1 }, { item: "candle", count: 10 }, { item: "crowbar", count: 1 }, { item: "hooded-lantern", count: 1 }, { item: "oil", count: 7 }, { item: "rations", count: 5 }, { item: "rope", count: 1 }, { item: "tinderbox", count: 1 }, { item: "waterskin", count: 1 }], source: "SRD 5.2.1", checked: true },
  { id: "caltrops", name: "Caltrops", weight: 2, cost: "1 GP", source: "SRD 5.2.1", checked: true },
  { id: "candle", name: "Candle", weight: 0, cost: "1 CP", source: "SRD 5.2.1", checked: true },
  { id: "crossbow-bolt-case", name: "Crossbow Bolt Case", weight: 1, cost: "1 GP", source: "SRD 5.2.1", checked: true },
  { id: "map-or-scroll-case", name: "Map or Scroll Case", weight: 1, cost: "1 GP", source: "SRD 5.2.1", checked: true },
  { id: "chain", name: "Chain", weight: 10, cost: "5 GP", source: "SRD 5.2.1", checked: true },
  { id: "chest", name: "Chest", weight: 25, cost: "5 GP", source: "SRD 5.2.1", checked: true },
  { id: "climbers-kit", name: "Climber's Kit", weight: 12, cost: "25 GP", source: "SRD 5.2.1", checked: true },
  { id: "fine-clothes", name: "Fine Clothes", weight: 6, cost: "15 GP", source: "SRD 5.2.1", checked: true },
  { id: "travelers-clothes", name: "Traveler's Clothes", weight: 4, cost: "2 GP", source: "SRD 5.2.1", checked: true },
  { id: "component-pouch", name: "Component Pouch", weight: 2, cost: "25 GP", pouch: true, source: "SRD 5.2.1", checked: true },
  { id: "costume", name: "Costume", weight: 4, cost: "5 GP", source: "SRD 5.2.1", checked: true },
  { id: "crowbar", name: "Crowbar", weight: 5, cost: "2 GP", source: "SRD 5.2.1", checked: true },
  { id: "diplomats-pack", name: "Diplomat's Pack", weight: 39, cost: "39 GP", contents: [{ item: "chest", count: 1 }, { item: "fine-clothes", count: 1 }, { item: "ink", count: 1 }, { item: "ink-pen", count: 5 }, { item: "lamp", count: 1 }, { item: "map-or-scroll-case", count: 2 }, { item: "oil", count: 4 }, { item: "paper", count: 5 }, { item: "parchment", count: 5 }, { item: "perfume", count: 1 }, { item: "tinderbox", count: 1 }], source: "SRD 5.2.1", checked: true },
  { id: "dungeoneers-pack", name: "Dungeoneer's Pack", weight: 55, cost: "12 GP", contents: [{ item: "backpack", count: 1 }, { item: "caltrops", count: 1 }, { item: "crowbar", count: 1 }, { item: "oil", count: 2 }, { item: "rations", count: 10 }, { item: "rope", count: 1 }, { item: "tinderbox", count: 1 }, { item: "torch", count: 10 }, { item: "waterskin", count: 1 }], source: "SRD 5.2.1", checked: true },
  { id: "entertainers-pack", name: "Entertainer's Pack", weight: 58.5, cost: "40 GP", contents: [{ item: "backpack", count: 1 }, { item: "bedroll", count: 1 }, { item: "bell", count: 1 }, { item: "bullseye-lantern", count: 1 }, { item: "costume", count: 3 }, { item: "mirror", count: 1 }, { item: "oil", count: 8 }, { item: "rations", count: 9 }, { item: "tinderbox", count: 1 }, { item: "waterskin", count: 1 }], source: "SRD 5.2.1", checked: true },
  { id: "explorers-pack", name: "Explorer's Pack", weight: 55, cost: "10 GP", contents: [{ item: "backpack", count: 1 }, { item: "bedroll", count: 1 }, { item: "oil", count: 2 }, { item: "rations", count: 10 }, { item: "rope", count: 1 }, { item: "tinderbox", count: 1 }, { item: "torch", count: 10 }, { item: "waterskin", count: 1 }], source: "SRD 5.2.1", checked: true },
  { id: "flask", name: "Flask", weight: 1, cost: "2 CP", source: "SRD 5.2.1", checked: true },
  { id: "grappling-hook", name: "Grappling Hook", weight: 4, cost: "2 GP", source: "SRD 5.2.1", checked: true },
  { id: "healers-kit", name: "Healer's Kit", weight: 3, cost: "5 GP", source: "SRD 5.2.1", checked: true },
  { id: "holy-water", name: "Holy Water", weight: 1, cost: "25 GP", source: "SRD 5.2.1", checked: true },
  { id: "hunting-trap", name: "Hunting Trap", weight: 25, cost: "5 GP", source: "SRD 5.2.1", checked: true },
  { id: "ink", name: "Ink", weight: 0, cost: "10 GP", source: "SRD 5.2.1", checked: true },
  { id: "ink-pen", name: "Ink Pen", weight: 0, cost: "2 CP", source: "SRD 5.2.1", checked: true },
  { id: "jug", name: "Jug", weight: 4, cost: "2 CP", source: "SRD 5.2.1", checked: true },
  { id: "ladder", name: "Ladder", weight: 25, cost: "1 SP", source: "SRD 5.2.1", checked: true },
  { id: "lamp", name: "Lamp", weight: 1, cost: "5 SP", source: "SRD 5.2.1", checked: true },
  { id: "bullseye-lantern", name: "Bullseye Lantern", weight: 2, cost: "10 GP", source: "SRD 5.2.1", checked: true },
  { id: "hooded-lantern", name: "Hooded Lantern", weight: 2, cost: "5 GP", source: "SRD 5.2.1", checked: true },
  { id: "lock", name: "Lock", weight: 1, cost: "10 GP", source: "SRD 5.2.1", checked: true },
  { id: "magnifying-glass", name: "Magnifying Glass", weight: 0, cost: "100 GP", source: "SRD 5.2.1", checked: true },
  { id: "manacles", name: "Manacles", weight: 6, cost: "2 GP", source: "SRD 5.2.1", checked: true },
  { id: "map", name: "Map", weight: 0, cost: "1 GP", source: "SRD 5.2.1", checked: true },
  { id: "mirror", name: "Mirror", weight: 0.5, cost: "5 GP", source: "SRD 5.2.1", checked: true },
  { id: "net", name: "Net", weight: 3, cost: "1 GP", source: "SRD 5.2.1", checked: true },
  { id: "oil", name: "Oil", weight: 1, cost: "1 SP", source: "SRD 5.2.1", checked: true },
  { id: "paper", name: "Paper", weight: 0, cost: "2 SP", source: "SRD 5.2.1", checked: true },
  { id: "parchment", name: "Parchment", weight: 0, cost: "1 SP", source: "SRD 5.2.1", checked: true },
  { id: "perfume", name: "Perfume", weight: 0, cost: "5 GP", source: "SRD 5.2.1", checked: true },
  { id: "basic-poison", name: "Basic Poison", weight: 0, cost: "100 GP", source: "SRD 5.2.1", checked: true },
  { id: "pole", name: "Pole", weight: 7, cost: "5 CP", source: "SRD 5.2.1", checked: true },
  { id: "iron-pot", name: "Iron Pot", weight: 10, cost: "2 GP", source: "SRD 5.2.1", checked: true },
  { id: "potion-of-healing", name: "Potion of Healing", weight: 0.5, cost: "50 GP", source: "SRD 5.2.1", checked: true },
  { id: "pouch", name: "Pouch", weight: 1, cost: "5 SP", source: "SRD 5.2.1", checked: true },
  { id: "priests-pack", name: "Priest's Pack", weight: 29, cost: "33 GP", contents: [{ item: "backpack", count: 1 }, { item: "blanket", count: 1 }, { item: "holy-water", count: 1 }, { item: "lamp", count: 1 }, { item: "rations", count: 7 }, { item: "robe", count: 1 }, { item: "tinderbox", count: 1 }], source: "SRD 5.2.1", checked: true },
  { id: "quiver", name: "Quiver", weight: 1, cost: "1 GP", source: "SRD 5.2.1", checked: true },
  { id: "portable-ram", name: "Portable Ram", weight: 35, cost: "4 GP", source: "SRD 5.2.1", checked: true },
  { id: "rations", name: "Rations", weight: 2, cost: "5 SP", source: "SRD 5.2.1", checked: true },
  { id: "robe", name: "Robe", weight: 4, cost: "1 GP", source: "SRD 5.2.1", checked: true },
  { id: "rope", name: "Rope", weight: 5, cost: "1 GP", source: "SRD 5.2.1", checked: true },
  { id: "sack", name: "Sack", weight: 0.5, cost: "1 CP", source: "SRD 5.2.1", checked: true },
  { id: "scholars-pack", name: "Scholar's Pack", weight: 22, cost: "40 GP", contents: [{ item: "backpack", count: 1 }, { item: "book", count: 1 }, { item: "ink", count: 1 }, { item: "ink-pen", count: 1 }, { item: "lamp", count: 1 }, { item: "oil", count: 10 }, { item: "parchment", count: 10 }, { item: "tinderbox", count: 1 }], source: "SRD 5.2.1", checked: true },
  { id: "shovel", name: "Shovel", weight: 5, cost: "2 GP", source: "SRD 5.2.1", checked: true },
  { id: "signal-whistle", name: "Signal Whistle", weight: 0, cost: "5 CP", source: "SRD 5.2.1", checked: true },
  { id: "spell-scroll-cantrip", name: "Spell Scroll (Cantrip)", weight: 0, cost: "30 GP", source: "SRD 5.2.1", checked: true },
  { id: "spell-scroll-level-1", name: "Spell Scroll (Level 1)", weight: 0, cost: "50 GP", source: "SRD 5.2.1", checked: true },
  { id: "iron-spikes", name: "Iron Spikes", weight: 5, cost: "1 GP", bundle: 10, source: "SRD 5.2.1", checked: true },
  { id: "spyglass", name: "Spyglass", weight: 1, cost: "1,000 GP", source: "SRD 5.2.1", checked: true },
  { id: "string", name: "String", weight: 0, cost: "1 SP", source: "SRD 5.2.1", checked: true },
  { id: "tent", name: "Tent", weight: 20, cost: "2 GP", source: "SRD 5.2.1", checked: true },
  { id: "tinderbox", name: "Tinderbox", weight: 1, cost: "5 SP", source: "SRD 5.2.1", checked: true },
  { id: "torch", name: "Torch", weight: 1, cost: "1 CP", source: "SRD 5.2.1", checked: true },
  { id: "vial", name: "Vial", weight: 0, cost: "1 GP", source: "SRD 5.2.1", checked: true },
  { id: "waterskin", name: "Waterskin", weight: 5, cost: "2 SP", source: "SRD 5.2.1", checked: true },
];

export const ammunition = [
  { id: "arrows", name: "Arrows", weight: 1, cost: "1 GP", bundle: 20, source: "SRD 5.2.1", checked: true },
  { id: "bolts", name: "Bolts", weight: 1.5, cost: "1 GP", bundle: 20, source: "SRD 5.2.1", checked: true },
  { id: "firearm-bullets", name: "Firearm Bullets", weight: 2, cost: "3 GP", bundle: 10, source: "SRD 5.2.1", checked: true },
  { id: "sling-bullets", name: "Sling Bullets", weight: 1.5, cost: "4 CP", bundle: 20, source: "SRD 5.2.1", checked: true },
  { id: "needles", name: "Needles", weight: 1, cost: "1 GP", bundle: 50, source: "SRD 5.2.1", checked: true },
];

export const arcaneFocuses = [
  { id: "crystal", name: "Crystal", weight: 1, cost: "10 GP", focus: "arcane", source: "SRD 5.2.1", checked: true },
  { id: "orb", name: "Orb", weight: 3, cost: "20 GP", focus: "arcane", source: "SRD 5.2.1", checked: true },
  { id: "rod", name: "Rod", weight: 2, cost: "10 GP", focus: "arcane", source: "SRD 5.2.1", checked: true },
  { id: "staff", name: "Staff", weight: 4, cost: "5 GP", focus: "arcane", source: "SRD 5.2.1", checked: true },
  { id: "wand", name: "Wand", weight: 1, cost: "10 GP", focus: "arcane", source: "SRD 5.2.1", checked: true },
];

export const druidicFocuses = [
  { id: "sprig-of-mistletoe", name: "Sprig of Mistletoe", weight: 0, cost: "1 GP", focus: "druidic", source: "SRD 5.2.1", checked: true },
  { id: "wooden-staff", name: "Wooden Staff", weight: 4, cost: "5 GP", focus: "druidic", source: "SRD 5.2.1", checked: true },
  { id: "yew-wand", name: "Yew Wand", weight: 1, cost: "10 GP", focus: "druidic", source: "SRD 5.2.1", checked: true },
];

export const holySymbols = [
  { id: "amulet", name: "Amulet", weight: 1, cost: "5 GP", focus: "holy", source: "SRD 5.2.1", checked: true },
  { id: "emblem", name: "Emblem", weight: 0, cost: "5 GP", focus: "holy", source: "SRD 5.2.1", checked: true },
  { id: "reliquary", name: "Reliquary", weight: 2, cost: "5 GP", focus: "holy", source: "SRD 5.2.1", checked: true },
];

export const artisanTools = [
  { id: "alchemists-supplies", name: "Alchemist's Supplies", weight: 8, cost: "50 GP", source: "SRD 5.2.1", checked: true },
  { id: "brewers-supplies", name: "Brewer's Supplies", weight: 9, cost: "20 GP", source: "SRD 5.2.1", checked: true },
  { id: "calligraphers-supplies", name: "Calligrapher's Supplies", weight: 5, cost: "10 GP", source: "SRD 5.2.1", checked: true },
  { id: "carpenters-tools", name: "Carpenter's Tools", weight: 6, cost: "8 GP", source: "SRD 5.2.1", checked: true },
  { id: "cartographers-tools", name: "Cartographer's Tools", weight: 6, cost: "15 GP", source: "SRD 5.2.1", checked: true },
  { id: "cobblers-tools", name: "Cobbler's Tools", weight: 5, cost: "5 GP", source: "SRD 5.2.1", checked: true },
  { id: "cooks-utensils", name: "Cook's Utensils", weight: 8, cost: "1 GP", source: "SRD 5.2.1", checked: true },
  { id: "glassblowers-tools", name: "Glassblower's Tools", weight: 5, cost: "30 GP", source: "SRD 5.2.1", checked: true },
  { id: "jewelers-tools", name: "Jeweler's Tools", weight: 2, cost: "25 GP", source: "SRD 5.2.1", checked: true },
  { id: "leatherworkers-tools", name: "Leatherworker's Tools", weight: 5, cost: "5 GP", source: "SRD 5.2.1", checked: true },
  { id: "masons-tools", name: "Mason's Tools", weight: 8, cost: "10 GP", source: "SRD 5.2.1", checked: true },
  { id: "painters-supplies", name: "Painter's Supplies", weight: 5, cost: "10 GP", source: "SRD 5.2.1", checked: true },
  { id: "potters-tools", name: "Potter's Tools", weight: 3, cost: "10 GP", source: "SRD 5.2.1", checked: true },
  { id: "smiths-tools", name: "Smith's Tools", weight: 8, cost: "20 GP", source: "SRD 5.2.1", checked: true },
  { id: "tinkers-tools", name: "Tinker's Tools", weight: 10, cost: "50 GP", source: "SRD 5.2.1", checked: true },
  { id: "weavers-tools", name: "Weaver's Tools", weight: 5, cost: "1 GP", source: "SRD 5.2.1", checked: true },
  { id: "woodcarvers-tools", name: "Woodcarver's Tools", weight: 5, cost: "1 GP", source: "SRD 5.2.1", checked: true },
];

export const otherTools = [
  { id: "disguise-kit", name: "Disguise Kit", weight: 3, cost: "25 GP", source: "SRD 5.2.1", checked: true },
  { id: "forgery-kit", name: "Forgery Kit", weight: 5, cost: "15 GP", source: "SRD 5.2.1", checked: true },
  { id: "herbalism-kit", name: "Herbalism Kit", weight: 3, cost: "5 GP", source: "SRD 5.2.1", checked: true },
  { id: "navigators-tools", name: "Navigator's Tools", weight: 2, cost: "25 GP", source: "SRD 5.2.1", checked: true },
  { id: "poisoners-kit", name: "Poisoner's Kit", weight: 2, cost: "50 GP", source: "SRD 5.2.1", checked: true },
  { id: "thieves-tools", name: "Thieves' Tools", weight: 1, cost: "25 GP", source: "SRD 5.2.1", checked: true },
];

export const gamingSets = [
  { id: "dice", name: "Dice", weight: 0, cost: "1 SP", source: "SRD 5.2.1", checked: true },
  { id: "dragonchess", name: "Dragonchess", weight: 0, cost: "1 GP", source: "SRD 5.2.1", checked: true },
  { id: "playing-cards", name: "Playing Cards", weight: 0, cost: "5 SP", source: "SRD 5.2.1", checked: true },
  { id: "three-dragon-ante", name: "Three-Dragon Ante", weight: 0, cost: "1 GP", source: "SRD 5.2.1", checked: true },
];

export const musicalInstruments = [
  { id: "bagpipes", name: "Bagpipes", weight: 6, cost: "30 GP", focus: "instrument", source: "SRD 5.2.1", checked: true },
  { id: "drum", name: "Drum", weight: 3, cost: "6 GP", focus: "instrument", source: "SRD 5.2.1", checked: true },
  { id: "dulcimer", name: "Dulcimer", weight: 10, cost: "25 GP", focus: "instrument", source: "SRD 5.2.1", checked: true },
  { id: "flute", name: "Flute", weight: 1, cost: "2 GP", focus: "instrument", source: "SRD 5.2.1", checked: true },
  { id: "horn", name: "Horn", weight: 2, cost: "3 GP", focus: "instrument", source: "SRD 5.2.1", checked: true },
  { id: "lute", name: "Lute", weight: 2, cost: "35 GP", focus: "instrument", source: "SRD 5.2.1", checked: true },
  { id: "lyre", name: "Lyre", weight: 2, cost: "30 GP", focus: "instrument", source: "SRD 5.2.1", checked: true },
  { id: "pan-flute", name: "Pan Flute", weight: 2, cost: "12 GP", focus: "instrument", source: "SRD 5.2.1", checked: true },
  { id: "shawm", name: "Shawm", weight: 1, cost: "2 GP", focus: "instrument", source: "SRD 5.2.1", checked: true },
  { id: "viol", name: "Viol", weight: 1, cost: "30 GP", focus: "instrument", source: "SRD 5.2.1", checked: true },
];
export const gear = [...adventuringGear, ...ammunition, ...arcaneFocuses, ...druidicFocuses, ...holySymbols, ...artisanTools, ...otherTools, ...gamingSets, ...musicalInstruments];
