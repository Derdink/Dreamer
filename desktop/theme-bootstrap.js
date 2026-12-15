try {
  const saved = localStorage.getItem('dreamer-theme');
  document.documentElement.dataset.theme = saved === 'light' || saved === 'dark'
    ? saved
    : matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
} catch {}
document.documentElement.classList.add('dreamer-starting');
