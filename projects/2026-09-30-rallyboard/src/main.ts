import { mountApp } from './app';

const root = document.getElementById('app');

if (root instanceof HTMLElement) {
  mountApp(root);
} else {
  console.error('Rallyboard could not start: the #app root element is missing.');
}
