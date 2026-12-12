"use strict";
/* PhotoMap PWA – pildid kaardil, Bezier-trajektoorid, kaugused, Google Drive. */

const MAX_SIDE = 1600;      // pildi pikim külg sessiooniandmetes (px)
const JPEG_Q = 0.8;
const R_EARTH = 6371000;
const SCOPE = "https://www.googleapis.com/auth/drive.file";
const SUFFIX = ".photomap.json";

const $ = s => document.querySelector(s);
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : "id-" + Date.now() + "-" + Math.random().toString(16).slice(2));
const fmtM = m => (m >= 1000 ? (m / 1000).toFixed(2) + " km" : m.toFixed(1) + " m");

/* ---------- IndexedDB ---------- */
const DB = (() => {
  let dbp;
  const open = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open("photomap", 1);
    r.onupgradeneeded = () => { r.result.createObjectStore("meta"); r.result.createObjectStore("img"); };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const tx = async (store, mode, fn) => {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => res(req && req.result);
      t.onerror = () => rej(t.error);
    });
  };
  return {
    get: (s, k) => tx(s, "readonly", o => o.get(k)),
    put: (s, k, v) => tx(s, "readwrite", o => o.put(v, k)),
    del: (s, k) => tx(s, "readwrite", o => o.delete(k)),
    clear: s => tx(s, "readwrite", o => o.clear()),
  };
})();

/* ---------- Andmed ---------- */
const DEFAULT_COLORS = ["#FF3B30", "#FF9500", "#FFCC00", "#34C759", "#0A84FF", "#AF52DE", "#FF2D55", "#8E8E93"];
const newSession = () => ({
  name: "Sessioon",
  photos: [],       // {id, coord:{lat,lon}, heading, date, comment, colorID}
  colorCodes: DEFAULT_COLORS.map(hex => ({ id: uid(), hex, name: "" })),
  trajectories: [], // {id, name, nodes:[{anchor:{lat,lon}, handleOut:{lat,lon}}]}
});
let session = newSession();
const thumbs = new Map();   // photoId -> dataURL

let saveT;
const save = () => { clearTimeout(saveT); saveT = setTimeout(() => DB.put("meta", "session", session), 300); };
const photoById = id => session.photos.find(p => p.id === id);
const colorOf = p => session.colorCodes.find(c => c.id === p.colorID);

/* ---------- Geomeetria ---------- */
const handleIn = n => ({ lat: 2 * n.anchor.lat - n.handleOut.lat, lon: 2 * n.anchor.lon - n.handleOut.lon });
const bez = (a, b, c, d, t) => { const u = 1 - t; return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d; };

function samples(nodes, n = 40) {
  if (!nodes.length) return [];
  if (nodes.length === 1) return [nodes[0].anchor];
  const out = [nodes[0].anchor];
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = nodes[i], b = nodes[i + 1], p0 = a.anchor, p1 = a.handleOut, p2 = handleIn(b), p3 = b.anchor;
    for (let k = 1; k <= n; k++) {
      const t = k / n;
      out.push({ lat: bez(p0.lat, p1.lat, p2.lat, p3.lat, t), lon: bez(p0.lon, p1.lon, p2.lon, p3.lon, t) });
    }
  }
  return out;
}
const planar = (c, o) => {
  const k = Math.PI / 180;
  return [(c.lon - o.lon) * k * Math.cos(o.lat * k) * R_EARTH, (c.lat - o.lat) * k * R_EARTH];
};
function trajLength(t) {
  const s = samples(t.nodes);
  let L = 0;
  for (let i = 0; i < s.length - 1; i++) { const d = planar(s[i + 1], s[i]); L += Math.hypot(d[0], d[1]); }
  return L;
}
function metricsFor(photo) {
  let best = null;
  for (const t of session.trajectories) {
    if (t.nodes.length < 2) continue;
    const pts = samples(t.nodes).map(c => planar(c, photo.coord));   // foto = (0,0)
    let cum = 0;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
      const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy, seg = Math.sqrt(len2);
      const s = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
      const qx = ax + dx * s, qy = ay + dy * s, dist = Math.hypot(qx, qy);
      if (!best || dist < best.distance) best = { name: t.name, distance: dist, along: cum + s * seg };
      cum += seg;
    }
  }
  return best;
}

