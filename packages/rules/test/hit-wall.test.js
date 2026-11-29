// hitWall (#976, DEBT W72): an attack at a map wall, built to docs/specs/rules-expansion.md, C2 "Build notes (hitWall)". Every game test goes through apply().
import assert from "node:assert/strict";
import { test } from "node:test";
import { HIT_ON, nearestSegment } from "../src/walls.js";

const seg = (id, a, b) => ({ id, kind: "wall", a, b });

test("nearest wall: the segment passing nearest the point, within 2.5 feet, the first of a tie, none if none is near", () => {
  const list = [seg("far", [0, 20], [10, 20]), seg("near", [0, 2], [10, 2]), seg("twin", [0, 2], [10, 2])];
  assert.equal(HIT_ON, 2.5);
  assert.equal(nearestSegment(list, [5, 0]).seg.id, "near", "the nearest, and the earlier of two that tie");
  assert.equal(nearestSegment(list, [5, 0]).d, 2);
  assert.equal(nearestSegment(list, [5, -0.4]).seg.id, "near");
  assert.equal(nearestSegment(list, [5, -0.6]), null, "2.6 feet away is not within 2.5");
  assert.equal(nearestSegment(list, [5, -0.5]).seg.id, "near", "2.5 feet exactly is");
  assert.equal(nearestSegment(list, [30, 2]), null, "past the end the distance is to the end point");
  assert.equal(nearestSegment(list, [12, 2]).seg.id, "near", "2 feet past the end is near the end point");
  assert.equal(nearestSegment([], [0, 0]), null);
  assert.equal(nearestSegment(list, [5, 18], 5).seg.id, "far", "a wider window can be asked for");
});
