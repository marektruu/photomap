"use strict";

const assert = require("node:assert/strict");
const { test } = require("node:test");
const { nearestOnLine, nearestRoad } = require("../geo.js");

const metresPerDegree = 6371000 * Math.PI / 180;
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 0.001, `${actual} ≈ ${expected}`);

test("projects onto a segment and measures the offset along it", () => {
  const result = nearestOnLine({ lon: 0.01, lat: 0.005 }, [[0, 0], [0.02, 0]]);
  close(result.distance, 0.005 * metresPerDegree);
  close(result.along, 0.01 * metresPerDegree);
});

test("clamps to either endpoint and gives zero at the endpoint", () => {
  const line = [[0, 0], [0.01, 0]];
  assert.deepEqual(nearestOnLine({ lon: 0, lat: 0 }, line), { distance: 0, along: 0 });
  close(nearestOnLine({ lon: -0.01, lat: 0 }, line).along, 0);
  close(nearestOnLine({ lon: 0.02, lat: 0 }, line).along, 0.01 * metresPerDegree);
  close(nearestOnLine({ lon: 0.01, lat: 0 }, line).distance, 0);
});

test("handles a repeated point, an empty line and a one-point line", () => {
  const p = { lon: 24.7, lat: 59.4 };
  assert.equal(nearestOnLine(p, []), null);
  assert.deepEqual(nearestOnLine(p, [[p.lon, p.lat]]), { distance: 0, along: 0 });
  assert.deepEqual(nearestOnLine(p, [[p.lon, p.lat], [p.lon, p.lat]]), { distance: 0, along: 0 });
});

test("chooses the nearer of two roads and adds the length of preceding segments", () => {
  const far = { number: 1, name: "Kaugem", startMetres: 0, coordinates: [[0, 0.04], [0.02, 0.04]] };
  const near = { number: 2, name: "Lähem", startMetres: 1000, coordinates: [[0, 0], [0.01, 0], [0.01, 0.02]] };
  const p = { lon: 0.01, lat: 0.005 };
  const result = nearestRoad(p, [far, near]);
  assert.equal(result.number, 2);
  assert.equal(result.name, "Lähem");
  close(result.distance, 0);
  close(result.along, 0.015 * metresPerDegree);
  close(result.roadMetres, 1000 + result.along);
  assert.equal(nearestRoad(p, [{ ...near, startMetres: null }]).roadMetres, null);
});

test("uses spherical distances at high latitudes and over long distances", () => {
  const result = nearestOnLine({ lon: 0, lat: 60 }, [[-40, 0], [40, 0]]);
  close(result.distance, 60 * metresPerDegree);
  close(result.along, 40 * metresPerDegree);
});