/* ---------- Kaart ---------- */
const map = L.map("map", { zoomControl: false, attributionControl: true }).setView([58.378, 26.729], 14);
const osm = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 19, attribution: "© OpenStreetMap" });
const sat = L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
  { maxZoom: 19, attribution: "Esri World Imagery" });
let satOn = true;
sat.addTo(map);
$("#b-layer").onclick = () => { satOn = !satOn; if (satOn) { map.removeLayer(osm); sat.addTo(map); } else { map.removeLayer(sat); osm.addTo(map); } };

const photoLayer = L.layerGroup().addTo(map);
const trajLayer = L.layerGroup().addTo(map);
const draftLayer = L.layerGroup().addTo(map);
let meMarker = null, meAcc = null;

function markerHtml(p) {
  const c = colorOf(p), col = c ? c.hex : "#ffffff";
  const cone = p.heading == null ? "" :
    `<svg viewBox="0 0 100 100" style="transform:rotate(${p.heading}deg)"><polygon points="50,0 64,28 36,28" fill="${col}" fill-opacity=".9" stroke="#000" stroke-opacity=".5"/></svg>`;
  const img = thumbs.get(p.id);
  return `<div class="pm">${cone}<div class="thumb" style="border-color:${col};${img ? `background-image:url(${img})` : ""}"></div></div>`;
}
function renderPhotos() {
  photoLayer.clearLayers();
  for (const p of session.photos) {
    const m = L.marker([p.coord.lat, p.coord.lon], {
      icon: L.divIcon({ html: markerHtml(p), className: "", iconSize: [100, 100], iconAnchor: [50, 50] }),
    });
    m.on("click", () => openPhoto(p.id));
    m.addTo(photoLayer);
  }
}
function renderTrajs() {
  trajLayer.clearLayers();
  for (const t of session.trajectories) {
    if (t.nodes.length >= 2) L.polyline(samples(t.nodes).map(c => [c.lat, c.lon]), { color: "#00c8ff", weight: 4, interactive: false }).addTo(trajLayer);
    if (t.nodes[0]) {
      L.circleMarker([t.nodes[0].anchor.lat, t.nodes[0].anchor.lon], { radius: 7, color: "#fff", weight: 2, fillColor: "#00c8ff", fillOpacity: 1 })
        .bindTooltip(esc(t.name), { permanent: true, direction: "right", className: "tlabel", offset: [8, 0] }).addTo(trajLayer);
    }
  }
}
const renderAll = () => { renderPhotos(); renderTrajs(); };

/* ---------- Asukoht ja suund ---------- */
let pos = null, heading = null;
function startGeo() {
  if (!navigator.geolocation) return toast("Asukoht pole selles brauseris saadaval");
  navigator.geolocation.watchPosition(p => {
    const first = !pos;
    pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy };
    const ll = [pos.lat, pos.lon];
    if (!meMarker) {
      meAcc = L.circle(ll, { radius: pos.acc, color: "#0a84ff", weight: 1, fillOpacity: .12, interactive: false }).addTo(map);
      meMarker = L.circleMarker(ll, { radius: 8, color: "#fff", weight: 3, fillColor: "#0a84ff", fillOpacity: 1, interactive: false }).addTo(map);
    } else { meMarker.setLatLng(ll); meAcc.setLatLng(ll).setRadius(pos.acc); }
    if (first && !session.photos.length) map.setView(ll, 17);
  }, e => toast("Asukoht: " + e.message), { enableHighAccuracy: true, maximumAge: 2000 });
}
function onOrientation(e) {
  if (e.webkitCompassHeading != null) heading = e.webkitCompassHeading;           // iOS
  else if (e.absolute && e.alpha != null) heading = (360 - e.alpha) % 360;        // Android
}
async function startCompass() {
  try {
    if (typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function") {
      const r = await DeviceOrientationEvent.requestPermission();
      if (r !== "granted") return toast("Kompassi luba puudub – suund jääb salvestamata");
    }
    window.addEventListener("deviceorientation", onOrientation, true);
    window.addEventListener("deviceorientationabsolute", onOrientation, true);
  } catch (e) { toast("Kompass: " + e.message); }
}
$("#b-locate").onclick = () => { if (pos) map.setView([pos.lat, pos.lon], Math.max(map.getZoom(), 17)); else toast("Asukohta pole veel"); };

