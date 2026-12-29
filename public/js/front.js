(() => {
  const root = document.documentElement;
  const saved = localStorage.getItem('job-agent-theme');
  if (saved === 'light' || saved === 'dark') root.setAttribute('data-theme', saved);
})();
