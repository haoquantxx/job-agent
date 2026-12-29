(() => {
  const page = document.body.getAttribute('data-page');
  const alertBox = document.querySelector('[data-alert]');
  const closed = document.querySelector('[data-closed]');
  let csrf = '';

  function showAlert(message) {
    if (!alertBox) return;
    alertBox.hidden = false;
    alertBox.textContent = message;
  }

  function params() {
    return new URLSearchParams(window.location.search);
  }

  function waitlistIntent() {
    return params().get('intent') === 'waitlist';
  }

  function pageCsrf() {
    const meta = document.querySelector('meta[name="csrf-token"]');
    return meta ? meta.getAttribute('content') || '' : '';
  }

  async function session() {
    const res = await fetch('/auth/session', { credentials: 'same-origin' });
    const data = await res.json();
    csrf = pageCsrf() || data.csrfToken || '';
    return data;
  }

  async function post(path, body) {
    const res = await fetch(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrf,
      },
      body: JSON.stringify({ ...body, csrf }),
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  }

  function bindPasswordToggles() {
    document.querySelectorAll('[data-pw-toggle]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const input = document.getElementById(btn.getAttribute('data-pw-toggle'));
        if (!input) return;
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        btn.textContent = show ? 'Hide' : 'Show';
      });
    });
  }

  function showJoinPanel() {
    document.querySelectorAll('[data-signin-form], [data-signup-form]').forEach((el) => {
      el.hidden = true;
    });
    document.querySelectorAll('[data-join-panel]').forEach((el) => {
      el.hidden = false;
    });
  }

  async function joinAndGo() {
    const { res, data } = await post('/waitlist', { product: 'job-agent' });
    if (!res.ok) {
      showAlert(data.error || 'The waitlist isn\'t open yet.');
      return;
    }
    window.location.href = '/waitlist/confirmed?product=job-agent';
  }

  function bindJoinButtons() {
    document.querySelectorAll('[data-join-waitlist]').forEach((btn) => {
      btn.addEventListener('click', () => {
        joinAndGo();
      });
    });
  }

  async function boot() {
    bindPasswordToggles();
    bindJoinButtons();
    const current = await session();
    if (current.user) {
      document.querySelectorAll('[data-guest-actions]').forEach((el) => { el.hidden = true; });
      document.querySelectorAll('[data-signed-actions]').forEach((el) => { el.hidden = false; });
      document.querySelectorAll('[data-signout]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          await post('/auth/signout', {});
          window.location.href = '/';
        });
      });
    }

    if (!current.configured && closed) {
      closed.hidden = false;
      document.querySelectorAll('form input, form button').forEach((el) => {
        el.disabled = true;
      });
    }

    if (page === 'signin' || page === 'signup') {
      if (current.user) {
        if (waitlistIntent()) showJoinPanel();
        else window.location.href = '/account';
        return;
      }
      const form = document.querySelector('form');
      form?.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!current.configured) {
          showAlert('Sign-in isn\'t open yet.');
          return;
        }
        const email = form.email.value;
        const password = form.password.value;
        if (page === 'signup') {
          const { res, data } = await post('/signup', {
            email,
            password,
            age: Boolean(form.age && form.age.checked),
            intent: waitlistIntent() ? 'waitlist' : '',
          });
          if (!res.ok) {
            showAlert(data.error || 'Could not create the account.');
            return;
          }
          if (data.needsConfirmation) {
            window.location.href = '/check-email?flow=signup';
            return;
          }
          if (waitlistIntent() && data.joined) {
            window.location.href = '/waitlist/confirmed?product=job-agent';
            return;
          }
          if (waitlistIntent()) {
            showJoinPanel();
            return;
          }
          window.location.href = '/account';
          return;
        }
        const { res, data } = await post('/auth/signin', {
          email,
          password,
          intent: waitlistIntent() ? 'waitlist' : '',
        });
        if (!res.ok) {
          showAlert(data.error || 'Email or password is incorrect.');
          return;
        }
        if (waitlistIntent()) {
          showJoinPanel();
          return;
        }
        window.location.href = '/account';
      });
    }

    if (page === 'forgot') {
      document.querySelector('form')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (!current.configured) {
          showAlert('Sign-in isn\'t open yet.');
          return;
        }
        const { res, data } = await post('/auth/forgot', { email: event.target.email.value });
        showAlert(data.message || data.error || 'Password reset isn\'t open to the public yet.');
        if (!res.ok && data.error) showAlert(data.error);
      });
    }

    if (page === 'reset') {
      document.querySelector('form')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const { res, data } = await post('/auth/reset', { password: event.target.password.value });
        if (!res.ok) {
          showAlert(data.error || 'This reset link is missing or expired.');
          return;
        }
        window.location.href = '/signin?product=job-agent&intent=waitlist';
      });
    }

    if (page === 'confirmed') {
      const state = document.body.getAttribute('data-waitlist-state');
      const view = state === 'already' || state === 'new' ? state : 'join';
      document.querySelectorAll('[data-state]').forEach((el) => {
        el.hidden = el.getAttribute('data-state') !== view;
      });
      const emailEl = document.querySelector('[data-email]');
      const emailLine = document.querySelector('[data-email-line]');
      if (emailEl && current.user?.email) {
        emailEl.textContent = current.user.email;
        if (emailLine) emailLine.hidden = false;
      }
      document.querySelector('[data-signout]')?.addEventListener('click', async () => {
        await post('/auth/signout', {});
        window.location.href = '/';
      });
    }

    if (page === 'account') {
      const emailEl = document.querySelector('[data-email]');
      if (!current.configured) {
        showAlert('Sign-in isn\'t open yet.');
      } else if (!current.user) {
        window.location.href = '/signin?product=job-agent&intent=waitlist&next=/account';
        return;
      } else if (emailEl) {
        emailEl.textContent = current.user.email;
        const emailLine = document.querySelector('[data-email-line]');
        if (emailLine) emailLine.hidden = false;
      }
      document.querySelector('[data-signout]')?.addEventListener('click', async () => {
        await post('/auth/signout', {});
        window.location.href = '/';
      });
      document.querySelector('[data-delete-form]')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const confirm = event.target.confirm.value.trim();
        const { res, data } = await post('/account/delete', { confirm });
        if (!res.ok) {
          showAlert(data.error || 'Account deletion isn\'t available yet.');
          return;
        }
        await post('/auth/signout', {});
        window.location.href = '/';
      });
    }
  }

  boot().catch(() => showAlert('Sign-in isn\'t open yet.'));
})();
