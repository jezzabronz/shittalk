// Runs before the page is drawn, so the right colours are there from the start.
(() => {
  const dark = matchMedia('(prefers-color-scheme: dark)');
  window.setLook = () => {
    const pick = localStorage.getItem('look') || 'auto';
    document.documentElement.dataset.look = pick === 'auto' ? (dark.matches ? 'dark' : 'light') : pick;
    document.querySelector('meta[name=theme-color]').content = { dark: '#17181b', light: '#fbf6ea', brown: '#2a1c15' }[document.documentElement.dataset.look];
  };
  dark.addEventListener('change', window.setLook);
  window.setLook();
})();
