// Shared top bar: brand on the left, tool links on the right with the
// current tool marked .active.
(function () {
  const TOOLS = [
    { href: '/dice.html', label: 'Dice' },
    { href: '/timer.html', label: 'Timer' },
    { href: '/coin.html', label: 'Coin' },
    { href: '/picker.html', label: 'Picker' },
    { href: '/teams.html', label: 'Teams' },
    { href: '/buzzers/', label: 'Buzzers', prefix: '/buzzers' },
  ];
  const here = window.location.pathname;
  const links = TOOLS.map((t) => {
    const active = t.prefix ? here.startsWith(t.prefix) : here === t.href;
    return `<a href="${t.href}" class="${active ? 'active' : ''}">${t.label}</a>`;
  }).join('');
  const bar = document.createElement('div');
  bar.className = 'topbar';
  bar.innerHTML = `
    <a class="brand" href="/"><span class="logo">&#9860;</span> Game Tools</a>
    <nav>${links}</nav>
  `;
  document.body.insertBefore(bar, document.body.firstChild);
})();
