// Skins. A theme restyles everything the player sees (terrain, pawns, UI colors, type)
// and touches no rules. Add a theme by adding an entry; later a theme can also point at
// model packs and animation sets for its presenters.
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
// A theme's battlements (buildings-look.md, B3): `battlements: true` puts merlons along the top of a building's outer walls under open sky (three-build.js `buildWalls`).
// A theme's outside stone (#2068 look pass): `stone`, the colour of a building's outside under open sky (its shell, its outer walls and battlements); indoor walls keep `wall`.
// A theme's windows (#2033): `wallWindow` the glass, `windowFrame` the frame and its bars, `windowStyle` 'glass' or 'shutters' (leaves in the door's colour at either side of the pane).
// The look of floors and walls. Three client preferences (hextable.floors, hextable.cutaway, hextable.caves, kept by Settings), and
// an address parameter still wins for one visit, so a test or a bug report can force a look:
//   floors:  'rooms' (the default: one floor per room with a faint grid, docs/specs/renderer.md) or 'hex' (each hex raised on its own,
//            the old look). ?hex in the address gives 'hex'.
//   cutaway: whether walls between the camera and a room are cut down to a stub so the room can be seen into (rooms look only).
//            ?nocut turns it off.
//   arenaEdge: 'dim' (default: a fight dims everything outside its arena) or 'edge' (that, plus a glowing edge round it). The device preference
//            `hextable.arenaEdge`; a refused move flashes the edge in either. Not locked by the address.
//   caves:   whether a level that is mostly rock with open hexes carved out is drawn as a cave (floors.js, caveOf). ?nocave turns it off.
const query = () => { try { return new URLSearchParams(globalThis.location?.search ?? ''); } catch { return new URLSearchParams(); } };
const stored = (k) => { try { return JSON.parse(globalThis.localStorage?.getItem(`hextable.${k}`)); } catch { return null; } };
export const lookLocked = () => { const q = query(); return { floors: q.has('hex'), cutaway: q.has('nocut'), caves: q.has('nocave') }; };
export const LOOK = (() => {
  const q = query(), lk = lookLocked();
  return {
    floors: lk.floors ? 'hex' : stored('floors') === 'hex' ? 'hex' : 'rooms',
    cutaway: lk.cutaway ? false : stored('cutaway') !== false,
    caves: lk.caves ? false : stored('caves') !== false,
    arenaEdge: stored('arenaEdge') === 'edge' ? 'edge' : 'dim',
  };
})();
const FLOORS = LOOK.floors, CUTAWAY = LOOK.cutaway, CAVES = LOOK.caves, ARENA_EDGE = LOOK.arenaEdge;

// The starter model pack (docs/specs/renderer.md, Decision 4 and R12): CC0 models from KayKit and Quaternius, in assets/models/ (CREDITS.md there),
// which the build puts in models/. A theme points at a pack by `models`; a theme with none draws pawns. A creature is drawn with the model
// its monster's id names (byId), else its creature type (byType), else its look's own `model`, else its class (byClass); else a pawn.
// `clips` says which clip of the model plays for which beat (a beat with none falls back, models.js); `speeds` plays a clip faster to fit the beat.
// KayKit's free animation files hold no attack or cast: `attack` is its Throw and `cast` its Use_Item, played quicker.
const KAYKIT = { rig: 'kaykit-medium', clips: { idle: 'Idle_A', walk: 'Walking_A', run: 'Running_A', hit: 'Hit_A', die: 'Death_A', attack: 'Throw', cast: 'Use_Item' }, speeds: { attack: 2, cast: 1.6, hit: 1.2, die: 1.2 } };
const STARTER_MODELS = {
  base: 'models/',
  rigs: { 'kaykit-medium': 'kaykit-rig-medium/Rig_Medium.glb' },
  models: {
    barbarian: { file: 'kaykit-adventurers/Barbarian.glb', ...KAYKIT },
    knight: { file: 'kaykit-adventurers/Knight.glb', ...KAYKIT },
    mage: { file: 'kaykit-adventurers/Mage.glb', ...KAYKIT },
    rogue: { file: 'kaykit-adventurers/Rogue.glb', ...KAYKIT },
    skeleton: { file: 'kaykit-skeletons/Skeleton_Minion.glb', ...KAYKIT },
    goblin: { file: 'quaternius-monsters/Blob_Orc.glb', clips: { idle: 'Idle', walk: 'Walk', attack: 'Bite_Front', hit: 'HitRecieve', die: 'Death' }, speeds: { attack: 1, walk: 2 } },
    ogre: { file: 'quaternius-monsters/Big_Orc.glb', clips: { idle: 'Idle', walk: 'Walk', run: 'Run', attack: 'Punch', hit: 'HitReact', die: 'Death' } },
  },
  byId: { 'goblin-warrior': 'goblin', 'goblin-minion': 'goblin', 'goblin-boss': 'goblin', skeleton: 'skeleton', ogre: 'ogre' },
  byType: {},
  byClass: { fighter: 'barbarian', barbarian: 'barbarian', monk: 'barbarian', cleric: 'knight', paladin: 'knight', rogue: 'rogue', ranger: 'rogue', bard: 'rogue', wizard: 'mage', sorcerer: 'mage', warlock: 'mage', druid: 'mage' },
};

