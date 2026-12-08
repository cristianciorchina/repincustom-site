// Page motion. Exactly three effects, plus the quiet .rv fade/rise (used alone in #quiet):
//   1. #sound: one pinned strip moved sideways by vertical scroll (desktop with a mouse/trackpad only: PIN_MQ,
//      the same query as the .strip.is-pinned rules in site.css; tablets and phones keep the 2-/1-column grid).
//   2. #stealth, #light: "lights on" — photos start dark and brighten as they reach mid-screen.
//   3. #fibre: before/after sliders (interactive, see js/compare.js; not scroll-driven).
// Phones (< 768 px): no pin; lights-on is a short one-time fade-up (not scrubbed) as each photo comes in.
// Reduced motion: no pin, no lights-on, photos at full brightness.
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';

gsap.registerPlugin(ScrollTrigger);

const root = document.documentElement;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const at = new URLSearchParams(location.search).get('at');
const jumpTo = at && document.getElementById(at);
const animate = !reduced && !jumpTo; // reveals only when motion is welcome
const PIN_MQ = matchMedia('(min-width:1024px) and (hover:hover) and (pointer:fine)');

// One smoothing layer only: Lenis on the GSAP ticker, ScrollTrigger updated from Lenis.
// Scrubbed tweens use scrub:true under Lenis (a numeric scrub would smooth a second time
// and make the pin lag behind the wheel).
let lenis = null;
if (!reduced && matchMedia('(pointer:fine)').matches) {
  lenis = new Lenis({ lerp: 0.1, wheelMultiplier: 1 });
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((t) => lenis.raf(t * 1000));
  gsap.ticker.lagSmoothing(0);
}
const scrub = lenis ? true : 0.4;

// The hero crossfade/zoom is a CSS animation on two full-screen images: pause it off-screen.
const hero = document.getElementById('hero');
if (hero && 'IntersectionObserver' in window) {
  new IntersectionObserver(([e]) => hero.classList.toggle('is-off', !e.isIntersecting)).observe(hero);
}

// Effects that depend on the viewport width; rebuilt when the width changes.
let fx = null;
function setupEffects() {
  if (fx) { fx.revert(); fx = null; }
  document.querySelectorAll('.strip.is-pinned').forEach((s) => s.classList.remove('is-pinned'));
  root.classList.remove('fx-lights');
  if (reduced) return;

  if (innerWidth < 768) {
    if (jumpTo) return;
    fx = gsap.context(() => {
      root.classList.add('fx-lights');
      document.querySelectorAll('.lit .lit-media').forEach((m) => {
        gsap.set(m, { '--dark': 0.85 });
        ScrollTrigger.create({
          trigger: m, start: 'top 80%', once: true,
          onEnter: () => gsap.to(m, { '--dark': 0, duration: 1.1, ease: 'power1.out' }),
        });
      });
    });
    return;
  }

  fx = gsap.context(() => {
    // 1. Pinned strip, #sound only, desktop with a fine pointer only (768–1023 and touch: the plain grid).
    const strip = document.querySelector('#sound .strip');
    const track = strip && strip.querySelector('.strip-track');
    if (track && PIN_MQ.matches) {
      strip.classList.add('is-pinned');
      // Lazy images far to the right would load and decode mid-scrub: start them early.
      const imgs = track.querySelectorAll('img');
      ScrollTrigger.create({
        trigger: strip, start: 'top bottom+=150%', once: true,
        onEnter: () => imgs.forEach((i) => { i.loading = 'eager'; if (i.decode) i.decode().catch(() => {}); }),
      });
      const dist = () => Math.max(0, track.scrollWidth - innerWidth);
      gsap.to(track, {
        x: () => -dist(), ease: 'none',
        scrollTrigger: {
          trigger: strip, start: 'center center', end: () => '+=' + Math.round(dist() * 0.8),
          pin: true, scrub, invalidateOnRefresh: true, anticipatePin: 1,
          refreshPriority: 1,   // measured before every later trigger (.rv batch, lights), also after a rebuild on resize
        },
      });
    }

    // 2. Lights on, #stealth and #light. With ?at= the lit end state is shown.
    if (!jumpTo) {
      root.classList.add('fx-lights');
      document.querySelectorAll('.lit .lit-media').forEach((m) => {
        gsap.fromTo(m, { '--dark': 0.85 }, {
          '--dark': 0, ease: 'none',
          scrollTrigger: { trigger: m, start: 'top 92%', end: 'center 50%', scrub },
        });
      });
    }
  });
}
setupEffects();

if (animate) {
  // the hero's lines come in on load (on short screens they sit below the 90% line)
  const heroRv = gsap.utils.toArray('#hero .rv');
  const rv = gsap.utils.toArray('.rv').filter((el) => !heroRv.includes(el));
  gsap.set([...heroRv, ...rv], { y: 16, opacity: 0 });
  gsap.to(heroRv, { y: 0, opacity: 1, duration: 0.8, ease: 'power2.out', stagger: 0.06, delay: 0.1 });
  ScrollTrigger.batch(rv, {
    start: 'top 90%', once: true, interval: 0.1,
    onEnter: (els) => gsap.to(els, { y: 0, opacity: 1, duration: 0.8, ease: 'power2.out', stagger: 0.06, overwrite: true }),
  });
}

let lastW = innerWidth, rt;
function rebuild() {
  lastW = innerWidth;
  setupEffects();
  ScrollTrigger.refresh();
}
addEventListener('resize', () => {
  clearTimeout(rt);
  rt = setTimeout(() => { if (innerWidth !== lastW) rebuild(); }, 250);
});
// The pin query can flip without a width change (a mouse plugged into a tablet); the shared timer
// means a resize across 1024 px still rebuilds once.
const onPinMQ = () => { clearTimeout(rt); rt = setTimeout(rebuild, 250); };
if (PIN_MQ.addEventListener) PIN_MQ.addEventListener('change', onPinMQ);
else PIN_MQ.addListener(onPinMQ);

// ?at=: jump once on load, again after late reflows (fonts) only while the visitor has not scrolled away.
let jumpedTo = -1;
function jump() {
  if (!jumpTo) return;
  if (jumpedTo >= 0 && Math.abs(scrollY - jumpedTo) > 4) return;
  const y = jumpTo.getBoundingClientRect().top + scrollY;
  if (lenis) lenis.scrollTo(y, { immediate: true, force: true });
  else scrollTo(0, y);
  jumpedTo = scrollY;
  ScrollTrigger.update();
}

function finish() {
  ScrollTrigger.refresh();
  jump();
  window.__motion = { lenis, ready: true };
  root.setAttribute('data-ready', '');
}

if (document.readyState === 'complete') finish();
else addEventListener('load', finish, { once: true });
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { ScrollTrigger.refresh(); jump(); });
