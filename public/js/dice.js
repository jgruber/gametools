(function () {
  const $ = (id) => document.getElementById(id);
  const countInput = $('count');
  const sidesSelect = $('sides');
  const colorSelect = $('color');
  const colorLabel = $('colorLabel');
  const rollBtn = $('rollBtn');
  const clearBtn = $('clearBtn');
  const tray = $('dice');
  const sumEl = $('sum');
  const hiEl = $('hi');
  const loEl = $('lo');
  const historyEl = $('history');

  const history = [];
  renderHistory();

  function rand(n) {
    // Unbiased for small n (sides <= 100): rejection sample from Uint32.
    const max = 0x100000000;
    const limit = max - (max % n);
    const buf = new Uint32Array(1);
    let r;
    do {
      crypto.getRandomValues(buf);
      r = buf[0];
    } while (r >= limit);
    return (r % n) + 1;
  }

  // Which grid cells to light up for each d6 face (3x3 grid, cells 1..9).
  const PIP_LAYOUT = {
    1: [5],
    2: [1, 9],
    3: [1, 5, 9],
    4: [1, 3, 7, 9],
    5: [1, 3, 5, 7, 9],
    6: [1, 3, 4, 6, 7, 9],
  };

  function roll() {
    const count = Math.max(1, Math.min(20, Number(countInput.value) || 1));
    countInput.value = count;
    const sides = Number(sidesSelect.value) || 6;
    const color = colorSelect.value;
    const results = Array.from({ length: count }, () => rand(sides));
    render(results, sides, color);
    recordHistory(results, sides);
  }

  function render(results, sides, color) {
    tray.innerHTML = '';
    results.forEach((v, i) => {
      const die = document.createElement('div');
      die.className = `die rolling d${sides} ${color}`;
      die.style.animationDelay = `${i * 0.05}s`;
      if (sides === 6) {
        const pips = document.createElement('div');
        pips.className = 'pips';
        PIP_LAYOUT[v].forEach((cell) => {
          const pip = document.createElement('span');
          pip.className = 'pip';
          pip.dataset.cell = cell;
          pips.appendChild(pip);
        });
        die.appendChild(pips);
      } else {
        die.textContent = v;
      }
      const tag = document.createElement('span');
      tag.className = 'side-tag';
      tag.textContent = `d${sides}`;
      die.appendChild(tag);
      tray.appendChild(die);
    });
    const sum = results.reduce((a, b) => a + b, 0);
    sumEl.textContent = sum;
    hiEl.textContent = Math.max(...results);
    loEl.textContent = Math.min(...results);
  }

  function recordHistory(results, sides) {
    const sum = results.reduce((a, b) => a + b, 0);
    history.unshift({ results, sides, sum, t: Date.now() });
    if (history.length > 20) history.length = 20;
    renderHistory();
  }

  function renderHistory() {
    historyEl.innerHTML = '';
    if (history.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No rolls yet.';
      historyEl.appendChild(li);
      return;
    }
    history.forEach((h) => {
      const li = document.createElement('li');
      const detail = document.createElement('span');
      detail.textContent = `${h.results.length}d${h.sides}: [${h.results.join(', ')}]`;
      const sumSpan = document.createElement('span');
      sumSpan.className = 'sum';
      sumSpan.textContent = `= ${h.sum}`;
      li.appendChild(detail);
      li.appendChild(sumSpan);
      historyEl.appendChild(li);
    });
  }

  rollBtn.addEventListener('click', roll);
  clearBtn.addEventListener('click', () => {
    history.length = 0;
    tray.innerHTML = '';
    sumEl.textContent = hiEl.textContent = loEl.textContent = '—';
    renderHistory();
  });
  document.addEventListener('keydown', (e) => {
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      roll();
    }
  });
})();