export const THEMES = {
  classic: {
    name: 'Classic Tabletop',
    ui: {
      '--bg': '#1d2622', '--panel': '#26322dee', '--panel-2': '#31403a', '--ink': '#efe9d8', '--muted': '#a9b3a6',
      '--accent': '#d7a84a', '--accent-ink': '#1d2622', '--line': '#4a5a52', '--good': '#7fc48a', '--bad': '#e0685a',
      '--display': "'Vollkorn SC', Georgia, serif", '--body': "'Source Sans 3', 'Segoe UI', system-ui, sans-serif", '--radius': '6px',
      '--die': '#c99a3e', '--die-ink': '#2a1d08', '--die-edge': '#f3d68a', '--scrim': 'rgba(10, 14, 12, .55)', '--panel-solid': '#26322d',
      '--tk-shadow': 'drop-shadow(0 3px 6px #0007)', '--tk-join': 'round',
    },
    models: STARTER_MODELS,
    sky: rgb('#1d2622'), fog: [40, 34],
    tiles: { grass: rgb('#6f8f55'), forest: rgb('#4f7446'), stone: rgb('#9a978c'), water: rgb('#3f6f8c'), rock: rgb('#77736a') },
    tree: rgb('#2f5a35'), shadow: { a: 0.42 }, wall: rgb('#7d766a'), stone: rgb('#a89f8f'), wallWindow: rgb('#8fb4c8'), windowFrame: rgb('#33291f'), windowStyle: 'glass', battlements: true, door: rgb('#8a5a2b'), curtain: rgb('#6d4a7c'), rim: 0.8, side: 0.58, floors: FLOORS, cutaway: CUTAWAY, caves: CAVES, arenaEdge: ARENA_EDGE, grid: 0.95, arenaRim: rgb('#e9c46a'),
    sides: { party: rgb('#e6dcc0'), foe: rgb('#8c2f2a') }, foeBody: rgb('#7a5a4a'),
    pawn: { sides: 14, profile: [[0.6, 0], [0.6, 0.12], [0.42, 0.14], [0.2, 1.0], [0.3, 1.12], [0.31, 1.32], [0.2, 1.5], [0, 1.55]] },
    terrain: { fog: [0.8, 0.82, 0.86], dark: [0.04, 0.02, 0.09], hatch: [0.72, 0.52, 0.22], hush: [0.72, 0.86, 1] },       // a lasting spell's terrain: fog, magical Darkness, Difficult Terrain bars, the ring of Silence (three-build.js, `buildMist`)
    hl: { move: [0.95, 0.8, 0.35, 0.22], area: [1, 0.45, 0.2, 0.5], target: [0.95, 0.3, 0.25, 0.95], ally: [0.5, 0.9, 0.6, 0.95], select: [1, 1, 1, 0.9], range: [0.75, 0.9, 1, 0.55], bad: [0.55, 0.12, 0.12, 0.38] },
  },
  sunlit: {
    name: 'Sunlit Wilds',
    ui: {
      '--bg': '#8fd0e8', '--panel': '#fffdf4f2', '--panel-2': '#eef4dc', '--ink': '#23412f', '--muted': '#5f7a68',
      '--accent': '#2f9e6b', '--accent-ink': '#ffffff', '--line': '#c9dab5', '--good': '#2f9e6b', '--bad': '#d9483b',
      '--display': "'Baloo 2', 'Trebuchet MS', sans-serif", '--body': "'Nunito', 'Segoe UI', system-ui, sans-serif", '--radius': '14px',
      '--die': '#2f9e6b', '--die-ink': '#ffffff', '--die-edge': '#ffffff', '--scrim': 'rgba(35, 65, 47, .35)', '--panel-solid': '#fffdf4',
      '--tk-shadow': 'drop-shadow(0 3px 6px #0005)', '--tk-join': 'round',
    },
    models: STARTER_MODELS,
    sky: rgb('#8fd0e8'), fog: [44, 40],
    tiles: { grass: rgb('#8ed65a'), forest: rgb('#58b558'), stone: rgb('#d8cfae'), water: rgb('#4fb5e6'), rock: rgb('#a89b84') },
    tree: rgb('#2f8f4c'), shadow: { a: 0.3 }, wall: rgb('#b89a72'), stone: rgb('#d6c4a0'), wallWindow: rgb('#b9e8f7'), windowFrame: rgb('#fbf6e6'), windowStyle: 'glass', battlements: true, door: rgb('#c27a38'), curtain: rgb('#ee7c9a'), rim: 0.9, side: 0.7, floors: FLOORS, cutaway: CUTAWAY, caves: CAVES, arenaEdge: ARENA_EDGE, grid: 0.95, arenaRim: rgb('#fff27a'),
    sides: { party: rgb('#ffffff'), foe: rgb('#d9483b') }, foeBody: rgb('#8b5fb0'),
    pawn: { sides: 16, profile: [[0.58, 0], [0.58, 0.1], [0.4, 0.12], [0.3, 0.8], [0.36, 0.95], [0.42, 1.25], [0.3, 1.52], [0, 1.6]] },
    terrain: { fog: [0.62, 0.67, 0.74], dark: [0.06, 0.03, 0.14], hatch: [0.45, 0.28, 0.1], hush: [0.2, 0.45, 0.85] },
    hl: { move: [1, 1, 1, 0.42], area: [1, 0.55, 0.15, 0.55], target: [0.9, 0.2, 0.2, 0.95], ally: [0.15, 0.6, 0.4, 0.95], select: [1, 1, 1, 0.95], range: [0.1, 0.25, 0.6, 0.6], bad: [0.5, 0.08, 0.08, 0.4] },
  },
  pocket: {
    name: 'Pocket Meadow',
    ui: {
      '--bg': '#c7e8c1', '--panel': '#2b2d42f2', '--panel-2': '#3a3d5c', '--ink': '#f8f7ff', '--muted': '#b8b8d1',
      '--accent': '#ffd23f', '--accent-ink': '#2b2d42', '--line': '#545880', '--good': '#8be28b', '--bad': '#ff6b6b',
      '--display': "'Silkscreen', 'Courier New', monospace", '--body': "'Nunito', 'Segoe UI', system-ui, sans-serif", '--radius': '2px',
      '--die': '#ffd23f', '--die-ink': '#2b2d42', '--die-edge': '#2b2d42', '--scrim': 'rgba(43, 45, 66, .45)', '--panel-solid': '#2b2d42',
      '--tk-shadow': 'drop-shadow(3px 3px 0 #0008)', '--tk-join': 'miter',
    },
    models: STARTER_MODELS,
    sky: rgb('#c7e8c1'), fog: [46, 40],
    tiles: { grass: rgb('#9bdc7c'), forest: rgb('#6cc070'), stone: rgb('#e6dcc2'), water: rgb('#6ac3f0'), rock: rgb('#b9a98f') },
    tree: rgb('#3f9a5a'), shadow: { a: 0.32, sides: 4, hard: true }, wall: rgb('#8d6e63'), stone: rgb('#b8a08e'), wallWindow: rgb('#7fd1ff'), windowFrame: rgb('#4a2f27'), windowStyle: 'shutters', door: rgb('#ffa94d'), curtain: rgb('#b57edc'), rim: 0.86, side: 0.66, floors: FLOORS, cutaway: CUTAWAY, caves: CAVES, arenaEdge: ARENA_EDGE, grid: 0.95, arenaRim: rgb('#ffd23f'),
    sides: { party: rgb('#2b2d42'), foe: rgb('#ff6b6b') }, foeBody: rgb('#f08a5d'),
    pawn: { sides: 4, profile: [[0.6, 0], [0.6, 0.14], [0.42, 0.14], [0.42, 0.85], [0.5, 0.85], [0.5, 1.5], [0, 1.5]] },
    terrain: { fog: [0.7, 0.66, 0.82], dark: [0.07, 0.03, 0.16], hatch: [0.5, 0.3, 0.12], hush: [0.25, 0.45, 0.9] },
    hl: { move: [1, 0.85, 0.25, 0.4], area: [1, 0.4, 0.3, 0.55], target: [1, 0.3, 0.3, 0.95], ally: [0.2, 0.2, 0.3, 0.95], select: [1, 1, 1, 0.95], range: [0.1, 0.55, 0.9, 0.6], bad: [0.55, 0.1, 0.2, 0.4] },
  },
};

