const SVG_NS = 'http://www.w3.org/2000/svg';
const SURFACE_SELECTOR = 'canvas.field-canvas,canvas.orbital-canvas,canvas.contour-canvas,canvas.signal-canvas';
const IDENTITY_PARTS = ['.mark', '.name', '.kind'];

const visible = node => {
  if (!node) return false;
  const style = getComputedStyle(node);
  return style.display !== 'none' && style.visibility !== 'hidden';
};

function paddedBounds(node, canvasRect) {
  let rect = node.getBoundingClientRect();
  // For an object-fit:contain image, the visible logo occupies the fitted
  // intrinsic image box rather than every transparent pixel in its CSS box.
  if (node.tagName === 'IMG' && node.complete && node.naturalWidth > 0 && node.naturalHeight > 0 && getComputedStyle(node).objectFit === 'contain') {
    const scale = Math.min(rect.width / node.naturalWidth, rect.height / node.naturalHeight);
    const width = node.naturalWidth * scale, height = node.naturalHeight * scale;
    rect = { left: rect.left + (rect.width - width) / 2, top: rect.top + (rect.height - height) / 2, width, height, right: rect.left + (rect.width + width) / 2, bottom: rect.top + (rect.height + height) / 2 };
  }
  if (rect.width < 1 || rect.height < 1) return null;
  const logo = node.classList.contains('mark');
  const padX = logo ? 5 : Math.max(6, Math.min(14, rect.height * .2));
  const padY = logo ? 5 : Math.max(4, Math.min(8, rect.height * .16));
  const left = Math.max(canvasRect.left, rect.left - padX);
  const top = Math.max(canvasRect.top, rect.top - padY);
  const right = Math.min(canvasRect.right, rect.right + padX);
  const bottom = Math.min(canvasRect.bottom, rect.bottom + padY);
  if (right <= left || bottom <= top) return null;
  return {
    x: left - canvasRect.left, y: top - canvasRect.top,
    w: right - left, h: bottom - top,
    rx: logo ? Math.min(right - left, bottom - top) * .22 : Math.min(5, (bottom - top) * .14),
    part: logo ? 'logo' : node.classList.contains('name') ? 'name' : 'tagline',
    measured: { x: rect.left, y: rect.top, w: rect.width, h: rect.height },
  };
}

function measureIdentity(scene, canvas) {
  const identity = scene.querySelector('.face-front .identity, .identity');
  if (!identity) return [];
  const face = scene.dataset.face || 'front';
  const target = scene.dataset.toFace || '';
  const transitioning = scene.dataset.transitioning === 'true';
  if (face === 'back' && !(transitioning && target === 'front')) return [];
  const canvasRect = canvas.getBoundingClientRect();
  if (canvasRect.width < 1 || canvasRect.height < 1) return [];
  return IDENTITY_PARTS.map(selector => identity.querySelector(selector))
    .filter(visible)
    .map(node => paddedBounds(node, canvasRect))
    .filter(Boolean)
    .map(rect => ({
      ...rect,
      center: [(rect.x + rect.w / 2) / canvasRect.width, (rect.y + rect.h / 2) / canvasRect.height],
      half: [rect.w / 2 / canvasRect.width, rect.h / 2 / canvasRect.height],
    }));
}

function svgElement(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  return node;
}

