// One pointer listener for the whole page: the card under the pointer that carries data-spotlight
// (or data-spotlight-dark on navy) gets the pointer's place as --spot-x/--spot-y, and motion.css
// draws a soft light there. Only for a mouse or a pen; nothing happens on touch screens.
export function installSpotlight() {
  if (typeof window === 'undefined' || !window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return () => {};
  let frame = 0;
  let last: PointerEvent | null = null;
  const place = () => {
    frame = 0;
    const target = last?.target;
    const card = target instanceof Element ? target.closest<HTMLElement>('[data-spotlight],[data-spotlight-dark]') : null;
    if (!card || !last) return;
    const box = card.getBoundingClientRect();
    card.style.setProperty('--spot-x', `${Math.round(last.clientX - box.left)}px`);
    card.style.setProperty('--spot-y', `${Math.round(last.clientY - box.top)}px`);
  };
  const onMove = (event: PointerEvent) => {
    last = event;
    if (!frame) frame = window.requestAnimationFrame(place);
  };
  window.addEventListener('pointermove', onMove, { passive: true });
  return () => {
    window.removeEventListener('pointermove', onMove);
    if (frame) window.cancelAnimationFrame(frame);
  };
}
