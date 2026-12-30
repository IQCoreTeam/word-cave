// Cave of Words: a dark tunnel walked with a lighter. The words people carved on
// chain are painted along its wall; the light has to reach one before it can be read.
import * as THREE from "three";
import { TEXT } from "./text.js";

const $ = (id) => document.getElementById(id);
const LOCAL = ["localhost", "127.0.0.1"].includes(location.hostname);
const API = LOCAL ? "http://localhost:8793" : "/api";
const GATEWAY = LOCAL ? "https://dev-gateway.iqlabs.dev" : "https://gateway.iqlabs.dev";
const TX_URL = (sig) => "https://solscan.io/tx/" + sig + (LOCAL ? "?cluster=devnet" : "");
const AGES = ["10s", "20s", "30s", "40s", "50s", "60s"];
const api = async (path, body) => {
  const res = await fetch(API + path, body && { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: res.status, ...(await res.json()) };
};

let status = { table: "", wallet: "" };
let words = [];        // every carving read so far, newest first
let who = null;        // null at the entrance; inside, the visitor's age or "all"
let wall = [];         // what this visitor sees, each with its place in the tunnel
let cursor = "", fetching = false;   // cursor is null once the oldest carving has been read
let shown = null;      // the carving open in the reading dialog

// ---- language ----
let lang = "en";
const t = (key, fill = {}) => TEXT[lang][key].replace(/\{(\w+)\}/g, (_, name) => fill[name]);
const age = (code) => t("age_" + code);
const metaOf = (w) => [
  w.to === "all" ? t("toAll") : t("toAge", { age: age(w.to) }),
  w.from ? t("fromAge", { age: age(w.from) }) : t("fromNobody"),
  t("carved", { date: new Date(w.at * 1000).toLocaleDateString(lang, { year: "numeric", month: "short", day: "numeric" }) }),
].join(" · ");
function setLang(next) {
  lang = next; document.documentElement.lang = lang; $("lang").value = lang;
  for (const el of document.querySelectorAll("[data-t]")) el.textContent = t(el.dataset.t);
  for (const el of document.querySelectorAll("[data-tp]")) el.placeholder = t(el.dataset.tp);
  const to = $("f_to").value || "all", from = $("f_from").value;
  $("f_to").replaceChildren(new Option(t("anyone"), "all"), ...AGES.map((a) => new Option(t("someoneIn", { age: age(a) }), a)));
  $("f_from").replaceChildren(new Option(t("ratherNot"), ""), ...AGES.map((a) => new Option(t("inMy", { age: age(a) }), a)));
  $("f_to").value = to; $("f_from").value = from;
  $("who_list").replaceChildren(...[...AGES, "all"].map((a) => Object.assign(document.createElement("button"), { textContent: a === "all" ? t("passing") : t("iAm", { age: age(a) }), onclick: () => enter(a) })));
  if (shown) read(shown);
  repaint();
}

// ---- the cave ----
// Seen through the walker's own eyes: a low, rough tunnel, one hand holding a lighter.
const canvas = $("cave");
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(68, 1, 0.05, 40);
const DARK = 0x050306, EYE = 1.6, FIRST = 4, GAP = 3.2, SPEED = 2.4, TURN = 1.7;
const FONT = '46px "Nanum Pen Script", cursive', LINE = 42;   // a hand's writing, not a typeface
const PAINT = ["#7a3a22", "#80602a", "#8a8070", "#6e2c1c"];       // red ochre, yellow ochre, chalk, burnt red
// What the first painters drew, one above each carving.
const ART = [
  ["..#.#.#..", "..#.#.#.#", "#.#.#.#.#", "#.#####.#", "#.#####.#", ".#######.", ".#######.", "..#####..", "..#####..", "...###...", "...###..."],   // a hand
  [".#.#...........", "..#############", ".##############", "###############", "..############.", "..#.#......#.#.", "..#.#......#.#."],                   // a bull
  ["....#....", ".#..#..#.", "..#...#..", "...###...", "##.###.##", "...###...", "..#...#..", ".#..#..#.", "....#...."],                                 // the sun
  ["..#...#", ".###..#", "..#...#", "#####.#", "..#..##", "..#...#", "..#...#", ".#.#..#", ".#.#..#", "#...#.#", "#...#.#"],                               // a hunter
  [".#######.", "#.......#", "#.#####.#", "#.#...#.#", "#.#.#.#.#", "#.#.###.#", "#.#.....#", "#.#######", "#........"],                                 // a spiral
];
// The tunnel in section, from the foot of the left wall over the roof and back along the floor.
const SECTION = [[-2, 0], [-2.15, 1.3], [-2, 2.5], [-1, 3.3], [1, 3.3], [2, 2.5], [2.15, 1.3], [2, 0], [0, 0]];
const keys = new Set(), painted = new Map(), pen = document.createElement("canvas").getContext("2d");
const me = { x: 0, z: 0.4, yaw: 0, pitch: 0, moving: false };
let deep = 12;         // how far in the tunnel runs
let press = null;      // the finger or mouse button that is down

function hash(text) { let h = 2166136261; for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619); return h >>> 0; }
function noise(x, y) { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
const clamp = (v, low, high) => Math.max(low, Math.min(high, v));
const near = () => wall.find((p) => Math.hypot(p.x - me.x, p.z - me.z) < 3.4);

function texture(draw, w, h) {
  const c = Object.assign(document.createElement("canvas"), { width: w, height: h });
  draw(c.getContext("2d"));
  return Object.assign(new THREE.CanvasTexture(c), { magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter, generateMipmaps: false, colorSpace: THREE.SRGBColorSpace });
}
const rock = new THREE.MeshLambertMaterial({ flatShading: true, side: THREE.DoubleSide, map: texture((c) => {
  c.fillStyle = "#8a6f5c"; c.fillRect(0, 0, 64, 64);
  for (let i = 0; i < 900; i++) { c.fillStyle = ["#7a6050", "#9a7e69", "#6a5244", "#a58a74"][i % 4]; c.fillRect(noise(i, 1) * 64 | 0, noise(i, 2) * 64 | 0, 1 + noise(i, 3) * 3 | 0, 1 + noise(i, 4) * 2 | 0); }
  c.fillStyle = "#4e3c32"; for (let i = 0; i < 14; i++) c.fillRect(noise(i, 5) * 64 | 0, noise(i, 6) * 64 | 0, 1, 3 + noise(i, 7) * 9 | 0);
}, 64, 64) });
rock.map.wrapS = rock.map.wrapT = THREE.RepeatWrapping;

scene.background = new THREE.Color(DARK); scene.fog = new THREE.Fog(DARK, 1.5, 13);
scene.add(camera, new THREE.AmbientLight(0x2a2022, 0.5));
const tunnel = new THREE.Mesh(new THREE.BufferGeometry(), rock), back = new THREE.Mesh(new THREE.PlaneGeometry(6, 5), rock), paintings = new THREE.Group();
const day = new THREE.Mesh(new THREE.PlaneGeometry(7, 5), new THREE.MeshBasicMaterial({ color: 0xb9d3da, fog: false, side: THREE.DoubleSide }));
day.position.set(0, 2, 3.4);
const sky = new THREE.PointLight(0x9fc0d0, 5, 9, 1.4); sky.position.set(0, 1.9, 2.4);
scene.add(tunnel, back, paintings, day, sky);

// The hand, its lighter and the only light there is, all carried with the eyes.
const flat = (color) => new THREE.MeshBasicMaterial({ color, fog: false });
const box = (w, h, d, color, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), flat(color)); m.position.set(x, y, z); return m; };
const flame = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.09, 4), flat(0xffc23a)); flame.position.set(0, 0.27, 0);
const hand = new THREE.Group().add(
  box(0.13, 0.13, 0.7, 0x8a5a44, 0.05, -0.2, 0.4),      // forearm
  box(0.16, 0.17, 0.19, 0xb87a5c, 0, 0, 0),             // fist
  box(0.17, 0.04, 0.2, 0xc98a6a, 0, 0.09, 0),           // the top of the fist, catching the flame
  box(0.05, 0.06, 0.12, 0xd49a78, -0.075, 0.13, 0.02),  // thumb, on the wheel
  box(0.06, 0.12, 0.045, 0xa8322a, 0, 0.14, 0),         // lighter
  box(0.064, 0.04, 0.05, 0x9a9a9a, 0, 0.21, 0),         // its cap
  flame);
