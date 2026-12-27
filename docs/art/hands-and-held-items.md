# Art guide: hands and held items for 3D figures

For whoever makes the models, a person or an AI. Everything needed is on this page. It covers two kinds of file: **figures** (heroes and other people) and **held items** (weapons, shields, lights).
The game's side of it is [model-packs.md](../specs/model-packs.md), Decision 6; if the two ever differ, that one is right.

## In short

- A figure's hand has two shapes, **open** and **closed**, left and right separately. No finger bones, no blend between them.
- The game shows the closed shape while the hand holds something and the open one while it is empty.
- A held item is its own file. The game fixes it to the hand; the fingers never move round it.

## Figures

One GLB for each figure, with these parts:

| Mesh object | What it is |
|---|---|
| `hand_open.l` | the left hand, relaxed and open |
| `hand_closed.l` | the left hand, a fist round a bar |
| `hand_open.r` | the right hand, open |
| `hand_closed.r` | the right hand, a fist round a bar |

1. **Names exactly as above**, lower case, once each. It is the **object's** name in Blender that counts, not the mesh data's. `hand_open.l.001` is not read.
2. `.l` is the figure's **own** left.
3. The rest of the figure has no hands: the arm ends at the wrist, and each hand shape meets it with no gap.
4. Each hand is skinned to the figure's skeleton, wholly to `hand.l` or `hand.r` (a little to the wrist bone at the edge is fine), and uses the figure's own material and texture.
5. The skeleton has the bones `hand.l`, `handslot.l`, `hand.r` and `handslot.r`; each `handslot` is a child of its `hand`. This is KayKit's "Rig Medium" of 23 bones. Do not rename or move its bones.
6. `hand_closed` closes round a bar of **0.018 units radius** (1.8 cm where a unit is a metre). The bar runs through the `handslot` bone, along that bone's Y axis.
7. All four hands stay in the file, on top of each other. That is right: the game hides two.
8. Animations move bones only. None of them hides, shows or names a hand.

**A figure with only one hand shape still works.** The game uses that one shape for open and closed, and items are still fixed to it.

## Held items

One GLB for each item, shared by every figure. No skeleton, no animation, one object if possible.

- **Origin:** the middle of the grip, where the fist closes.
- **Units:** the same as the figure's file, at the size that suits it. The measures on this page are for a KayKit hero, 2.2 to 2.65 units tall. Apply all transforms before export.
- **Grip:** a cylinder of 1.8 cm radius along the Y axis, 26 cm long, centred on the origin. The fist hides all of it: a KayKit fist is 23 to 26 cm tall.
- **Start the guard, blade or head at least 13 cm above the origin**, and end the pommel at least 13 cm below it. Anything nearer is partly inside the fist.
- **A shield's board stands 19 cm out from the origin along +Z**, with its strap or bar at the origin. Any nearer and the fist comes through the painted face.
- **Direction, in the exported GLB (glTF, +Y up):**

| Axis | A weapon | A shield |
|---|---|---|
| **+Y** | out past the thumb: the blade, the head of a mace, the flame of a torch | the shield's top |
| **+X** | the way the edge faces (an axe's blade, a single-edged sword's) | |
| **+Z** | out from the back of the hand | the painted face |

