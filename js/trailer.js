// Trailer widget: the 3D camping trailer in a framed stage.
// Drag to orbit (with inertia), idle auto-rotate, tap a part (or its dot or button) to open it.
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
const BODY = ["models/body.web.glb?v=4"];
const ROOF = ["models/roof-split.web.glb"];
const BYTES = { body: 821516, roof: 674524 };   // fallback when a response has no Content-Length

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
    const r = stage.getBoundingClientRect(), ctrl = $(".tw-ctrl");
    const h = r.height + (ctrl ? ctrl.offsetHeight + 16 : 0);
    const y = Math.max(0, r.top + scrollY - Math.max(0, (innerHeight - h) / 2));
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
  const root = canvas.closest(".tw");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const BG = 0x111214, BRASS = 0xc2a46b;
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
  renderer.toneMappingExposure = 1.05;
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
  scene.environmentIntensity = 0.55;
  const key = new THREE.SpotLight(0xfff1dc, 38, 0, 0.55, 0.6, 2);
  key.position.set(1.6, 3.2, 1.8); key.castShadow = true; key.shadow.mapSize.set(2048, 2048); key.shadow.bias = -0.0004;
  scene.add(key, key.target);
  const rim = new THREE.DirectionalLight(BRASS, 0.9); rim.position.set(-2.5, 1.2, -2.5); scene.add(rim);
  scene.add(new THREE.HemisphereLight(0xcfc6b3, 0x0b0b0c, 0.35));
  const floor = new THREE.Mesh(new THREE.CircleGeometry(30, 64), new THREE.MeshStandardMaterial({ color: 0x1a1b1d, roughness: 0.92 }));
  floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true; scene.add(floor);
  const pool = new THREE.Mesh(new THREE.CircleGeometry(1.6, 64), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.045, depthWrite: false }));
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
  // camera shots: [azimuth deg, elevation deg, distance x size, target lift, target z shift x size]
  // shots[0] pulled in (the stage is shorter than the old full-screen view): 1.25 x fit = 1.15 x size on wide stages
  const FREE = [-38, 14, 1.25, 0.0, 0];
  const PARTS = [
    { id: "nose", words: "ящик", shot: [-24, 20, 1.3, 0.1, 0.22], face: [0, 0.4, 1], anchor: "nose_lid",
      pick: ["nose_lid", "box_back", "box_floor", "nose_shell"],
      apply(t, n) { n.nose_lid.rotation.x = THREE.MathUtils.degToRad(-95) * ease0(t); } },
    { id: "kitchen", words: "кухню", shot: [66, 14, 1.75, 0.04, 0], face: "side", anchor: "crate_tall",
      pick: ["kitchen_door", "kitchen_table", "kitchen_slide", "kitchen_shelf_back", "crate_tall", "crate_top", "crate_low", "stove_case", "kitchen_front_back"],
      apply(t, n, side) {
        n.kitchen_door.rotation.y = -side * THREE.MathUtils.degToRad(100) * ease0(clamp01(t * 1.6));
        n.kitchen_table.rotation.z = -side * THREE.MathUtils.degToRad(90) * ease0(clamp01(t * 1.6 - 0.25));
        n.kitchen_slide.position.x = n.slideHome + side * 0.24 * ease0(clamp01(t * 1.8 - 0.8));
      } },
    { id: "tent", words: "палатку", shot: [-138, 12, 2.15, 0.18, 0], face: null, anchor: "tent_base_a",
      pick: ["tent_cover", "tent_base_a", "tent_cabin", "tent_annex", "tent_flap"],
      apply(t, n) {
        const c = n.tent_cover, k1 = ramp01(t, 0, 0.25);                     // cover comes off
        c.position.copy(n.coverHome); c.position.y += k1 * 0.5; c.position.x += k1 * 0.3;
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
    const W = Math.max((cb.max.x - cb.min.x) * 1.25, 1.05), L = (cb.max.z - cb.min.z) * 1.05;   // real tent: ~1.2 x 2.4 m open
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
    roof.rotation.y = Math.PI / 2;
    const rs = new THREE.Box3().setFromObject(roof).getSize(new THREE.Vector3());
    roof.scale.set((frontZ - rearZ) / rs.z, 1, bodyW / rs.x);   // after the 90° turn, local x runs along world z
    roof.scale.y = roof.scale.z;
    const rb = new THREE.Box3().setFromObject(roof);
    roof.position.set(-(rb.min.x + rb.max.x) / 2, topY - rb.min.y + 0.005, (rearZ + frontZ) / 2 - (rb.min.z + rb.max.z) / 2);
    scene.add(roof);
    roof.updateMatrixWorld(true);
    await nextFrame(); if (dead) return;
    await buildTent(roof);
    await nextFrame(); if (dead) return;
    for (const P of PARTS) {
      for (const nm of [...P.pick, P.anchor]) P.nodes[nm] = scene.getObjectByName(nm);
      P.ok = P.pick.every((nm) => P.nodes[nm]) && !!P.nodes[P.anchor];
    }
    const kp = PARTS[1].nodes;
    if (kp.kitchen_slide) { kp.slideHome = kp.kitchen_slide.position.x; S.side = Math.sign(kp.kitchen_door.position.x) || 1; }
    const tp = PARTS[2].nodes;
    if (tp.tent_cover) { tp.coverHome = tp.tent_cover.position.clone(); tp.tent_ladder = scene.getObjectByName("tent_ladder");
      tp.tent_cover.traverse((o) => { if (o.material) o.material = o.material.clone(); }); }
    S.body = body; S.roof = roof;
    const all = new THREE.Box3().setFromObject(body).union(new THREE.Box3().setFromObject(roof));
    all.getCenter(S.center); S.size = all.getSize(new THREE.Vector3()).length();
    key.target.position.copy(S.center);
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
    lastInput = performance.now();
    wake();
    onReady();
  }

  // ---------- camera: current values ease toward the goal; drag moves both
  const cam = { az: FREE[0], el: FREE[1], dist: FREE[2], lift: FREE[3], zoff: FREE[4] };
  const goal = { ...cam };
  const EL_MIN = 6, EL_MAX = 28;
  const order = [];                 // open parts, most recent last (the camera follows the last one)
  let noAuto = false, lastInput = performance.now(), vel = 0, spin = 0;
  const wrap180 = (d) => ((d % 360) + 540) % 360 - 180;
  function aimAt(s) {
    goal.az = cam.az + wrap180(s[0] - cam.az); goal.el = s[1]; goal.dist = s[2]; goal.lift = s[3]; goal.zoff = s[4];
  }
  function free() { goal.el = FREE[1]; goal.dist = FREE[2]; goal.lift = FREE[3]; goal.zoff = FREE[4]; }

  // ---------- open / close parts
  function toggle(P) {
    if (!S.ready || !P.ok) return;
    P.frozen = false;
    P.want = P.want ? 0 : 1;
    const i = order.indexOf(P); if (i >= 0) order.splice(i, 1);
    if (P.want) order.push(P);
    const top = order[order.length - 1];
    if (top) aimAt(top.shot); else free();
    noAuto = false; poke(); syncUI();
  }
  function syncUI() {
    for (const P of PARTS) {
      const open = !!P.want, verb = open ? "Закрыть" : "Открыть";
      if (P.btn) {
        P.btn.setAttribute("aria-pressed", String(open));
        const v = P.btn.querySelector(".tw-btn-v"); if (v) v.textContent = verb;
      }
      if (P.dot) { P.dot.setAttribute("aria-pressed", String(open)); P.dot.setAttribute("aria-label", verb + " " + P.words); }
    }
  }
  for (const P of PARTS) {
    if (P.btn) {
      P.btn.addEventListener("click", () => toggle(P));
      // pointing at a button lights its dot on the model
      const hl = (on) => () => { if (P.dot) P.dot.classList.toggle("is-hl", on); };
      for (const [ev, on] of [["pointerenter", true], ["pointerleave", false], ["focus", true], ["blur", false]]) P.btn.addEventListener(ev, hl(on));
    }
    if (P.dot) P.dot.addEventListener("click", () => { if (moved <= 6) toggle(P); });   // a drag that began on a dot is an orbit
  }

  // ---------- drag to orbit (yaw + a small pitch range), inertia on release
  let drag = null, moved = 0;
  const lenis = () => (window.__motion && window.__motion.lenis) || null;
  const poke = () => { lastInput = performance.now(); spin = 0; wake(); };
  const down = (e) => {
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, t: performance.now() }; moved = 0; vel = 0;
    if (e.currentTarget === canvas) root.classList.add("is-drag");
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
    const l = lenis(); if (l) l.stop();
    poke();
  };
  const move = (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y, now = performance.now(), dt = Math.max(1, now - drag.t) / 1000;
    moved += Math.abs(dx) + Math.abs(dy);
    const dAz = -dx * 0.4;
    cam.az += dAz; goal.az += dAz;
    const el = Math.max(EL_MIN, Math.min(EL_MAX, cam.el + dy * 0.2));
    cam.el = goal.el = el;
    vel = vel * 0.6 + (dAz / dt) * 0.4;
    drag.x = e.clientX; drag.y = e.clientY; drag.t = now;
    if (moved > 6) root.classList.add("is-drag");
    poke();
  };
  const endDrag = () => {
    if (!drag) return;
    if (performance.now() - drag.t > 80) vel = 0;           // held still before letting go: no throw
    vel = Math.max(-360, Math.min(360, vel));
    drag = null; root.classList.remove("is-drag");
    const l = lenis(); if (l) l.start();
    poke();
  };
  for (const el of [canvas, ...dots]) {
    el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", endDrag); el.addEventListener("pointercancel", endDrag);
    el.addEventListener("lostpointercapture", endDrag);
  }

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
    // wide: 0.92 (part shots as tuned); narrower: keep the horizontal extent; portrait (phones) a little closer,
    // so the default view fills ~70% of the stage width and no turn of the idle spin clips it
    fit = Math.max(0.92, (camera.aspect < 1 ? 1.27 : 1.35) / camera.aspect);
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
  window.__trailer = { stats, cam, goal, parts: PARTS, extent };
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
    if (!reduce && !noAuto && !drag && idle && order.length === 0) {
      spin = Math.min(1, spin + dt * 0.5);
      goal.az += dt * 7 * spin; cam.az += dt * 7 * spin;
    }
    if (order.length === 0) goal.dist = FREE[2];
    const kE = 1 - Math.exp(-dt * 3.2);
    for (const k of ["az", "el", "dist", "lift", "zoff"]) cam[k] += (goal[k] - cam[k]) * kE;

    const a = THREE.MathUtils.degToRad(cam.az), e = THREE.MathUtils.degToRad(cam.el);
    const d = S.size * cam.dist * fit, tgt = tmp.copy(S.center); tgt.y *= 0.82 + cam.lift; tgt.z += S.size * cam.zoff;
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
