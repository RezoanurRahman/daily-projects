import './styles.css';
import './app.js';

/** Mounts the dashboard shell into the `#app` container from `index.html`. */
function mount(): void {
  const container = document.querySelector<HTMLElement>('#app');
  if (container === null) {
    console.warn('Signal Ledger: no #app mount point found.');
    return;
  }

  if (container.querySelector('signal-ledger-app') === null) {
    container.append(document.createElement('signal-ledger-app'));
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', mount, { once: true });
} else {
  mount();
}
