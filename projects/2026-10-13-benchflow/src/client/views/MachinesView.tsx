import { useEffect, useRef, useState } from 'preact/hooks';
import type { Machine, MachineStatus, MaintenanceBlock } from '../../shared/contracts';
import {
  getMachines,
  getMaintenance,
  isAbortError,
  readErrorMessage,
  readValidationFields,
  scheduleMaintenance,
  updateMachineStatus,
  type NotifyHandler,
  type OperationalViewProps,
} from '../api';
import Modal from '../components/Modal';
import StatusBadge, { statusLabel } from '../components/StatusBadge';

const MACHINE_STATUS_OPTIONS: ReadonlyArray<{ value: MachineStatus; label: string }> = [
  { value: 'available', label: 'Available' },
  { value: 'maintenance', label: 'In maintenance' },
  { value: 'retired', label: 'Retired' },
];

const dateTimeFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

function formatDateTime(value: string | null): string {
  if (!value) return 'None';
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? value : dateTimeFormatter.format(new Date(time));
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
}

function toIso(value: string): string | null {
  if (value.trim() === '') return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

const MAINTENANCE_FIELD_IDS: Record<string, string> = {
  machineId: 'maintenance-machine',
  startsAt: 'maintenance-starts',
  endsAt: 'maintenance-ends',
  reason: 'maintenance-reason',
};

function focusFirstInvalidField(errors: Record<string, string>): void {
  for (const key of ['machineId', 'startsAt', 'endsAt', 'reason']) {
    if (!errors[key]) continue;
    document.getElementById(MAINTENANCE_FIELD_IDS[key] ?? '')?.focus();
    return;
  }
}

interface MaintenanceFormProps {
  machines: Machine[];
  initialMachineId: string;
  onCancel: () => void;
  onScheduled: (block: MaintenanceBlock) => void;
  onNotify?: NotifyHandler;
}

function MaintenanceForm({
  machines,
  initialMachineId,
  onCancel,
  onScheduled,
  onNotify,
}: MaintenanceFormProps) {
  const [machineId, setMachineId] = useState(initialMachineId);
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [reason, setReason] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function submit() {
    setFormError(null);
    const errors: Record<string, string> = {};
    const machine = machines.find((candidate) => candidate.id === machineId);
    if (!machine) errors['machineId'] = 'Choose the machine that needs maintenance.';
    const startIso = toIso(startsAt);
    const endIso = toIso(endsAt);
    if (!startIso) errors['startsAt'] = 'Choose a start date and time.';
    if (!endIso) errors['endsAt'] = 'Choose an end date and time.';
    if (startIso && endIso && new Date(endIso).getTime() <= new Date(startIso).getTime()) {
      errors['endsAt'] = 'The maintenance window must end after it starts.';
    }
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 2) {
      errors['reason'] = 'Describe the maintenance in at least 2 characters.';
    } else if (trimmedReason.length > 160) {
      errors['reason'] = 'Keep the reason to 160 characters or fewer.';
    }
    setFieldErrors(errors);
    if (!machine || !startIso || !endIso || Object.keys(errors).length > 0) {
      focusFirstInvalidField(errors);
      setFormError('Please fix the highlighted fields before scheduling maintenance.');
      return;
    }
    setSubmitting(true);
    try {
      const block = await scheduleMaintenance(machine.id, {
        startsAt: startIso,
        endsAt: endIso,
        reason: trimmedReason,
      });
      onNotify?.(
        'success',
        `Maintenance scheduled for ${block.machineName} on ${formatDateTime(block.startsAt)}.`,
      );
      onScheduled(block);
    } catch (error) {
      const message = readErrorMessage(error);
      setFormError(message);
      setFieldErrors((current) => ({ ...current, ...readValidationFields(error) }));
      onNotify?.('error', message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form
      class="maintenance-form"
      data-testid="maintenance-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {formError ? (
        <div class="form-error" role="alert">
          {formError}
        </div>
      ) : null}

      <div class="form-grid">
        <div class="field field-span">
          <label for="maintenance-machine">Machine</label>
          <select
            id="maintenance-machine"
            value={machineId}
            aria-invalid={fieldErrors['machineId'] ? 'true' : 'false'}
            onChange={(event) => setMachineId(event.currentTarget.value)}
          >
            <option value="">Choose a machine</option>
            {machines.map((machine) => (
              <option value={machine.id} key={machine.id}>
                {machine.name}
              </option>
            ))}
          </select>
          {fieldErrors['machineId'] ? (
            <p class="form-error" role="alert">
              {fieldErrors['machineId']}
            </p>
          ) : null}
        </div>

        <div class="field">
          <label for="maintenance-starts">Starts at</label>
          <input
            id="maintenance-starts"
            type="datetime-local"
            value={startsAt}
            aria-invalid={fieldErrors['startsAt'] ? 'true' : 'false'}
            onInput={(event) => setStartsAt(event.currentTarget.value)}
          />
          {fieldErrors['startsAt'] ? (
            <p class="form-error" role="alert">
              {fieldErrors['startsAt']}
            </p>
          ) : null}
        </div>

        <div class="field">
          <label for="maintenance-ends">Ends at</label>
          <input
            id="maintenance-ends"
            type="datetime-local"
            value={endsAt}
            aria-invalid={fieldErrors['endsAt'] ? 'true' : 'false'}
            onInput={(event) => setEndsAt(event.currentTarget.value)}
          />
          {fieldErrors['endsAt'] ? (
            <p class="form-error" role="alert">
              {fieldErrors['endsAt']}
            </p>
          ) : null}
        </div>
      </div>

      <div class="field">
        <label for="maintenance-reason">Reason</label>
        <textarea
          id="maintenance-reason"
          maxLength={160}
          value={reason}
          aria-invalid={fieldErrors['reason'] ? 'true' : 'false'}
          onInput={(event) => setReason(event.currentTarget.value)}
        />
        {fieldErrors['reason'] ? (
          <p class="form-error" role="alert">
            {fieldErrors['reason']}
          </p>
        ) : null}
      </div>

      <div class="form-actions">
        <button type="button" class="button button-secondary" onClick={onCancel}>
          Cancel
        </button>
        <button
          type="submit"
          class="button button-primary"
          disabled={submitting}
          aria-busy={submitting ? 'true' : 'false'}
        >
          {submitting ? 'Scheduling…' : 'Schedule maintenance'}
        </button>
      </div>
    </form>
  );
}

