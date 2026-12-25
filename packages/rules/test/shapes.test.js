// The shapes and the JSON Schema made from them (docs/specs/homebrew.md, Decision 6, stage B2).
import assert from "node:assert/strict";
import { test } from "node:test";
import { CONTENT, PACKS } from "../src/content/index.js";
import { HOMEBREW_ENTRY_KINDS, STEPS, lintEntry, lintKeys } from "../src/content/schema.js";
import { KIND_NAMES, REQUIRED, schemaOf, shapesOf } from "../src/content/shapes.js";

const SRD = PACKS[0];
// The SRD's subclasses live inside its classes; a pack states each with its class.
const ENTRIES = Object.fromEntries(HOMEBREW_ENTRY_KINDS.map((k) => [k, k === "subclasses" ? SRD.classes.map((c) => ({ ...c.subclass, class: c.id })) : SRD[k]]));
const lint = (kind, e) => lintEntry(kind, e, { strict: false, keys: true, srd: CONTENT });

// A validator of the keywords the schema uses, and no others (a test below holds the schema to them).
const KEYWORDS = ["$schema", "$comment", "title", "description", "$defs", "$ref", "anyOf", "type", "const", "enum", "pattern", "minLength", "maxLength", "minimum", "maximum", "multipleOf", "items", "properties", "required", "additionalProperties"];
const typeOf = (v) => (Array.isArray(v) ? "array" : v === null ? "null" : typeof v);
function check(s, v, root, path = "") {
  if (s.$ref) { const d = root.$defs[s.$ref.slice("#/$defs/".length)]; assert.ok(d, `no such definition: ${s.$ref}`); return check(d, v, root, path); }
  if (s.anyOf) { const all = s.anyOf.map((x) => check(x, v, root, path)); return all.some((e) => !e.length) ? [] : [`${path}: fits none (${all.flat().slice(0, 6).join("; ")})`]; }
  const out = [];
  if (s.type && !(s.type === "integer" ? Number.isInteger(v) : typeOf(v) === s.type)) return [`${path}: not ${s.type}`];
  if ("const" in s && v !== s.const) out.push(`${path}: not ${s.const}`);
  if (s.enum && !s.enum.includes(v)) out.push(`${path}: ${JSON.stringify(v)} is not listed`);
  if (s.pattern && !new RegExp(s.pattern, "u").test(v)) out.push(`${path}: ${JSON.stringify(v)} does not match`);
  if (s.minLength !== undefined && v.length < s.minLength) out.push(`${path}: too short`);
  if (s.maxLength !== undefined && v.length > s.maxLength) out.push(`${path}: too long`);
  if (s.minimum !== undefined && v < s.minimum) out.push(`${path}: ${v} is below ${s.minimum}`);
  if (s.maximum !== undefined && v > s.maximum) out.push(`${path}: ${v} is above ${s.maximum}`);
  if (s.multipleOf !== undefined && !Number.isInteger(v / s.multipleOf)) out.push(`${path}: ${v} is not a multiple of ${s.multipleOf}`);
  if (s.items && Array.isArray(v)) v.forEach((x, i) => out.push(...check(s.items, x, root, `${path}[${i}]`)));
  if (typeOf(v) === "object") {
    for (const k of s.required ?? []) if (!(k in v)) out.push(`${path}: no ${k}`);
    for (const [k, x] of Object.entries(v)) {
      if (s.properties && Object.hasOwn(s.properties, k)) out.push(...check(s.properties[k], x, root, `${path}.${k}`));
      else if (s.additionalProperties === false) out.push(`${path}: ${k} is not allowed`);
      else if (s.additionalProperties) out.push(...check(s.additionalProperties, x, root, `${path}.${k}`));
    }
  }
  return out;
}
const SCHEMAS = Object.fromEntries(HOMEBREW_ENTRY_KINDS.map((k) => [k, schemaOf(k)]));
const fits = (kind, e) => check(SCHEMAS[kind], e, SCHEMAS[kind]);

test("every SRD entry of every kind validates against its schema", () => {
  for (const kind of HOMEBREW_ENTRY_KINDS) {
    assert.ok(ENTRIES[kind].length, kind);
    for (const e of ENTRIES[kind]) assert.deepEqual(fits(kind, e), [], `${kind}/${e.id}`);
  }
});

