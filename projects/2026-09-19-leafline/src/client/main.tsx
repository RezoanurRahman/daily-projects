import { render } from 'solid-js/web';

import App from './App';
import './styles.css';

const root = document.getElementById('root');

if (root) {
  render(() => <App />, root);
} else {
  console.error('Leafline could not start: the #root element is missing from index.html.');
}
