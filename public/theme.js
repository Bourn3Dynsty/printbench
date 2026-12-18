// Runs before the page is drawn, so the look and the menu don't change in front of you. Light and with a narrow menu unless something else was chosen.
{
  // The accent color, and black instead of dark gray, are this device's own choice too.
  const read = k => { try { return localStorage.getItem(k); } catch { return null; } }, root = document.documentElement, t = read('theme') || 'light', m = read('menu') || 'slim';
  if (t === 'light' || t === 'dark') root.dataset.theme = t;
  if (/^(teal|green|violet|orange|rose)$/.test(read('tint') || '')) root.dataset.tint = read('tint');
  if (read('ground') === 'black') root.dataset.ground = 'black';
  if (m === 'slim' || m === 'wide') root.dataset.menu = m;
  if (t === 'dark') document.querySelector('meta[name=theme-color]').content = '#1c1f24';
}
