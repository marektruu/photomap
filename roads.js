"use strict";

const PhotoMapRoads = (() => {
  const WFS = "https://teeregister.mnt.ee/290424/wfs";
  const CELLS_PER_DEGREE = 50;
  const TTL = 30 * 24 * 60 * 60 * 1000;
  const PAGE_SIZE = 2000;
  const MIN_ZOOM = 13;
  const cell = degrees => Math.floor(degrees * CELLS_PER_DEGREE);

  function tilesFor(south, west, north, east) {
    const tiles = [];
    for (let y = cell(south); y <= cell(north); y++) {
      for (let x = cell(west); x <= cell(east); x++) {
        tiles.push({
          key: `${y}:${x}`,
          bbox: [y, x, y + 1, x + 1].map(n => n / CELLS_PER_DEGREE),
        });
      }
    }
    return tiles;
  }

  const tilesNear = ({ lat, lon }) => {
    const step = 1 / CELLS_PER_DEGREE;
    return tilesFor(lat - step, lon - step, lat + step, lon + step);
  };

  async function fetchTile(tile, signal) {
    // Teeregister expects latitude first in the EPSG:4326 bbox and returns GeoJSON [lon, lat].
    const params = new URLSearchParams({
      service: "WFS", version: "2.0.0", request: "GetFeature", typeNames: "ms:teeosa",
      outputFormat: "application/json; subtype=geojson", srsName: "EPSG:4326",
      bbox: tile.bbox.join(",") + ",EPSG:4326", count: PAGE_SIZE, sortBy: "oid",
    });
    const roads = new Map();
    for (let start = 0; ; start += PAGE_SIZE) {
      if (start) params.set("startIndex", start);
      const response = await fetch(WFS + "?" + params, { signal, redirect: "error" });
      if (!response.ok) throw new Error("WFS " + response.status);
      const data = await response.json();
      if (data.type !== "FeatureCollection" || !Array.isArray(data.features)) {
        throw new Error("Vigane WFS-vastus");
      }
      const previousSize = roads.size;
      for (const feature of data.features) {
        const { geometry, properties: p = {} } = feature;
        if (geometry?.type !== "LineString" || !geometry.coordinates.length) continue;
        const key = String(p.oid ?? feature.id ?? JSON.stringify(geometry.coordinates));
        roads.set(key, {
          key, coordinates: geometry.coordinates, number: p.tee_number, name: p.nimi,
          startMetres: p.m_aadress == null || p.m_aadress === "" || !Number.isFinite(Number(p.m_aadress))
            ? null : Number(p.m_aadress),
        });
      }
      if (data.features.length < PAGE_SIZE) return [...roads.values()];
      if (roads.size === previousSize) throw new Error("WFS kordas sama lehekülge");
    }
  }

  function create(db) {
    const memory = new Map();
    const pending = new Map();
    const queue = [];
    let active = 0;

    function remember(key, record) {
      memory.delete(key);
      memory.set(key, record);
      if (memory.size > 192) memory.delete(memory.keys().next().value);
      return record;
    }

    async function cached(tile) {
      const found = memory.get(tile.key) || await db.get("roads", tile.key).catch(() => null);
      return found ? remember(tile.key, found) : null;
    }

    async function work(job) {
      const { tile, controller } = job;
      const record = await cached(tile);
      if (record && Date.now() - record.saved < TTL) return { roads: record.roads };
      if (controller.signal.aborted) return {};
      const timeout = setTimeout(() => controller.abort(), 15000);
      try {
        const roads = await fetchTile(tile, controller.signal);
        const fresh = remember(tile.key, { saved: Date.now(), roads });
        await db.put("roads", tile.key, fresh).catch(() => {});
        return { roads };
      } catch {
        return { roads: record?.roads, failed: true };
      } finally {
        clearTimeout(timeout);
      }
    }

    function pump() {
      while (active < 2 && queue.length) {
        const job = queue.shift();
        if (!job.listeners.size) continue;
        active++;
        work(job).then(result => {
          if (pending.get(job.tile.key) === job) pending.delete(job.tile.key);
          for (const listener of job.listeners) listener(result);
        }).finally(() => { active--; pump(); });
      }
    }

    function request(tile, signal) {
      if (signal?.aborted) return Promise.resolve({});
      let job = pending.get(tile.key);
      if (!job) {
        job = { tile, controller: new AbortController(), listeners: new Set() };
        pending.set(tile.key, job);
        queue.push(job);
      }
      return new Promise(resolve => {
        const finish = result => {
          signal?.removeEventListener("abort", cancel);
          job.listeners.delete(finish);
          resolve(result);
        };
        const cancel = () => {
          finish({});
          if (job.listeners.size) return;
          if (pending.get(tile.key) === job) pending.delete(tile.key);
          job.controller.abort();
        };
        job.listeners.add(finish);
        signal?.addEventListener("abort", cancel, { once: true });
        pump();
      });
    }

    return { cached, request };
  }

  function unique(groups) {
    const roads = new Map();
    for (const group of groups) {
      for (const road of group?.roads ?? []) roads.set(road.key, road);
    }
    return [...roads.values()];
  }

  return { create, tilesFor, tilesNear, unique, MIN_ZOOM, TTL };
})();
