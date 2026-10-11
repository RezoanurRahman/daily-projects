import { createApp } from 'vue';
import App from './App.vue';
import './styles.css';

/**
 * Mount the Inkline workspace. The Vite template renders `#app`; `#root` and a
 * generated container are accepted so the production build keeps working with
 * either shell.
 */
function resolveMountTarget(): HTMLElement {
  const existing = document.getElementById('app') ?? document.getElementById('root');
  if (existing) return existing;
  const fallback = document.createElement('div');
  fallback.id = 'app';
  document.body.append(fallback);
  return fallback;
}

const app = createApp(App);

app.config.errorHandler = (error, _instance, info) => {
  console.error(`[inkline] ${info}`, error);
};

app.mount(resolveMountTarget());
