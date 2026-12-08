// Lightbox for the content photos: a native <dialog>, no library.
// Scope: every `main figure img`, except the hero, the before/after sliders, the 3D stage, and the #sound strip
// while it is pinned (desktop scroll story). Tap/click (or Enter on a focused photo) opens the largest file
// (the 2000 px .webp next to each -sm file, else the same file); ← / → or a sideways swipe moves within the chapter.
// Closes on a tap, Esc, a swipe down or the browser's Back (a history entry is pushed on open). Focus returns to
// the opener. Reduced motion: no zoom-from-thumbnail and no fades. window.__lightbox.open(img, opener) for others.

const SCOPE = "main figure img";
const SKIP = "#hero, .ba-frame, .tw, .strip.is-pinned";
const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

const ok = (img) => img && img.matches(SCOPE) && !img.closest(SKIP);
const lenis = () => (window.__motion && window.__motion.lenis) || null;

// largest source: the widest srcset candidate, else the -sm file's full-size sibling (always .webp)
function bigSrc(img) {
  const set = (img.getAttribute("srcset") || "").split(",").map((c) => c.trim().split(/\s+/)).filter((c) => c[0]);
  if (set.length > 1) return set.sort((a, b) => parseInt(b[1] || "0", 10) - parseInt(a[1] || "0", 10))[0][0];
  const src = img.getAttribute("src");
  return src.replace(/-sm\.(webp|avif|jpe?g)$/i, ".webp");
}

const dlg = document.createElement("dialog");
dlg.className = "lb";
dlg.innerHTML = '<figure class="lb-fig"><img class="lb-img" alt="" decoding="async"><figcaption class="lb-cap"></figcaption></figure>' +
  '<p class="lb-count" aria-hidden="true"></p>' +
  '<button class="lb-x" type="button" aria-label="Закрыть"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3 3l10 10M13 3 3 13" stroke="currentColor" stroke-width="1.3"/></svg></button>' +
  '<button class="lb-nav lb-prev" type="button" aria-label="Предыдущее фото"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg></button>' +
  '<button class="lb-nav lb-next" type="button" aria-label="Следующее фото"><svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m6 3 5 5-5 5" fill="none" stroke="currentColor" stroke-width="1.3"/></svg></button>';
document.body.appendChild(dlg);
const fig = dlg.querySelector(".lb-fig"), big = dlg.querySelector(".lb-img"), cap = dlg.querySelector(".lb-cap");
const count = dlg.querySelector(".lb-count"), prev = dlg.querySelector(".lb-prev"), next = dlg.querySelector(".lb-next");

let set = [], i = 0, opener = null, pushed = false, closing = false;

function show(n, from) {
  i = (n + set.length) % set.length;
  const img = set[i];
  // the thumbnail first (already decoded, right shape), then the big file once it is in
  big.width = img.naturalWidth || +img.getAttribute("width") || 1200;
  big.height = img.naturalHeight || +img.getAttribute("height") || 900;
  big.src = img.currentSrc || img.src; big.alt = img.alt;
  dlg.setAttribute("aria-label", img.alt || "Фото");
  const url = bigSrc(img), pre = new Image();
  pre.onload = () => { if (set[i] === img) big.src = url; };
  pre.src = url;
  const fc = img.closest("figure").querySelector("figcaption");
  cap.innerHTML = fc ? fc.innerHTML : ""; cap.hidden = !fc;
  count.textContent = set.length > 1 ? `${i + 1} / ${set.length}` : "";
  prev.hidden = next.hidden = set.length < 2;
  if (from && !reduce) flip(from);
}

// grow from the thumbnail's rectangle (FLIP, 250 ms)
function flip(from) {
  const r0 = from.getBoundingClientRect(), r1 = big.getBoundingClientRect();
  if (!r0.width || !r1.width) return;
  const sx = r0.width / r1.width, sy = r0.height / r1.height;
  big.animate([
    { transformOrigin: "0 0", transform: `translate(${r0.left - r1.left}px,${r0.top - r1.top}px) scale(${sx},${sy})` },
    { transformOrigin: "0 0", transform: "none" },
  ], { duration: 250, easing: "cubic-bezier(.2,.7,.2,1)" });
}

function open(img, from) {
  if (!img || dlg.open || closing) return;
  const sec = img.closest("section[id]") || document.body;
  set = [...sec.querySelectorAll(SCOPE)].filter(ok);
  if (!set.includes(img)) set = [img];
  opener = from || img; swiped = false;
  document.documentElement.classList.add("lb-open");
  const l = lenis(); if (l) l.stop();
  dlg.showModal();
  show(set.indexOf(img), img);
  try { history.pushState({ lb: 1 }, ""); pushed = true; } catch { pushed = false; }
}

