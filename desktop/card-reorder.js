import { layoutCards } from './arrival-layout.js';

export function enableCardReordering(host, { getApps, setApps, save, notify = message => console.error(message) }) {
  let drag = null;
  let saving = false;
  let suppressClickUntil = 0;
  const content = document.querySelector('#content');
  const add = document.querySelector('#add-another');
  add?.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const rect = add.getBoundingClientRect();
    add.style.setProperty('--potential-x', `${((event.clientX - rect.left) / Math.max(1, rect.width) * 100).toFixed(2)}%`);
    add.style.setProperty('--potential-y', `${((event.clientY - rect.top) / Math.max(1, rect.height) * 100).toFixed(2)}%`);
    add.classList.add('potential-active');
  }, { passive: true });
  add?.addEventListener('pointerleave', () => add.classList.remove('potential-active'), { passive: true });

  const clearTarget = () => {
    drag?.target?.classList.remove('is-drop-target');
    drag?.scene.__dreamerRuntime?.engine?.wake();
    if (drag) drag.target = null;
  };
  const release = () => {
    if (!drag) return;
    clearTarget();
    drag.card.classList.remove('is-dragging');
    document.body.classList.remove('card-reordering');
    if (drag.scene.hasPointerCapture?.(drag.pointerId)) drag.scene.releasePointerCapture(drag.pointerId);
  };
  const returnToPlace = card => {
    const from = card.style.transform;
    card.style.transform = '';
    if (from && !(document.documentElement.dataset.motion === 'reduce' || document.documentElement.dataset.motion !== 'normal' && matchMedia('(prefers-reduced-motion: reduce)').matches)) {
      card.animate([{ transform: from }, { transform: 'translate(0,0)' }],
        { id: 'dreamer-layout', duration: 230, easing: 'cubic-bezier(.2,.7,.2,1)' });
    }
  };
  const pickTarget = (x, y) => {
    const add = document.querySelector('#add-another');
    const addRect = add?.getBoundingClientRect();
    if (addRect && x >= addRect.left && x <= addRect.right && y >= addRect.top && y <= addRect.bottom) return add;
    let best = null, distance = Infinity;
    for (const card of host.querySelectorAll('.app-card:not([hidden])')) {
      if (card === drag.card) continue;
      const rect = card.getBoundingClientRect();
      if (x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom) return card;
      const dx = x - rect.left - rect.width / 2, dy = y - rect.top - rect.height / 2;
      const d = dx * dx + dy * dy;
      if (d < distance) { best = card; distance = d; }
    }
    if (!best) return null;
    const rect = best.getBoundingClientRect();
    return distance <= Math.pow(Math.max(rect.width, rect.height) * .5, 2) ? best : null;
  };

  host.addEventListener('dragstart', event => {
    if (event.target.closest('.app-card')) event.preventDefault();
  });
  host.addEventListener('pointerdown', event => {
    if (saving || event.button !== 0 || document.body.classList.contains('onboarding-open') || document.body.classList.contains('settings-open')) return;
    const card = event.target.closest('.app-card');
    const scene = event.target.closest('.scene');
    if (!card || !scene || !host.contains(card) || scene.dataset.face === 'back' ||
      scene.dataset.birthState === 'forming' || scene.dataset.birthState === 'pending' ||
      event.target.closest('[data-card-control],button,select,input,a')) return;
    drag = { card, scene, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, active: false, target: null };
  });
  document.addEventListener('pointermove', event => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const dx = event.clientX - drag.startX, dy = event.clientY - drag.startY;
    if (!drag.active) {
      if (Math.hypot(dx, dy) < 9) return;
      drag.active = true;
      drag.card.getAnimations().filter(animation => animation.id === 'dreamer-layout' || animation.id === 'dreamer-arrival').forEach(animation => animation.cancel());
      drag.card.classList.add('is-dragging');
      document.body.classList.add('card-reordering');
      try { drag.scene.setPointerCapture?.(event.pointerId); } catch { /* Synthetic events have no active pointer. */ }
      const runtime = drag.scene.__dreamerRuntime;
      if (runtime) runtime.pointer.tx = runtime.pointer.ty = 0;
    }
    event.preventDefault();
    drag.card.style.transform = `translate(${dx}px,${dy}px)`;
    const bounds = content.getBoundingClientRect();
    if (event.clientY < bounds.top + 45) content.scrollTop -= 16;
    else if (event.clientY > bounds.bottom - 45) content.scrollTop += 16;
    const target = pickTarget(event.clientX, event.clientY);
    if (target !== drag.target) {
      clearTarget();
      drag.target = target;
      target?.classList.add('is-drop-target');
      drag.scene.__dreamerRuntime?.engine?.wake();
    }
  }, { passive: false });
  const finish = async (event, cancelled = false) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const current = drag;
    const target = current.target;
    release();
    drag = null;
    if (!current.active) return;
    suppressClickUntil = performance.now() + 500;
    event.preventDefault();
    if (cancelled || !target) { returnToPlace(current.card); return; }
    const previous = getApps().slice();
    const from = previous.findIndex(app => app.id === current.card.dataset.appId);
    const to = target.id === 'add-another' ? previous.length - 1 : previous.findIndex(app => app.id === target.dataset.appId);
    if (from < 0 || to < 0 || from === to) { returnToPlace(current.card); return; }
    const next = previous.slice();
    next.splice(to, 0, ...next.splice(from, 1));
    setApps(next);
    layoutCards(host, next.map(app => host.querySelector(`.app-card[data-app-id="${CSS.escape(app.id)}"]`)),
      { appCount: next.length, dragId: current.card.dataset.appId });
    saving = true;
    try {
      await save(next.map(app => app.id));
      current.scene.__dreamerRuntime?.playInteractionBurst?.();
    }
    catch (error) {
      setApps(previous);
      layoutCards(host, previous.map(app => host.querySelector(`.app-card[data-app-id="${CSS.escape(app.id)}"]`)), { appCount: previous.length });
      notify(`The previous card order was restored. ${error.message}`);
    } finally { saving = false; }
  };
  document.addEventListener('pointerup', event => void finish(event));
  document.addEventListener('pointercancel', event => void finish(event, true));
  window.addEventListener('blur', () => {
    if (!drag) return;
    const card = drag.card, active = drag.active;
    release(); drag = null;
    if (active) { suppressClickUntil = performance.now() + 500; returnToPlace(card); }
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !drag?.active) return;
    event.preventDefault();
    void finish({ pointerId: drag.pointerId, preventDefault() {} }, true);
  });
  return { wasJustDragged: () => performance.now() < suppressClickUntil };
}
