import { useEffect, useRef, useState } from 'preact/hooks';
import type { Material } from '../../shared/contracts';
import {
  BOOKINGS_CSV_URL,
  adjustMaterial,
  getMaterials,
  isAbortError,
  readErrorMessage,
  readValidationFields,
  type OperationalViewProps,
} from '../api';
import Modal from '../components/Modal';
import StatusBadge from '../components/StatusBadge';

const MAX_ADJUSTMENT_MAGNITUDE = 100000;

const ADJUSTMENT_FIELD_IDS: Record<string, string> = {
  materialId: 'adjust-material',
  delta: 'adjust-amount',
  reason: 'adjust-reason',
};

function focusFirstInvalidField(errors: Record<string, string>): void {
  for (const key of ['materialId', 'delta', 'reason']) {
    if (!errors[key]) continue;
    document.getElementById(ADJUSTMENT_FIELD_IDS[key] ?? '')?.focus();
    return;
  }
}

function stockStatus(material: Material): 'out_of_stock' | 'low_stock' | 'in_stock' {
  if (material.available <= 0) return 'out_of_stock';
  if (material.available <= material.reorderPoint) return 'low_stock';
  return 'in_stock';
}

function availablePercent(material: Material): number {
  if (material.onHand <= 0) return 0;
  const percent = (material.available / material.onHand) * 100;
  return Math.max(0, Math.min(100, Math.round(percent)));
}

function progressTone(material: Material): string {
  const status = stockStatus(material);
  if (status === 'out_of_stock') return 'progress-fill--danger';
  if (status === 'low_stock') return 'progress-fill--warning';
  return 'progress-fill--success';
}

function formatQuantity(value: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 3 }).format(value);
}