hand.children[0].rotation.x = -0.35;
const fire = new THREE.PointLight(0xffc48a, 4.5, 12, 1.5); fire.position.set(0.1, 0.05, -0.3);
camera.add(hand, fire);

function resize() {
  const px = Math.max(2, Math.round(innerHeight / 240));    // few, fat pixels, as the old consoles drew them
  renderer.setSize(Math.ceil(innerWidth / px), Math.ceil(innerHeight / px), false);
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  const narrow = camera.aspect < 1; hand.position.set(narrow ? 0.2 : 0.4, -0.42, -0.75);
}

// Breaks at spaces where there are any, anywhere where there are none; what does not fit the wall ends in "...".
function wrap(text, width, most) {
  const lines = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const ch of para) {
      if (pen.measureText(line + ch).width <= width) { line += ch; continue; }
      const cut = line.lastIndexOf(" ");
      if (cut > 0 && ch !== " ") { lines.push(line.slice(0, cut)); line = line.slice(cut + 1) + ch; } else { lines.push(line); line = ch.trim(); }
    }
    lines.push(line);
  }
  return lines.length > most ? [...lines.slice(0, most - 1), lines[most - 1].slice(0, -2) + "..."] : lines;
}

// One carving as paint on rock: its little drawing, then the words, each line a little off as a hand would leave it.
function paintingOf(p) {
  const id = p.sig + (p.end ? lang : "");
  pen.font = FONT;
  if (!painted.has(id)) painted.set(id, new THREE.MeshLambertMaterial({ transparent: true, depthWrite: false, map: texture((c) => {
    const seed = hash(p.sig), art = ART[(seed >>> 3) % ART.length];
    const lines = wrap(p.words, 470, 6);
    c.font = FONT; c.textAlign = "center"; c.textBaseline = "top"; c.lineJoin = "round";
    // Cut into the rock: the lower lip of each groove catches the flame, the upper one throws its shadow in, the bottom keeps a little pigment.
    for (const [dx, dy, color, width] of [[2, 2, "rgba(255,226,190,0.55)", 5], [0, 0, "#120a07", 5], [1, 1, p.end ? "#4a3d33" : PAINT[seed % PAINT.length], 2]]) {
      c.fillStyle = c.strokeStyle = color; c.lineWidth = width;
      if (!p.end) art.forEach((line, j) => [...line].forEach((ch, i) => ch === "#" && c.fillRect(256 - line.length * 2 + i * 4 + dx - (width > 2), 2 + j * 4 + dy - (width > 2), width > 2 ? 6 : 3, width > 2 ? 6 : 3)));
      lines.forEach((line, i) => { const x = 256 + (seed >>> i * 2) % 13 - 6 + dx, y = 52 + i * LINE + dy; c.strokeText(line, x, y); c.fillText(line, x, y); });
    }
  }, 512, 320) }));
  return painted.get(id);
}

