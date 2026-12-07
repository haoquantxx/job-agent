(() => {
  let lastProfile = null;
  let lastCandidate = { yearsExperience: 0, needsVisaSponsorship: true };

  const form = document.getElementById('transcript-form');
  const submitBtn = document.getElementById('match-submit-btn');
  const skillSummary = document.getElementById('skill-summary');
  const liveMeta = document.getElementById('live-meta');
  const externalLinks = document.getElementById('external-links');
  const eligibleList = document.getElementById('eligible-list');
  const blockedList = document.getElementById('blocked-list');
  const tailorContainer = document.getElementById('tailor-container');

  const degreeInput = document.getElementById('degree');
  const locationInput = document.getElementById('location');
  const queryInput = document.getElementById('query');
  const yearsInput = document.getElementById('yearsExperience');
  const visaInput = document.getElementById('needsVisaSponsorship');
  const transcriptInput = document.getElementById('transcriptText');
  const resumeInput = document.getElementById('resumeText');

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeHttpUrl(url) {
    try {
      const parsed = new URL(String(url || ''));
      return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : '';
    } catch {
      return '';
    }
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = String(reader.result || '');
        const comma = result.indexOf(',');
        resolve(comma >= 0 ? result.slice(comma + 1) : result);
      };
      reader.onerror = () => reject(new Error('Could not read file from disk.'));
      reader.readAsDataURL(file);
    });
  }

  function setupDropzone({ zoneId, inputId, statusId, onParsed }) {
    const zone = document.getElementById(zoneId);
    const input = document.getElementById(inputId);
    const status = document.getElementById(statusId);
    if (!zone || !input || !status) return;

    async function handleFile(file) {
      if (!file) return;
      zone.classList.remove('loaded');
      status.className = 'file-badge loading';
      status.textContent = `Reading ${file.name}…`;
      try {
        const base64Data = await readFileAsBase64(file);
        const res = await fetch('/api/documents/parse', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            filename: file.name,
            mimeType: file.type || '',
            base64Data,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.text) {
          throw new Error(data.error || 'No readable text found in that file.');
        }
        zone.classList.add('loaded');
        status.className = 'file-badge';
        status.textContent = `✓ ${file.name} (${data.text.length.toLocaleString()} chars via ${data.method})`;
        onParsed(data, file);
      } catch (err) {
        zone.classList.remove('loaded');
        status.className = 'file-badge error';
        status.textContent = `Error: ${err.message}`;
      }
    }

    ['dragenter', 'dragover'].forEach((evt) => {
      zone.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        zone.classList.add('dragover');
      });
    });
    ['dragleave', 'drop'].forEach((evt) => {
      zone.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        zone.classList.remove('dragover');
      });
    });
    zone.addEventListener('drop', (e) => {
      const file = e.dataTransfer?.files?.[0];
      if (file) void handleFile(file);
    });
    input.addEventListener('change', () => {
      const file = input.files?.[0];
      if (file) void handleFile(file);
    });
  }

  setupDropzone({
    zoneId: 'transcript-dropzone',
    inputId: 'transcript-file',
    statusId: 'transcript-file-status',
    onParsed(data) {
      transcriptInput.value = data.text;
      if (data.detectedDegree) {
        degreeInput.value = data.detectedDegree;
      }
      void runMatch();
    },
  });

  setupDropzone({
    zoneId: 'resume-dropzone',
    inputId: 'resume-file',
    statusId: 'resume-file-status',
    onParsed(data) {
      resumeInput.value = data.text;
      if (!degreeInput.value.trim() && data.detectedDegree) {
        degreeInput.value = data.detectedDegree;
      }
      void runMatch();
    },
  });

  function renderExternalLinks(links) {
    externalLinks.innerHTML = '';
    for (const item of links || []) {
      const href = safeHttpUrl(item.url);
      if (!href) continue;
      const a = document.createElement('a');
      a.className = 'search-link-pill';
      a.href = href;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.textContent = item.label;
      externalLinks.appendChild(a);
    }
  }

  function renderJobCard(job) {
    const card = document.createElement('article');
    card.className = 'job-card';

    const tierClass = job.tier === 1 ? '' : job.tier === 2 ? 'tier-2' : 'tier-3';
    const pills = (job.checklist || [])
      .map((c) => {
        const cls = c.status === 'met' ? 'met' : c.status === 'partially_met' ? 'partial' : '';
        const tip = c.courses?.length ? `Verified via: ${c.courses.join(', ')}` : 'Not found in courses/resume';
        const label = c.status === 'met' ? '✓' : c.status === 'partially_met' ? '~' : '·';
        return `<span class="req-pill ${cls}" title="${escapeHtml(tip)}">${label} ${escapeHtml(c.requirement)}</span>`;
      })
      .join('');

    const postedStr = job.postedAt ? ` · Posted ${escapeHtml(String(job.postedAt).slice(0, 10))}` : '';
    const locationStr = job.location ? escapeHtml(job.location) : 'Remote';

    card.innerHTML = `
      <div class="job-head">
        <span class="tier-badge ${tierClass}">Tier ${Number(job.tier) || 3}</span>
        <span class="source-badge">${escapeHtml(job.source || 'Live')}</span>
        <strong>${escapeHtml(job.title)}</strong>
      </div>
      <div class="job-meta-row">
        <strong>${escapeHtml(job.company)}</strong> · ${locationStr} · <strong>${Number(job.matchScore) || 0}% match</strong>${postedStr}
      </div>
      <p class="muted" style="margin:4px 0 8px;">${escapeHtml(job.tierReason || '')}</p>
      <div class="req-list">${pills}</div>
    `;

    const actions = document.createElement('div');
    actions.className = 'job-actions';

    const tailorBtn = document.createElement('button');
    tailorBtn.className = 'primary-btn';
    tailorBtn.type = 'button';
    tailorBtn.textContent = 'Generate New Tailored Resume →';
    tailorBtn.addEventListener('click', () => runTailor(job, tailorBtn));
    actions.appendChild(tailorBtn);

    const safeUrl = safeHttpUrl(job.url);
    if (safeUrl) {
      const openLink = document.createElement('a');
      openLink.className = 'secondary-btn';
      openLink.href = safeUrl;
      openLink.target = '_blank';
      openLink.rel = 'noopener noreferrer';
      openLink.textContent = 'Open Real Job ↗';
      actions.appendChild(openLink);
    }

    card.appendChild(actions);
    return card;
  }

  async function runMatch() {
    const degree = degreeInput.value.trim();
    const transcriptText = transcriptInput.value.trim();
    const resumeText = resumeInput.value.trim();
    const location = locationInput.value.trim();
    const query = queryInput.value.trim();
    const yearsExperience = Number(yearsInput.value || 0);
    const needsVisaSponsorship = visaInput.checked;
    lastCandidate = { yearsExperience, needsVisaSponsorship };

    if (!transcriptText && !resumeText && !degree) {
      liveMeta.innerHTML = '<span>Drop a degree/course file or resume on the left to start matching.</span>';
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Scanning real live jobs…';
    }
    liveMeta.innerHTML = '<span class="live-dot" aria-hidden="true"></span><span>Scanning live jobs on Remotive, Arbeitnow &amp; Jobicy…</span>';

    try {
      const res = await fetch('/api/transcript/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          degree,
          transcriptText,
          resumeText,
          location,
          query,
          yearsExperience,
          needsVisaSponsorship,
          useLiveJobs: true,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        liveMeta.textContent = data.error || 'Could not match live jobs.';
        return;
      }
      lastProfile = data.profile;

      const sourceList = (data.sources || []).join(', ');
      const modeLabel = data.liveMode ? 'LIVE' : 'OFFLINE FALLBACK';
      liveMeta.innerHTML = `<span class="live-dot" aria-hidden="true"></span><span><strong>${modeLabel}</strong> · Scanned ${Number(data.totalScanned || 0)} postings (${escapeHtml(sourceList)}) · ${(data.eligible || []).length} eligible shown</span>`;
      renderExternalLinks(data.externalSearchLinks);

      skillSummary.innerHTML = `
        <p class="eyebrow">Verified Skills (${data.profile.skillMap.length})</p>
        <div class="req-list">${data.profile.skillMap
          .map((s) => `<span class="req-pill met" title="${escapeHtml(s.courses.join(', '))}">${escapeHtml(s.skill)}</span>`)
          .join('')}</div>
      `;

      eligibleList.innerHTML = '';
      if (!data.eligible || !data.eligible.length) {
        eligibleList.innerHTML = '<div class="empty-state">No eligible live jobs matched those strict filters right now. Try clearing the location box, adjusting experience years, or opening the Google Jobs / LinkedIn search links above.</div>';
      } else {
        for (const job of data.eligible) {
          eligibleList.appendChild(renderJobCard(job));
        }
      }

      blockedList.innerHTML = '';
      if (!data.blocked || !data.blocked.length) {
        blockedList.innerHTML = '<div class="empty-state">No live jobs were blocked by your hard rules in this batch.</div>';
      } else {
        for (const job of data.blocked) {
          const card = document.createElement('article');
          card.className = 'job-card blocked';
          const safeUrl = safeHttpUrl(job.url);
          const linkHtml = safeUrl
            ? ` · <a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">View posting ↗</a>`
            : '';
          card.innerHTML = `
            <div class="job-head">
              <span class="tier-badge blocked">BLOCKED</span>
              <span class="source-badge">${escapeHtml(job.source || 'Live')}</span>
              <strong>${escapeHtml(job.title)}</strong>
              <span class="muted">· ${escapeHtml(job.company)}${linkHtml}</span>
            </div>
            <p style="margin:6px 0 0;font-size:14px;">${escapeHtml((job.hardRules?.blockedReasons || []).join(' '))}</p>
          `;
          blockedList.appendChild(card);
        }
      }
    } catch (err) {
      liveMeta.textContent = `Live search failed: ${err.message}`;
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Search Real Live Jobs →';
      }
    }
  }

  function downloadMarkdown(filename, content) {
    const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function printAsPdf(title, content) {
    const win = window.open('', '_blank', 'width=860,height=900');
    if (!win) {
      alert('Allow popups to print/save PDF, or use Download .md.');
      return;
    }
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
      <style>
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #111; margin: 40px auto; max-width: 740px; line-height: 1.55; font-size: 14px; }
        pre { white-space: pre-wrap; font-family: inherit; margin: 0; }
        @media print { body { margin: 18mm; } }
      </style></head><body><pre>${escapeHtml(content)}</pre></body></html>`;
    win.document.open();
    win.document.write(html);
    win.document.close();
    win.focus();
    win.print();
  }

  async function runTailor(job, btn) {
    btn.disabled = true;
    btn.textContent = 'Building tailored resume…';
    try {
      const res = await fetch('/api/tailor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          job,
          profile: lastProfile,
          resumeText: resumeInput.value,
          candidate: lastCandidate,
        }),
      });
      const data = await res.json();
      const docText = data.document || data.error || 'No document returned.';

      tailorContainer.innerHTML = '';
      const card = document.createElement('section');
      card.className = 'tailor-card';

      const head = document.createElement('div');
      head.className = 'tailor-head';

      const heading = document.createElement('div');
      heading.innerHTML = `<p class="eyebrow">Tailored Resume &amp; Cover Letter (${escapeHtml(data.provider || 'agent')})</p><h3>${escapeHtml(job.title)} — ${escapeHtml(job.company)}</h3>`;

      const actions = document.createElement('div');
      actions.className = 'tailor-actions';

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'secondary-btn';
      copyBtn.textContent = 'Copy';
      copyBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(docText);
          copyBtn.textContent = 'Copied ✓';
          setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1600);
        } catch {
          copyBtn.textContent = 'Copy failed';
        }
      });

      const slug = `${job.company || 'job'}-${job.title || 'resume'}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60);
      const dlBtn = document.createElement('button');
      dlBtn.type = 'button';
      dlBtn.className = 'secondary-btn';
      dlBtn.textContent = 'Download .md';
      dlBtn.addEventListener('click', () => downloadMarkdown(`${slug}.md`, docText));

      const pdfBtn = document.createElement('button');
      pdfBtn.type = 'button';
      pdfBtn.className = 'primary-btn';
      pdfBtn.textContent = 'Print / Save PDF';
      pdfBtn.addEventListener('click', () => printAsPdf(`${job.title} — ${job.company}`, docText));

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'secondary-btn';
      closeBtn.textContent = '✕';
      closeBtn.setAttribute('aria-label', 'Close tailored resume');
      closeBtn.addEventListener('click', () => { tailorContainer.innerHTML = ''; });

      actions.append(copyBtn, dlBtn, pdfBtn, closeBtn);
      head.append(heading, actions);

      const pre = document.createElement('pre');
      pre.className = 'tailor-out';
      pre.textContent = docText;

      card.append(head, pre);
      tailorContainer.appendChild(card);
      card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } finally {
      btn.disabled = false;
      btn.textContent = 'Generate New Tailored Resume →';
    }
  }

  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      void runMatch();
    });
    void runMatch();
  }

  // Standard Portfolio Controls: Billing, Bug Modal, Floating AI Support Chat
  const planPill = document.getElementById('plan-status-pill');
  const upgradeBtn = document.getElementById('upgrade-pro-btn');
  if (planPill) {
    fetch('/api/billing/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        planPill.textContent = data.paid ? `Plan: Pro (${data.status})` : 'Plan: Free';
        if (data.paid && upgradeBtn) upgradeBtn.hidden = true;
      })
      .catch(() => {});
  }
  if (upgradeBtn) {
    upgradeBtn.addEventListener('click', async () => {
      upgradeBtn.disabled = true;
      const res = await fetch('/api/billing/checkout', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      const data = await res.json().catch(() => ({}));
      upgradeBtn.disabled = false;
      if (res.ok && data.url) window.location.href = data.url;
      else alert(data.error || 'Stripe checkout is not configured yet.');
    });
  }

  const bugBtn = document.getElementById('open-bug-modal');
  const bugDialog = document.getElementById('bug-dialog');
  const bugForm = document.getElementById('bug-form');
  const bugCancel = document.getElementById('bug-cancel');
  const bugStatus = document.getElementById('bug-status');
  if (bugBtn && bugDialog) {
    bugBtn.addEventListener('click', () => { if (bugStatus) bugStatus.textContent = ''; bugDialog.showModal(); });
    if (bugCancel) bugCancel.addEventListener('click', () => bugDialog.close());
    if (bugForm) {
      bugForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const res = await fetch('/api/bugs', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: document.getElementById('bug-subject').value.trim(),
            description: document.getElementById('bug-description').value.trim(),
            page: window.location.pathname,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok) {
          if (bugStatus) bugStatus.textContent = 'Bug report saved. Thank you!';
          bugForm.reset();
          setTimeout(() => bugDialog.close(), 900);
        } else if (bugStatus) bugStatus.textContent = data.error || 'Failed to save report.';
      });
    }
  }

  const chatToggle = document.getElementById('support-chat-toggle');
  const chatClose = document.getElementById('support-chat-close');
  const chatPanel = document.getElementById('support-chat-panel');
  const chatForm = document.getElementById('support-chat-form');
  const chatInput = document.getElementById('support-chat-input');
  const chatMessages = document.getElementById('support-messages');
  if (chatToggle && chatPanel) {
    const toggle = (open) => { chatPanel.hidden = !open; chatToggle.setAttribute('aria-expanded', String(open)); };
    chatToggle.addEventListener('click', () => toggle(chatPanel.hidden));
    if (chatClose) chatClose.addEventListener('click', () => toggle(false));
    if (chatForm && chatInput && chatMessages) {
      chatForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        const text = chatInput.value.trim();
        if (!text) return;
        const userP = document.createElement('p'); userP.className = 'support-msg user'; userP.textContent = text;
        chatMessages.appendChild(userP); chatInput.value = '';
        const res = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: text }) });
        const data = await res.json().catch(() => ({}));
        const botP = document.createElement('p'); botP.className = 'support-msg bot'; botP.textContent = data.reply || data.error || 'No response.';
        chatMessages.appendChild(botP);
        chatMessages.scrollTop = chatMessages.scrollHeight;
      });
    }
  }
})();
