// Top bar and chapter menu. No library: works with or without Lenis (window.__motion.lenis on desktop).
// Bar: transparent over the hero, solid after it, hides on scroll down and comes back on scroll up.
// Menu: a full-screen sheet (role=dialog); closes on a link tap, Esc, the close button or a swipe down;
// focus stays inside while it is open; the page behind does not scroll.

const bar = document.getElementById('topbar');
const menu = document.getElementById('menu');
const openBtn = bar && bar.querySelector('.tb-menu');
if (bar && menu && openBtn) init();

function init() {
  const root = document.documentElement;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const lenis = () => (window.__motion && window.__motion.lenis) || null;
  const behind = [...document.body.children].filter((el) => el !== menu && el.tagName !== 'SCRIPT');
  let isOpen = false, lastY = scrollY, ticking = false;
  const wide = matchMedia('(min-width:1024px)');   // desktop: the small «Меню» chip stays put
  // keyboard focus in the bar keeps it shown; focus left on the button by a tap (Android) does not
  const kbdFocus = () => { try { return !!bar.querySelector(':focus-visible'); } catch { return bar.contains(document.activeElement); } };

  // ---------- bar: solid after the first screen; on phones/tablets hidden while scrolling down
  const update = () => {
    ticking = false;
    const y = Math.max(0, scrollY), dy = y - lastY;
    bar.classList.toggle('is-solid', y > 24);
    if (wide.matches) bar.classList.remove('is-hidden');
    else if (!isOpen && !kbdFocus()) {
      if (y < 80 || dy < -6) bar.classList.remove('is-hidden');
      else if (dy > 6) bar.classList.add('is-hidden');
    }
    if (Math.abs(dy) > 6 || y < 80) lastY = y;
  };
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(update); } }, { passive: true });
  bar.addEventListener('focusin', () => bar.classList.remove('is-hidden'));
  update();

  // ---------- menu
  const focusables = () => [...menu.querySelectorAll('a[href],button:not([disabled])')];

  function open() {
    if (isOpen) return;
    isOpen = true;
    menu.hidden = false;
    behind.forEach((el) => { el.inert = true; });
    root.classList.add('menu-open');
    const l = lenis(); if (l) l.stop();
    openBtn.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(() => {
      menu.classList.add('is-open');
      const first = menu.querySelector('.menu-list a');
      if (first) first.focus({ preventScroll: true });
    });
  }

  function close(target) {
    if (!isOpen) return;
    isOpen = false;
    menu.classList.remove('is-open');
    behind.forEach((el) => { el.inert = false; });
    root.classList.remove('menu-open');
    const l = lenis(); if (l) l.start();
    openBtn.setAttribute('aria-expanded', 'false');
    const done = () => { if (!isOpen) menu.hidden = true; };
    if (reduced) done(); else setTimeout(done, 320);
    if (target) go(target);
    else openBtn.focus({ preventScroll: true });
  }

  // jump to a chapter after the sheet is gone; on phones the bar stays hidden so it does not cover the heading
  function go(el) {
    const y = el.getBoundingClientRect().top + scrollY;
    const l = lenis();
    if (l) l.scrollTo(y, { duration: reduced ? 0 : 1.2, immediate: reduced, force: true });
    else scrollTo({ top: y, behavior: reduced ? 'auto' : 'smooth' });
    if (!wide.matches) bar.classList.add('is-hidden');
    if (history.replaceState) history.replaceState(null, '', '#' + el.id);
    // keyboard users land on the chapter heading
    const h = el.querySelector('h2');
    if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
  }

  openBtn.addEventListener('click', () => (isOpen ? close() : open()));
  menu.querySelector('.menu-close').addEventListener('click', () => close());
  menu.querySelectorAll('.menu-list a').forEach((a) => a.addEventListener('click', (e) => {
    const el = document.querySelector(a.getAttribute('href'));
    if (!el) return;
    e.preventDefault();
    close(el);
  }));
  menu.querySelector('.menu-tg').addEventListener('click', () => close());

  document.addEventListener('keydown', (e) => {
    if (!isOpen) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (e.key !== 'Tab') return;
    const f = focusables(); if (!f.length) return;
    const first = f[0], last = f[f.length - 1];
    if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
    else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
  });

  // swipe down on the sheet (from its top, mostly vertical) closes it
  let sx = 0, sy = 0, st = 0, tracking = false;
  const sheet = menu.querySelector('.menu-in');
  menu.addEventListener('touchstart', (e) => {
    const t = e.touches[0]; sx = t.clientX; sy = t.clientY; st = Date.now();
    tracking = e.touches.length === 1 && sheet.scrollTop <= 0;
  }, { passive: true });
  menu.addEventListener('touchmove', (e) => {
    if (!tracking) return;
    const dy = e.touches[0].clientY - sy;
    if (dy > 0 && !reduced) sheet.style.transform = `translateY(${Math.min(dy, 240) * 0.5}px)`;
  }, { passive: true });
  menu.addEventListener('touchend', (e) => {
    if (!tracking) return;
    tracking = false;
    sheet.style.transform = '';
    const t = e.changedTouches[0], dx = t.clientX - sx, dy = t.clientY - sy;
    if (dy > 80 && dy > Math.abs(dx) * 1.5 && Date.now() - st < 900) close();
  });
  menu.addEventListener('touchcancel', () => { tracking = false; sheet.style.transform = ''; });
}
