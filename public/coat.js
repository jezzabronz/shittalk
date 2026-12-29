// Runs before the page is drawn, so the right colours are there from the start.
(() => {
  const dark = matchMedia('(prefers-color-scheme: dark)');
  window.setCoat = () => {
    const pick = localStorage.getItem('coat') || 'auto';
    document.documentElement.dataset.coat = pick === 'auto' ? (dark.matches ? 'black' : 'yellow') : pick;
    document.querySelector('meta[name=theme-color]').content = { black: '#17181b', yellow: '#fbf6ea', chocolate: '#2a1c15' }[document.documentElement.dataset.coat];
  };
  dark.addEventListener('change', window.setCoat);
  window.setCoat();
})();