// The wall for this visitor: the words left for their age or for anyone, newest first, on one side then the other, and the bare rock where the tunnel ends.
function layout() {
  const list = who === null ? [] : [...words.filter((w) => who === "all" || w.to === who || w.to === "all"), { end: true, sig: "end", words: t("endWall") }];
  deep = FIRST + Math.max(2, list.length) * GAP;
  wall = list.map((w, i) => w.end ? { ...w, x: 0, z: -deep } : { ...w, x: i % 2 ? 1.8 : -1.8, z: -FIRST - i * GAP });
  paintings.clear();
  for (const p of wall) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 1.5), paintingOf(p));
    m.position.set(p.x, 1.6, p.z + (p.end ? 0.06 : 0)); m.rotation.y = -Math.sign(p.x) * Math.PI / 2; m.userData = p;
    paintings.add(m);
  }
  back.position.set(0, 1.8, -deep);
  const at = [], uv = [], rings = Math.ceil((deep + 4) / 2) + 2, n = SECTION.length;
  const point = (ring, i) => { const [x, y] = SECTION[i % n], rough = y ? 0.26 : 0; return [x + (noise(ring, i % n) - 0.5) * rough, y + (noise(ring, i % n + 20) - 0.5) * (rough || 0.1), 4 - ring * 2]; };
  for (let ring = 0; ring < rings; ring++) for (let i = 0; i < n; i++) {
    const a = point(ring, i), b = point(ring, i + 1), c = point(ring + 1, i), d = point(ring + 1, i + 1), u = i / n * 5, u2 = (i + 1) / n * 5;
    at.push(...a, ...b, ...c, ...b, ...d, ...c); uv.push(u, ring, u2, ring, u, ring + 1, u2, ring, u2, ring + 1, u, ring + 1);
  }
  tunnel.geometry.dispose();
  tunnel.geometry = new THREE.BufferGeometry().setAttribute("position", new THREE.Float32BufferAttribute(at, 3)).setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  tunnel.geometry.computeVertexNormals();
}