// Spell shapes and trap effects (docs/specs/renderer.md, Decision 5 and R9; spellfx.js). One entry per damage type, healing, a plain `arcane` for none, and `pit`.
// `rgb` is the hue; `mark` (the sign drawn on each cell) and `motion` (how the sign moves) differ with it, so no two are told apart by colour alone.
// The sign is drawn twice, a near-white core on a near-black underlay, so it reads on a dark floor and on a light one (spellfx.js `inks`).
const FX = {
  fire: { rgb: rgb('#ff7a1f'), mark: 'flame', motion: 'rise' }, cold: { rgb: rgb('#8fd6f5'), mark: 'flake', motion: 'fall' },
  lightning: { rgb: rgb('#5b7cff'), mark: 'bolt', motion: 'jitter' }, thunder: { rgb: rgb('#9fb0d8'), mark: 'ring', motion: 'throb' },
  acid: { rgb: rgb('#a4dc2c'), mark: 'bubbles', motion: 'bob' }, poison: { rgb: rgb('#4fa83d'), mark: 'drops', motion: 'drift' },
  necrotic: { rgb: rgb('#7a4a96'), mark: 'fang', motion: 'sink' }, radiant: { rgb: rgb('#ffe27a'), mark: 'star', motion: 'throb' },
  force: { rgb: rgb('#c285f5'), mark: 'cell', motion: 'still' }, psychic: { rgb: rgb('#e86fd0'), mark: 'wave', motion: 'sway' },
  bludgeoning: { rgb: rgb('#b89a78'), mark: 'cross', motion: 'shake' }, piercing: { rgb: rgb('#b89a78'), mark: 'cross', motion: 'shake' }, slashing: { rgb: rgb('#b89a78'), mark: 'cross', motion: 'shake' },
  heal: { rgb: rgb('#f0c040'), mark: 'plus', motion: 'rise' }, arcane: { rgb: rgb('#a9b8e0'), mark: 'dot', motion: 'throb' }, pit: { rgb: rgb('#000000'), mark: null, motion: 'still' },
};
// A light theme's floors are pale, so its hues are deeper. A theme may give its own `fx` entries.
const deeper = (k) => Object.fromEntries(Object.entries(FX).map(([t, v]) => [t, { ...v, rgb: v.rgb.map((c) => c * k) }]));
for (const t of Object.values(THEMES)) t.fx ??= t === THEMES.classic ? FX : deeper(0.78);

