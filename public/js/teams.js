(function () {
  const $ = (id) => document.getElementById(id);
  const roster = $('roster');
  const mode = $('mode');
  const param = $('param');
  const paramLabel = $('paramLabel');
  const splitBtn = $('splitBtn');
  const renameBtn = $('renameBtn');
  const clearBtn = $('clearBtn');
  const out = $('teamsOut');

  let teamNames = [];

  function updateLabel() {
    paramLabel.textContent = mode.value === 'count' ? 'Teams' : 'People per team';
  }
  mode.addEventListener('change', updateLabel);
  updateLabel();

  function parseRoster() {
    return roster.value.split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean);
  }

  function rand(n) {
    const max = 0x100000000;
    const limit = max - (max % n);
    const buf = new Uint32Array(1);
    let r;
    do { crypto.getRandomValues(buf); r = buf[0]; } while (r >= limit);
    return r % n;
  }
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = rand(i + 1);
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  function split(people, k) {
    // Round-robin after a shuffle → balanced, within ±1 of the mean.
    const teams = Array.from({ length: k }, () => []);
    people.forEach((p, i) => teams[i % k].push(p));
    return teams;
  }

  function render(teams) {
    out.innerHTML = '';
    teams.forEach((members, i) => {
      const name = teamNames[i] || `Team ${i + 1}`;
      const card = document.createElement('div');
      card.className = 'team appear';
      card.style.animationDelay = `${i * 60}ms`;
      card.innerHTML = `
        <header>
          <h2>${escapeHtml(name)}</h2>
          <span class="count">${members.length}</span>
        </header>
        <ol>${members.map((m) => `<li>${escapeHtml(m)}</li>`).join('')}</ol>
      `;
      out.appendChild(card);
    });
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  splitBtn.addEventListener('click', () => {
    Sound.ensure();
    const people = parseRoster();
    if (people.length === 0) { out.innerHTML = '<div class="team empty-state">Add a roster first.</div>'; return; }
    const value = Math.max(1, Number(param.value) || 1);
    let k;
    if (mode.value === 'count') k = Math.min(value, people.length);
    else k = Math.max(1, Math.ceil(people.length / value));
    const shuffled = shuffle(people);
    const teams = split(shuffled, k);
    render(teams);
    Sound.ting();
  });

  renameBtn.addEventListener('click', async () => {
    const names = await modalPrompt(
      'Comma-separated team names (leave blank to reset to "Team 1", "Team 2", …)',
      { title: 'Rename teams', defaultValue: teamNames.join(', '), okText: 'Rename', allowEmpty: true }
    );
    if (names === null) return;
    teamNames = names.split(',').map((s) => s.trim()).filter(Boolean);
    // Re-render with new names if there are already cards shown.
    const cards = Array.from(out.querySelectorAll('.team h2'));
    cards.forEach((h, i) => { h.textContent = teamNames[i] || `Team ${i + 1}`; });
  });

  clearBtn.addEventListener('click', () => { out.innerHTML = ''; });
})();
