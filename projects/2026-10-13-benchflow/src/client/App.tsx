/** @jsxImportSource preact */
import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { getDashboard, isAbortError, readErrorMessage } from './api';
import type { DashboardData, NotifyType } from './api';
import { Shell } from './components/Shell';
import type { ShellPage } from './components/Shell';
import ActivityView from './views/ActivityView';
import DashboardView from './views/DashboardView';
import InventoryView from './views/InventoryView';
import MachinesView from './views/MachinesView';
import MembersView from './views/MembersView';
import ScheduleView from './views/ScheduleView';

interface Toast {
  id: number;
  tone: 'success' | 'error' | 'info';
  message: string;
}

const TOAST_TIMEOUT_MS = 6000;

function ToastRow({ toast, onDismiss }: { toast: Toast; onDismiss: (id: number) => void }) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(toast.id), TOAST_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [toast.id, onDismiss]);

  return (
    <div
      class={`toast toast-${toast.tone}`}
      role={toast.tone === 'error' ? 'alert' : 'status'}
      data-testid="toast"
      data-tone={toast.tone}
    >
      <p class="toast-message">{toast.message}</p>
      <button
        type="button"
        class="toast-dismiss"
        aria-label="Dismiss notification"
        onClick={() => onDismiss(toast.id)}
      >
        <span aria-hidden="true">&#215;</span>
      </button>
    </div>
  );
}

export function App() {
  const [page, setPage] = useState<ShellPage>('dashboard');
  const [dashboardData, setDashboardData] = useState<DashboardData | null>(null);
  const [dashboardLoading, setDashboardLoading] = useState(true);
  const [dashboardError, setDashboardError] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [toasts, setToasts] = useState<Toast[]>([]);

  const toastSeq = useRef(0);
  const requestSeq = useRef(0);
  const controller = useRef<AbortController | null>(null);

  const pushToast = useCallback((tone: Toast['tone'], message: string) => {
    toastSeq.current += 1;
    const id = toastSeq.current;
    setToasts((current) => [...current.slice(-3), { id, tone, message }]);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const loadDashboard = useCallback(
    async (announce: boolean) => {
      requestSeq.current += 1;
      const request = requestSeq.current;
      controller.current?.abort();
      const nextController = new AbortController();
      controller.current = nextController;

      setDashboardLoading(true);
      setDashboardError(null);

      try {
        const data = await getDashboard(nextController.signal);
        if (request !== requestSeq.current) return;
        setDashboardData(data);
        if (announce) {
          pushToast('success', 'Dashboard refreshed from the local SQLite database.');
        }
      } catch (error) {
        if (isAbortError(error) || request !== requestSeq.current) return;
        const message = readErrorMessage(error);
        setDashboardError(message);
        if (announce) pushToast('error', message);
      } finally {
        if (request === requestSeq.current) setDashboardLoading(false);
      }
    },
    [pushToast],
  );

  useEffect(() => {
    void loadDashboard(false);
    return () => {
      controller.current?.abort();
    };
  }, [loadDashboard]);

  const handleRefresh = useCallback(() => {
    setRefreshToken((token) => token + 1);
    void loadDashboard(true);
  }, [loadDashboard]);

  const handleRetry = useCallback(() => {
    void loadDashboard(false);
  }, [loadDashboard]);

  const handleChanged = useCallback(() => {
    setRefreshToken((token) => token + 1);
    void loadDashboard(false);
  }, [loadDashboard]);

  const handleNotify = useCallback(
    (type: NotifyType, message: string) => {
      pushToast(type === 'error' ? 'error' : 'success', message);
    },
    [pushToast],
  );

  const handleNavigate = useCallback((next: ShellPage) => {
    setPage(next);
    window.scrollTo(0, 0);
  }, []);

  const renderView = () => {
    switch (page) {
      case 'schedule':
        return (
          <ScheduleView
            refreshToken={refreshToken}
            onChanged={handleChanged}
            onNotify={handleNotify}
          />
        );
      case 'members':
        return (
          <MembersView
            refreshToken={refreshToken}
            onChanged={handleChanged}
            onNotify={handleNotify}
          />
        );
      case 'machines':
        return (
          <MachinesView
            refreshToken={refreshToken}
            onChanged={handleChanged}
            onNotify={handleNotify}
          />
        );
      case 'inventory':
        return (
          <InventoryView
            refreshToken={refreshToken}
            onChanged={handleChanged}
            onNotify={handleNotify}
          />
        );
      case 'activity':
        return <ActivityView refreshToken={refreshToken} />;
      case 'dashboard':
      default:
        return (
          <DashboardView
            data={dashboardData}
            loading={dashboardLoading}
            error={dashboardError}
            onRetry={handleRetry}
            onNavigate={handleNavigate}
            onRefresh={handleRefresh}
          />
        );
    }
  };

  return (
    <Shell
      page={page}
      onNavigate={handleNavigate}
      onRefresh={handleRefresh}
      refreshing={dashboardLoading}
    >
      {renderView()}
      <div
        class="toast-region"
        aria-live="polite"
        aria-relevant="additions"
        data-testid="toast-region"
      >
        {toasts.map((toast) => (
          <ToastRow key={toast.id} toast={toast} onDismiss={dismissToast} />
        ))}
      </div>
    </Shell>
  );
}

export default App;
