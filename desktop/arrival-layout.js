// Library placement and Arrival V3 choreography. The newborn is never translated.
export function layoutCards(host, cards, { birthId = '', dragId = '', appCount = cards.length, onNeighbor = null, fromRects = null, duration = 320, onComplete = null } = {}) {
  const add = document.querySelector('#add-another');
  const items = add ? [...cards, add] : cards;
  const before = fromRects || new Map(items.filter(item => item.isConnected).map(item => [item, item.getBoundingClientRect()]));
  const reduced = document.documentElement.dataset.motion === 'reduce' || document.documentElement.dataset.motion !== 'normal' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  host.classList.toggle('grid', appCount >= 20);
  host.classList.toggle('diamond', appCount < 20);

  if (appCount >= 20) {
    host.replaceChildren(...items);
  } else {
    const n = items.length;
    const rows = [];
    if (n) {
      let count = Math.min(7, Math.max(1, Math.ceil(Math.sqrt(n)) | 1));
      while (count > 1 && count > n) count -= 2;
      const weights = Array.from({ length: count }, (_, i) => count - Math.abs((count - 1) / 2 - i));
      const total = weights.reduce((sum, weight) => sum + weight, 0);
      const sizes = weights.map(weight => Math.floor(n * weight / total));
      const remainder = n - sizes.reduce((sum, size) => sum + size, 0);
      for (let i = 0; i < remainder; i++) {
        sizes[Math.floor(count / 2) + (i % 2 ? -Math.ceil(i / 2) : Math.floor(i / 2))]++;
      }
      let offset = 0;
      for (const size of sizes) {
        if (!size) continue;
        const row = document.createElement('div');
        row.className = 'app-row';
        row.append(...items.slice(offset, offset + size));
        offset += size;
        rows.push(row);
      }
    }
    host.replaceChildren(...rows);
  }
  if (host.__livingLightCanvas) host.append(host.__livingLightCanvas);
  const dragged = dragId && cards.find(card => card.dataset.appId === dragId);
  if (dragged) dragged.style.transform = '';
  if (reduced || (!birthId && !cards.some(card => before.has(card)))) { onComplete?.(); return; }

  // Measure once after all cards have reached their final layout positions.
  const after = new Map(items.map(item => [item, item.getBoundingClientRect()]));
  const newborn = cards.find(card => card.dataset.appId === birthId);
  const bornRect = newborn && after.get(newborn);
  const byDistance = bornRect ? items.filter(item => item !== newborn && before.has(item)).sort((a, b) => {
    const distance = item => {
      const r = after.get(item);
      return Math.hypot(r.left + r.width / 2 - bornRect.left - bornRect.width / 2,
        r.top + r.height / 2 - bornRect.top - bornRect.height / 2);
    };
    return distance(a) - distance(b);
  }) : [];
  // Let the displacement ripple out from the newborn's final position.
  const movers = byDistance;
  const rank = new Map(movers.map((item, index) => [item, index]));

  const animations = [];
  for (const item of items) {
    if (item === newborn) continue;
    const first = before.get(item);
    if (!first) continue;
    const last = after.get(item);
    const dx = first.left - last.left;
    const dy = first.top - last.top;
    if (Math.abs(dx) + Math.abs(dy) <= 1) continue;
    item.getAnimations().filter(animation => animation.id === 'dreamer-arrival' || animation.id === 'dreamer-layout').forEach(animation => animation.cancel());
    if (bornRect) {
      const delay = (rank.get(item) || 0) * 85;
      const overshootX = -Math.sign(dx) * Math.min(8, Math.abs(dx) * .025);
      const overshootY = -Math.sign(dy) * Math.min(8, Math.abs(dy) * .025);
      item.animate([
        { transform: `translate(${dx}px,${dy}px)`, offset: 0 },
        { transform: `translate(${overshootX}px,${overshootY}px)`, offset: .78 },
        { transform: 'translate(0,0)', offset: 1 },
      ], { id: 'dreamer-arrival', duration: 710, delay, easing: 'cubic-bezier(.22,.75,.3,1)' });
      const energyRank = byDistance.indexOf(item);
      if (energyRank < 6) onNeighbor?.(item, energyRank * 85);
    } else {
      animations.push(item.animate([
        { transform: `translate(${dx}px,${dy}px)` },
        { transform: 'translate(0,0)' },
      ], { id: 'dreamer-layout', duration: dragId ? 420 : duration, easing: 'cubic-bezier(.2,.7,.2,1)' }));
    }
  }
  if (animations.length) Promise.allSettled(animations.map(animation => animation.finished)).then(() => onComplete?.());
  else onComplete?.();
}
