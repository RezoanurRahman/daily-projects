import {
  For,
  Match,
  Show,
  Switch,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
  type JSX,
} from 'solid-js';
import { EXPORT_CSV_URL } from './api';
import {
  NAV_ITEMS,
  currentHash,
  navIdOf,
  parseRoute,
  routeTitle,
  sessionIdOf,
  type Route,
} from './routes';
import { clearGlobalError, globalError, pushToast, requestRefresh } from './state';
import { ToastHost } from './components/Bits';
import Overview from './views/Overview';
import Sessions from './views/Sessions';
import SessionDetail from './views/SessionDetail';
import Targets from './views/Targets';
import Members from './views/Members';
import Activity from './views/Activity';

export default function App(): JSX.Element {
  const [route, setRoute] = createSignal<Route>(parseRoute(currentHash()));
  const sessionId = createMemo(() => sessionIdOf(route()));
  const activeNav = createMemo(() => navIdOf(route()));

  onMount(() => {
    const handleHashChange = () => setRoute(parseRoute(currentHash()));
    window.addEventListener('hashchange', handleHashChange);
    onCleanup(() => window.removeEventListener('hashchange', handleHashChange));
  });

  createEffect(() => {
    document.title = `Nightward · ${routeTitle(route())}`;
  });

  return (
    <div class="app" data-testid="app-shell">
      <a class="skip-link" href="#main">
        Skip to content
      </a>

      <header class="app-header">
        <div class="app-header__brand">
          <span class="app-header__mark" aria-hidden="true">
            <span class="app-header__moon" />
          </span>
          <div>
            <h1 class="app-header__title">Nightward</h1>
            <p class="app-header__subtitle">Plan the dark. Share the view.</p>
          </div>
        </div>
        <div class="app-header__actions">
          <button
            type="button"
            class="button button--ghost"
            data-testid="refresh"
            onClick={() => {
              requestRefresh();
              pushToast('Refreshed from the server.', 'info', 2500);
            }}
          >
            Refresh
          </button>
          <a
            class="button button--primary"
            data-testid="export-csv"
            href={EXPORT_CSV_URL}
            download="nightward-export.csv"
          >
            Export CSV
          </a>
        </div>
      </header>

      <div class="app-body">
        <nav class="app-nav" aria-label="Primary">
          <ul class="app-nav__list">
            <For each={NAV_ITEMS}>
              {(item) => (
                <li class="app-nav__item">
                  <a
                    class="app-nav__link"
                    href={item.hash}
                    data-testid={item.testId}
                    aria-current={activeNav() === item.id ? 'page' : undefined}
                  >
                    {item.label}
                  </a>
                </li>
              )}
            </For>
          </ul>
        </nav>

        <main class="app-main" id="main" tabindex="-1">
          <Show when={globalError()}>
            {(message) => (
              <div class="banner banner--error" role="alert" data-testid="global-error">
                <p class="banner__message">{message()}</p>
                <div class="banner__actions">
                  <button
                    type="button"
                    class="button button--primary button--small"
                    onClick={() => requestRefresh()}
                  >
                    Retry
                  </button>
                  <button
                    type="button"
                    class="button button--ghost button--small"
                    onClick={() => clearGlobalError()}
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}
          </Show>

          <Switch>
            <Match when={route().kind === 'overview'}>
              <Overview />
            </Match>
            <Match when={route().kind === 'sessions'}>
              <Sessions />
            </Match>
            <Match when={sessionId()} keyed>
              {(id) => <SessionDetail id={id} />}
            </Match>
            <Match when={route().kind === 'targets'}>
              <Targets />
            </Match>
            <Match when={route().kind === 'members'}>
              <Members />
            </Match>
            <Match when={route().kind === 'activity'}>
              <Activity />
            </Match>
          </Switch>

          <footer class="app-footer">
            <p>
              Nightward keeps the club’s dark-sky plans, target queues, and observation log in one
              place.
            </p>
          </footer>
        </main>
      </div>

      <ToastHost />
    </div>
  );
}
