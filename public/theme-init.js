try {
  var isDark = localStorage.getItem('taskgraph-theme') === 'dark';
  if (isDark) {
    document.documentElement.classList.add('dark');
  }
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', isDark ? '#0f172a' : '#ffffff');
  }
} catch {}
