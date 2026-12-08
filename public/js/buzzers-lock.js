// In-page passphrase overlay for buzzer role pages. Lifted from the
// wheeloffortune pattern: when a role page's socket join is refused for
// a missing or wrong passphrase, call BuzzerLock.show(code, msg). The
// user types the passphrase into the overlay; on submit we store it
// under buzzers:pass:<CODE> and reload so the role page can retry from
// a clean state.
(function () {
  function PASS_KEY(code) { return 'buzzers:pass:' + code; }

  function show(code, errorText) {
    // Avoid stacking overlays.
    const existing = document.getElementById('buzzerLockOverlay');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'buzzerLockOverlay';
    overlay.className = 'buzzer-lock-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'buzzerLockTitle');
    // Plain <input type="text"> with a non-password name keeps Chrome from
    // offering to save a "password".
    overlay.innerHTML =
      '<div class="buzzer-lock-card">' +
      '  <h2 id="buzzerLockTitle">Room <span class="code-chip">' + escapeHtml(code) + '</span> is locked</h2>' +
      '  <p id="buzzerLockMsg" class="msg">Enter the passphrase to join.</p>' +
      '  <div class="form">' +
      '    <input id="buzzerLockInput" name="joinSecret" type="text" autocomplete="off" ' +
      '           data-lpignore="true" data-1p-ignore="true" data-form-type="other" ' +
      '           placeholder="passphrase" />' +
      '    <button id="buzzerLockSubmit" type="button" class="primary">Unlock</button>' +
      '  </div>' +
      '  <p class="back"><a href="/buzzers/">← back to room picker</a></p>' +
      '</div>';
    document.body.appendChild(overlay);

    const input = overlay.querySelector('#buzzerLockInput');
    const msg = overlay.querySelector('#buzzerLockMsg');
    if (errorText) { msg.textContent = errorText; msg.classList.add('error'); }
    input.focus();

    function submit() {
      const val = input.value;
      if (!val) return;
      try { localStorage.setItem(PASS_KEY(code), val); } catch (_) {}
      overlay.remove();
      window.location.reload();
    }
    overlay.querySelector('#buzzerLockSubmit').addEventListener('click', submit);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
    });

    function leave() { window.location.href = '/buzzers/'; }
    overlay.addEventListener('click', (e) => { if (e.target === overlay) leave(); });
    document.addEventListener('keydown', function onKey(e) {
      if (!document.body.contains(overlay)) { document.removeEventListener('keydown', onKey); return; }
      if (e.key === 'Escape') { e.preventDefault(); leave(); }
    });
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  window.BuzzerLock = { show };
})();