/* ---------- Pildistamine ---------- */
let snap = null;
$("#shutter").onclick = () => {
  if (!pos) return toast("Ootan GPS-i fikseerumist…");
  snap = { lat: pos.lat, lon: pos.lon, heading };      // fikseeri asukoht+suund enne kaamera avamist
  $("#file").value = "";
  $("#file").click();
};
$("#file").onchange = async e => {
  const f = e.target.files[0];
  if (!f || !snap) return;
  try {
    const { blob, thumb } = await processImage(f);
    const p = { id: uid(), coord: { lat: snap.lat, lon: snap.lon }, heading: snap.heading == null ? null : Math.round(snap.heading),
      date: new Date().toISOString(), comment: "", colorID: null };
    await DB.put("img", p.id, blob);
    thumbs.set(p.id, thumb);
    session.photos.push(p);
    save(); renderPhotos();
    openPhoto(p.id);
  } catch (err) { toast("Pildi töötlemine ebaõnnestus: " + err.message); }
};

function loadImg(blob) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(blob), img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res(img); };
    img.onerror = () => { URL.revokeObjectURL(url); rej(new Error("pilti ei saa lugeda")); };
    img.src = url;
  });
}
function scaled(img, maxSide, q) {
  const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c;
}
async function processImage(file) {
  const img = await loadImg(file);   // brauser rakendab EXIF-orientatsiooni
  const big = scaled(img, MAX_SIDE);
  const blob = await new Promise(r => big.toBlob(r, "image/jpeg", JPEG_Q));
  return { blob, thumb: scaled(img, 120).toDataURL("image/jpeg", 0.7) };
}
async function makeThumb(blob) { return scaled(await loadImg(blob), 120).toDataURL("image/jpeg", 0.7); }

/* ---------- Bezier joonistamine ---------- */
let draft = null, panMode = false, dragging = false, startPt = null;
const drawEl = $("#draw");

function startDraft() {
  draft = { id: uid(), name: "Trajektoor " + (session.trajectories.length + 1), nodes: [] };
  panMode = false; syncDraw();
}
function stopDraft() { draft = null; panMode = false; draftLayer.clearLayers(); syncDraw(); }
function syncDraw() {
  document.body.classList.toggle("drawing", !!draft);
  $("#drawbar").hidden = !draft;
  drawEl.classList.toggle("on", !!draft);
  drawEl.classList.toggle("pan", panMode);
  $("#d-pan").textContent = panMode ? "✏️ Joonista" : "✋ Liiguta kaarti";
  $("#drawhint").textContent = panMode ? "Kaardi liigutamine – joonistamiseks lülita tagasi" : "Puuduta = sõlm · lohista = Bezier käepidemed";
}
function renderDraft() {
  draftLayer.clearLayers();
  if (!draft) return;
  if (draft.nodes.length >= 2) L.polyline(samples(draft.nodes).map(c => [c.lat, c.lon]), { color: "#ff9500", weight: 4, interactive: false }).addTo(draftLayer);
  for (const n of draft.nodes) {
    const hi = handleIn(n);
    L.polyline([[hi.lat, hi.lon], [n.handleOut.lat, n.handleOut.lon]], { color: "#fff", weight: 1, interactive: false }).addTo(draftLayer);
    for (const h of [hi, n.handleOut]) L.circleMarker([h.lat, h.lon], { radius: 4, color: "#ff9500", fillColor: "#ff9500", fillOpacity: 1, interactive: false }).addTo(draftLayer);
    L.circleMarker([n.anchor.lat, n.anchor.lon], { radius: 7, color: "#ff9500", weight: 3, fillColor: "#fff", fillOpacity: 1, interactive: false }).addTo(draftLayer);
  }
}
const evLatLng = e => {
  const r = drawEl.getBoundingClientRect(), pt = L.point(e.clientX - r.left, e.clientY - r.top);
  const ll = map.containerPointToLatLng(pt);
  return { pt, ll: { lat: ll.lat, lon: ll.lng } };
};
drawEl.addEventListener("pointerdown", e => {
  if (!draft || panMode) return;
  drawEl.setPointerCapture(e.pointerId);
  const { pt, ll } = evLatLng(e);
  draft.nodes.push({ anchor: ll, handleOut: { ...ll } });
  dragging = true; startPt = pt; renderDraft();
});
drawEl.addEventListener("pointermove", e => {
  if (!dragging || !draft) return;
  const { pt, ll } = evLatLng(e);
  if (Math.hypot(pt.x - startPt.x, pt.y - startPt.y) > 8) { draft.nodes[draft.nodes.length - 1].handleOut = ll; renderDraft(); }
});
const endDrag = () => { dragging = false; };
drawEl.addEventListener("pointerup", endDrag);
drawEl.addEventListener("pointercancel", endDrag);