export function installIdentityClearance(engine, appRoot) {
  let frame = 0;
  let observedIdentities = new Set();
  let observedSurfaces = new Set();
  const logoLoadHandlers = new Map();
  let lastSnapshot = [];
  let overlay = null;
  let dirtyScenes = new Set();
  let dirtyAll = true;
  const identityResize = new ResizeObserver(entries => markEntries(entries));
  const surfaceResize = new ResizeObserver(entries => markEntries(entries));
  const rootResize = new ResizeObserver(queueAll);
  const identityMutation = new MutationObserver(records => markRecords(records));
  const appMutation = new MutationObserver(records => { observe(); markRecords(records); });
  const scrollHost = appRoot.closest('#content');
  const allowDebug = window.dreamer?.development === true;

  function schedule() {
    if (frame) return;
    frame = requestAnimationFrame(update);
  }

  function queueAll() { dirtyAll = true; dirtyScenes.clear(); schedule(); }

  function markEntries(entries) {
    for (const entry of entries) {
      const scene = entry.target.closest?.('.scene[data-dreamer-form]');
      if (scene) dirtyScenes.add(scene); else dirtyAll = true;
    }
    schedule();
  }

  function markRecords(records) {
    for (const record of records) {
      const target = record.target.nodeType === 1 ? record.target : record.target.parentElement;
      const scene = target?.closest?.('.scene[data-dreamer-form]');
      if (scene) dirtyScenes.add(scene);
      else if (record.addedNodes?.length || record.removedNodes?.length) dirtyAll = true;
    }
    if (dirtyAll) dirtyScenes.clear();
    schedule();
  }

  function collectScenes() { return [...appRoot.querySelectorAll('.scene[data-dreamer-form]')]; }

  function observe() {
    const scenes = collectScenes();
    const identities = new Set(scenes.flatMap(scene => {
      const identity = scene.querySelector('.face-front .identity, .identity');
      return identity ? [identity, ...identity.querySelectorAll('.mark,.name,.kind')] : [];
    }));
    const identityRoots = scenes.map(scene => scene.querySelector('.face-front .identity, .identity')).filter(Boolean);
    const surfaces = new Set(scenes.flatMap(scene => [...scene.querySelectorAll(SURFACE_SELECTOR)]));
    for (const node of observedIdentities) if (!identities.has(node)) identityResize.unobserve(node);
    for (const node of identities) if (!observedIdentities.has(node)) identityResize.observe(node);
    for (const node of observedSurfaces) if (!surfaces.has(node)) surfaceResize.unobserve(node);
    for (const node of surfaces) if (!observedSurfaces.has(node)) surfaceResize.observe(node);
    observedIdentities = identities;
    observedSurfaces = surfaces;

    const logos = new Set([...identities].filter(node => node.tagName === 'IMG' && node.classList.contains('mark')));
    for (const [node, handler] of logoLoadHandlers) if (!logos.has(node)) { node.removeEventListener('load', handler); node.removeEventListener('error', handler); logoLoadHandlers.delete(node); }
    for (const node of logos) if (!logoLoadHandlers.has(node)) {
      const handler = () => { const scene = node.closest?.('.scene[data-dreamer-form]'); if (scene) dirtyScenes.add(scene); else dirtyAll = true; schedule(); };
      logoLoadHandlers.set(node, handler); node.addEventListener('load', handler); node.addEventListener('error', handler);
    }

    identityMutation.disconnect();
    for (const identity of identityRoots) identityMutation.observe(identity, {
      subtree: true, childList: true, characterData: true, attributes: true,
      // Avoid observing inline opacity/transform updates from birth animation.
      attributeFilter: ['src', 'class', 'alt'],
    });
  }

  function ensureOverlay() {
    if (!allowDebug || overlay) return overlay;
    overlay = svgElement('svg', { 'aria-hidden': 'true', 'data-identity-clearance-debug': '' });
    Object.assign(overlay.style, { position: 'fixed', inset: '0', width: '100vw', height: '100vh', zIndex: '99999', pointerEvents: 'none', overflow: 'visible' });
    document.body.append(overlay);
    return overlay;
  }

  function drawOverlay(sceneEntries) {
    if (!overlay) return;
    overlay.replaceChildren();
    for (const entry of sceneEntries) {
      for (const shape of entry.debugShapes) {
        const b = shape.measured;
        overlay.append(svgElement('rect', { x: b.x, y: b.y, width: b.w, height: b.h, fill: 'none', stroke: '#25b7d4', 'stroke-width': 1.25 }));
        const c = shape.clearance;
        overlay.append(svgElement('rect', { x: c.x, y: c.y, width: c.w, height: c.h, rx: c.rx, fill: '#bd66ff', 'fill-opacity': .11, stroke: '#bd66ff', 'stroke-width': 1, 'stroke-dasharray': '3 2' }));
      }
    }
  }

  function update() {
    frame = 0;
    const allScenes = collectScenes();
    const scenes = dirtyAll ? allScenes : allScenes.filter(scene => dirtyScenes.has(scene));
    const entries = [];
    dirtyAll = false;
    dirtyScenes.clear();
    for (const scene of scenes) {
      const surfaces = [...scene.querySelectorAll(SURFACE_SELECTOR)];
      const combined = [];
      for (const surface of surfaces) {
        const rect = surface.getBoundingClientRect();
        const measured = measureIdentity(scene, surface);
        const shapes = measured.map(({ center, half }) => ({ center, half }));
        const cache = { shapes, size: [rect.width, rect.height], revision: (surface.__dreamerIdentityClearance?.revision || 0) + 1 };
        surface.__dreamerIdentityClearance = cache;
        combined.push(...measured.map(shape => ({ ...shape, surface })));
      }
      scene.__frontClearanceRects = combined.map(({ x, y, w, h, rx, part }) => ({ x, y, w, h, rx, part }));
      scene.__frontClearanceDebugShapes = combined.map(shape => ({ measured: shape.measured, clearance: { x: shape.surface.getBoundingClientRect().left + shape.x, y: shape.surface.getBoundingClientRect().top + shape.y, w: shape.w, h: shape.h, rx: shape.rx } }));
      entries.push({ scene, debugShapes: scene.__frontClearanceDebugShapes });
    }
    lastSnapshot = allScenes.flatMap(scene => (scene.__frontClearanceRects || []).map(rect => ({ ...rect, appId: scene.closest('.app-card')?.dataset.appId || '' })));
    if (allowDebug && new URLSearchParams(location.search).has('identityClearanceDebug')) {
      ensureOverlay();
      drawOverlay(allScenes.map(scene => ({ scene, debugShapes: scene.__frontClearanceDebugShapes || [] })));
    } else if (overlay) {
      overlay.remove(); overlay = null;
    }
    engine.wake();
  }

  appMutation.observe(appRoot, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'data-face', 'data-to-face', 'data-transitioning', 'data-dreamer-form'] });
  rootResize.observe(appRoot);
  window.addEventListener('resize', queueAll, { passive: true });
  appRoot.addEventListener('transitionend', queueAll);
  scrollHost?.addEventListener('scroll', queueAll, { passive: true });
  document.fonts?.ready?.then(queueAll);
  document.fonts?.addEventListener?.('loadingdone', queueAll);
  observe(); schedule();
  return {
    refresh: () => { observe(); queueAll(); },
    snapshot: () => lastSnapshot.map(rect => ({ ...rect })),
    dispose() {
      cancelAnimationFrame(frame); appMutation.disconnect(); identityMutation.disconnect(); identityResize.disconnect(); surfaceResize.disconnect(); rootResize.disconnect();
      window.removeEventListener('resize', queueAll); appRoot.removeEventListener('transitionend', queueAll); scrollHost?.removeEventListener('scroll', queueAll);
      document.fonts?.removeEventListener?.('loadingdone', queueAll);
      overlay?.remove();
      for (const [node, handler] of logoLoadHandlers) { node.removeEventListener('load', handler); node.removeEventListener('error', handler); }
      logoLoadHandlers.clear();
      for (const surface of observedSurfaces) delete surface.__dreamerIdentityClearance;
      for (const scene of collectScenes()) { delete scene.__frontClearanceRects; delete scene.__frontClearanceDebugShapes; }
    },
  };
}
