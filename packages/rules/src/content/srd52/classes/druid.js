// The Druid class and its SRD subclass, from the SRD 5.2.1 Classes chapter. Data only (format: schema.js, lintClass).
// Tables and features compared with the SRD text; `text` is a short description, not the SRD wording.
export const druid = {
  "id": "druid",
  "name": "Druid",
  "source": "SRD 5.2.1",
  "checked": true,
  "text": "A priest of nature who takes the shapes of beasts.",
  "hitDie": 8,
  "primary": [
    "wis"
  ],
  "saves": [
    "int",
    "wis"
  ],
  "armour": [
    "light",
    "shield"
  ],
  "weapons": [
    "simple"
  ],
  "tools": "Herbalism Kit",
  "skills": {
    "choose": 2,
    "from": [
      "animal-handling",
      "arcana",
      "insight",
      "medicine",
      "nature",
      "perception",
      "religion",
      "survival"
    ]
  },
  "table": {
    "wild-shape": [
      null,
      2,
      2,
      2,
      2,
      3,
      3,
      3,
      3,
      3,
      3,
      3,
      3,
      3,
      3,
      3,
      4,
      4,
      4,
      4
    ]
  },
  "casting": {
    "ability": "wis",
    "focus": ["druidic"],
    "kind": "prepared",
    "cantrips": [
      2,
      2,
      2,
      3,
      3,
      3,
      3,
      3,
      3,
      4,
      4,
      4,
      4,
      4,
      4,
      4,
      4,
      4,
      4,
      4
    ],
    "prepared": [
      4,
      5,
      6,
      7,
      9,
      10,
      11,
      12,
      14,
      15,
      16,
      16,
      17,
      17,
      18,
      18,
      19,
      20,
      21,
      22
    ],
    "slots": [
      [
        2
      ],
      [
        3
      ],
      [
        4,
        2
      ],
      [
        4,
        3
      ],
      [
        4,
        3,
        2
      ],
      [
        4,
        3,
        3
      ],
      [
        4,
        3,
        3,
        1
      ],
      [
        4,
        3,
        3,
        2
      ],
      [
        4,
        3,
        3,
        3,
        1
      ],
      [
        4,
        3,
        3,
        3,
        2
      ],
      [
        4,
        3,
        3,
        3,
        2,
        1
      ],
      [
        4,
        3,
        3,
        3,
        2,
        1
      ],
      [
        4,
        3,
        3,
        3,
        2,
        1,
        1
      ],
      [
        4,
        3,
        3,
        3,
        2,
        1,
        1
      ],
      [
        4,
        3,
        3,
        3,
        2,
        1,
        1,
        1
      ],
      [
        4,
        3,
        3,
        3,
        2,
        1,
        1,
        1
      ],
      [
        4,
        3,
        3,
        3,
        2,
        1,
        1,
        1,
        1
      ],
      [
        4,
        3,
        3,
        3,
        3,
        1,
        1,
        1,
        1
      ],
      [
        4,
        3,
        3,
        3,
        3,
        2,
        1,
        1,
        1
      ],
      [
        4,
        3,
        3,
        3,
        3,
        2,
        2,
        1,
        1
      ]
    ]
  },
  "multiclass": {
    "requires": {
      "all": [
        "wis"
      ]
    },
    "armour": [
      "light",
      "shield"
    ],
    "weapons": [],
    "caster": "full"
  },
  "features": [
    {
      "id": "spellcasting",
      "name": "Spellcasting",
      "level": 1,
      "tier": "auto",
      "checked": true,
      "text": "Cast Druid spells using Wisdom; cantrips, prepared spells and spell slots follow the class table. Slots come back on a Long Rest."
    },
    {
      "id": "druidic",
      "name": "Druidic",
      "level": 1,
      "tier": "assist",
      "checked": true,
      "text": "You know Druidic and always have Speak with Animals prepared (applied); hidden messages are the DM's.",
      "grants": {
        "spells": [
          "speak-with-animals"
        ]
      }
    },
    {
      "id": "primal-order",
      "name": "Primal Order",
      "level": 1,
      "tier": "auto",
      "checked": true,
      "text": "Choose Magician or Warden.",
      "options": [
        {
          "id": "magician",
          "name": "Magician",
          "tier": "auto",
          "text": "One extra Druid cantrip, and your Wisdom modifier (at least +1) added to Intelligence (Arcana or Nature) checks.",
          "grants": {
            "cantrips": 1,
            "modifiers": [
              {
                "on": "check",
                "op": "add",
                "value": {
                  "mod": "wis",
                  "min": 1
                },
                "scope": {
                  "skill": "arcana"
                }
              },
              {
                "on": "check",
                "op": "add",
                "value": {
                  "mod": "wis",
                  "min": 1
                },
                "scope": {
                  "skill": "nature"
                }
              }
            ]
          }
        },
        {
          "id": "warden",
          "name": "Warden",
          "tier": "auto",
          "text": "Proficiency with Martial weapons and training with Medium armor.",
          "grants": {
            "proficiency": {
              "weapons": [
                "martial"
              ],
              "armour": [
                "medium"
              ]
            }
          }
        }
      ]
    },
    {
      "id": "wild-shape",
      "name": "Wild Shape",
      "level": 2,
      "tier": "assist",
      "checked": true,
      "text": "As a Bonus Action, take the form of a Beast (CR 1/4 and no Fly Speed at level 2, CR 1/2 at 4, CR 1 with flying at 8) for hours equal to half your Druid level, gaining Temporary Hit Points equal to your Druid level; a Bonus Action with no form leaves it. The form ends if you are Incapacitated or drop to 0 Hit Points. You keep your Hit Points, mental scores, features and proficiencies (applied). Which forms you know (4, 6 or 8) and what happens to your equipment are the DM's.",
      "uses": {
        "max": {
          "column": "wild-shape"
        },
        "recharge": "long",
        "short": 1
      },
      "grants": {
        "action": {
          "time": "bonus",
          "target": {
            "self": true
          },
          "form": {
            "types": [
              "beast"
            ],
            "maxCr": {
              "byLevel": {
                "2": 0.25,
                "4": 0.5,
                "8": 1
              }
            },
            "fly": {
              "byLevel": {
                "2": 0,
                "8": 1
              }
            },
            "hours": {
              "byLevel": {
                "2": 1,
                "4": 2,
                "6": 3,
                "8": 4,
                "10": 5,
                "12": 6,
                "14": 7,
                "16": 8,
                "18": 9,
                "20": 10
              }
            },
            "tempHp": {
              "perLevel": 1
            }
          }
        }
      }
    },
    {
      "id": "wild-companion",
      "name": "Wild Companion",
      "level": 2,
      "tier": "auto",
      "checked": true,
      "text": "As a Magic action, spend a spell slot or a use of Wild Shape (you choose which) to cast Find Familiar without Material components. The familiar is Fey and disappears when you finish a Long Rest, in your pocket dimension too. What Find Familiar itself leaves to the DM (its telepathy, seeing through its eyes) stays the spell's.",
      "grants": {
        "freeCast": {
          "spells": [
            "find-familiar"
          ],
          "time": "action",
          "cost": {
            "slot": true,
            "uses": "wild-shape"
          },
          "types": [
            "fey"
          ],
          "ends": [
            "longRest"
          ],
          "components": "none"
        }
      }
    },
    {
      "id": "ability-score-improvement-4",
      "name": "Ability Score Improvement",
      "level": 4,
      "tier": "auto",
      "feat": "any",
      "checked": true,
      "text": "Take the Ability Score Improvement feat or another feat you qualify for (the sheet's feats). Without one, the scores entered on the sheet are taken as they stand."
    },
    {
      "id": "ability-score-improvement-8",
      "name": "Ability Score Improvement",
      "level": 8,
      "tier": "auto",
      "feat": "any",
      "checked": true,
      "text": "Take the Ability Score Improvement feat or another feat you qualify for (the sheet's feats). Without one, the scores entered on the sheet are taken as they stand."
    },
    {
      "id": "ability-score-improvement-12",
      "name": "Ability Score Improvement",
      "level": 12,
      "tier": "auto",
      "feat": "any",
      "checked": true,
      "text": "Take the Ability Score Improvement feat or another feat you qualify for (the sheet's feats). Without one, the scores entered on the sheet are taken as they stand."
    },
    {
      "id": "ability-score-improvement-16",
      "name": "Ability Score Improvement",
      "level": 16,
      "tier": "auto",
      "feat": "any",
      "checked": true,
      "text": "Take the Ability Score Improvement feat or another feat you qualify for (the sheet's feats). Without one, the scores entered on the sheet are taken as they stand."
    },
    {
      "id": "wild-resurgence",
      "name": "Wild Resurgence",
      "level": 5,
      "tier": "auto",
      "checked": true,
      "text": "Once on each of your turns, with no Wild Shape uses left, expend a spell slot (no action) to give yourself one use. You can also expend one use of Wild Shape (no action) to give yourself a level 1 spell slot, once per Long Rest.",
      "uses": {
        "max": 1,
        "recharge": "long"
      },
      "grants": {
        "swap": [
          {
            "id": "slot-for-shape",
            "give": {
              "slot": true
            },
            "get": {
              "resource": "wild-shape"
            },
            "onlyEmpty": true,
            "per": "turn"
          },
          {
            "id": "shape-for-slot",
            "give": {
              "resource": "wild-shape"
            },
            "get": {
              "slot": 1
            },
            "per": "use"
          }
        ]
      }
    },
    {
      "id": "elemental-fury",
      "name": "Elemental Fury",
      "level": 7,
      "tier": "auto",
      "checked": true,
      "text": "Choose Potent Spellcasting or Primal Strike.",
      "options": [
        {
          "id": "potent-spellcasting",
          "name": "Potent Spellcasting",
          "tier": "auto",
          "text": "Add your Wisdom modifier to the damage your Druid cantrips deal.",
          "grants": {
            "modifiers": [
              {
                "on": "damage.dealt",
                "op": "add",
                "value": {
                  "mod": "wis"
                },
                "when": [
                  "spell.cantrip"
                ]
              }
            ]
          }
        },
        {
          "id": "primal-strike",
          "name": "Primal Strike",
          "tier": "auto",
          "text": "Once on each of your turns when you hit with a weapon or a Beast form's attack, deal an extra 1d8 (2d8 from level 15) Cold, Fire, Lightning or Thunder damage; the engine picks the type that hurts the target most.",
          "grants": {
            "modifiers": [
              {
                "on": "damage.dealt",
                "op": "add",
                "value": {
                  "byLevel": {
                    "7": "1d8",
                    "15": "2d8"
                  }
                },
                "types": [
                  "cold",
                  "fire",
                  "lightning",
                  "thunder"
                ],
                "once": "turn",
                "when": [
                  "attack.hit",
                  "attack.weapon"
                ]
              }
            ]
          }
        }
      ]
    },
    {
      "id": "improved-elemental-fury",
      "name": "Improved Elemental Fury",
      "level": 15,
      "tier": "assist",
      "checked": true,
      "text": "Primal Strike becomes 2d8 (applied through Elemental Fury). With Potent Spellcasting, a Druid cantrip with a range of 10 feet or more reaches 300 feet farther: the engine does not change spell ranges, so the DM allows it."
    },
    {
      "id": "beast-spells",
      "name": "Beast Spells",
      "level": 18,
      "tier": "manual",
      "checked": true,
      "text": "Cast spells in Wild Shape, except those with costly or consumed Material components."
    },
    {
      "id": "epic-boon",
      "name": "Epic Boon",
      "level": 19,
      "tier": "auto",
      "feat": "any",
      "checked": true,
      "text": "Gain an Epic Boon feat or another feat you qualify for (Boon of Dimensional Travel is suggested). Without one, nothing is added."
    },
    {
      "id": "archdruid",
      "name": "Archdruid",
      "level": 20,
      "tier": "manual",
      "checked": true,
      "text": "Regain a Wild Shape use on Initiative when you have none; convert Wild Shape uses into a spell slot once per Long Rest; age slowly."
    }
  ],
  "subclass": {
    "id": "land",
    "name": "Circle of the Land",
    "source": "SRD 5.2.1",
    "checked": true,
    "text": "Druids who guard ancient knowledge of the land.",
    "features": [
      {
        "id": "circle-of-the-land-spells",
        "name": "Circle of the Land Spells",
        "level": 3,
        "tier": "manual",
        "checked": true,
        "text": "After each Long Rest choose arid, polar, temperate or tropical land; that land's circle spells for your level are prepared. Enter them as prepared spells; the DM checks them."
      },
      {
        "id": "lands-aid",
        "name": "Land's Aid",
        "level": 3,
        "tier": "manual",
        "checked": true,
        "text": "As a Magic action, spend Wild Shape: creatures of your choice in a 10-foot Sphere within 60 feet make a Constitution save or take 2d6 Necrotic (half on success), and one creature there regains 2d6 Hit Points (3d6 at 10, 4d6 at 14). The engine spends the use; the DM applies it.",
        "grants": {
          "action": {
            "time": "action",
            "cost": {
              "resource": "wild-shape"
            },
            "target": {
              "self": true
            },
            "effects": [
              {
                "manual": "Land's Aid: creatures of your choice in a 10-foot Sphere within 60 feet make a Constitution save against your spell save DC, taking the damage on a failure and half on a success; one creature of your choice there regains the same dice in Hit Points."
              }
            ]
          }
        }
      },
      {
        "id": "natural-recovery",
        "name": "Natural Recovery",
        "level": 6,
        "tier": "assist",
        "checked": true,
        "text": "When you finish a Short Rest, recover spell slots with a combined level up to half your Druid level (rounded up), none of level 6 or higher, once per Long Rest (applied at the Short Rest). Casting one Circle spell without a slot once per Long Rest is the DM's.",
        "uses": {
          "max": 1,
          "recharge": "long"
        },
        "grants": {
          "recover": {
            "levels": "half-up",
            "max": 5
          }
        }
      },
      {
        "id": "natures-ward",
        "name": "Nature's Ward",
        "level": 10,
        "tier": "auto",
        "checked": true,
        "text": "Immune to Poisoned, and Resistance to the damage type of your current land: Arid Fire, Polar Cold, Temperate Lightning, Tropical Poison. Set the land here when you change it after a Long Rest.",
        "grants": {
          "conditionImmune": [
            "poisoned"
          ]
        },
        "options": [
          {
            "id": "arid",
            "name": "Arid",
            "tier": "auto",
            "text": "Resistance to Fire.",
            "grants": {
              "resist": [
                "fire"
              ]
            }
          },
          {
            "id": "polar",
            "name": "Polar",
            "tier": "auto",
            "text": "Resistance to Cold.",
            "grants": {
              "resist": [
                "cold"
              ]
            }
          },
          {
            "id": "temperate",
            "name": "Temperate",
            "tier": "auto",
            "text": "Resistance to Lightning.",
            "grants": {
              "resist": [
                "lightning"
              ]
            }
          },
          {
            "id": "tropical",
            "name": "Tropical",
            "tier": "auto",
            "text": "Resistance to Poison.",
            "grants": {
              "resist": [
                "poison"
              ]
            }
          }
        ]
      },
      {
        "id": "natures-sanctuary",
        "name": "Nature's Sanctuary",
        "level": 14,
        "tier": "manual",
        "checked": true,
        "text": "As a Magic action, spend Wild Shape for a 15-foot Cube of spectral trees within 120 feet for 1 minute: you and allies there have Half Cover and allies gain your Nature's Ward Resistance. The engine spends the use; an area that changes things while a creature is in it is not built, so the DM applies it.",
        "grants": {
          "action": {
            "time": "action",
            "cost": {
              "resource": "wild-shape"
            },
            "target": {
              "self": true
            },
            "effects": [
              {
                "manual": "Nature's Sanctuary: a 15-foot Cube within 120 feet for 1 minute; you and your allies in it have Half Cover, and your allies gain your Nature's Ward Resistance. A Bonus Action moves it up to 60 feet."
              }
            ]
          }
        }
      }
    ]
  }
};
