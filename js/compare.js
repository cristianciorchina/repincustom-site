// Before/after sliders (#fibre). No library, works with reduced motion and on touch.
// .ba-frame holds two stacked images; --pos (0–100%) clips the "before" image from the right.
// Drag or tap anywhere on the frame; the handle is a role="slider" with arrow-key support.
// Touch: the frame has touch-action:pan-y, so a vertical swipe scrolls the page and leaves the handle alone;
// the handle follows only once the finger has moved > 8 px sideways (and more sideways than down);
// a plain tap moves it on release. Mouse and pen move it at once.

const clamp = (v) => Math.min(100, Math.max(0, v));

document.querySelectorAll('.ba-frame').forEach((frame) => {
  const handle = frame.querySelector('.ba-handle');
  let pos = 50;

  const set = (v) => {
    pos = clamp(Math.round(v * 10) / 10);
    frame.style.setProperty('--pos', pos + '%');
    frame.classList.toggle('is-l0', pos < 12);
    frame.classList.toggle('is-r0', pos > 88);
    if (handle) {
      handle.setAttribute('aria-valuenow', String(Math.round(pos)));
      handle.setAttribute('aria-valuetext', Math.round(pos) + '%');
    }
  };
  const fromX = (x) => {
    const r = frame.getBoundingClientRect();
    set(((x - r.left) / r.width) * 100);
  };

  // touch: 'wait' (undecided) → 'drag' (sideways) or nothing (page scroll → pointercancel)
  let dragging = false, waiting = false, sx = 0, sy = 0;
  const begin = (e) => {
    dragging = true; waiting = false;
    frame.classList.add('is-drag');
    try { frame.setPointerCapture(e.pointerId); } catch {}
  };
  frame.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.pointerType === 'touch') { waiting = true; sx = e.clientX; sy = e.clientY; return; }
    begin(e);
    fromX(e.clientX);
    if (handle && e.pointerType === 'mouse') handle.focus({ preventScroll: true });
  });
  frame.addEventListener('pointermove', (e) => {
    if (waiting) {
      const dx = Math.abs(e.clientX - sx), dy = Math.abs(e.clientY - sy);
      if (dx > 8 && dx > dy) begin(e);
      else if (dy > 8) waiting = false;     // a vertical swipe: the browser scrolls, the handle stays
      else return;
    }
    if (dragging) fromX(e.clientX);
  });
  const stop = () => { dragging = false; waiting = false; frame.classList.remove('is-drag'); };
  frame.addEventListener('pointerup', (e) => { if (waiting) fromX(e.clientX); stop(); });   // a tap
  frame.addEventListener('pointercancel', stop);
  // a touch on the handle is captured by the handle first; moving the capture to the frame makes the
  // handle fire a (bubbling) lostpointercapture: only the frame's own loss ends the drag
  frame.addEventListener('lostpointercapture', (e) => { if (dragging && e.target === frame) stop(); });
  frame.addEventListener('dragstart', (e) => e.preventDefault());

  if (handle) {
    handle.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 10 : 5;
      const map = {
        ArrowLeft: pos - step, ArrowDown: pos - step,
        ArrowRight: pos + step, ArrowUp: pos + step,
        PageDown: pos - 10, PageUp: pos + 10, Home: 0, End: 100,
      };
      if (!(e.key in map)) return;
      e.preventDefault();
      set(map[e.key]);
    });
  }
  set(50);
});
