(function () {
  const $ = (id) => document.getElementById(id);
  const items = $('items');
  const nInput = $('n');
  const replaceBox = $('replace');
  const pickBtn = $('pickBtn');
  const shuffleBtn = $('shuffleBtn');
  const clearBtn = $('clearBtn');
  const reel = $('reel');
  const reelItem = reel.querySelector('.reel-item');
  const picks = $('picks');

  renderPicks([]);

  function parse() {
    const text = items.value;
    const pieces = text.split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean);
    return pieces;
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

  function animatePick(candidates, finalValue, onDone) {
    reel.classList.remove('settled');
    reel.classList.add('spinning');
    const start = performance.now();
    const duration = 1200 + rand(400); // 1.2–1.6s
    let lastStep = 0;
    function step(t) {
      const elapsed = t - start;
      if (elapsed >= duration) {
        reel.classList.remove('spinning');
        reelItem.textContent = finalValue;
        reel.classList.add('settled');
        Sound.ting();
        onDone?.();
        return;
      }
      // Slow down the swap rate as we approach the end.
      const stepMs = 40 + (elapsed / duration) * 160;
      if (t - lastStep >= stepMs) {
        reelItem.textContent = candidates[rand(candidates.length)];
        Sound.tick();
        lastStep = t;
      }
      requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  function renderPicks(list) {
    picks.innerHTML = '';
    if (list.length === 0) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'No picks yet.';
      picks.appendChild(li);
      return;
    }
    list.forEach((v) => {
      const li = document.createElement('li');
      li.textContent = v;
      picks.appendChild(li);
    });
  }

  pickBtn.addEventListener('click', () => {
    Sound.ensure();
    const candidates = parse();
    if (candidates.length === 0) { reelItem.textContent = 'Add some names first.'; return; }
    const n = Math.max(1, Math.min(100, Number(nInput.value) || 1));
    const replacement = replaceBox.checked;
    let drawn = [];
    if (replacement) {
      for (let i = 0; i < n; i++) drawn.push(candidates[rand(candidates.length)]);
    } else {
      drawn = shuffle(candidates).slice(0, Math.min(n, candidates.length));
    }
    animatePick(candidates, drawn[0], () => renderPicks(drawn));
  });

  shuffleBtn.addEventListener('click', () => {
    Sound.ensure();
    const candidates = parse();
    if (candidates.length === 0) { reelItem.textContent = 'Add some names first.'; return; }
    const shuffled = shuffle(candidates);
    animatePick(candidates, shuffled[0], () => renderPicks(shuffled));
  });

  clearBtn.addEventListener('click', () => {
    reelItem.textContent = '—';
    reel.classList.remove('settled');
    renderPicks([]);
  });
})();
