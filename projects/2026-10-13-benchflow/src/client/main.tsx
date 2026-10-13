/** @jsxImportSource preact */
import { render } from 'preact';
import { App } from './App';
import './styles.css';

const MOUNT_FLAG = 'data-benchflow-mounted';

export function mountApp(container?: Element): Element {
  const target =
    container ?? document.getElementById('app') ?? document.getElementById('root') ?? undefined;

  let host = target;
  if (!host) {
    host = document.createElement('div');
    host.id = 'app';
    document.body.appendChild(host);
  }

  if (!host.hasAttribute(MOUNT_FLAG)) {
    host.replaceChildren();
    host.setAttribute(MOUNT_FLAG, '');
  }

  render(<App />, host);
  return host;
}

mountApp();
