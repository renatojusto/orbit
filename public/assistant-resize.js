export function assistantWidth(value, viewport) {
  const maximum = Math.max(320, Math.min(720, viewport - 600));
  const number = Number(value);
  const preferred = value == null || value === '' || !Number.isFinite(number) ? Math.min(410, Math.max(350, viewport * .28)) : number;
  return Math.round(Math.max(320, Math.min(maximum, preferred)));
}

export function installAssistantResize({ document, window, storage }) {
  const key = 'orbit-assistant-width';
  let preferred;
  try { storage ??= window.localStorage; preferred = storage?.getItem(key); } catch { /* A largura continua ajustável sem armazenamento. */ }
  let drag = null;
  const desktop = () => window.matchMedia('(min-width: 1200px)').matches;
  const panel = document.querySelector('#orbit-assistant');
  if (!panel) return;
  function update(value = preferred, persist = false) {
    const width = assistantWidth(value, window.innerWidth);
    document.documentElement.style.setProperty('--orbit-assistant-width', `${width}px`);
    const handle = panel.querySelector('.orbit-assistant-resize');
    if (handle) {
      handle.setAttribute('aria-valuemin', '320');
      handle.setAttribute('aria-valuemax', String(Math.max(320, Math.min(720, window.innerWidth - 600))));
      handle.setAttribute('aria-valuenow', String(width));
      handle.setAttribute('aria-valuetext', `${width} pixels`);
    }
    if (persist) { preferred = width; try { storage?.setItem(key, String(width)); } catch {} }
    return width;
  }
  function finish(event) {
    if (!drag || event && event.pointerId !== drag.id) return;
    const handle = drag.handle;
    const width = drag.width;
    drag = null;
    if (handle.hasPointerCapture?.(event?.pointerId)) handle.releasePointerCapture(event.pointerId);
    document.body.classList.remove('orbit-assistant-resizing');
    update(width, true);
  }
  panel.addEventListener('pointerdown', event => {
    const handle = event.target.closest('.orbit-assistant-resize');
    if (!handle || event.button !== 0 || !desktop()) return;
    event.preventDefault(); handle.focus();
    drag = { id: event.pointerId, handle, x: event.clientX, initial: update(), width: update() };
    handle.setPointerCapture?.(event.pointerId);
    document.body.classList.add('orbit-assistant-resizing');
  });
  document.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.id) return;
    if (!desktop()) { finish(event); return; }
    drag.width = update(drag.initial + drag.x - event.clientX);
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) document.addEventListener(name, finish);
  panel.addEventListener('keydown', event => {
    if (!event.target.matches('.orbit-assistant-resize') || !desktop()) return;
    const step = event.shiftKey ? 50 : 20;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    update(event.key === 'Home' ? 320 : event.key === 'End' ? 720 : update() + (event.key === 'ArrowLeft' ? step : -step), true);
  });
  panel.addEventListener('dblclick', event => {
    if (!event.target.closest('.orbit-assistant-resize') || !desktop()) return;
    update(null, true);
  });
  window.addEventListener('resize', () => { if (drag) finish(); update(); });
  window.addEventListener('blur', () => finish());
  new window.MutationObserver(() => update()).observe(panel, { childList: true });
  update();
}