$("#b-draw").onclick = startDraft;
$("#d-pan").onclick = () => { panMode = !panMode; syncDraw(); };
$("#d-undo").onclick = () => { if (draft && draft.nodes.length) { draft.nodes.pop(); renderDraft(); } };
$("#d-cancel").onclick = stopDraft;
$("#d-done").onclick = () => {
  if (!draft || draft.nodes.length < 2) return toast("Vaja vähemalt 2 sõlme");
  const name = prompt("Trajektoori nimi", draft.name);
  if (name === null) return;
  if (name.trim()) draft.name = name.trim();
  session.trajectories.push(draft);
  save(); stopDraft(); renderTrajs();
};

/* ---------- Lehed (sheet) ---------- */
let onSheetClose = null;
function showSheet(title, html, onClose) {
  if (onSheetClose) { onSheetClose(); onSheetClose = null; }
  onSheetClose = onClose || null;
  $("#sheet-title").textContent = title;
  $("#sheet-body").innerHTML = html;
  $("#sheet").hidden = false;
  return $("#sheet-body");
}
function closeSheet() {
  $("#sheet").hidden = true;
  if (onSheetClose) { onSheetClose(); onSheetClose = null; }
}
$("#sheet-close").onclick = closeSheet;

async function openPhoto(id) {
  const p = photoById(id);
  if (!p) return;
  const blob = await DB.get("img", id);
  const url = blob ? URL.createObjectURL(blob) : "";
  const m = metricsFor(p), cur = colorOf(p);
  const body = showSheet("Pilt", `
    ${url ? `<img class="full" src="${url}">` : ""}
    <h3>Kommentaar</h3>
    <textarea id="pc" placeholder="Kommentaar">${esc(p.comment)}</textarea>
    <h3>Värvikood</h3>
    <div class="chips">
      <button class="chip ${p.colorID ? "" : "sel"}" data-c="">⃠</button>
      ${session.colorCodes.map(c => `<button class="chip ${c.id === p.colorID ? "sel" : ""}" data-c="${c.id}" style="background:${c.hex}"></button>`).join("")}
    </div>
    <div class="muted">${cur ? esc(cur.name || "(nimetu)") : ""}</div>
    <h3>Trajektoor</h3>
    ${m ? `<div class="kv"><span>Lähim</span><span>${esc(m.name)}</span></div>
           <div class="kv"><span>Kaugus trajektoorist</span><span>${fmtM(m.distance)}</span></div>
           <div class="kv"><span>Kaugus trajektoori algusest</span><span>${fmtM(m.along)}</span></div>`
        : `<div class="muted">Trajektoore pole (vähemalt 2 sõlme).</div>`}
    <h3>Info</h3>
    <div class="kv"><span>Aeg</span><span>${new Date(p.date).toLocaleString("et-EE")}</span></div>
    <div class="kv"><span>Koordinaadid</span><span>${p.coord.lat.toFixed(6)}, ${p.coord.lon.toFixed(6)}</span></div>
    <div class="kv"><span>Suund (°, 0 = põhi)</span><span><input id="ph" type="number" min="0" max="359" style="width:90px" value="${p.heading ?? ""}" placeholder="–"></span></div>
    <button class="btn danger" id="pdel">Kustuta pilt</button>
  `, () => url && URL.revokeObjectURL(url));

  body.querySelector("#pc").oninput = e => { p.comment = e.target.value; save(); };
  body.querySelector("#ph").onchange = e => {
    const v = e.target.value.trim();
    p.heading = v === "" ? null : ((Number(v) % 360) + 360) % 360;
    save(); renderPhotos();
  };
  body.querySelectorAll(".chip").forEach(b => b.onclick = () => {
    p.colorID = b.dataset.c || null; save(); renderPhotos(); openPhoto(id);
  });
  body.querySelector("#pdel").onclick = async () => {
    if (!confirm("Kustutada pilt?")) return;
    session.photos = session.photos.filter(x => x.id !== id);
    thumbs.delete(id); await DB.del("img", id); save(); renderPhotos(); closeSheet();
  };
}

