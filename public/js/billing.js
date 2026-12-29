(() => {
  const planPill = document.getElementById('plan-status-pill');
  const upgradeBtn = document.getElementById('upgrade-btn');
  if (planPill) {
    fetch('/api/billing/status')
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!data || !planPill) return;
        planPill.textContent = data.paid ? 'Paid plan' : 'Current plan';
        if (data.paid && upgradeBtn) upgradeBtn.hidden = true;
      })
      .catch(() => {});
  }
  if (!upgradeBtn) return;
  upgradeBtn.addEventListener('click', async () => {
    upgradeBtn.disabled = true;
    const response = await fetch('/api/billing/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    const data = await response.json().catch(() => ({}));
    upgradeBtn.disabled = false;
    if (response.ok && data.url) window.location.href = data.url;
    else window.alert(data.error || 'Checkout is not configured yet.');
  });
})();
