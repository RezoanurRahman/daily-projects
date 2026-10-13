import { useMemo, useRef, useState } from 'preact/hooks';
import type {
  Booking,
  CreateBookingInput,
  Machine,
  Material,
  Member,
} from '../../shared/contracts';
import { createBooking, readErrorMessage, readValidationFields, type NotifyHandler } from '../api';

export interface BookingFormProps {
  members: Member[];
  machines: Machine[];
  materials: Material[];
  onCancel: () => void;
  onCreated?: (booking: Booking) => void;
  onChanged?: () => void;
  onNotify?: NotifyHandler;
}

interface MaterialRow {
  key: number;
  materialId: string;
  quantity: string;
}

const MAX_MATERIAL_ROWS = 10;
const MAX_QUANTITY = 10000;

function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(value);
}

function toIso(value: string): string | null {
  if (value.trim() === '') return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

function elementIdForErrorKey(key: string): string {
  if (key === 'memberId') return 'booking-member';
  if (key === 'machineId') return 'booking-machine';
  if (key === 'startsAt') return 'booking-starts';
  if (key === 'endsAt') return 'booking-ends';
  if (key === 'purpose') return 'booking-purpose';
  if (key.startsWith('material-')) return `booking-material-${key.slice('material-'.length)}`;
  if (key.startsWith('quantity-')) return `booking-quantity-${key.slice('quantity-'.length)}`;
  return '';
}

function focusFirstInvalidField(errors: Record<string, string>): void {
  const firstKey = Object.keys(errors)[0];
  if (!firstKey) return;
  const element = document.getElementById(elementIdForErrorKey(firstKey));
  element?.focus();
}

export default function BookingForm({
  members,
  machines,
  materials,
  onCancel,
  onCreated,
  onChanged,
  onNotify,
}: BookingFormProps) {
  const nextKey = useRef(1);
  const [memberId, setMemberId] = useState('');
  const [machineId, setMachineId] = useState('');
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [purpose, setPurpose] = useState('');
  const [rows, setRows] = useState<MaterialRow[]>([{ key: 0, materialId: '', quantity: '' }]);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const sortedMembers = useMemo(
    () => [...members].sort((a, b) => a.name.localeCompare(b.name)),
    [members],
  );
  const sortedMachines = useMemo(
    () => [...machines].sort((a, b) => a.name.localeCompare(b.name)),
    [machines],
  );

  const estimate = useMemo(() => {
    const machine = machines.find((candidate) => candidate.id === machineId);
    const startIso = toIso(startsAt);
    const endIso = toIso(endsAt);
    if (!machine || !startIso || !endIso) return null;
    const hours = (new Date(endIso).getTime() - new Date(startIso).getTime()) / 3_600_000;
    if (!(hours > 0)) return null;
    return Math.round(hours * machine.hourlyRate * 100) / 100;
  }, [machines, machineId, startsAt, endsAt]);

  function addRow() {
    if (rows.length >= MAX_MATERIAL_ROWS) return;
    setRows((current) => [...current, { key: nextKey.current++, materialId: '', quantity: '' }]);
  }

  function removeRow(key: number) {
    setRows((current) => current.filter((row) => row.key !== key));
  }

  function updateRow(key: number, patch: Partial<MaterialRow>) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  function validate(): { errors: Record<string, string>; payload?: CreateBookingInput } {
    const errors: Record<string, string> = {};
    const member = members.find((candidate) => candidate.id === memberId);
    const machine = machines.find((candidate) => candidate.id === machineId);
    if (!member) {
      errors['memberId'] = 'Choose the member who will use the machine.';
    } else if (member.status !== 'active') {
      errors['memberId'] = 'Suspended members cannot create new bookings.';
    }
    if (!machine) {
      errors['machineId'] = 'Choose a machine for this booking.';
    } else if (machine.status === 'maintenance') {
      errors['machineId'] = 'That machine is under maintenance and cannot be booked.';
    } else if (machine.status === 'retired') {
      errors['machineId'] = 'That machine is retired and cannot be booked.';
    }

    const startIso = toIso(startsAt);
    const endIso = toIso(endsAt);
    if (!startIso) errors['startsAt'] = 'Choose a start date and time.';
    if (!endIso) errors['endsAt'] = 'Choose an end date and time.';
    if (startIso && endIso && new Date(endIso).getTime() <= new Date(startIso).getTime()) {
      errors['endsAt'] = 'The end time must be after the start time.';
    }

    const trimmedPurpose = purpose.trim();
    if (trimmedPurpose.length < 3) {
      errors['purpose'] = 'Describe the session in at least 3 characters.';
    } else if (trimmedPurpose.length > 160) {
      errors['purpose'] = 'Keep the purpose to 160 characters or fewer.';
    }

    rows.forEach((row) => {
      if (row.materialId === '' && row.quantity.trim() === '') return;
      if (row.materialId === '') {
        errors[`material-${row.key}`] = 'Choose a material for this reservation.';
        return;
      }
      const quantity = Number(row.quantity);
      const material = materials.find((candidate) => candidate.id === row.materialId);
      if (!Number.isFinite(quantity) || quantity <= 0) {
        errors[`quantity-${row.key}`] = 'Enter a quantity greater than zero.';
      } else if (quantity > MAX_QUANTITY) {
        errors[`quantity-${row.key}`] = `Quantities are limited to ${MAX_QUANTITY} per line.`;
      } else if (material && quantity > material.available) {
        errors[`quantity-${row.key}`] =
          `Only ${material.available} ${material.unit} of ${material.name} is available.`;
      }
    });

    if (!member || !machine || !startIso || !endIso || Object.keys(errors).length > 0) {
      return { errors };
    }

    const aggregated = new Map<string, number>();
    for (const row of rows) {
      if (row.materialId === '') continue;
      const quantity = Number(row.quantity);
      aggregated.set(row.materialId, (aggregated.get(row.materialId) ?? 0) + quantity);
    }

    return {
      errors,
      payload: {
        memberId,
        machineId,
        startsAt: startIso,
        endsAt: endIso,
        purpose: trimmedPurpose,
        materials: [...aggregated.entries()].map(([materialIdValue, quantity]) => ({
          materialId: materialIdValue,
          quantity,
        })),
      },
    };
  }

  async function submit() {
    setFormError(null);
    setSuccessMessage(null);
    const { errors, payload } = validate();
    setFieldErrors(errors);
    if (!payload || Object.keys(errors).length > 0) {
      focusFirstInvalidField(errors);
      setFormError('Please fix the highlighted fields before creating the booking.');
      return;
    }
    setSubmitting(true);
    try {
      const booking = await createBooking(payload);
      setSuccessMessage(
        `Booking ${booking.id} created for ${booking.memberName} on ${booking.machineName}.`,
      );
      onCreated?.(booking);
      onChanged?.();
      onNotify?.('success', `Booking created for ${booking.memberName} on ${booking.machineName}.`);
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
      class="booking-form"
      data-testid="booking-form"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div aria-live="assertive" class="form-messages">
        {formError ? (
          <div class="form-error" role="alert">
            {formError}
          </div>
        ) : null}
        {successMessage ? (
          <p class="alert alert-success" role="status">
            {successMessage}
          </p>
        ) : null}
      </div>

      <div class="form-grid">
        <div class="field">
          <label for="booking-member">Member</label>
          <select
            id="booking-member"
            value={memberId}
            aria-invalid={fieldErrors['memberId'] ? 'true' : 'false'}
            aria-describedby={fieldErrors['memberId'] ? 'booking-member-error' : undefined}
            onChange={(event) => setMemberId(event.currentTarget.value)}
          >
            <option value="">Choose a member</option>
            {sortedMembers.map((member) => (
              <option value={member.id} key={member.id}>
                {member.name}
                {member.status === 'active' ? '' : ' (suspended)'}
              </option>
            ))}
          </select>
          {fieldErrors['memberId'] ? (
            <p class="form-error" id="booking-member-error" role="alert">
              {fieldErrors['memberId']}
            </p>
          ) : null}
        </div>

        <div class="field">
          <label for="booking-machine">Machine</label>
          <select
            id="booking-machine"
            value={machineId}
            aria-invalid={fieldErrors['machineId'] ? 'true' : 'false'}
            aria-describedby={fieldErrors['machineId'] ? 'booking-machine-error' : undefined}
            onChange={(event) => setMachineId(event.currentTarget.value)}
          >
            <option value="">Choose a machine</option>
            {sortedMachines.map((machine) => (
              <option value={machine.id} key={machine.id}>
                {machine.name}
                {machine.status === 'available' ? '' : ` (${machine.status.replace('_', ' ')})`}
              </option>
            ))}
          </select>
          {fieldErrors['machineId'] ? (
            <p class="form-error" id="booking-machine-error" role="alert">
              {fieldErrors['machineId']}
            </p>
          ) : null}
        </div>

        <div class="field">
          <label for="booking-starts">Starts at</label>
          <input
            id="booking-starts"
            type="datetime-local"
            value={startsAt}
            aria-invalid={fieldErrors['startsAt'] ? 'true' : 'false'}
            aria-describedby={fieldErrors['startsAt'] ? 'booking-starts-error' : undefined}
            onInput={(event) => setStartsAt(event.currentTarget.value)}
          />
          {fieldErrors['startsAt'] ? (
            <p class="form-error" id="booking-starts-error" role="alert">
              {fieldErrors['startsAt']}
            </p>
          ) : null}
        </div>

        <div class="field">
          <label for="booking-ends">Ends at</label>
          <input
            id="booking-ends"
            type="datetime-local"
            value={endsAt}
            aria-invalid={fieldErrors['endsAt'] ? 'true' : 'false'}
            aria-describedby={fieldErrors['endsAt'] ? 'booking-ends-error' : undefined}
            onInput={(event) => setEndsAt(event.currentTarget.value)}
          />
          {fieldErrors['endsAt'] ? (
            <p class="form-error" id="booking-ends-error" role="alert">
              {fieldErrors['endsAt']}
            </p>
          ) : null}
        </div>

        <div class="field field-span">
          <label for="booking-purpose">Purpose</label>
          <input
            id="booking-purpose"
            type="text"
            maxLength={160}
            value={purpose}
            placeholder="e.g. Plywood shelving unit"
            aria-invalid={fieldErrors['purpose'] ? 'true' : 'false'}
            aria-describedby={fieldErrors['purpose'] ? 'booking-purpose-error' : undefined}
            onInput={(event) => setPurpose(event.currentTarget.value)}
          />
          {fieldErrors['purpose'] ? (
            <p class="form-error" id="booking-purpose-error" role="alert">
              {fieldErrors['purpose']}
            </p>
          ) : null}
        </div>
      </div>

      {estimate === null ? null : (
        <p class="field-hint">Estimated machine cost: {formatCurrency(estimate)}</p>
      )}

      <fieldset class="field booking-materials">
        <legend>Material reservations</legend>
        <p class="field-hint">
          Reserve stock with the booking. Quantities are checked against what is available.
        </p>
        {rows.length === 0 ? <p>No materials reserved for this booking yet.</p> : null}
        <ul class="list-stack">
          {rows.map((row, index) => (
            <li class="material-row" key={row.key}>
              <div class="form-grid">
                <div class="field">
                  <label for={`booking-material-${row.key}`}>Material {index + 1}</label>
                  <select
                    id={`booking-material-${row.key}`}
                    value={row.materialId}
                    aria-invalid={fieldErrors[`material-${row.key}`] ? 'true' : 'false'}
                    aria-describedby={
                      fieldErrors[`material-${row.key}`]
                        ? `booking-material-${row.key}-error`
                        : undefined
                    }
                    onChange={(event) =>
                      updateRow(row.key, { materialId: event.currentTarget.value })
                    }
                  >
                    <option value="">No material</option>
                    {materials.map((material) => (
                      <option value={material.id} key={material.id}>
                        {material.name} ({material.available} {material.unit} available)
                      </option>
                    ))}
                  </select>
                </div>
                <div class="field">
                  <label for={`booking-quantity-${row.key}`}>Quantity {index + 1}</label>
                  <input
                    id={`booking-quantity-${row.key}`}
                    type="number"
                    min="0"
                    step="any"
                    value={row.quantity}
                    aria-invalid={fieldErrors[`quantity-${row.key}`] ? 'true' : 'false'}
                    aria-describedby={
                      fieldErrors[`quantity-${row.key}`]
                        ? `booking-quantity-${row.key}-error`
                        : undefined
                    }
                    onInput={(event) => updateRow(row.key, { quantity: event.currentTarget.value })}
                  />
                </div>
              </div>
              {fieldErrors[`material-${row.key}`] ? (
                <p class="form-error" id={`booking-material-${row.key}-error`} role="alert">
                  {fieldErrors[`material-${row.key}`]}
                </p>
              ) : null}
              {fieldErrors[`quantity-${row.key}`] ? (
                <p class="form-error" id={`booking-quantity-${row.key}-error`} role="alert">
                  {fieldErrors[`quantity-${row.key}`]}
                </p>
              ) : null}
              <div class="cluster">
                <button
                  type="button"
                  class="button button-ghost button-small"
                  onClick={() => removeRow(row.key)}
                  aria-label={`Remove material row ${index + 1}`}
                >
                  Remove material {index + 1}
                </button>
              </div>
            </li>
          ))}
        </ul>
        <div class="cluster">
          <button
            type="button"
            class="button button-secondary"
            onClick={addRow}
            disabled={rows.length >= MAX_MATERIAL_ROWS}
          >
            Add material
          </button>
        </div>
      </fieldset>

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
          {submitting ? 'Creating booking…' : 'Create booking'}
        </button>
      </div>
    </form>
  );
}