function openPhotos() {
  const list = [...session.photos].sort((a, b) => b.date.localeCompare(a.date));
  const body = showSheet("Pildid", list.length ? list.map(p => {
    const m = metricsFor(p), c = colorOf(p);
    return `<div class="item" data-id="${p.id}"><img src="${thumbs.get(p.id) || ""}"><div>
      ${c ? `<span class="dot" style="background:${c.hex}"></span>${esc(c.name)}` : ""}
      <div>${esc(p.comment) || '<span class="muted">(kommentaarita)</span>'}</div>
      <small>${new Date(p.date).toLocaleString("et-EE")}</small>
      ${m ? `<small>${esc(m.name)}: ${fmtM(m.distance)} kõverast · ${fmtM(m.along)} algusest</small>` : ""}
    </div></div>`;
  }).join("") : `<p class="muted">Pilte pole veel.</p>`);
  body.querySelectorAll(".item").forEach(el => el.onclick = () => openPhoto(el.dataset.id));
}

function openColors() {
  const body = showSheet("Värvikoodid", `
    ${session.colorCodes.map((c, i) => `<div class="row2" data-i="${i}">
      <input type="color" value="${c.hex}"><input type="text" placeholder="Värvikoodi nimi" value="${esc(c.name)}">
      <button class="x">🗑</button></div>`).join("")}
    <button class="btn sec" id="cadd">+ Lisa värvikood</button>`);
  body.querySelectorAll(".row2").forEach(row => {
    const c = session.colorCodes[row.dataset.i];
    row.querySelector("input[type=color]").oninput = e => { c.hex = e.target.value.toUpperCase(); save(); renderPhotos(); };
    row.querySelector("input[type=text]").oninput = e => { c.name = e.target.value; save(); };
    row.querySelector(".x").onclick = () => {
      session.colorCodes = session.colorCodes.filter(x => x !== c);
      session.photos.forEach(p => { if (p.colorID === c.id) p.colorID = null; });
      save(); renderPhotos(); openColors();
    };
  });
  body.querySelector("#cadd").onclick = () => { session.colorCodes.push({ id: uid(), hex: "#FFFFFF", name: "" }); save(); openColors(); };
}

function openTrajs() {
  const body = showSheet("Trajektoorid", session.trajectories.length ? session.trajectories.map((t, i) => `
    <div class="row2" data-i="${i}"><div style="flex:1"><input type="text" value="${esc(t.name)}">
      <small class="muted">${t.nodes.length} sõlme · ${fmtM(trajLength(t))}</small></div><button class="x">🗑</button></div>`).join("")
    : `<p class="muted">Trajektoore pole veel. Vajuta ✒️.</p>`);
  body.querySelectorAll(".row2").forEach(row => {
    const t = session.trajectories[row.dataset.i];
    row.querySelector("input").oninput = e => { t.name = e.target.value; save(); renderTrajs(); };
    row.querySelector(".x").onclick = () => {
      if (!confirm("Kustutada trajektoor '" + t.name + "'?")) return;
      session.trajectories = session.trajectories.filter(x => x !== t); save(); renderTrajs(); openTrajs();
    };
  });
}