export default function InventoryView({
  refreshToken = 0,
  onChanged,
  onNotify,
}: OperationalViewProps) {
  const [materials, setMaterials] = useState<Material[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);
  const [adjustTarget, setAdjustTarget] = useState<Material | null>(null);
  const [formMaterialId, setFormMaterialId] = useState('');
  const [delta, setDelta] = useState('');
  const [reason, setReason] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const hasLoaded = useRef(false);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      if (!hasLoaded.current) setLoading(true);
      setLoadError(null);
      try {
        const nextMaterials = await getMaterials(controller.signal);
        hasLoaded.current = true;
        setMaterials(nextMaterials);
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

  function openAdjustment(material: Material) {
    setAdjustTarget(material);
    setFormMaterialId(material.id);
    setDelta('');
    setReason('');
    setFieldErrors({});
    setFormError(null);
    setSuccessNotice(null);
  }

  function closeAdjustment() {
    if (submitting) return;
    setAdjustTarget(null);
  }

  async function submitAdjustment() {
    setFormError(null);
    const errors: Record<string, string> = {};
    const material = materials.find((candidate) => candidate.id === formMaterialId);
    if (!material) errors['materialId'] = 'Choose a material to adjust.';
    const parsedDelta = delta.trim() === '' ? Number.NaN : Number(delta);
    if (!Number.isFinite(parsedDelta)) {
      errors['delta'] = 'Enter the amount to add or remove.';
    } else if (parsedDelta === 0) {
      errors['delta'] = 'The adjustment amount must not be zero.';
    } else if (Math.abs(parsedDelta) > MAX_ADJUSTMENT_MAGNITUDE) {
      errors['delta'] = `Adjust by at most ${MAX_ADJUSTMENT_MAGNITUDE} at a time.`;
    } else if (material && parsedDelta < 0 && material.onHand + parsedDelta < material.reserved) {
      errors['delta'] =
        `Only ${formatQuantity(material.onHand - material.reserved)} ${material.unit} is available to remove because ${formatQuantity(material.reserved)} is reserved.`;
    }
    const trimmedReason = reason.trim();
    if (trimmedReason.length < 2) {
      errors['reason'] = 'Record a reason for the adjustment (at least 2 characters).';
    } else if (trimmedReason.length > 160) {
      errors['reason'] = 'Keep the reason to 160 characters or fewer.';
    }
    setFieldErrors(errors);
    if (!material || Object.keys(errors).length > 0) {
      focusFirstInvalidField(errors);
      setFormError('Please fix the highlighted fields before recording the adjustment.');
      return;
    }
    setSubmitting(true);
    try {
      const updated = await adjustMaterial(material.id, {
        delta: parsedDelta,
        reason: trimmedReason,
      });
      setMaterials((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      const message = `Adjusted ${updated.name} by ${parsedDelta > 0 ? '+' : ''}${formatQuantity(
        parsedDelta,
      )} ${updated.unit}. On hand is now ${formatQuantity(updated.onHand)} ${updated.unit}.`;
      setSuccessNotice(message);
      onNotify?.('success', message);
      onChanged?.();
      setAdjustTarget(null);
    } catch (error) {
      const message = readErrorMessage(error);
      setFormError(message);
      setFieldErrors((current) => ({ ...current, ...readValidationFields(error) }));
      onNotify?.('error', message);
    } finally {
      setSubmitting(false);
    }
  }

  const targetMaterial = materials.find((material) => material.id === formMaterialId);

  return (
    <section class="view-stack" data-testid="view-materials" aria-label="Material inventory">
      <div class="section">
        <div class="section-header">
          <div>
            <h2>Material inventory</h2>
            <p class="section-note">
              Physical counts, reservations and reorder signals. Material adjustments cannot drop
              on-hand stock below the quantity already reserved for bookings.
            </p>
          </div>
          <div class="cluster">
            <a class="button button-secondary" href={BOOKINGS_CSV_URL} download>
              Export bookings CSV
            </a>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <h2>Materials</h2>
            <p class="panel-meta">{materials.length} tracked</p>
          </div>

          {loading ? (
            <div class="loading-block" role="status">
              <span class="spinner" aria-hidden="true" />
              <span>Loading material stock…</span>
            </div>
          ) : null}

          {!loading && loadError ? (
            <div class="panel-body">
              <div class="alert alert-error" role="alert">
                <p class="alert-title">Inventory could not be loaded</p>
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

          {successNotice ? (
            <div class="panel-body">
              <p class="alert alert-success" role="status" aria-live="polite">
                {successNotice}
              </p>
            </div>
          ) : null}

          {!loading && !loadError && materials.length === 0 ? (
            <div class="panel-body">
              <div class="empty-state">
                <h3>No materials tracked</h3>
                <p>Materials appear here once they are added to the workshop database.</p>
              </div>
            </div>
          ) : null}

          {!loading && !loadError && materials.length > 0 ? (
            <div class="panel-body">
              <ul class="list-stack">
                {materials.map((material) => {
                  const status = stockStatus(material);
                  const percent = availablePercent(material);
                  return (
                    <li
                      class="list-card"
                      key={material.id}
                      data-material-id={material.id}
                      data-testid="material-row"
                    >
                      <div class="list-card-main">
                        <h3>{material.name}</h3>
                        <p>
                          {material.location} · measured in {material.unit}
                        </p>
                        <ul class="stat-list">
                          <li class="stat-row">
                            <span class="stat-label">On hand</span>
                            <span class="stat-value">
                              {formatQuantity(material.onHand)} {material.unit}
                            </span>
                          </li>
                          <li class="stat-row">
                            <span class="stat-label">Reserved for bookings</span>
                            <span class="stat-value">
                              {formatQuantity(material.reserved)} {material.unit}
                            </span>
                          </li>
                          <li class="stat-row">
                            <span class="stat-label">Available to reserve</span>
                            <span class="stat-value">
                              {formatQuantity(material.available)} {material.unit}
                            </span>
                          </li>
                          <li class="stat-row">
                            <span class="stat-label">Reorder point</span>
                            <span class="stat-value">
                              {formatQuantity(material.reorderPoint)} {material.unit}
                            </span>
                          </li>
                        </ul>
                        <div
                          class="progress-bar"
                          role="progressbar"
                          aria-label={`Available ${material.name} stock`}
                          aria-valuemin={0}
                          aria-valuemax={100}
                          aria-valuenow={percent}
                        >
                          <span
                            class={`progress-bar-fill ${progressTone(material)}`}
                            style={{ width: `${percent}%` }}
                          />
                        </div>
                        <p class="field-hint">
                          {percent}% of on-hand stock is unreserved. Reorder point is{' '}
                          {formatQuantity(material.reorderPoint)} {material.unit}.
                        </p>
                      </div>
                      <StatusBadge status={status} />
                      <div class="cluster">
                        <button
                          type="button"
                          class="button button-secondary button-small"
                          onClick={() => openAdjustment(material)}
                        >
                          Adjust stock
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
      </div>

      {adjustTarget ? (
        <Modal
          title={`Adjust ${adjustTarget.name}`}
          description="Record a signed change to the physical count. Positive amounts add stock; negative amounts remove it."
          onClose={closeAdjustment}
        >
          <form
            class="adjustment-form"
            data-testid="adjustment-form"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              void submitAdjustment();
            }}
          >
            {formError ? (
              <div class="form-error" role="alert">
                {formError}
              </div>
            ) : null}

            <div class="field">
              <label for="adjust-material">Material</label>
              <select
                id="adjust-material"
                value={formMaterialId}
                onChange={(event) => setFormMaterialId(event.currentTarget.value)}
              >
                <option value="">Choose a material</option>
                {materials.map((material) => (
                  <option value={material.id} key={material.id}>
                    {material.name}
                  </option>
                ))}
              </select>
              {targetMaterial ? (
                <p class="field-hint">
                  {formatQuantity(targetMaterial.onHand)} {targetMaterial.unit} on hand ·{' '}
                  {formatQuantity(targetMaterial.reserved)} reserved ·{' '}
                  {formatQuantity(targetMaterial.available)} available
                </p>
              ) : null}
              {fieldErrors['materialId'] ? (
                <p class="form-error" role="alert">
                  {fieldErrors['materialId']}
                </p>
              ) : null}
            </div>

            <div class="field">
              <label for="adjust-amount">Amount ({targetMaterial?.unit ?? 'units'})</label>
              <input
                id="adjust-amount"
                type="number"
                step="any"
                value={delta}
                aria-invalid={fieldErrors['delta'] ? 'true' : 'false'}
                onInput={(event) => setDelta(event.currentTarget.value)}
              />
              <p class="field-hint">
                Use a positive number to add stock or a negative number to remove it.
              </p>
              {fieldErrors['delta'] ? (
                <p class="form-error" role="alert">
                  {fieldErrors['delta']}
                </p>
              ) : null}
            </div>

            <div class="field">
              <label for="adjust-reason">Reason</label>
              <input
                id="adjust-reason"
                type="text"
                maxLength={160}
                value={reason}
                aria-invalid={fieldErrors['reason'] ? 'true' : 'false'}
                onInput={(event) => setReason(event.currentTarget.value)}
              />
              <p class="field-hint">Example: received delivery, damaged sheet, cycle count.</p>
              {fieldErrors['reason'] ? (
                <p class="form-error" role="alert">
                  {fieldErrors['reason']}
                </p>
              ) : null}
            </div>

            <div class="form-actions">
              <button type="button" class="button button-secondary" onClick={closeAdjustment}>
                Cancel
              </button>
              <button
                type="submit"
                class="button button-primary"
                disabled={submitting}
                aria-busy={submitting ? 'true' : 'false'}
              >
                {submitting ? 'Recording…' : 'Record adjustment'}
              </button>
            </div>
          </form>
        </Modal>
      ) : null}
    </section>
  );
}