test("the whole SRD validates against the pack schema", () => {
  const s = schemaOf();
  const doc = { format: "hextable-pack", v: 1, pack: { id: "x" }, ...ENTRIES };
  assert.deepEqual(check(s, doc, s), []);
  assert.notDeepEqual(check(s, { ...doc, classes: [] }, s), []);
});

test("every key the linter's walk meets in an SRD entry is a field of that shape", () => {
  for (const kind of HOMEBREW_ENTRY_KINDS) {
    const shapes = shapesOf(kind);
    for (const e of ENTRIES[kind]) lintKeys(kind, e, () => {}, (shape, key, value, path) => {
      if (shape.endsWith("[]") || shape === "open" || shape === "states" || !shapes[shape]) return;
      assert.ok(shapes[shape].map || Object.hasOwn(shapes[shape].fields, key), `${kind}/${e.id}: ${shape}.${key} at ${path}`);
    });
  }
});

test("each required field of a kind is one the linter asks for", () => {
  for (const kind of HOMEBREW_ENTRY_KINDS) for (const key of REQUIRED[kind]) {
    assert.equal(shapesOf(kind)[kind].fields[key]?.required, true, `${kind}.${key}`);
    for (const e of ENTRIES[kind]) {
      const less = { ...e }; delete less[key];
      assert.notDeepEqual(lint(kind, less), [], `${kind}/${e.id} without ${key}`);
      assert.notDeepEqual(fits(kind, less), [], `${kind}/${e.id} without ${key} (schema)`);
    }
  }
});

test("a bad value of a closed list fails the schema, and the linter says so too", () => {
  for (const kind of HOMEBREW_ENTRY_KINDS) {
    const fields = Object.entries(shapesOf(kind)[kind].fields).filter(([, f]) => f.enum);
    assert.ok(fields.length || kind === "subclasses", kind);
    for (const [key, f] of fields) {
      const e = ENTRIES[kind].find((x) => x[key] !== undefined);
      if (!e) continue;
      const bad = { ...e, [key]: f.type === "s[]" ? ["nonsense"] : "nonsense" };
      assert.notDeepEqual(fits(kind, bad), [], `${kind}.${key} (schema)`);
      assert.notDeepEqual(lint(kind, bad), [], `${kind}.${key} (linter)`);
    }
  }
});

test("a mutated step is refused: an unknown key, an unknown damage type, dice that are not dice", () => {
  const spell = SRD.spells.find((x) => x.id === "fireball");
  const mutate = (f) => { const e = structuredClone(spell); f(e.effects[0]); return e; };
  for (const bad of [
    mutate((st) => { st.glow = true; }),
    mutate((st) => { st.save = "luck"; }),
    mutate((st) => { st.onFail[0].type = "sonic"; }),
    mutate((st) => { st.onFail[0].damage = "x"; }),
  ]) {
    assert.notDeepEqual(fits("spells", bad), []);
    assert.notDeepEqual(lint("spells", bad), []);
  }
});

test("the schema says it is structural, uses only known keywords and every reference resolves", () => {
  for (const kind of [undefined, ...HOMEBREW_ENTRY_KINDS]) {
    const s = schemaOf(kind);
    assert.equal(s.$schema, "https://json-schema.org/draft/2020-12/schema");
    assert.match(s.$comment, /structural/);
    const walk = (x) => {
      for (const k of Object.keys(x)) assert.ok(KEYWORDS.includes(k), `${kind}: ${k}`);
      if (x.$ref) assert.ok(s.$defs[x.$ref.slice("#/$defs/".length)], `${kind}: ${x.$ref}`);
      for (const d of Object.values(x.$defs ?? {})) walk(d);
      for (const d of Object.values(x.properties ?? {})) walk(d);
      for (const d of x.anyOf ?? []) walk(d);
      if (x.items) walk(x.items);
      if (x.additionalProperties) walk(x.additionalProperties);
    };
    walk(s);
  }
});

test("steps nest: a spell's shapes hold every step kind, and singular names work", () => {
  const shapes = shapesOf("spell");
  for (const k of STEPS) assert.ok(shapes[`step.${k}`]?.fields[k], k);
  assert.equal(shapes["step.save"].fields.onFail.list, "steps");
  assert.equal(shapes.spells.fields.effects.list, "steps");
  for (const [name, kind] of Object.entries(KIND_NAMES)) assert.equal(schemaOf(name).title, schemaOf(kind).title);
  assert.throws(() => schemaOf("class"), /unknown kind/);
  assert.throws(() => schemaOf("__proto__"), /unknown kind/);
});