function frame(time) {
  const dt = Math.min(50, time - (frame.last || time)) / 1000; frame.last = time;
  let go = 0;
  if (who === null) { me.x = 0; me.z = 0.4; me.pitch = 0; me.yaw = Math.sin(time / 2600) * 0.12; }
  else if (!document.querySelector("dialog[open]")) {
    go = (keys.has("ArrowUp") || keys.has("w") || (press && time - press.at > 220)) - (keys.has("ArrowDown") || keys.has("s"));
    me.yaw += ((keys.has("ArrowLeft") || keys.has("a")) - (keys.has("ArrowRight") || keys.has("d"))) * TURN * dt;
    me.x = clamp(me.x - Math.sin(me.yaw) * go * SPEED * dt, -1.2, 1.2);
    me.z = clamp(me.z - Math.cos(me.yaw) * go * SPEED * dt, 1.2 - deep, 1.5);
    if (me.z < 12 - deep) more();
  }
  const stride = go ? Math.sin(time / 110) : 0, flicker = Math.sin(time / 90) * 0.5 + Math.sin(time / 37) * 0.4;
  camera.position.set(me.x, EYE + stride * 0.035, me.z); camera.rotation.set(me.pitch, me.yaw, 0, "YXZ");
  hand.position.y = -0.42 + stride * 0.014 + Math.sin(time / 900) * 0.004; hand.rotation.z = stride * 0.02;
  fire.intensity = 4.5 + flicker * 0.6; flame.scale.set(1, 1 + flicker * 0.18, 1);
  renderer.render(scene, camera);
  const say = t(near() ? "nearHint" : "hint");
  if ($("hint").textContent !== say) $("hint").textContent = say;
  requestAnimationFrame(frame);
}

addEventListener("resize", resize);
addEventListener("keydown", (e) => {
  if (e.target.closest("input, textarea, select, dialog")) return;
  keys.add(e.key);
  if (e.key.startsWith("Arrow")) e.preventDefault();
  if ((e.key === "Enter" || e.key === " ") && who !== null && near()) { e.preventDefault(); open(near()); }
});
addEventListener("keyup", (e) => keys.delete(e.key));
addEventListener("blur", () => keys.clear());
// A drag looks around, a held press walks, and a quick tap on a painting within the light reads it.
canvas.addEventListener("pointerdown", (e) => { if (who !== null) { canvas.setPointerCapture(e.pointerId); press = { at: performance.now(), x: e.clientX, y: e.clientY, far: 0 }; } });
canvas.addEventListener("pointermove", (e) => {
  if (!press) return;
  me.yaw += (e.clientX - press.x) * 0.005; me.pitch = clamp(me.pitch + (e.clientY - press.y) * 0.004, -0.6, 0.6);
  press.far += Math.abs(e.clientX - press.x) + Math.abs(e.clientY - press.y); press.x = e.clientX; press.y = e.clientY;
});
canvas.addEventListener("pointerup", (e) => {
  const tap = press && press.far < 8 && performance.now() - press.at < 260; press = null;
  if (!tap) return;
  const ray = new THREE.Raycaster(); ray.far = 7;
  ray.setFromCamera(new THREE.Vector2(e.clientX / innerWidth * 2 - 1, 1 - e.clientY / innerHeight * 2), camera);
  const hit = ray.intersectObjects(paintings.children)[0];
  if (hit) open(hit.object.userData);
});
canvas.addEventListener("pointercancel", () => { press = null; });

