// Trailer widget: the 3D camping trailer standing on the page (no frame; the floor fades into the page).
// Drag to orbit (with inertia), idle auto-rotate until the first touch, tap a part (or its dot or chip) to open it
// (one part at a time). Zoom: two-finger pinch (touch), Ctrl/⌘ + wheel or trackpad pinch, the +/− buttons, + / − keys;
// plain wheel always scrolls the page. «Исходный вид» resets. One-time hints (rotate, then zoom) per visit.
// three.js loads only when #trailer comes within one viewport.
// Check hooks: ?open=nose|kitchen|tent&t=0..1 opens that part at once (any ?open= value stops auto-rotate
// and scrolls the stage into view; ?open=0 gives the still default view); ?gl=0 forces the poster;
// ?gl=lite forces the weak-device start (poster + «Показать в 3D»), ?gl=1 skips that gate.
// Weak device (navigator.deviceMemory <= 4): the poster first, the 3D scene only after «Показать в 3D».
// No WebGL2 (three.js r170 needs it): the poster only.

const THREE_URL = "https://cdn.jsdelivr.net/npm/three@0.170.0/+esm";
const ADDONS = "https://cdn.jsdelivr.net/npm/three@0.170.0/examples/jsm/";
// same-origin models (meshopt geometry + WebP textures: EXT_meshopt_compression, EXT_texture_webp);
// more URLs per part are tried in order if one fails
const BODY = ["models/body.web.glb?v=7"];
const ROOF = ["models/roof-split.web.glb?v=3"];
const BYTES = { body: 468688, roof: 331900 };   // fallback when a response has no Content-Length

// ---------- tuning: the values that wait for the v2 model (light, part shots, dots, phone fit, zoom limits)
const TUNE = {
  // camera shots: [azimuth deg, elevation deg, distance x size, target lift, target z shift x size]
  free: [-38, 14, 1.25, 0.0, 0],
  shots: { nose: [-24, 20, 1.3, 0.1, 0.22], kitchen: [66, 14, 1.75, 0.04, 0], tent: [-138, 12, 2.15, 0.18, 0] },
  // node each part's hotspot dot sits on
  anchors: { nose: "nose_lid", kitchen: "crate_tall", tent: "tent_base_a" },
  // «Вживую: …» the gallery photo of each part (img/<file>-sm.webp), and its word
  live: { nose: ["trailer-storage", "ящик"], kitchen: ["trailer-kitchen-out", "кухня"], tent: ["trailer-tent", "палатка"] },
  // camera fit (x size): wide stages; narrower than `fitAspect` keeps the horizontal extent; portrait (phones)
  // pulls in so the default view fills ~75–80% of the stage width (checked over a full idle turn with extent())
  fitWide: 0.92, fitAspect: 1.35, fitPortrait: 1.24,
  // camera distance limits, x size (the model's half-diagonal is 0.5): the camera never enters the trailer
  zoom: [0.75, 2.6], zoomStep: 1.25,
  // the one-time nudge that shows rotation: degrees one way and back, seconds
  nudge: [25, 1.2],
  // light: one warm key spotlight + brass rim; floor = a radial pool fading into the page (radius x size)
  light: { exposure: 1.05, env: 0.55, key: 38, keyPos: [1.6, 3.2, 1.8], rim: 0.9, hemi: 0.35,
    floor: 0x1a1b1d, floorFade: [0.12, 0.46], pool: 0.045, poolR: 1.6, shadowBias: -0.0004 },
};

const root = document.getElementById("tw");
const section = document.getElementById("trailer");
if (root && section) init();

function init() {
  const $ = (s) => root.querySelector(s);
  const canvas = $(".tw-canvas"), stage = $(".tw-stage"), loadEl = $(".tw-load");
  const btns = [...root.querySelectorAll(".tw-btn")], dots = [...root.querySelectorAll(".tw-dot")];
  const qs = new URLSearchParams(location.search);
  const openId = qs.get("open"), openT = qs.has("t") ? Math.max(0, Math.min(1, +qs.get("t") || 0)) : 1;

  const noGL = (why) => {
    root.classList.remove("is-gl", "is-ready"); root.classList.add("no-gl");
    if (why) console.warn("trailer:", why);
  };
  if (qs.get("gl") === "0" || !hasWebGL()) { noGL("WebGL2 unavailable"); return; }

  let started = false;
  const go = () => { if (started) return; started = true; start().catch((e) => { noGL(e); }); };
  const arm = () => {
    root.classList.add("is-gl");
    for (const b of btns) b.disabled = true;           // enabled once the scene is ready
    if ("IntersectionObserver" in window) {
      const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); go(); } }, { rootMargin: "100% 0px" });
      io.observe(section);
    } else if (document.readyState === "complete") go();
    else addEventListener("load", go, { once: true });
  };
  const show = $(".tw-show");
  const weak = qs.get("gl") === "lite" || (qs.get("gl") !== "1" && !openId && navigator.deviceMemory > 0 && navigator.deviceMemory <= 4);
  if (weak && show) {
    root.classList.add("is-lite");
    show.hidden = false;
    show.addEventListener("click", () => { show.hidden = true; root.classList.remove("is-lite"); arm(); go(); }, { once: true });
  } else arm();

  // ?open=…: bring the stage into view once motion.js has done its own jump (and again once the model is in)
  const focusStage = () => {
    // stage + chips (below it on phones, beside it on desktop), centred in the viewport
    const r = stage.getBoundingClientRect(), ctrl = $(".tw-ctrl"), c = ctrl ? ctrl.getBoundingClientRect() : r;
    const top = Math.min(r.top, c.top), h = Math.max(r.bottom, c.bottom) - top;
    const y = Math.max(0, top + scrollY - Math.max(0, (innerHeight - h) / 2));
    const lenis = window.__motion && window.__motion.lenis;
    if (lenis) lenis.scrollTo(y, { immediate: true, force: true }); else scrollTo(0, y);
  };
  if (openId) whenReady().then(() => {
    // the page may still reflow (pins, fonts, late images): keep the stage in view for a few seconds unless the visitor scrolls
    focusStage();
    const ro = new ResizeObserver(() => focusStage()), stop = () => { ro.disconnect(); for (const ev of ["wheel", "touchstart", "keydown"]) removeEventListener(ev, stop); };
    ro.observe(document.body);
    for (const ev of ["wheel", "touchstart", "keydown"]) addEventListener(ev, stop, { passive: true });
    setTimeout(stop, 12000);
  });

  async function start() {
    const [THREE, { GLTFLoader }, { RoomEnvironment }, { MeshoptDecoder }] = await Promise.all([
      import(THREE_URL),
      import(ADDONS + "loaders/GLTFLoader.js/+esm"),
      import(ADDONS + "environments/RoomEnvironment.js/+esm"),
      import(ADDONS + "libs/meshopt_decoder.module.js/+esm"),
    ]);
    await run(THREE, GLTFLoader, RoomEnvironment, MeshoptDecoder, { canvas, stage, loadEl, btns, dots, openId, openT, noGL, onReady: () => { if (openId) focusStage(); } });
  }
}

function hasWebGL() {
  try {
    const c = document.createElement("canvas"), gl = c.getContext("webgl2");
    if (!gl) return false;
    const lose = gl.getExtension("WEBGL_lose_context"); if (lose) lose.loseContext();   // release the probe
    return true;
  } catch { return false; }
}
function whenReady() {
  const html = document.documentElement;
  const ready = html.hasAttribute("data-ready") ? Promise.resolve() : new Promise((ok) => {
    const mo = new MutationObserver(() => { if (html.hasAttribute("data-ready")) { mo.disconnect(); ok(); } });
    mo.observe(html, { attributes: true, attributeFilter: ["data-ready"] });
  });
  return ready.then(() => (document.fonts ? document.fonts.ready : null)).then(() => new Promise((ok) => requestAnimationFrame(() => ok())));
}