- **In Blender** (Z up; the glTF exporter's "+Y Up" stays ticked): the blade points along **+Z**, the edge faces **+X**, and a shield's painted face looks along **-Y**.
- Make every weapon for the **right** hand and every shield for the **left**. The game turns a weapon round for the left hand by itself.
- **Bows** are gripped at the middle: the limbs run along Y, and the string is on the **-X** side, so an arrow flies towards **+X**.
- **Crossbows, muskets and pistols** are gripped at the stock, behind the trigger: the bolt or barrel points along **+X** and the top of the weapon faces **+Y**.
- A two-handed weapon is held in the right hand alone, so put its origin where the right hand goes.
- **Aim for** under 1,500 triangles, one material and one texture of 512 by 512 or less, inside the file.

### The items the game knows

The name on the left goes in the pack's `byItem` table. Any that is missing is simply not drawn: the hand closes on nothing.

| Kind | Names |
|---|---|
| Make these first | `longsword` `shortsword` `dagger` `greatsword` `greataxe` `handaxe` `mace` `warhammer` `quarterstaff` `spear` `shortbow` `longbow` `light-crossbow` `shield` `torch` |
| The other weapons | `club` `greatclub` `javelin` `light-hammer` `sickle` `dart` `sling` `battleaxe` `flail` `glaive` `halberd` `lance` `maul` `morningstar` `pike` `rapier` `scimitar` `trident` `war-pick` `whip` `blowgun` `hand-crossbow` `heavy-crossbow` `musket` `pistol` |
| Lights | `torch` `lamp` `hooded-lantern` |

A magic weapon is drawn as the weapon it is made from, unless it has a line of its own: `item-` and the magic item's id in the game, for example `item-sun-blade`.

## The pack

A flat zip of the GLB files and one `models.json`. File names are lower case: letters, digits, `.`, `_` and `-`. The part of `models.json` for held items:

```json
"models": {
  "mira": { "file": "mira.glb" },
  "sword-long": { "file": "longsword.glb" },
  "shield-round": { "file": "shield.glb" }
},
"byItem": { "longsword": "sword-long", "shield": "shield-round" }
```

The rest of `models.json` (clips, which creature gets which model) is in [model-packs.md](../specs/model-packs.md), Decision 1. Limits for any one file: 4 MB, 20,000 triangles counting all four hands,
pictures of 2048 by 2048 at most and inside the file. No Draco, meshopt or KTX2 compression.

## Attacks for each weapon

A figure may play its own move for each weapon. The clips go in the figure's file, or in a second file that only a computer loads (`moves`, a line of `rigs`); a phone plays one move for every weapon.

```json
"rigs": { "mira-attacks": "mira-attacks.glb" },
"attacks": { "dagger": { "one": "Stab", "thrown": "Throw" }, "longsword": { "one": "Slash", "two": "BigSlash" }, "maul": "BigSmash", "unarmed-strike": "Punch" },
"phoneItem": "phone-weapon",
"models": { "mira": { "file": "mira.glb", "moves": "mira-attacks", "phone": { "attack": "Slash" } }, "phone-weapon": { "file": "phone-weapon.glb" } }
```

- `attacks` goes on the pack, and may go on a model too, whose lines win. A line is a clip name, or `{ "one", "two", "thrown" }`; a missing `two` or `thrown` uses `one`, which must be there.
- `moves` adds clips; a name the figure's own file already has stays the figure's own. `phone.attack` must be in the figure's own file (left out, a phone plays `attack`).
- `phoneItem` is the one model a phone puts in a hand for any weapon. Shields and lights keep their `byItem` lines.
- The clip names the game can stand in for each other are `Slash Smash Stab Thrust Flail Whip BigSlash BigSmash Spear Sweep Staff Throw ThrowSpear Bow Crossbow HandCrossbow Sling Blowgun Punch Shove OffHand ShieldBash Claw`.
  A figure that lacks one plays the closest it has, and at the end its `attack` clip. The check below says which each figure lacks and what plays instead.
- An attack that names no weapon (a stat block's "Slam") plays the line `"*"`, which only a model's own `attacks` may have: `"attacks": { "*": "Slash" }`.
- While `BigSlash BigSmash Spear Sweep Staff Bow Crossbow Blowgun` play, the game closes the left hand; while `Punch` plays, both. Nothing is needed in the file.

## Standing, walking and running with what is held

A model may name other clips to stand, walk and run with, from its own file or its `moves` file. Only a computer uses them; a phone keeps the ordinary three.

```json
"stances": {
  "long": { "idle": "StandLong", "walk": "WalkLong", "run": "RunLong", "except": ["greatsword", "maul"] },
  "longShield": { "idle": "StandLongShield", "walk": "WalkLongShield", "run": "RunLongShield" },
  "one": { "idle": "StandOne", "walk": "WalkOne", "run": "RunOne" },
  "two": { "idle": "StandTwo", "walk": "WalkTwo", "run": "RunTwo" }
}
```

| Line | In the hands |
|---|---|
| `long` | a quarterstaff, glaive, halberd, spear, trident, pike, lance, bow, light or heavy crossbow, musket, greatsword, greataxe, greatclub or maul |
| `longShield` | a spear or trident, with a Shield |
| `one` | any other weapon (a hand crossbow too), or nothing, with or without a Shield |
| `two` | a weapon in each hand |

`except` lists weapons that keep the ordinary clips. Without a `longShield` line a spear or trident with a Shield uses `long`, and without a `two` line a weapon in each hand uses `one`. Anything else that is missing, a clip left out of a line too, plays the ordinary clip.

## Check before sending

1. Each figure lists the four hand names, spelled exactly.
2. With `hand_closed.r` shown and a longsword's origin on `handslot.r`, axes matched, the grip fills the fist and the blade points out past the thumb.
3. The same with a shield on `handslot.l`: its painted face looks away from the body.
4. In the idle, attack and fall animations the item stays in the fist. (In the idle pose the arms hang and items point forward; that is right.)
5. `node scripts/modelpack.mjs check <folder>` from the game's repository finds no problems, and says of each figure `left open and closed; right open and closed`.