$("#b-photos").onclick = openPhotos;
$("#b-trajs").onclick = openTrajs;
$("#b-colors").onclick = openColors;
$("#b-drive").onclick = openDrive;

/* ---------- Google Drive ---------- */
let accessToken = null, tokenExp = 0, tokenClient = null, pending = null;
const clientId = () => (localStorage.getItem("gClientId") || (window.CONFIG && CONFIG.googleClientId) || "").trim();

function loadGis() {
  return new Promise((res, rej) => {
    if (window.google && google.accounts && google.accounts.oauth2) return res();
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client"; s.async = true;
    s.onload = res; s.onerror = () => rej(new Error("Google skripti ei saanud laadida (kas oled võrgus?)"));
    document.head.appendChild(s);
  });
}
async function getToken(interactive = true) {
  if (accessToken && Date.now() < tokenExp - 60000) return accessToken;
  if (!clientId()) throw new Error("Sisesta Google Client ID");
  await loadGis();
  if (!tokenClient) {
    tokenClient = google.accounts.oauth2.initTokenClient({
      client_id: clientId(), scope: SCOPE,
      callback: r => {
        if (r.error) return pending && pending.reject(new Error(r.error_description || r.error));
        accessToken = r.access_token; tokenExp = Date.now() + (Number(r.expires_in) || 3600) * 1000;
        localStorage.setItem("gSignedIn", "1");
        pending && pending.resolve(accessToken);
      },
      error_callback: e => pending && pending.reject(new Error(e.message || e.type || "Sisselogimine katkestati")),
    });
  }
  return new Promise((resolve, reject) => {
    pending = { resolve, reject };
    tokenClient.requestAccessToken({ prompt: localStorage.getItem("gSignedIn") ? "" : "consent" });
  });
}
async function gfetch(url, opts = {}) {
  const tok = await getToken();
  const r = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: "Bearer " + tok } });
  if (!r.ok) throw new Error("Drive " + r.status + ": " + (await r.text()).slice(0, 300));
  return r;
}
async function driveList() {
  const q = `name contains '${SUFFIX}' and trashed = false`;
  const u = "https://www.googleapis.com/drive/v3/files?" + new URLSearchParams({
    q, fields: "files(id,name,modifiedTime)", orderBy: "modifiedTime desc", pageSize: "100" });
  return (await (await gfetch(u)).json()).files;
}
const blobToB64 = b => new Promise((res, rej) => {
  const fr = new FileReader();
  fr.onload = () => res(String(fr.result).split(",")[1]);
  fr.onerror = () => rej(fr.error);
  fr.readAsDataURL(b);
});
const b64ToBlob = b64 => {
  const bin = atob(b64), a = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
  return new Blob([a], { type: "image/jpeg" });
};
async function exportJson() {
  const images = {};
  for (const p of session.photos) { const b = await DB.get("img", p.id); if (b) images[p.id] = await blobToB64(b); }
  return JSON.stringify({ version: 1, session, images });
}
async function importJson(text) {
  const d = JSON.parse(text);
  if (!d.session || !d.images) throw new Error("Vigane sessioonifail");
  await DB.clear("img");
  for (const [id, b64] of Object.entries(d.images)) await DB.put("img", id, b64ToBlob(b64));
  session = d.session; thumbs.clear();
  await DB.put("meta", "session", session);
  for (const p of session.photos) { const b = await DB.get("img", p.id); if (b) thumbs.set(p.id, await makeThumb(b)); }
  renderAll();
}
async function driveUpload(name, json) {
  const fname = name.replace(/[\/']/g, "-") + SUFFIX;
  const existing = (await driveList()).find(f => f.name === fname);
  const b = "pm" + uid();
  const body = new Blob([
    `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`, JSON.stringify({ name: fname, mimeType: "application/json" }),
    `\r\n--${b}\r\nContent-Type: application/json\r\n\r\n`, json, `\r\n--${b}--`]);
  const url = existing
    ? `https://www.googleapis.com/upload/drive/v3/files/${existing.id}?uploadType=multipart`
    : "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart";
  await gfetch(url, { method: existing ? "PATCH" : "POST", headers: { "Content-Type": "multipart/related; boundary=" + b }, body });
}

async function openDrive() {
  const body = showSheet("Google Drive", `
    <h3>Google Client ID (Web application)</h3>
    <input type="text" id="gid" placeholder="123-abc.apps.googleusercontent.com" value="${esc(clientId())}" autocapitalize="off" autocorrect="off">
    <h3>Salvesta</h3>
    <input type="text" id="sname" value="${esc(session.name)}" placeholder="Sessiooni nimi">
    <button class="btn" id="dsave">Salvesta Drive'i (${session.photos.length} pilti)</button>
    <h3>Drive'is olevad sessioonid</h3>
    <div id="dlist" class="muted">…</div>
    <button class="btn sec" id="dref">Värskenda nimekirja</button>
    <div id="dstat" class="muted"></div>`);
  const stat = t => { body.querySelector("#dstat").textContent = t; };
  const gid = body.querySelector("#gid");
  gid.onchange = () => { localStorage.setItem("gClientId", gid.value.trim()); tokenClient = null; accessToken = null; };
  body.querySelector("#sname").oninput = e => { session.name = e.target.value; save(); };

  async function refresh() {
    const box = body.querySelector("#dlist");
    try {
      const files = await driveList();
      box.innerHTML = files.length ? files.map(f => `<div class="item" data-id="${f.id}">
        <div><div>${esc(f.name.replace(SUFFIX, ""))}</div><small>${new Date(f.modifiedTime).toLocaleString("et-EE")}</small></div></div>`).join("")
        : "Sessioone pole.";
      box.querySelectorAll(".item").forEach(el => el.onclick = async () => {
        if (!confirm("Laadida sessioon? Praegune sessioon asendatakse.")) return;
        try {
          stat("Laen…");
          const text = await (await gfetch(`https://www.googleapis.com/drive/v3/files/${el.dataset.id}?alt=media`)).text();
          await importJson(text);
          stat("Sessioon laaditud (" + session.photos.length + " pilti).");
        } catch (e) { stat(e.message); }
      });
    } catch (e) { box.textContent = ""; stat(e.message); }
  }
  body.querySelector("#dref").onclick = () => { gid.onchange(); refresh(); };
  body.querySelector("#dsave").onclick = async () => {
    try {
      gid.onchange();
      stat("Salvestan…");
      const json = await exportJson();
      await driveUpload(session.name || "Sessioon", json);
      stat("Salvestatud (" + (json.length / 1048576).toFixed(1) + " MB).");
      refresh();
    } catch (e) { stat(e.message); }
  };
  if (clientId() && localStorage.getItem("gSignedIn")) refresh();
  else body.querySelector("#dlist").textContent = "Vajuta 'Värskenda nimekirja', et Google'isse sisse logida.";
}

/* ---------- Abi ---------- */
let toastT;
function toast(msg) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove("show"), 3000);
}

/* ---------- Käivitus ---------- */
async function init() {
  try {
    const saved = await DB.get("meta", "session");
    if (saved) session = saved;
    for (const p of session.photos) {
      const b = await DB.get("img", p.id);
      if (b) thumbs.set(p.id, await makeThumb(b));
    }
  } catch (e) { toast("Andmete laadimine: " + e.message); }
  renderAll();

  const needsPrompt = typeof DeviceOrientationEvent !== "undefined" && typeof DeviceOrientationEvent.requestPermission === "function";
  if (needsPrompt) {
    $("#splash").hidden = false;
    $("#splash-go").onclick = async () => { startGeo(); await startCompass(); $("#splash").hidden = true; };
  } else { startGeo(); startCompass(); }

  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
}
init();