// ---- the carvings ----
// The handwriting comes in pieces, one per script, so each wall waits for the letters it needs.
async function repaint() {
  await document.fonts.load(FONT, words.map((w) => w.words).join("") + t("endWall")).catch(() => {});
  painted.clear(); layout();
}
function add(rows) {
  const have = new Set(words.map((w) => w.sig));
  words.push(...rows.filter((r) => typeof r.words === "string" && ["all", ...AGES].includes(r.to) && !have.has(r.__txSignature))
    .map((r) => ({ to: r.to, from: AGES.includes(r.from) ? r.from : "", words: r.words, at: Number(r.at), sig: r.__txSignature })));
  words.sort((a, b) => b.at - a.at);
  repaint();
}
async function more() {
  if (fetching || cursor === null || !status.table) return;
  fetching = true;
  const res = await fetch(GATEWAY + "/table/" + status.table + "/rows?limit=100" + (cursor && "&before=" + cursor)).catch(() => ({}));
  const page = res.ok ? await res.json() : {};
  add(page.rows || []); cursor = page.nextCursor || null; fetching = false;
}

function read(w) {
  shown = w;
  $("read_words").textContent = w.words; $("read_meta").textContent = metaOf(w);
  $("read_tx").href = TX_URL(w.sig); $("read_link").textContent = t("copyLink");
  if (!$("read").open) $("read").showModal();
}
const open = (p) => p.end ? openWrite() : read(p);
$("read").onclose = () => { shown = null; };
$("read_close").onclick = () => $("read").close();
$("read_link").onclick = async () => {
  await navigator.clipboard.writeText(location.origin + location.pathname + "?word=" + shown.sig);
  $("read_link").textContent = t("linkCopied");
};

// ---- coming and going ----
function enter(as) {
  who = as; me.yaw = me.pitch = 0;
  $("who").close(); $("menu").hidden = true; $("hint").hidden = $("nav_entrance").hidden = $("nav_write").hidden = false;
  layout();
}
$("menu_walk").onclick = () => $("who").showModal();
$("nav_entrance").onclick = () => {
  who = null;
  $("menu").hidden = false; $("hint").hidden = $("nav_entrance").hidden = $("nav_write").hidden = true;
  layout();
};
$("nav_about").onclick = () => $("about").showModal();
$("about_close").onclick = () => $("about").close();

// ---- writing ----
function openWrite() { $("write_error").hidden = true; $("write").showModal(); }
$("menu_write").onclick = $("nav_write").onclick = openWrite;
$("write_cancel").onclick = () => $("write").close();
$("f_words").oninput = () => { $("f_count").textContent = $("f_words").value.length + " / 280"; };
$("write_form").onsubmit = async (e) => {
  e.preventDefault();
  $("write_go").disabled = true; $("write_go").textContent = t("carving"); $("write_error").hidden = true;
  const out = await api("/carve", { to: $("f_to").value, from: $("f_from").value, words: $("f_words").value }).catch(() => ({}));
  $("write_go").disabled = false; $("write_go").textContent = t("carve");
  if (out.status !== 200) {
    $("write_error").textContent = t("err" + out.status in TEXT.en ? "err" + out.status : "errNet") + (out.status === 402 ? "\n" + out.wallet : "");
    $("write_error").hidden = false;
    return;
  }
  add([{ ...out.row, __txSignature: out.sig }]);
  $("f_words").value = ""; $("f_count").textContent = "0 / 280";
  $("write").close();
  read(words.find((w) => w.sig === out.sig));
};

// ---- start ----
async function load() {
  status = await api("/status");
  await more();
  const linked = (new URLSearchParams(location.search).get("word") || "").match(/^[1-9A-HJ-NP-Za-km-z]{80,90}$/)?.[0];
  if (!linked) return;
  if (!words.some((w) => w.sig === linked)) {            // a carving further back than the wall has been read
    const res = await fetch(GATEWAY + "/table/" + status.table + "/slice?sigs=" + linked).catch(() => ({}));
    add(res.ok ? (await res.json()).rows || [] : []);
  }
  const found = words.find((w) => w.sig === linked);
  if (found) read(found);
}

$("lang").onchange = () => { localStorage.setItem("lang", $("lang").value); setLang($("lang").value); };
resize();
setLang(localStorage.getItem("lang") || (navigator.language.startsWith("ko") ? "ko" : "en"));
requestAnimationFrame(frame);
load().catch((e) => console.error(e));