function close(fromHistory) {
  if (!dlg.open || closing) return;
  closing = true;
  if (pushed && !fromHistory && history.state && history.state.lb) history.back();
  pushed = false;
  if (reduce) dlg.close();
  else { dlg.classList.add("is-out"); setTimeout(() => dlg.close(), 180); }
}
// every way out ends here (also a native close the browser forces, e.g. a second Esc)
dlg.addEventListener("close", () => {
  closing = false; dlg.classList.remove("is-out"); fig.style.transform = ""; dlg.style.removeProperty("--fade");
  document.documentElement.classList.remove("lb-open");
  const l = lenis(); if (l) l.start();
  if (pushed && history.state && history.state.lb) history.back();
  pushed = false;
  if (opener && opener.isConnected) opener.focus({ preventScroll: true });
  opener = null;
});

addEventListener("popstate", () => { if (dlg.open) { pushed = false; close(true); } });
dlg.addEventListener("cancel", (e) => { e.preventDefault(); close(); });   // Esc
dlg.addEventListener("keydown", (e) => {
  if (e.key === "ArrowLeft" && set.length > 1) { e.preventDefault(); show(i - 1); }
  else if (e.key === "ArrowRight" && set.length > 1) { e.preventDefault(); show(i + 1); }
});
prev.addEventListener("click", (e) => { e.stopPropagation(); show(i - 1); });
next.addEventListener("click", (e) => { e.stopPropagation(); show(i + 1); });
dlg.addEventListener("click", (e) => { if (swiped) { swiped = false; return; } if (!e.target.closest(".lb-nav")) close(); });

// swipe down closes (the photo follows the finger), sideways moves; two fingers are the browser's own pinch-zoom
let t0 = null, swiped = false;
dlg.addEventListener("touchstart", (e) => {
  const vv = window.visualViewport;
  if (e.touches.length !== 1 || (vv && vv.scale > 1.01)) { t0 = null; return; }
  const t = e.touches[0]; t0 = { x: t.clientX, y: t.clientY, at: performance.now(), dir: null };
}, { passive: true });
dlg.addEventListener("touchmove", (e) => {
  if (!t0 || e.touches.length !== 1) { t0 = null; fig.style.transform = ""; return; }
  const t = e.touches[0], dx = t.clientX - t0.x, dy = t.clientY - t0.y;
  if (!t0.dir && Math.hypot(dx, dy) > 10) t0.dir = Math.abs(dy) > Math.abs(dx) ? "y" : "x";
  if (t0.dir === "y" && dy > 0) { fig.style.transform = `translateY(${dy}px)`; dlg.style.setProperty("--fade", String(Math.max(0.3, 1 - dy / 400))); }
  else if (t0.dir === "x") fig.style.transform = `translateX(${dx * 0.5}px)`;
}, { passive: true });
dlg.addEventListener("touchend", (e) => {
  if (!t0) return;
  const t = e.changedTouches[0], dx = t.clientX - t0.x, dy = t.clientY - t0.y, v = dy / Math.max(1, performance.now() - t0.at);
  const dir = t0.dir; t0 = null;
  if (!dir) return;
  swiped = true; setTimeout(() => { swiped = false; }, 400);   // the click that follows a swipe is not a tap
  if (dir === "y" && (dy > 80 || (dy > 30 && v > 0.5))) { close(); return; }
  fig.style.transform = ""; dlg.style.removeProperty("--fade");
  if (dir === "x" && Math.abs(dx) > 60 && set.length > 1) show(dx < 0 ? i + 1 : i - 1);
}, { passive: true });

// the photos: zoom-in cursor (CSS), focusable, open on click / Enter / Space
function arm() {
  for (const img of document.querySelectorAll(SCOPE)) {
    if (img.closest("#hero, .ba-frame, .tw")) continue;
    img.classList.add("lb-able");
    img.tabIndex = 0;
    img.setAttribute("aria-haspopup", "dialog");
  }
}
arm();
document.addEventListener("click", (e) => {
  const img = e.target.closest && e.target.closest("img.lb-able");
  if (img && ok(img)) { e.preventDefault(); open(img); }
});
document.addEventListener("keydown", (e) => {
  const img = e.target;
  if ((e.key === "Enter" || e.key === " ") && img && img.classList && img.classList.contains("lb-able") && ok(img)) { e.preventDefault(); open(img); }
});

window.__lightbox = { open, close: () => close(), get isOpen() { return dlg.open; } };