// Shading the reach by cost (docs/specs/fly-swim-control.md, C3): three tints of a theme's own move colour, for the nearest third of a
// creature's reach, the middle third and the farthest. The same family, lighter to stronger: the nearest is paler and thinner, the
// farthest deeper and more solid, so a walker's reach and a flyer's plane read alike. A theme may give its own three as `hl.cost`.
export function costTints(move) {
  const [r, g, b, a] = move, mix = (v, to, k) => v + (to - v) * k, cap = (v) => Math.round(Math.max(0, Math.min(1, v)) * 1000) / 1000;
  return [
    [cap(mix(r, 1, 0.35)), cap(mix(g, 1, 0.35)), cap(mix(b, 1, 0.35)), cap(a * 0.7)],
    [cap(r), cap(g), cap(b), cap(a * 1.2)],
    [cap(r * 0.86), cap(g * 0.7), cap(b * 0.55), cap(Math.min(0.78, a * 2.1))],
  ];
}
for (const t of Object.values(THEMES)) t.hl.cost ??= costTints(t.hl.move);
// The reach's edge (player-screen.md, Decision 3): a line in the theme's own ink at 80 %, so it is a line and not a hue; the fill above is faint (about 22 %) so the ground shows through and the edge carries the shape.
for (const t of Object.values(THEMES)) t.hl.edge ??= [...rgb(t.ui['--ink']), 0.8];

// Change one of the three looks on every theme (they all carry them); the caller then hands the theme to the renderer again.
export function setLook(key, value) {
  if (!(key in LOOK) || lookLocked()[key]) return false;
  LOOK[key] = value;
  for (const t of Object.values(THEMES)) t[key] = value;
  return true;
}