export default function MachinesView({
  refreshToken = 0,
  onChanged,
  onNotify,
}: OperationalViewProps) {
  const [machines, setMachines] = useState<Machine[]>([]);
  const [maintenance, setMaintenance] = useState<MaintenanceBlock[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [statusDrafts, setStatusDrafts] = useState<Record<string, MachineStatus>>({});
  const [statusBusyId, setStatusBusyId] = useState<string | null>(null);
  const [statusErrors, setStatusErrors] = useState<Record<string, string>>({});
  const [maintenanceTarget, setMaintenanceTarget] = useState<Machine | null>(null);
  const hasLoaded = useRef(false);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      if (!hasLoaded.current) setLoading(true);
      setLoadError(null);
      try {
        const [nextMachines, nextMaintenance] = await Promise.all([
          getMachines(controller.signal),
          getMaintenance(controller.signal),
        ]);
        hasLoaded.current = true;
        setMachines(nextMachines);
        setMaintenance(nextMaintenance);
      } catch (error) {
        if (isAbortError(error)) return;
        setLoadError(readErrorMessage(error));
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    void load();
    return () => {
      controller.abort();
    };
  }, [refreshToken, reloadKey]);

  async function saveStatus(machine: Machine) {
    const nextStatus = statusDrafts[machine.id] ?? machine.status;
    if (nextStatus === machine.status) return;
    setStatusBusyId(machine.id);
    setStatusErrors((current) => {
      const next = { ...current };
      delete next[machine.id];
      return next;
    });
    try {
      const updated = await updateMachineStatus(machine.id, nextStatus);
      setMachines((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      setStatusDrafts((current) => {
        const next = { ...current };
        delete next[machine.id];
        return next;
      });
      onNotify?.('success', `${updated.name} is now ${statusLabel(updated.status).toLowerCase()}.`);
      onChanged?.();
    } catch (error) {
      const message = readErrorMessage(error);
      setStatusErrors((current) => ({ ...current, [machine.id]: message }));
      onNotify?.('error', message);
    } finally {
      setStatusBusyId(null);
    }
  }

  function handleScheduled(block: MaintenanceBlock) {
    setMaintenanceTarget(null);
    setMaintenance((current) =>
      [...current.filter((item) => item.id !== block.id), block].sort((a, b) =>
        a.startsAt.localeCompare(b.startsAt),
      ),
    );
    onChanged?.();
  }

  const sortedMachines = [...machines].sort((a, b) => a.name.localeCompare(b.name));
  const sortedMaintenance = [...maintenance].sort((a, b) => a.startsAt.localeCompare(b.startsAt));

  return (
    <section
      class="view-stack"
      data-testid="view-maintenance"
      aria-label="Machine fleet and maintenance"
    >
      <div class="section">
        <div class="section-header">
          <div>
            <h2>Machine fleet</h2>
            <p class="section-note">
              Fleet readiness, certification requirements and blackout windows. Machines with active
              bookings cannot be taken out of service until those bookings are cleared.
            </p>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <h2>Machines</h2>
            <p class="panel-meta">{sortedMachines.length} in the fleet</p>
          </div>

          {loading ? (
            <div class="loading-block" role="status">
              <span class="spinner" aria-hidden="true" />
              <span>Loading machines and maintenance blocks…</span>
            </div>
          ) : null}

          {!loading && loadError ? (
            <div class="panel-body">
              <div class="alert alert-error" role="alert">
                <p class="alert-title">The machine fleet could not be loaded</p>
                <p>{loadError}</p>
                <div class="alert-actions">
                  <button
                    type="button"
                    class="button button-secondary"
                    onClick={() => setReloadKey((key) => key + 1)}
                  >
                    Try again
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {!loading && !loadError && sortedMachines.length === 0 ? (
            <div class="panel-body">
              <div class="empty-state">
                <h3>No machines registered</h3>
                <p>Machines appear here once they are added to the workshop database.</p>
              </div>
            </div>
          ) : null}

          {!loading && !loadError && sortedMachines.length > 0 ? (
            <div class="panel-body">
              <ul class="list-stack">
                {sortedMachines.map((machine) => {
                  const draft = statusDrafts[machine.id] ?? machine.status;
                  const busy = statusBusyId === machine.id;
                  return (
                    <li class="list-card" key={machine.id} data-machine-id={machine.id}>
                      <div class="list-card-main">
                        <h3>{machine.name}</h3>
                        <p>{machine.description}</p>
                        <div class="list-card-meta">
                          <span>{machine.category}</span>
                          <span aria-hidden="true">·</span>
                          <span>{machine.location}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatCurrency(machine.hourlyRate)} / hour</span>
                        </div>
                        <div class="list-card-meta">
                          <span>
                            Certification: {machine.requiresCertificationName ?? 'None required'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>Next booking: {formatDateTime(machine.nextBookingAt)}</span>
                        </div>
                      </div>
                      <StatusBadge status={machine.status} />
                      <div class="cluster">
                        <div class="field">
                          <label for={`machine-status-${machine.id}`}>Update status</label>
                          <select
                            id={`machine-status-${machine.id}`}
                            value={draft}
                            disabled={busy}
                            onChange={(event) =>
                              setStatusDrafts((current) => ({
                                ...current,
                                [machine.id]: event.currentTarget.value as MachineStatus,
                              }))
                            }
                          >
                            {MACHINE_STATUS_OPTIONS.map((option) => (
                              <option value={option.value} key={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <button
                          type="button"
                          class="button button-secondary button-small"
                          disabled={busy || draft === machine.status}
                          aria-busy={busy ? 'true' : 'false'}
                          onClick={() => {
                            void saveStatus(machine);
                          }}
                        >
                          {busy ? 'Saving…' : 'Save status'}
                        </button>
                        <button
                          type="button"
                          class="button button-primary button-small"
                          onClick={() => setMaintenanceTarget(machine)}
                        >
                          Schedule maintenance
                        </button>
                      </div>
                      {statusErrors[machine.id] ? (
                        <p class="form-error" role="alert">
                          {statusErrors[machine.id]}
                        </p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>

        <div class="panel">
          <div class="panel-header">
            <h2>Maintenance blackouts</h2>
            <p class="panel-meta">{sortedMaintenance.length} scheduled</p>
          </div>
          {sortedMaintenance.length === 0 ? (
            <div class="panel-body">
              <div class="empty-state">
                <h3>No maintenance blocks</h3>
                <p>
                  Schedule maintenance to keep a machine out of the booking calendar with an
                  auditable reason.
                </p>
              </div>
            </div>
          ) : (
            <div class="table-wrap">
              <table class="data-table">
                <caption>Maintenance windows that block new bookings.</caption>
                <thead>
                  <tr>
                    <th scope="col">Machine</th>
                    <th scope="col">Window</th>
                    <th scope="col">Reason</th>
                    <th scope="col">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedMaintenance.map((block) => (
                    <tr key={block.id} data-maintenance-id={block.id} data-testid="maintenance-row">
                      <td>
                        <strong>{block.machineName}</strong>
                      </td>
                      <td>
                        <time dateTime={`${block.startsAt}/${block.endsAt}`}>
                          {formatDateTime(block.startsAt)} → {formatDateTime(block.endsAt)}
                        </time>
                      </td>
                      <td>{block.reason}</td>
                      <td>
                        <StatusBadge status={block.status} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {maintenanceTarget ? (
        <Modal
          title={`Schedule maintenance for ${maintenanceTarget.name}`}
          description="Blackout windows reject overlapping bookings and overlapping maintenance."
          wide
          onClose={() => setMaintenanceTarget(null)}
        >
          <MaintenanceForm
            machines={sortedMachines}
            initialMachineId={maintenanceTarget.id}
            onCancel={() => setMaintenanceTarget(null)}
            onScheduled={handleScheduled}
            onNotify={onNotify}
          />
        </Modal>
      ) : null}
    </section>
  );
}
