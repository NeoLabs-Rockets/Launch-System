// Shows one view at a time and keeps the address in step with it.
const PATHS = { dashboard: '/', live: '/live.html', finder: '/finder.html', camera: '/camera.html', replay: '/rc-data.html' };

function viewFromLocation() {
  const hash = location.hash.slice(1);
  if (Object.hasOwn(PATHS, hash)) return hash;
  return Object.keys(PATHS).find(view => PATHS[view] === location.pathname) || 'dashboard';
}

/** views: { name: { onShow?, onHide? } } */
export function createNavigation(views) {
  let current = null;

  function show(name) {
    if (name === current) return;
    const previous = current;
    current = name;
    for (const view of Object.keys(PATHS)) document.getElementById(`view-${view}`).classList.toggle('active', view === name);
    for (const link of document.querySelectorAll('.top-nav a')) {
      const active = link.dataset.view === name;
      link.classList.toggle('active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    views[previous]?.onHide?.();
    views[name]?.onShow?.();
    scrollTo(0, 0);
  }

  for (const link of document.querySelectorAll('.top a[data-view]')) {
    link.addEventListener('click', event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return; // opens a new tab or window
      event.preventDefault();
      if (link.dataset.view === current) return;
      history.pushState(null, '', PATHS[link.dataset.view]);
      show(link.dataset.view);
    });
  }
  addEventListener('popstate', () => show(viewFromLocation()));
  show(viewFromLocation());
  history.replaceState(null, '', PATHS[current]);
}
