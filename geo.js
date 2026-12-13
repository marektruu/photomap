"use strict";

const PhotoMapGeo = (() => {
  const RADIUS = 6371000;
  const RAD = Math.PI / 180;
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [
    a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0],
  ];
  const length = a => Math.hypot(...a);
  const angle = (a, b) => Math.atan2(length(cross(a, b)), dot(a, b));
  const vector = ([lon, lat]) => [
    Math.cos(lat * RAD) * Math.cos(lon * RAD),
    Math.cos(lat * RAD) * Math.sin(lon * RAD),
    Math.sin(lat * RAD),
  ];

  function nearestOnLine(point, coordinates) {
    if (!coordinates.length) return null;
    const p = vector([point.lon, point.lat]);
    let a = vector(coordinates[0]);
    let best = { distance: angle(p, a) * RADIUS, along: 0 };
    let along = 0;
    const consider = (q, offset) => {
      const distance = angle(p, q) * RADIUS;
      if (distance < best.distance) best = { distance, along: offset };
    };

    for (const coordinate of coordinates.slice(1)) {
      const b = vector(coordinate);
      const normal = cross(a, b);
      const size = length(normal);
      const segment = Math.atan2(size, dot(a, b));
      if (size > 1e-15) {
        // Project onto the great circle and check whether the foot is on the minor arc.
        const n = normal.map(value => value / size);
        const height = dot(p, n);
        const foot = p.map((value, i) => value - height * n[i]);
        const offset = Math.atan2(dot(cross(a, foot), n), dot(a, foot));
        if (length(foot) > 1e-15 && offset > 0 && offset < segment) {
          consider(foot, along + offset * RADIUS);
        }
      }
      along += segment * RADIUS;
      consider(b, along);
      a = b;
    }
    return best;
  }

  function nearestRoad(point, roads) {
    let best = null;
    for (const road of roads) {
      const hit = nearestOnLine(point, road.coordinates);
      if (hit && (!best || hit.distance < best.distance)) {
        best = {
          ...hit, number: road.number, name: road.name,
          roadMetres: road.startMetres === null ? null : road.startMetres + hit.along,
        };
      }
    }
    return best;
  }

  return { nearestOnLine, nearestRoad };
})();

if (typeof module !== "undefined") module.exports = PhotoMapGeo;
