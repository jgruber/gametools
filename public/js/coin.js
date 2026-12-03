(function () {
  const $ = (id) => document.getElementById(id);
  const coinSelect = $('coinSelect');
  const customFaces = $('customFaces');
  const faceA = $('faceA');
  const faceB = $('faceB');
  const coinEl = $('coin');
  const front = coinEl.querySelector('.face.front');
  const back = coinEl.querySelector('.face.back');
  const labelA = $('labelA');
  const labelB = $('labelB');
  const countA = $('countA');
  const countB = $('countB');
  const scene = document.querySelector('.coin-scene');
  const flipBtn = $('flipBtn');
  const resetScore = $('resetScore');
  const resultEl = $('result');

  let tally = { A: 0, B: 0 };
  let flipping = false;

  function rand01() {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] / 0x100000000;
  }

  // No free-licensed photo of the 1 Yuan is available on Wikimedia Commons;
  // this stylized disc stands in for the obverse and reverse.
  const YUAN_OBV = `<svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <radialGradient id="yuanM" cx="35%" cy="30%" r="80%">
        <stop offset="0" stop-color="#ececec"/>
        <stop offset="0.55" stop-color="#b0b0b0"/>
        <stop offset="1" stop-color="#5e5e5e"/>
      </radialGradient>
      <path id="yuanTop" d="M 24 100 A 76 76 0 0 1 176 100" fill="none"/>
      <path id="yuanBot" d="M 24 102 A 76 76 0 0 0 176 102" fill="none"/>
    </defs>
    <circle cx="100" cy="100" r="96" fill="url(#yuanM)" stroke="#2a2a2a" stroke-width="1.2"/>
    <circle cx="100" cy="100" r="89" fill="none" stroke="rgba(0,0,0,0.3)" stroke-width="0.6" stroke-dasharray="1.5 1.5"/>
    <text font-family="'Noto Sans CJK SC','Microsoft YaHei',sans-serif" font-size="11" font-weight="700" fill="#1f1f1f" letter-spacing="2">
      <textPath href="#yuanTop" startOffset="50%" text-anchor="middle">中国人民银行</textPath>
    </text>
    <text font-family="Georgia, serif" font-size="9" fill="#1f1f1f" letter-spacing="0.8">
      <textPath href="#yuanBot" startOffset="50%" text-anchor="middle">2015</textPath>
    </text>
    <text x="100" y="118" font-family="'Noto Sans CJK SC','Microsoft YaHei',sans-serif" font-size="56" font-weight="800" text-anchor="middle" fill="#0a0a0a">壹圆</text>
    <ellipse cx="68" cy="60" rx="34" ry="14" fill="rgba(255,255,255,0.18)" transform="rotate(-25 68 60)"/>
  </svg>`;

  const YUAN_REV = (() => {
    const petals = [];
    for (let i = 0; i < 20; i++) {
      const deg = i * 18;
      const a = (deg - 90) * Math.PI / 180;
      const px = 100 + Math.cos(a) * 32;
      const py = 100 + Math.sin(a) * 32;
      petals.push(`<ellipse cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" rx="5" ry="16" transform="rotate(${deg} ${px.toFixed(1)} ${py.toFixed(1)})" fill="#2a2a2a"/>`);
    }
    for (let i = 0; i < 14; i++) {
      const deg = i * (360 / 14) + 12;
      const a = (deg - 90) * Math.PI / 180;
      const px = 100 + Math.cos(a) * 20;
      const py = 100 + Math.sin(a) * 20;
      petals.push(`<ellipse cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" rx="4" ry="11" transform="rotate(${deg.toFixed(1)} ${px.toFixed(1)} ${py.toFixed(1)})" fill="#3a3a3a"/>`);
    }
    return `<svg viewBox="0 0 200 200" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="yuanRM" cx="35%" cy="30%" r="80%">
          <stop offset="0" stop-color="#ececec"/>
          <stop offset="0.55" stop-color="#b0b0b0"/>
          <stop offset="1" stop-color="#5e5e5e"/>
        </radialGradient>
        <path id="yuanRTop" d="M 24 100 A 76 76 0 0 1 176 100" fill="none"/>
      </defs>
      <circle cx="100" cy="100" r="96" fill="url(#yuanRM)" stroke="#2a2a2a" stroke-width="1.2"/>
      <circle cx="100" cy="100" r="89" fill="none" stroke="rgba(0,0,0,0.3)" stroke-width="0.6" stroke-dasharray="1.5 1.5"/>
      <text font-family="Georgia, serif" font-size="11" font-weight="700" fill="#1f1f1f" letter-spacing="2">
        <textPath href="#yuanRTop" startOffset="50%" text-anchor="middle">YI YUAN · 1 元</textPath>
      </text>
      ${petals.join('')}
      <circle cx="100" cy="100" r="10" fill="#0a0a0a"/>
      <circle cx="100" cy="100" r="6" fill="#4a4a4a"/>
      <circle cx="100" cy="100" r="2.5" fill="#0a0a0a"/>
      <ellipse cx="68" cy="60" rx="34" ry="14" fill="rgba(255,255,255,0.18)" transform="rotate(-25 68 60)"/>
    </svg>`;
  })();

  // Image-backed coins. For world coins where only one side was available
  // under a free license, obv and rev point to the same file.
  const COINS = {
    quarter: {
      label: 'US Quarter',
      obv: { src: '/img/coins/quarter_obv.jpg', alt: 'US Quarter obverse: Washington' },
      rev: { src: '/img/coins/quarter_rev.png', alt: 'US Quarter reverse: eagle' },
    },
    euro: {
      label: '1 Euro',
      obv: { src: '/img/coins/euro_obv.jpg', alt: '1 Euro, French national side' },
      rev: { src: '/img/coins/euro_rev.jpg', alt: '1 Euro, Estonian national side' },
    },
    peso: {
      label: '1 Mexican Peso',
      obv: { src: '/img/coins/peso_obv.png', alt: '1 Mexican Peso obverse: coat of arms' },
      rev: { src: '/img/coins/peso_rev.png', alt: '1 Mexican Peso reverse: $1' },
    },
    rupee: {
      label: '1 Indian Rupee',
      obv: { src: '/img/coins/rupee_obv.png', alt: '1 Indian Rupee obverse: Ashoka' },
      rev: { src: '/img/coins/rupee_rev.png', alt: '1 Indian Rupee reverse: value' },
    },
    yuan: {
      label: '1 Chinese Yuan',
      obv: { svg: YUAN_OBV, alt: '1 Chinese Yuan obverse (stylised)' },
      rev: { svg: YUAN_REV, alt: '1 Chinese Yuan reverse (stylised)' },
    },
    ruble: {
      label: '1 Russian Ruble',
      obv: { src: '/img/coins/ruble_obv.png', alt: '1 Russian Ruble obverse: eagle' },
      rev: { src: '/img/coins/ruble_rev.png', alt: '1 Russian Ruble reverse: value' },
    },
    real: {
      label: '1 Brazilian Real',
      obv: { src: '/img/coins/real_obv.jpg', alt: '1 Brazilian Real obverse: Effigy of the Republic' },
      rev: { src: '/img/coins/real_rev.jpg', alt: '1 Brazilian Real reverse: value' },
    },
  };

  function faceHtml(face) {
    if (face.svg) return face.svg;
    return `<img src="${face.src}" alt="${escapeHtml(face.alt || '')}" draggable="false">`;
  }

  function renderCustom() {
    coinEl.classList.remove('world');
    const a = (faceA.value.trim() || 'Heads');
    const b = (faceB.value.trim() || 'Tails');
    front.innerHTML = `<span>${escapeHtml(a)}</span>`;
    back.innerHTML = `<span>${escapeHtml(b)}</span>`;
    labelA.textContent = a;
    labelB.textContent = b;
  }

  function renderCoin(key) {
    const coin = COINS[key];
    if (!coin) return renderCustom();
    coinEl.classList.add('world');
    front.innerHTML = faceHtml(coin.obv);
    back.innerHTML = faceHtml(coin.rev);
    labelA.textContent = 'Heads';
    labelB.textContent = 'Tails';
  }

  function render() {
    const mode = coinSelect.value;
    if (mode === 'custom') {
      customFaces.style.display = '';
      renderCustom();
    } else {
      customFaces.style.display = 'none';
      renderCoin(mode);
    }
  }

  function faceLabel(side) {
    const mode = coinSelect.value;
    if (mode === 'custom') {
      return side === 'A' ? (faceA.value.trim() || 'Heads') : (faceB.value.trim() || 'Tails');
    }
    return side === 'A' ? 'Heads' : 'Tails';
  }

  function flip() {
    if (flipping) return;
    flipping = true;
    Sound.ensure();
    const which = rand01() < 0.5 ? 'A' : 'B';
    const spins = 5 + Math.floor(rand01() * 3);
    const finalRot = spins * 360 + (which === 'B' ? 180 : 0);
    coinEl.style.setProperty('--final-rot', `${finalRot}deg`);
    coinEl.style.setProperty('--flip-dur', '1.8s');
    coinEl.classList.remove('flipping');
    void coinEl.offsetWidth;
    resultEl.textContent = 'Flipping…';
    coinEl.classList.add('flipping');
    Sound.ting();
    const onEnd = () => {
      coinEl.removeEventListener('animationend', onEnd);
      flipping = false;
      coinEl.style.transform = `rotateX(${finalRot}deg)`;
      resultEl.textContent = faceLabel(which);
      tally[which] += 1;
      countA.textContent = tally.A;
      countB.textContent = tally.B;
      Sound.ting();
    };
    coinEl.addEventListener('animationend', onEnd);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  }

  coinSelect.addEventListener('change', render);
  faceA.addEventListener('input', () => { if (coinSelect.value === 'custom') renderCustom(); });
  faceB.addEventListener('input', () => { if (coinSelect.value === 'custom') renderCustom(); });
  flipBtn.addEventListener('click', flip);
  scene.addEventListener('click', flip);
  resetScore.addEventListener('click', () => {
    tally = { A: 0, B: 0 };
    countA.textContent = '0';
    countB.textContent = '0';
  });
  document.addEventListener('keydown', (e) => {
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); flip(); }
  });

  render();
})();