async function run(THREE, GLTFLoader, RoomEnvironment, MeshoptDecoder, ui) {
  const { canvas, stage, loadEl, btns, dots, openId, openT, noGL, onReady } = ui;
  const root = canvas.closest(".tw"), $q = (sel) => root.querySelector(sel);
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const fine = matchMedia("(hover: hover) and (pointer: fine)").matches;
  const BG = 0x111214, BRASS = 0xc2a46b, L = TUNE.light;
  // start-up runs in steps a frame apart (renderer, environment, models, tent, shaders, textures),
  // so no single task holds the page while it scrolls past
  const nextFrame = () => new Promise((ok) => requestAnimationFrame(() => setTimeout(ok, 0)));
  await nextFrame();

  // ---------- renderer, scene, light
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true }); }
  catch (e) { noGL(e); return; }
  // stop for good: no loop, no observers, GPU memory released, poster shown
  let dead = false, lost = false, lostTimer = 0, stageIO = null;
  function shutdown(why) {
    if (dead) return;
    dead = true; running = false; clearTimeout(lostTimer);
    renderer.setAnimationLoop(null);
    if (stageIO) stageIO.disconnect();
    document.removeEventListener("visibilitychange", wake);
    document.removeEventListener("visibilitychange", armLost);
    try { renderer.dispose(); } catch {}
    noGL(why);
  }
  // context loss (e.g. iOS after an app switch): wait for a restore, poster only if none comes within 3 s
  // of visible time; iOS drops the context in the background and restores it on return, so the clock
  // starts (again) only while the tab is visible
  function armLost() {
    clearTimeout(lostTimer);
    if (lost && !dead && !document.hidden) lostTimer = setTimeout(() => shutdown("context lost"), 3000);
  }
  document.addEventListener("visibilitychange", armLost);
  canvas.addEventListener("webglcontextlost", (e) => {
    e.preventDefault();
    lost = true; running = false; renderer.setAnimationLoop(null);
    armLost();
  });
  canvas.addEventListener("webglcontextrestored", () => {
    if (dead) return;
    clearTimeout(lostTimer); lost = false;
    // three.js re-inits its GL state on restore and re-uploads geometry and textures on the next draw;
    // the environment map is a render target, so it has to be generated again
    makeEnv();
    if (S.ready) renderer.compile(scene, camera);
    wake();
  });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = L.exposure;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(BG);
  scene.fog = new THREE.Fog(BG, 8, 17);
  function makeEnv() {
    const pm = new THREE.PMREMGenerator(renderer), old = scene.environment;
    scene.environment = pm.fromScene(new RoomEnvironment(), 0.04).texture;
    pm.dispose(); if (old) old.dispose();
  }
  scene.environmentIntensity = L.env;
  const key = new THREE.SpotLight(0xfff1dc, L.key, 0, 0.55, 0.6, 2);
  key.position.set(...L.keyPos); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = L.shadowBias;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(BRASS, L.rim); rim.position.set(-2.5, 1.2, -2.5); scene.add(rim);
  scene.add(new THREE.HemisphereLight(0xcfc6b3, 0x0b0b0c, L.hemi));
  // floor: a lit disc whose alpha fades radially to nothing, so no horizon or edge marks where the stage ends
  // (unit radius, scaled to the model once it is in: floorFade = [solid to, gone at] x size)
  const fade = document.createElement("canvas"); fade.width = fade.height = 256;
  { const g = fade.getContext("2d"), gr = g.createRadialGradient(128, 128, 0, 128, 128, 128), a = L.floorFade[0] / L.floorFade[1];
    for (let i = 0; i <= 8; i++) { const u = i / 8, k = 1 - u * u * (3 - 2 * u); gr.addColorStop(a + (1 - a) * u, `rgb(${Math.round(k * 255)},${Math.round(k * 255)},${Math.round(k * 255)})`); }
    gr.addColorStop(0, "#fff"); g.fillStyle = gr; g.fillRect(0, 0, 256, 256); }
  const floor = new THREE.Mesh(new THREE.CircleGeometry(1, 96), new THREE.MeshStandardMaterial({ color: L.floor, roughness: 0.92, transparent: true, alphaMap: new THREE.CanvasTexture(fade), depthWrite: false }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; floor.renderOrder = -1; scene.add(floor);
  const pool = new THREE.Mesh(new THREE.CircleGeometry(L.poolR, 64), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: L.pool, alphaMap: floor.material.alphaMap, depthWrite: false }));   // soft-edged pool
  pool.rotation.x = -Math.PI / 2; pool.position.y = 0.002; scene.add(pool);
  const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 40);

  // ---------- loading with real progress
  const prog = { got: 0, total: BYTES.body + BYTES.roof, sizes: { ...BYTES } };
  const showProgress = () => { loadEl.textContent = `Загружаем прицеп… ${Math.min(99, Math.floor((prog.got / prog.total) * 100))}%`; };
  async function fetchGLB(url, part) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(url + " " + res.status);
    const type = (res.headers.get("content-type") || "").toLowerCase();
    if (/^text\/|html|json/.test(type)) throw new Error(url + " is " + type);   // an error page, not a model
    const len = +res.headers.get("content-length");
    if (len > 0 && !res.headers.get("content-encoding")) { prog.total += len - prog.sizes[part]; prog.sizes[part] = len; }
    const reader = res.body.getReader(); const chunks = []; let got = 0;
    try {
      for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; prog.got += value.length; showProgress(); }
      const buf = new Uint8Array(got); let o = 0; for (const c of chunks) { buf.set(c, o); o += c.length; }
      return await new Promise((ok, bad) => new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).parse(buf.buffer, "", ok, bad));
    } catch (e) { prog.got -= got; showProgress(); throw e; }   // the fallback URL starts this part again from zero
  }
  showProgress();

  // ---------- state
  const S = { body: null, roof: null, struts: [], cables: [], k: 1, center: new THREE.Vector3(), size: 1, side: 1, ready: false };
  const clamp01 = (x) => Math.max(0, Math.min(1, x));
  const ease0 = (t) => t * t * (3 - 2 * t);
  const ramp01 = (t, a, b) => ease0(clamp01((t - a) / (b - a)));
  const FREE = TUNE.free;   // the free (default) view; part shots are in TUNE.shots
  const PARTS = [
    { id: "nose", words: "ящик", shot: TUNE.shots.nose, face: [0, 0.4, 1], anchor: TUNE.anchors.nose,
      pick: ["nose_lid", "box_back", "box_floor", "nose_shell"],
      apply(t, n) { n.nose_lid.rotation.x = THREE.MathUtils.degToRad(-(n.openDeg || 95)) * ease0(t); } },
    { id: "kitchen", words: "кухню", shot: TUNE.shots.kitchen, face: "side", anchor: TUNE.anchors.kitchen,
      pick: ["kitchen_door", "kitchen_table", "kitchen_slide", "kitchen_shelf_back", "crate_tall", "crate_top", "crate_low", "stove_case", "kitchen_front_back"],
      apply(t, n, side) {
        n.kitchen_door.rotation.y = -side * THREE.MathUtils.degToRad(100) * ease0(clamp01(t * 1.6));
        n.kitchen_table.rotation.z = -side * THREE.MathUtils.degToRad(90) * ease0(clamp01(t * 1.6 - 0.25));
        n.kitchen_slide.position.x = n.slideHome + side * 0.24 * ease0(clamp01(t * 1.8 - 0.8));
      } },
    { id: "tent", words: "палатку", shot: TUNE.shots.tent, face: null, anchor: TUNE.anchors.tent,
      pick: ["tent_cover", "tent_base_a", "tent_cabin", "tent_annex", "tent_flap"],
      apply(t, n) {
        const c = n.tent_cover, k1 = ramp01(t, 0, 0.25);                     // cover comes off
        c.position.copy(n.coverHome).addScaledVector(n.coverMove, k1);
        c.visible = k1 < 0.999; c.traverse((o) => { if (o.material) { o.material.transparent = k1 > 0; o.material.opacity = 1 - k1; } });
        n.tent_flap.rotation.z = -Math.PI * (1 - ramp01(t, 0.2, 0.5));        // second half of the base flips out
        n.tent_flap.visible = t > 0.15; n.tent_base_a.visible = t > 0.12;
        const k3 = ramp01(t, 0.45, 0.75);                                      // canvas cabin rises
        n.tent_cabin.visible = k3 > 0; n.tent_cabin.scale.y = Math.max(0.02, k3);
        const k4 = ramp01(t, 0.55, 0.8);                                       // ladder slides down
        n.tent_ladder.visible = k4 > 0; n.tent_ladder.scale.y = Math.max(0.02, k4);
        const k5 = clamp01((t - 0.7) / 0.3);                                   // annex room drops and settles
        const drop = k5 <= 0 ? 0 : 1 + 2.2 * Math.pow(k5 - 1, 3) + 1.2 * Math.pow(k5 - 1, 2);   // ease-out-back
        n.tent_annex.visible = k5 > 0; n.tent_annex.scale.y = Math.max(0.02, drop);
      } },
  ];
  for (const P of PARTS) Object.assign(P, { t: 0, want: 0, frozen: false, nodes: {}, ok: false,
    btn: btns.find((b) => b.dataset.part === P.id), dot: dots.find((d) => d.dataset.part === P.id) });

  // ---------- rooftop tent (soft fold-out tent, unfolds over the -x side, away from the kitchen)
  function rng(seed) { return () => ((seed = (seed * 16807) % 2147483647) / 2147483647); }
  // canvas weave + mottling; the folds themselves are real geometry (cloth below)
  function fabric(base, seed, seams) {
    const c = document.createElement("canvas"); c.width = c.height = 512; const g = c.getContext("2d"), r = rng(seed);
    g.fillStyle = base; g.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 260; i++) {                       // faint mottling
      const x = r() * 512, y = r() * 512, rad = 8 + r() * 40;
      const gr = g.createRadialGradient(x, y, 0, x, y, rad);
      gr.addColorStop(0, r() < 0.5 ? "rgba(255,255,240,0.012)" : "rgba(0,0,0,0.014)"); gr.addColorStop(1, "rgba(0,0,0,0)");
      g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
    g.globalAlpha = 0.05; g.fillStyle = "#000";            // weave
    for (let y = 0; y < 512; y += 3) g.fillRect(0, y, 512, 1);
    for (let x = 0; x < 512; x += 3) g.fillRect(x, 0, 1, 512);
    g.globalAlpha = 1;
    if (seams) { g.strokeStyle = "rgba(0,0,0,0.16)"; g.lineWidth = 2; g.setLineDash([6, 5]); g.beginPath(); g.moveTo(0, 6); g.lineTo(512, 6); g.moveTo(0, 506); g.lineTo(512, 506); g.stroke(); }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
    return t;
  }
  // wrinkle field: sharp creases (ridged sines) + soft folds
  function wrinkles(seed) {
    const r = rng(seed), w = [];
    for (let i = 0; i < 9; i++) { const a = (r() - 0.5) * 1.4 + (i % 3 === 0 ? Math.PI / 2 : 0); const f = 1.5 + r() * 6; w.push([Math.cos(a) * f, Math.sin(a) * f, r() * 6.283, 0.3 + r() * 0.7, i % 2]); }
    return (x, y) => { let s = 0, n = 0; for (const [fx, fy, ph, k, ridge] of w) { const v = Math.sin((x * fx + y * fy) * 6.283 + ph); s += k * (ridge ? 1 - 2 * Math.abs(v) : v); n += k; } return s / n; };
  }
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  // a fabric panel between four corners (bilinear), pinned at the edges, wrinkled and bowed along its outward normal
  function cloth(c00, c10, c01, c11, mat, o = {}) {
    const amp = o.amp ?? 0.01, bulge = o.bulge ?? 0, seed = o.seed ?? 1, nf = wrinkles(seed);
    const lu = Math.max(c00.distanceTo(c10), c01.distanceTo(c11)), lv = Math.max(c00.distanceTo(c01), c10.distanceTo(c11));
    const su = Math.max(4, Math.round(lu * (o.res ?? 36))), sv = Math.max(4, Math.round(lv * (o.res ?? 36)));
    const g = new THREE.PlaneGeometry(1, 1, su, sv), pos = g.attributes.position, uv = g.attributes.uv;
    const N = new THREE.Vector3().subVectors(c10, c00).cross(new THREE.Vector3().subVectors(c01, c00)).normalize();
    if (o.out && N.dot(o.out) < 0) N.negate();
    const p = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      a.lerpVectors(c00, c10, u); b.lerpVectors(c01, c11, u); p.lerpVectors(a, b, v);
      const pin = Math.pow(Math.sin(Math.PI * u) * Math.sin(Math.PI * (o.freeBottom ? (v * 0.5 + 0.5) : v)), 0.6);
      const d = amp * nf(u * lu, v * lv) * pin + bulge * Math.sin(Math.PI * u) * Math.sin(Math.PI * v);
      p.addScaledVector(N, d);
      pos.setXYZ(i, p.x, p.y, p.z); uv.setXY(i, (u * lu) / 0.7, (v * lv) / 0.7);
    }
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; return m;
  }
  function tube(points, r, mat, closed = false) {
    const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, closed, "catmullrom", 0.1), Math.max(8, points.length * 8), r, 6, closed), mat);
    m.castShadow = true; return m;
  }
  function rodBetween(a, b, r, mat) {
    const d = new THREE.Vector3().subVectors(b, a), m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 8), mat);
    m.position.copy(a).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(V3(0, 1, 0), d.normalize()); m.castShadow = true; return m;
  }
  // rounded window (mesh) with a zip around it, in a wall's plane
  function windowShape(w, h, r) {
    const s = new THREE.Shape(); s.moveTo(-w / 2, -h / 2); s.lineTo(w / 2, -h / 2); s.lineTo(w / 2, h / 2 - r);
    s.quadraticCurveTo(w / 2, h / 2, w / 2 - r, h / 2); s.lineTo(-w / 2 + r, h / 2); s.quadraticCurveTo(-w / 2, h / 2, -w / 2, h / 2 - r); s.lineTo(-w / 2, -h / 2);
    return s;
  }
  async function buildTent(roof) {   // in a few steps, a frame apart (fabric textures and cloth are the heavy parts)
    const cover = roof.getObjectByName("tent_cover"); if (!cover) return;
    const cb = new THREE.Box3().setFromObject(cover);
    const W = Math.max(Math.min((cb.max.x - cb.min.x) * 1.25, 1.2), 1.05), L = (cb.max.z - cb.min.z) * 1.05;   // real tent: ~1.2 x 2.4 m open
    const baseY = cb.min.y + 0.02, BT = 0.045;
    const M = (map, rough = 0.95) => new THREE.MeshStandardMaterial({ map, roughness: rough, side: THREE.DoubleSide });
    const olive = M(fabric("#a2a68c", 7, true));
    await nextFrame();
    const oliveDark = M(fabric("#8c9078", 11));
    await nextFrame();
    const fly = M(fabric("#5a3a2c", 3, true), 0.8);
    await nextFrame();
    const meshMat = new THREE.MeshStandardMaterial({ color: 0x17191b, roughness: 0.85, side: THREE.DoubleSide, transparent: true, opacity: 0.92 });
    const trim = new THREE.MeshStandardMaterial({ color: 0x6d7156, roughness: 0.9, side: THREE.DoubleSide });
    const zip = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.5 });
    const strapM = new THREE.MeshStandardMaterial({ color: 0x111111, roughness: 0.7 });
    const board = new THREE.MeshStandardMaterial({ color: 0x2b2d30, roughness: 0.6, metalness: 0.3 });
    const alu = new THREE.MeshStandardMaterial({ color: 0xc9cbce, roughness: 0.3, metalness: 1 });
    const groundM = new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.7, side: THREE.DoubleSide });
    const box = (w, h, d, m, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = o.receiveShadow = true; return o; };
    const T = new THREE.Group(); T.name = "tent"; T.position.set(cb.min.x, baseY, (cb.min.z + cb.max.z) / 2); scene.add(T);

    // base boards: A stays on the rack, the flap flips out over the side (hinge on A's outer top edge)
    const A = box(W, BT, L, board, W / 2, BT / 2, 0); A.name = "tent_base_a"; T.add(A);
    const flap = new THREE.Group(); flap.name = "tent_flap"; flap.position.set(0, BT, 0); T.add(flap);
    flap.add(box(W, BT, L, board, -W / 2, -BT / 2, 0));

    // cabin
    const cabin = new THREE.Group(); cabin.name = "tent_cabin"; cabin.position.set(0, BT, 0); T.add(cabin);
    const HW = 0.95, RH = 0.34, OV = 0.1, z0 = L / 2, x0 = -W, x1 = W;
    const out = { xn: V3(-1, 0, 0), xp: V3(1, 0, 0), zn: V3(0, 0, -1), zp: V3(0, 0, 1), up: V3(0, 1, 0) };
    cabin.add(cloth(V3(x0, 0, z0), V3(x0, 0, -z0), V3(x0, HW, z0), V3(x0, HW, -z0), olive, { amp: 0.02, bulge: 0.025, seed: 3, out: out.xn }));
    cabin.add(cloth(V3(x1, 0, -z0), V3(x1, 0, z0), V3(x1, HW, -z0), V3(x1, HW, z0), olive, { amp: 0.02, bulge: 0.02, seed: 5, out: out.xp }));
    for (const sz of [-1, 1]) {
      cabin.add(cloth(V3(x0, 0, sz * z0), V3(x1, 0, sz * z0), V3(x0, HW, sz * z0), V3(x1, HW, sz * z0), olive, { amp: 0.018, bulge: 0.02, seed: 8 + sz, out: sz > 0 ? out.zp : out.zn }));
      cabin.add(cloth(V3(x0, HW, sz * z0), V3(x1, HW, sz * z0), V3(0, HW + RH * 0.95, sz * z0), V3(0, HW + RH * 0.95, sz * z0), olive, { amp: 0.006, seed: 12 + sz, out: sz > 0 ? out.zp : out.zn }));
    }
    // rain fly: two sagging slopes and a hanging edge band
    for (const sx of [-1, 1]) {
      const e = sx * (W + OV);
      cabin.add(cloth(V3(e, HW, z0 + OV), V3(e, HW, -z0 - OV), V3(0, HW + RH, z0 + OV), V3(0, HW + RH, -z0 - OV), fly, { amp: 0.008, bulge: -0.035, seed: 20 + sx, out: out.up }));
      cabin.add(cloth(V3(e, HW, z0 + OV), V3(e, HW, -z0 - OV), V3(e, HW - 0.07, z0 + OV), V3(e, HW - 0.07, -z0 - OV), fly, { amp: 0.006, seed: 24 + sx, res: 20, out: sx > 0 ? out.xp : out.xn }));
    }
    await nextFrame();
    // windows (outer half of each end + outer long side), each with a zip, an awning flap and two poles
    const winGeo = (w, h) => new THREE.ShapeGeometry(windowShape(w, h, 0.09), 8);
    const addWindow = (cx, cy, cz, rotY, w, h, flapOut) => {
      const g = new THREE.Group(); g.position.set(cx, cy, cz); g.rotation.y = rotY; g.translateZ(0.022); cabin.add(g);   // clear of the bowed wall
      const tr = new THREE.Mesh(winGeo(w + 0.07, h + 0.07), trim); tr.position.z = 0.024; g.add(tr);
      const ms = new THREE.Mesh(winGeo(w, h), meshMat); ms.position.z = 0.028; g.add(ms);
      const pts = windowShape(w + 0.04, h + 0.04, 0.1).getPoints(10).map((p) => V3(p.x, p.y, 0.03));
      g.add(tube(pts.slice(0, Math.floor(pts.length * 0.75)), 0.005, zip));
      const fl = cloth(V3(-w / 2 - 0.05, h / 2 + 0.06, 0.03), V3(w / 2 + 0.05, h / 2 + 0.06, 0.03), V3(-w / 2 - 0.05, h / 2 - 0.06, flapOut), V3(w / 2 + 0.05, h / 2 - 0.06, flapOut), fly, { amp: 0.006, bulge: -0.02, seed: 31, res: 24 });
      g.add(fl);
      for (const s of [-1, 1]) g.add(rodBetween(V3(s * (w / 2 + 0.03), -h * 0.15, 0.03), V3(s * (w / 2 + 0.05), h / 2 - 0.06, flapOut), 0.006, alu));
    };
    for (const sz of [-1, 1]) addWindow(-W * 0.5, HW * 0.55, sz * z0, sz > 0 ? 0 : Math.PI, W * 0.72, HW * 0.48, 0.42);
    addWindow(x0, HW * 0.55, 0, -Math.PI / 2, L * 0.42, HW * 0.48, 0.38);
    // corner piping and hanging straps with buckles
    for (const cx of [x0, x1]) for (const sz of [-1, 1]) cabin.add(tube([V3(cx, 0, sz * z0), V3(cx, HW * 0.5, sz * z0), V3(cx, HW, sz * z0)], 0.009, trim));
    for (const [cx, cz, ox, oz] of [[x0, z0 * 0.55, -1, 0], [x0, -z0 * 0.55, -1, 0], [-W * 0.08, z0, 0, 1], [-W * 0.08, -z0, 0, -1]]) {
      cabin.add(box(ox ? 0.006 : 0.03, 0.42, oz ? 0.006 : 0.03, strapM, cx + ox * 0.03, HW - 0.24, cz + oz * 0.03));
      cabin.add(box(ox ? 0.012 : 0.045, 0.03, oz ? 0.012 : 0.045, strapM, cx + ox * 0.034, HW - 0.44, cz + oz * 0.034));
    }

    await nextFrame();
    // annex room under the flap, down to the ground: flared skirt, zipped door panel, rolled-up rear door
    const annex = new THREE.Group(); annex.name = "tent_annex"; T.add(annex);
    const AH = baseY, az = L / 2 - 0.03, FL = 0.13;
    const xo0 = -W + 0.02, xo1 = xo0 - FL, xi = -0.02;
    annex.add(cloth(V3(xo0, 0, az), V3(xo0, 0, -az), V3(xo1, -AH, az), V3(xo1, -AH, -az), olive, { amp: 0.03, bulge: 0, seed: 41, out: out.xn, freeBottom: true }));
    annex.add(cloth(V3(xi, 0, -az), V3(xi, 0, az), V3(xi, -AH, -az), V3(xi, -AH, az), oliveDark, { amp: 0.02, seed: 43, out: out.xp }));
    annex.add(cloth(V3(xo0, 0, az), V3(xi, 0, az), V3(xo1, -AH, az), V3(xi, -AH, az), olive, { amp: 0.045, bulge: 0.025, seed: 45, out: out.zp, freeBottom: true }));
    const dx0 = xo0 + (xi - xo0) * 0.3, dx1 = xo0 + (xi - xo0) * 0.74, dTop = -AH * 0.16, lerpX = (y) => xo0 + (xo1 - xo0) * (-y / AH);
    annex.add(cloth(V3(xo0, 0, -az), V3(dx0, 0, -az), V3(xo1, -AH, -az), V3(dx0 - FL * 0.3, -AH, -az), olive, { amp: 0.045, seed: 47, out: out.zn, freeBottom: true }));
    annex.add(cloth(V3(dx1, 0, -az), V3(xi, 0, -az), V3(dx1, -AH, -az), V3(xi, -AH, -az), olive, { amp: 0.04, seed: 49, out: out.zn, freeBottom: true }));
    annex.add(cloth(V3(dx0, 0, -az), V3(dx1, 0, -az), V3(dx0, dTop, -az), V3(dx1, dTop, -az), olive, { amp: 0.01, seed: 51, out: out.zn }));
    const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, dx1 - dx0 + 0.04, 14), oliveDark); roll.rotation.z = Math.PI / 2; roll.position.set((dx0 + dx1) / 2, dTop - 0.03, -az - 0.04); roll.castShadow = true; annex.add(roll);
    for (const s of [0.25, 0.75]) annex.add(box(0.025, 0.14, 0.006, strapM, dx0 + (dx1 - dx0) * s, dTop - 0.02, -az - 0.093));
    annex.add(tube([V3(dx0, -AH, -az - 0.004), V3(dx0, dTop, -az - 0.004)], 0.005, zip));
    annex.add(tube([V3(dx1, -AH, -az - 0.004), V3(dx1, dTop, -az - 0.004)], 0.005, zip));
    // zipped door panel on the outer wall (inverted U of zip)
    const dz0 = -az * 0.35, dz1 = az * 0.45, dpTop = -AH * 0.12, dpBot = -AH * 0.97;
    const on = (y, z) => V3(lerpX(y) - 0.045, y, z);
    annex.add(cloth(on(dpTop, dz1), on(dpTop, dz0), on(dpBot, dz1), on(dpBot, dz0), oliveDark, { amp: 0.008, seed: 53, out: out.xn, freeBottom: true }));
    annex.add(tube([on(dpBot, dz1), on(dpTop, dz1), on(dpTop, (dz0 + dz1) / 2), on(dpTop, dz0), on(dpBot, dz0)].map((p) => p.add(V3(-0.006, 0, 0))), 0.005, zip));
    annex.add(box(W + FL, 0.004, az * 2, groundM, -W / 2 - FL / 2, -AH + 0.002, 0));

    // ladder: round rails and rungs, from the flap's outer edge to the ground (inside the annex, seen through the door)
    const ladder = new THREE.Group(); ladder.name = "tent_ladder"; ladder.position.set(-W + 0.5, 0, -az + 0.3); T.add(ladder);
    const lean = 0.18, LL = AH / Math.cos(lean), foot = V3(-Math.sin(lean) * LL, -AH, 0);
    for (const zz of [-0.2, 0.2]) ladder.add(rodBetween(V3(0, 0, zz), foot.clone().setZ(zz), 0.016, alu));
    for (let i = 1; i < 8; i++) { const p = V3(0, 0, 0).lerp(foot, i / 8); ladder.add(rodBetween(p.clone().setZ(-0.2), p.clone().setZ(0.2), 0.011, alu)); }
    for (const g of [flap, cabin, annex, ladder]) g.visible = false;
  }

  // v2: the open cloth tent comes inside the roof file (node "tent_open", built in Blender); it is moved out of the
  // roof, given the page's canvas weave, and split into three pivots the tent part animates: the base unfolds out
  // over the door side, the fabric rises from the base, the ladder slides down
  function setupTentV2(root) {
    const fab = { canvas_olive_b: ["#8f9469", 7, true], canvas_olive_dark_b: ["#6b7054", 11, false], canvas_fly_brown_b: ["#5e3326", 3, true] };
    const made = {};
    root.traverse((o) => {
      if (!o.isMesh) return;
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      const out = ms.map((m) => {
        const f = m && fab[m.name]; if (!f) return m;
        if (!made[m.name]) { made[m.name] = new THREE.MeshStandardMaterial({ map: fabric(f[0], f[1], f[2]), roughness: m.name === "canvas_fly_brown_b" ? 0.8 : 0.95, side: THREE.DoubleSide }); made[m.name].name = m.name; }
        return made[m.name];
      });
      o.material = Array.isArray(o.material) ? out : out[0];
    });
    scene.attach(root); root.name = "tent"; root.updateMatrixWorld(true);
    const bx = (o) => { const b = new THREE.Box3().setFromObject(o); return [root.worldToLocal(b.min.clone()), root.worldToLocal(b.max.clone())]; };
    const pivot = (name, at, kids) => {
      const g = new THREE.Group(); g.name = name; g.position.copy(at); root.add(g); g.updateMatrixWorld(true);
      for (const k of kids) g.attach(k);
      return g;
    };
    const base = root.getObjectByName("tent_open_base"), ladder = root.getObjectByName("tent_open_ladder");
    const rest = root.children.filter((o) => o !== base && o !== ladder);
    const [b0, b1] = bx(base), [l0, l1] = bx(ladder);
    const c0 = new THREE.Vector3(b1.x, (b0.y + b1.y) / 2, (b0.z + b1.z) / 2);                         // kitchen-side edge of the base
    pivot("tent_base_a", c0, [base]);
    pivot("tent_cabin", new THREE.Vector3((b0.x + b1.x) / 2, b1.y, (b0.z + b1.z) / 2), rest);          // base top
    pivot("tent_ladder", new THREE.Vector3((l0.x + l1.x) / 2, l1.y, (l0.z + l1.z) / 2), [ladder]);     // ladder top
    const P = PARTS[2];
    P.pick = ["tent_cover", "tent_base_a", "tent_cabin"];
    P.apply = (t, n) => {
      const c = n.tent_cover, k1 = ramp01(t, 0, 0.25);                     // cover comes off
      c.position.copy(n.coverHome).addScaledVector(n.coverMove, k1);
      c.visible = k1 < 0.999; c.traverse((o) => { if (o.material) { o.material.transparent = k1 > 0; o.material.opacity = 1 - k1; } });
      const k2 = ramp01(t, 0.12, 0.45);                                      // base unfolds over the side
      n.tent_base_a.visible = t > 0.12; n.tent_base_a.scale.x = 0.5 + 0.5 * k2;
      const k3 = ramp01(t, 0.45, 0.8);                                       // canvas rises
      n.tent_cabin.visible = k3 > 0; n.tent_cabin.scale.y = Math.max(0.02, k3);
      const k4 = ramp01(t, 0.6, 0.85);                                       // ladder slides down
      n.tent_ladder.visible = k4 > 0; n.tent_ladder.scale.y = Math.max(0.02, k4);
    };
  }

  const load = (urls, part) => urls.slice(1).reduce((p, u) => p.catch(() => fetchGLB(u, part)), fetchGLB(urls[0], part));
  async function build([b, r]) {
    const body = b.scene, roof = r.scene;
    for (const m of [body, roof]) m.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; if (o.material) o.material.side = THREE.DoubleSide; } });
    // body: model units -> metres (real trailer is ~1.55 m wide incl. fenders)
    const k = 1.55 / new THREE.Box3().setFromObject(body).getSize(new THREE.Vector3()).x;
    body.scale.setScalar(k);
    const bb = new THREE.Box3().setFromObject(body);
    body.position.x -= (bb.min.x + bb.max.x) / 2;
    body.position.z -= (bb.min.z + bb.max.z) / 2;
    body.position.y -= bb.min.y;
    scene.add(body);
    // table cables
    const cableMat = new THREE.MeshStandardMaterial({ color: 0xbfbfbf, metalness: 1, roughness: 0.3 });
    for (const s of ["f", "r"]) {
      const a = body.getObjectByName("cable_body_" + s), b2 = body.getObjectByName("cable_table_" + s);
      if (a && b2) { const m = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 6), cableMat); scene.add(m); S.cables.push({ a, b: b2, m }); }
    }
    // gas struts: a cylinder and a rod drawn between an anchor in the box and one under the lid
    const strutMat = new THREE.MeshStandardMaterial({ color: 0x151515, metalness: 0.6, roughness: 0.4 });
    const rodMat = new THREE.MeshStandardMaterial({ color: 0xd8d8d8, metalness: 1, roughness: 0.2 });
    const unit = new THREE.CylinderGeometry(1, 1, 1, 14);
    for (const s of ["l", "r"]) {
      const a = body.getObjectByName("strut_base_" + s), b2 = body.getObjectByName("strut_lid_" + s);
      if (!a || !b2) continue;
      const tb = new THREE.Mesh(unit, strutMat), rod = new THREE.Mesh(unit, rodMat);
      tb.castShadow = rod.castShadow = true; scene.add(tb, rod);
      S.struts.push({ a, b: b2, tube: tb, rod });
    }
    S.k = k;
    // roof: turn to run along the body, fit to the main box (behind the nose lid hinge), sit on top
    // main box in model units (glTF: front = +z): nose hinge z 0.506, rear z -0.392, roof line y 0.626
    body.updateMatrixWorld(true);
    const W = (x, y, z) => body.localToWorld(new THREE.Vector3(x, y, z));
    const frontZ = W(0, 0, 0.506).z, rearZ = W(0, 0, -0.37).z, topY = W(0, 0.626, 0).y;
    const bodyW = (W(0.235, 0, 0).x - W(-0.235, 0, 0).x);
    const roofV2 = !!roof.getObjectByName("roof_v2");   // v2 roof: built in the body's own frame, so it takes the body's transform
    if (roofV2) { roof.position.copy(body.position); roof.quaternion.copy(body.quaternion); roof.scale.copy(body.scale); }
    else {
      roof.rotation.y = Math.PI / 2;
      const rs = new THREE.Box3().setFromObject(roof).getSize(new THREE.Vector3());
      roof.scale.set((frontZ - rearZ) / rs.z, 1, bodyW / rs.x);   // after the 90° turn, local x runs along world z
      roof.scale.y = roof.scale.z;
      const rb = new THREE.Box3().setFromObject(roof);
      roof.position.set(-(rb.min.x + rb.max.x) / 2, topY - rb.min.y + 0.005, (rearZ + frontZ) / 2 - (rb.min.z + rb.max.z) / 2);
    }
    scene.add(roof);
    roof.updateMatrixWorld(true);
    await nextFrame(); if (dead) return;
    const tentV2 = roof.getObjectByName("tent_open");
    if (tentV2) setupTentV2(tentV2); else await buildTent(roof);
    await nextFrame(); if (dead) return;
    for (const P of PARTS) {
      for (const nm of [...P.pick, P.anchor]) P.nodes[nm] = scene.getObjectByName(nm);
      P.ok = P.pick.every((nm) => P.nodes[nm]) && !!P.nodes[P.anchor];
    }
    PARTS[0].nodes.openDeg = roofV2 ? 160 : 95;   // v2 lid is hinged at the top of the front slope and swings up to vertical
    const kp = PARTS[1].nodes;
    if (kp.kitchen_slide) { kp.slideHome = kp.kitchen_slide.position.x; S.side = Math.sign(kp.kitchen_door.position.x) || 1; }
    const tp = PARTS[2].nodes;
    if (tp.tent_cover) { tp.coverHome = tp.tent_cover.position.clone();   // cover lifts off: up and toward the rear (v2: in roof-local units)
      tp.coverMove = roofV2 ? new THREE.Vector3(0, 0.40 / k, -0.24 / k) : new THREE.Vector3(0.3, 0.5, 0); tp.tent_ladder = scene.getObjectByName("tent_ladder");
      tp.tent_cover.traverse((o) => { if (o.material) o.material = o.material.clone(); }); }
    S.body = body; S.roof = roof;
    const all = new THREE.Box3().setFromObject(body).union(new THREE.Box3().setFromObject(roof));
    all.getCenter(S.center); S.size = all.getSize(new THREE.Vector3()).length();
    key.target.position.copy(S.center);
    floor.scale.setScalar(S.size * L.floorFade[1]); floor.position.set(S.center.x, 0, S.center.z);
    for (const P of PARTS) { if (!P.ok) { if (P.btn) P.btn.hidden = true; if (P.dot) P.dot.hidden = true; } }
    // ?open=…&t=… for checks: that part at t, camera on its shot, no auto-rotate
    const P0 = PARTS.find((P) => P.id === openId && P.ok);
    if (openId) noAuto = true;
    if (P0) { P0.want = 1; P0.t = openT; P0.frozen = true; order.push(P0); aimAt(P0.shot); Object.assign(cam, goal); }
    for (const P of PARTS) P.apply(clamp01(P.t), P.nodes, S.side);
    syncUI();
    // shaders compile in parallel where the driver can (KHR_parallel_shader_compile), then textures upload one per frame
    await renderer.compileAsync(scene, camera); if (dead) return;
    const maps = new Set();
    scene.traverse((o) => { for (const m of [].concat(o.material || [])) for (const k of ["map", "normalMap", "roughnessMap", "metalnessMap", "aoMap", "emissiveMap"]) if (m[k]) maps.add(m[k]); });
    for (const t of maps) { await nextFrame(); if (dead) return; renderer.initTexture(t); }
    await nextFrame(); if (dead) return;
    for (const b of btns) b.disabled = false;
    S.ready = true;
    loadEl.textContent = "Загружаем прицеп… 100%";
    root.classList.add("is-ready");
    stage.tabIndex = 0;
    lastInput = performance.now();
    wake(); syncTools();
    onReady();
    maybeHint();
  }

  // ---------- camera: current values ease toward the goal; drag moves both
  // zoom is a factor on top of the shot's distance: d = size * dist * zoom * fit, clamped to TUNE.zoom x size
  const cam = { az: FREE[0], el: FREE[1], dist: FREE[2], lift: FREE[3], zoff: FREE[4], zoom: 1 };
  const goal = { ...cam };
  const EL_MIN = 6, EL_MAX = 28;
  const order = [];                 // the open part (one at a time; the camera follows it)
  // noAuto: ?open= stills; took: the visitor has touched the model, so the idle spin stops (until «Исходный вид»);
  // turned: the view differs from the default by the visitor's hand (shows the reset button)
  let noAuto = false, took = false, turned = false, lastInput = performance.now(), vel = 0, spin = 0;
  const wrap180 = (d) => ((d % 360) + 540) % 360 - 180;
  function aimAt(s) {
    goal.az = cam.az + wrap180(s[0] - cam.az); goal.el = s[1]; goal.dist = s[2]; goal.lift = s[3]; goal.zoff = s[4];
  }
  function free() { goal.el = FREE[1]; goal.dist = FREE[2]; goal.lift = FREE[3]; goal.zoff = FREE[4]; }
  const zLim = () => {
    const k = goal.dist * fit;
    return [Math.min(1, TUNE.zoom[0] / k), Math.max(1, TUNE.zoom[1] / k)];
  };
  function setZoom(z) {
    const [lo, hi] = zLim();
    goal.zoom = Math.max(lo, Math.min(hi, z));
    syncTools();
  }
  const touched = () => { took = true; nudgeStop(); hideHint("rotate"); };

  // ---------- open / close parts (one at a time)
  function toggle(P) {
    if (!S.ready || !P.ok) return;
    P.frozen = false;
    const open = !P.want;
    for (const Q of PARTS) if (Q !== P && Q.want) { Q.want = 0; Q.frozen = false; }
    P.want = open ? 1 : 0;
    order.length = 0;
    if (open) { order.push(P); aimAt(P.shot); } else free();
    goal.zoom = 1;                   // each shot is framed on purpose
    noAuto = false; touched(); poke(); syncUI();
  }
  const live = $q(".tw-live"), liveImg = live && live.querySelector("img"), liveN = live && live.querySelector(".tw-live-n");
  function syncUI() {
    for (const P of PARTS) {
      const open = !!P.want, label = (open ? "Закрыть " : "Открыть ") + P.words;
      if (P.btn) { P.btn.setAttribute("aria-pressed", String(open)); P.btn.setAttribute("aria-label", label); }
      if (P.dot) { P.dot.setAttribute("aria-pressed", String(open)); P.dot.setAttribute("aria-label", label); if (fine) P.dot.title = label; }
    }
    // «Вживую: …» the real photo of the open part
    const P = order[0], L2 = P && TUNE.live[P.id];
    if (live) {
      live.hidden = !L2;
      if (L2) {
        live.href = `img/${L2[0]}.webp`; live.dataset.photo = L2[0];
        if (!liveImg.src.endsWith(`img/${L2[0]}-sm.webp`)) liveImg.src = `img/${L2[0]}-sm.webp`;
        liveN.textContent = L2[1];
      }
    }
    syncTools();
  }
  if (live) live.addEventListener("click", (e) => {
    const name = live.dataset.photo, lb = window.__lightbox;
    const img = name && [...document.querySelectorAll("#trailer .trailer-gallery img")].find((i) => (i.currentSrc || i.src).includes(`/${name}-sm.`) || (i.currentSrc || i.src).includes(`/${name}.`));
    if (lb && img) { e.preventDefault(); lb.open(img, live); }
  });
  for (const P of PARTS) {
    if (P.btn) {
      P.btn.addEventListener("click", () => toggle(P));
      // pointing at a chip lights its dot on the model
      const hl = (on) => () => { if (P.dot) P.dot.classList.toggle("is-hl", on); };
      for (const [ev, on] of [["pointerenter", true], ["pointerleave", false], ["focus", true], ["blur", false]]) P.btn.addEventListener(ev, hl(on));
    }
    if (P.dot) P.dot.addEventListener("click", () => { if (moved <= 6) toggle(P); });   // a drag that began on a dot is an orbit
  }

  // ---------- reset + zoom buttons
  const tReset = $q(".tw-reset"), tIn = $q(".tw-zin"), tOut = $q(".tw-zout");
  function syncTools() {
    const changed = turned || order.length > 0 || Math.abs(goal.zoom - 1) > 0.01;
    if (tReset && tReset.hidden === changed) {
      // keep focus somewhere sensible when the focused reset button goes away
      if (!changed && document.activeElement === tReset) stage.focus({ preventScroll: true });
      tReset.hidden = !changed;
    }
    const [lo, hi] = zLim();
    if (tIn) tIn.disabled = goal.zoom <= lo + 1e-3;
    if (tOut) tOut.disabled = goal.zoom >= hi - 1e-3;
  }
  function resetView() {
    if (!S.ready) return;
    for (const P of PARTS) { P.want = 0; P.frozen = false; }
    order.length = 0; free(); goal.zoom = 1;
    goal.az = cam.az + wrap180(FREE[0] - cam.az);
    turned = false; took = false; noAuto = false; vel = 0;
    lastInput = performance.now(); spin = 0; wake();   // the idle spin comes back after 4 s
    syncUI();
  }
  const zoomBy = (k) => { if (!S.ready) return; setZoom(goal.zoom * k); touched(); hideHint("zoom"); poke(); };
  if (tReset) tReset.addEventListener("click", resetView);
  if (tIn) tIn.addEventListener("click", () => zoomBy(1 / TUNE.zoomStep));
  if (tOut) tOut.addEventListener("click", () => zoomBy(TUNE.zoomStep));

  // ---------- keyboard on the focused stage: ← / → turn 15°, + / − zoom, 0 resets
  stage.addEventListener("keydown", (e) => {
    if (e.target !== stage || !S.ready || e.altKey || e.ctrlKey || e.metaKey) return;
    const k = e.key;
    if (k === "ArrowLeft" || k === "ArrowRight") { const d = k === "ArrowLeft" ? -15 : 15; goal.az += d; turned = true; touched(); poke(); syncTools(); }
    else if (k === "+" || k === "=") zoomBy(1 / TUNE.zoomStep);
    else if (k === "-" || k === "_") zoomBy(TUNE.zoomStep);
    else if (k === "0") resetView();
    else return;
    e.preventDefault();
  });

  // ---------- drag to orbit (yaw + a small pitch range), inertia on release; two fingers pinch to zoom
  let drag = null, moved = 0, pinch = null;
  const ptrs = new Map();
  const lenis = () => (window.__motion && window.__motion.lenis) || null;
  const poke = () => { lastInput = performance.now(); spin = 0; wake(); };
  const gap = () => { const [a, b] = [...ptrs.values()]; return Math.hypot(a.x - b.x, a.y - b.y) || 1; };
  const down = (e) => {
    if (e.button !== 0) return;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    if (S.ready) touched();
    if (ptrs.size === 2) {                                   // second finger: the orbit stops, the pinch starts
      pinch = { d0: gap(), z0: goal.zoom }; drag = null; moved = 99; vel = 0;
      root.classList.remove("is-drag"); hideHint("zoom");
      return;
    }
    if (ptrs.size > 2) return;
    drag = { x: e.clientX, y: e.clientY, t: performance.now() }; moved = 0; vel = 0;
    if (e.currentTarget === canvas) root.classList.add("is-drag");
    const l = lenis(); if (l) l.stop();
    poke();
  };
  const move = (e) => {
    const p = ptrs.get(e.pointerId); if (p) { p.x = e.clientX; p.y = e.clientY; }
    if (pinch) { if (ptrs.size >= 2 && S.ready) { setZoom(pinch.z0 * (pinch.d0 / gap())); turned = true; poke(); } return; }
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y, now = performance.now(), dt = Math.max(1, now - drag.t) / 1000;
    moved += Math.abs(dx) + Math.abs(dy);
    const dAz = -dx * 0.4;
    cam.az += dAz; goal.az += dAz;
    const el = Math.max(EL_MIN, Math.min(EL_MAX, cam.el + dy * 0.2));
    cam.el = goal.el = el;
    vel = vel * 0.6 + (dAz / dt) * 0.4;
    drag.x = e.clientX; drag.y = e.clientY; drag.t = now;
    if (moved > 6) { root.classList.add("is-drag"); if (S.ready && !turned) { turned = true; syncTools(); } }
    poke();
  };
  const endDrag = (e) => {
    if (e && e.pointerId !== undefined) ptrs.delete(e.pointerId);
    if (pinch && ptrs.size < 2) pinch = null;
    if (!drag) { if (ptrs.size === 0) { const l = lenis(); if (l) l.start(); } return; }
    if (performance.now() - drag.t > 80) vel = 0;           // held still before letting go: no throw
    vel = Math.max(-360, Math.min(360, vel));
    const rotated = moved > 6;
    drag = null; root.classList.remove("is-drag");
    const l = lenis(); if (l) l.start();
    poke();
    if (rotated) setTimeout(() => showHint("zoom"), 700);   // the zoom hint only after the first rotation
  };
  for (const el of [canvas, ...dots]) {
    el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", endDrag); el.addEventListener("pointercancel", endDrag);
    el.addEventListener("lostpointercapture", endDrag);
  }
  // two fingers on the stage never scroll or zoom the page (one finger still scrolls: touch-action pan-y)
  stage.addEventListener("touchmove", (e) => { if (e.touches.length > 1 && e.cancelable) e.preventDefault(); }, { passive: false });
  // Safari: trackpad pinch (macOS) and the iOS page-zoom gesture arrive as gesture* events
  let g0 = 1;
  stage.addEventListener("gesturestart", (e) => { e.preventDefault(); g0 = goal.zoom; });
  stage.addEventListener("gesturechange", (e) => {
    e.preventDefault();
    if (!pinch && S.ready && e.scale > 0) { setZoom(g0 / e.scale); turned = true; touched(); hideHint("zoom"); poke(); }   // iOS: the pointer pinch already zooms
  });
  stage.addEventListener("gestureend", (e) => e.preventDefault());
  // desktop: Ctrl/⌘ + wheel and trackpad pinch (a wheel event with ctrlKey) zoom; a plain wheel always scrolls the page
  let wheelT = 0;
  stage.addEventListener("wheel", (e) => {
    if (!S.ready) return;
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      e.lenisStopPropagation = true;                       // Lenis skips events marked like this
      stage.setAttribute("data-lenis-prevent", "");         // and any node with this attribute
      clearTimeout(wheelT); wheelT = setTimeout(() => stage.removeAttribute("data-lenis-prevent"), 300);
      const dy = Math.max(-25, Math.min(25, e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY));
      setZoom(goal.zoom * Math.exp(dy * 0.01)); turned = true; touched(); hideHint("zoom"); poke();
    } else if (took && fine) showHint("wheel");              // maps-style: how to zoom, once
  }, { passive: false });

  // tap on a part toggles it
  const ray = new THREE.Raycaster(), ndc = new THREE.Vector2();
  canvas.addEventListener("click", (e) => {
    if (!S.ready || moved > 6) return;
    const r = canvas.getBoundingClientRect();
    ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
    let best = null;
    for (const P of PARTS) {
      if (!P.ok) continue;
      const h = ray.intersectObjects(P.pick.map((n) => P.nodes[n]), true)[0];
      if (h && (!best || h.distance < best.d)) best = { P, d: h.distance };
    }
    if (best) toggle(best.P);
  });

  // ---------- one-time hints (per visit) and the rotation nudge
  const hint = $q(".tw-hint"), hintT = hint && hint.querySelector(".tw-hint-t");
  const mac = /Mac|iPhone|iPad/.test(navigator.platform || "") || /Mac OS/.test(navigator.userAgent);
  const HINTS = {
    rotate: [fine ? "Потяните, чтобы повернуть" : "Проведите пальцем, чтобы повернуть", 6000],
    zoom: [!fine ? "Двумя пальцами — приблизить" : mac ? "Щипок на тачпаде или Ctrl + колесо — приблизить" : "Ctrl + колесо — приблизить", 3000],
    wheel: [mac ? "Щипок на тачпаде или Ctrl + колесо — приблизить" : "Ctrl + колесо — приблизить", 2000],
  };
  let hintOn = null, hintTimer = 0;
  const seen = (k) => { try { return sessionStorage.getItem("tw-hint-" + k) === "1"; } catch { return false; } };
  const mark = (k) => { try { sessionStorage.setItem("tw-hint-" + k, "1"); } catch {} };
  function showHint(k) {
    if (!hint || !S.ready || openId || seen(k) || hintOn) return;
    mark(k);
    hintOn = k; hintT.textContent = HINTS[k][0];
    hint.classList.toggle("is-zoom", k !== "rotate");
    root.classList.add("is-hint");
    clearTimeout(hintTimer); hintTimer = setTimeout(() => hideHint(k), HINTS[k][1]);
  }
  function hideHint(k) {
    if (!hintOn || (k && hintOn !== k && !(k === "zoom" && hintOn === "wheel"))) return;
    hintOn = null; clearTimeout(hintTimer); root.classList.remove("is-hint");
  }
  // the first time the stage is 60% in view with the model in: the rotate hint, and the trailer turns ~25° and back
  let inView = false, nudge = null;
  function maybeHint() {
    if (!inView || !S.ready || openId || seen("rotate") || took) return;
    showHint("rotate");
    if (!reduce && !took) nudge = { t0: performance.now(), off: 0 };
  }
  function nudgeStop() { if (nudge) { cam.az += nudge.off; goal.az += nudge.off; nudge = null; } }
  if ("IntersectionObserver" in window) {
    new IntersectionObserver((es) => { const e = es[es.length - 1]; inView = e.intersectionRatio >= 0.6; maybeHint(); }, { threshold: [0, 0.6, 1] }).observe(stage);
  }
  for (const b of btns) b.addEventListener("click", () => hideHint());

  // ---------- render only while the stage is on screen and the tab is visible
  let onScreen = false, running = false;
  const clock = new THREE.Clock();
  if ("IntersectionObserver" in window) {
    stageIO = new IntersectionObserver((es) => { onScreen = es[es.length - 1].isIntersecting; wake(); });
    stageIO.observe(stage);
  } else onScreen = true;
  document.addEventListener("visibilitychange", wake);
  function wake() {
    const want = !dead && !lost && S.ready && onScreen && !document.hidden;   // nothing to draw before the models are in
    if (want === running) return;
    running = want; renderer.setAnimationLoop(want ? frame : null);
    if (want) clock.getDelta();
  }

  // ---------- size: narrow stages pull the camera back so the trailer fits across
  let W = 1, H = 1, fit = 1;
  function resize() {
    W = stage.clientWidth || 1; H = stage.clientHeight || 1;
    renderer.setSize(W, H, false); camera.aspect = W / H; camera.updateProjectionMatrix();
    // wide: fitWide (part shots as tuned); narrower: keep the horizontal extent; portrait (phones) pulled in
    // (TUNE.fitPortrait) so the default view fills ~75–80% of the stage width and no turn of the idle spin clips it
    fit = Math.max(TUNE.fitWide, (camera.aspect < 1 ? TUNE.fitPortrait : TUNE.fitAspect) / camera.aspect);
    if (S.ready) setZoom(goal.zoom);
    wake();
  }
  if ("ResizeObserver" in window) new ResizeObserver(resize).observe(stage); else addEventListener("resize", resize);
  resize();

  // ---------- frame loop
  const tmp = new THREE.Vector3();
  const pa = new THREE.Vector3(), pb = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3();
  const box3 = new THREE.Box3(), v = new THREE.Vector3(), camDir = new THREE.Vector3(), face = new THREE.Vector3();
  const stats = { n: 0, cpu: 0, last: 0, gaps: [] };
  // check hook: the model's on-screen extent in NDC (-1..1), from a sample of its vertices
  const extent = () => {
    const e = { x0: 1, x1: -1, y0: 1, y1: -1 }, p3 = new THREE.Vector3();
    for (const m of [S.body, S.roof, scene.getObjectByName("tent")]) if (m && m.visible) m.traverseVisible((o) => {
      if (!o.isMesh) return;
      const pos = o.geometry.attributes.position;
      for (let i = 0; i < pos.count; i += 5) {
        p3.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld).project(camera);
        e.x0 = Math.min(e.x0, p3.x); e.x1 = Math.max(e.x1, p3.x); e.y0 = Math.min(e.y0, p3.y); e.y1 = Math.max(e.y1, p3.y);
      }
    });
    return e;
  };
  window.__trailer = { stats, cam, goal, parts: PARTS, extent, get fit() { return fit; }, get size() { return S.size; }, get took() { return took; }, get open() { return order.map((P) => P.id); } };
  let wasIdle = false;
  function frame() {
    const t0 = performance.now();
    if (stats.last) { stats.gaps.push(t0 - stats.last); if (stats.gaps.length > 240) stats.gaps.shift(); }
    stats.last = t0;
    const dt = Math.min(clock.getDelta(), 0.05);
    if (!S.ready) return;

    // inertia, then idle auto-rotate (not while a part holds the camera)
    if (!drag && Math.abs(vel) > 0.5) { goal.az += vel * dt; cam.az += vel * dt; vel *= Math.exp(-dt * 5); } else if (!drag) vel = 0;
    const idle = t0 - lastInput > 4000;
    if (idle !== wasIdle) { wasIdle = idle; root.classList.toggle("is-idle", idle); }
    // idle spin: not while a part holds the camera, not once the visitor has touched the model, not while zoomed
    if (!reduce && !noAuto && !took && !drag && idle && order.length === 0 && Math.abs(goal.zoom - 1) < 0.01) {
      spin = Math.min(1, spin + dt * 0.5);
      goal.az += dt * 7 * spin; cam.az += dt * 7 * spin;
    }
    const kE = 1 - Math.exp(-dt * 3.2), kZ = 1 - Math.exp(-dt * (pinch ? 14 : 6));
    for (const k of ["az", "el", "dist", "lift", "zoff"]) cam[k] += (goal[k] - cam[k]) * kE;
    cam.zoom += (goal.zoom - cam.zoom) * kZ;
    // the one-time nudge: one way and back (an offset on top of the azimuth, folded in if the visitor grabs it)
    if (nudge) {
      const q = (t0 - nudge.t0) / 1000 / TUNE.nudge[1];
      nudge.off = q >= 1 ? 0 : TUNE.nudge[0] * Math.sin(Math.PI * ease0(clamp01(q)));
      if (q >= 1) nudge = null;
    }

    const a = THREE.MathUtils.degToRad(cam.az + (nudge ? nudge.off : 0)), e = THREE.MathUtils.degToRad(cam.el);
    const d = S.size * cam.dist * cam.zoom * fit, tgt = tmp.copy(S.center); tgt.y *= 0.82 + cam.lift; tgt.z += S.size * cam.zoff;
    camera.position.set(tgt.x + d * Math.cos(e) * Math.sin(a), tgt.y + d * Math.sin(e), tgt.z + d * Math.cos(e) * Math.cos(a));
    camera.lookAt(tgt);
    scene.fog.near = d + 1.7; scene.fog.far = d + 10.7;

    // openable parts
    for (const P of PARTS) {
      if (!P.ok) continue;
      if (!P.frozen) P.t += (P.want - P.t) * Math.min(1, dt * 3);
      P.apply(clamp01(P.t), P.nodes, S.side);
    }

    // gas struts follow the nose lid, cables follow the table
    for (const st of S.struts) {
      st.a.getWorldPosition(pa); st.b.getWorldPosition(pb);
      const len = pa.distanceTo(pb); dir.subVectors(pb, pa).normalize();
      const tl = Math.min(len, 0.12 * S.k);                     // fixed-length cylinder from the box anchor
      st.tube.quaternion.setFromUnitVectors(up, dir); st.rod.quaternion.copy(st.tube.quaternion);
      st.tube.scale.set(0.0055 * S.k, tl, 0.0055 * S.k); st.tube.position.copy(pa).addScaledVector(dir, tl / 2);
      st.rod.scale.set(0.0025 * S.k, len, 0.0025 * S.k); st.rod.position.copy(pa).addScaledVector(dir, len / 2);
    }
    for (const c of S.cables) {
      c.a.getWorldPosition(pa); c.b.getWorldPosition(pb);
      const len = pa.distanceTo(pb); c.m.visible = len > 0.03;
      if (c.m.visible) {
        dir.subVectors(pb, pa).normalize(); c.m.quaternion.setFromUnitVectors(up, dir);
        c.m.scale.set(0.0012 * S.k, len, 0.0012 * S.k); c.m.position.copy(pa).addScaledVector(dir, len / 2);
      }
    }

    // hotspot dots over each part's anchor, faded out when the part faces away
    camDir.subVectors(camera.position, tgt).normalize();
    for (const P of PARTS) {
      if (!P.ok || !P.dot) continue;
      box3.setFromObject(P.nodes[P.anchor]).getCenter(v);
      let o = 1;
      if (P.face) {
        if (P.face === "side") face.set(S.side, 0.15, 0); else face.set(...P.face);
        o = clamp01((face.normalize().dot(camDir) + 0.05) / 0.3);
      }
      v.project(camera);
      const vis = v.z < 1 && o > 0.02 && Math.abs(v.x) < 0.96 && Math.abs(v.y) < 0.94;
      P.dot.classList.toggle("is-on", vis);
      if (vis) {
        P.dot.style.transform = `translate3d(${(((v.x + 1) / 2) * W).toFixed(1)}px,${(((1 - v.y) / 2) * H).toFixed(1)}px,0)`;
        P.dot.style.setProperty("--o", o.toFixed(2));
      }
    }
    renderer.render(scene, camera);
    stats.n++; stats.cpu += performance.now() - t0;
  }

  // ---------- start-up: models download while the environment map is made
  const models = Promise.all([load(BODY, "body"), load(ROOF, "roof")]);
  models.catch(() => {});
  try {
    await nextFrame(); if (dead) return;
    makeEnv();
    const parts = await models; if (dead) return;
    await nextFrame(); if (dead) return;
    await build(parts);
  } catch (e) { shutdown(e); }
}
