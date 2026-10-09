import { Show, createSignal, type JSX } from 'solid-js';
import { deleteAssignment, updateAssignment } from '../api';
import { failureFrom, type FormFailure } from '../errors';
import {
  assignmentStatusLabel,
  priorityLabelOf,
  type AssignmentItem,
  type AssignmentStatusValue,
} from '../entities';
import { formatDuration, formatWindow } from '../format';
import { StatusBadge } from './Bits';

export interface AssignmentCardProps {
  assignment: AssignmentItem;
  notesOpen: boolean;
  onNotesOpenChange: (open: boolean) => void;
  onChanged: (message: string) => void;
  onError: (message: string) => void;
}

export function AssignmentCard(props: AssignmentCardProps): JSX.Element {
  const [notes, setNotes] = createSignal(props.assignment.notes);
  const [rating, setRating] = createSignal(
    props.assignment.rating === null ? '' : String(props.assignment.rating),
  );
  const [confirming, setConfirming] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [failure, setFailure] = createSignal<FormFailure | null>(null);

  const observer = () => {
    const name = props.assignment.memberName;
    if (!name) return 'Unassigned observer';
    const callsign = props.assignment.memberCallsign;
    return callsign ? `${name} (${callsign})` : name;
  };

  async function changeStatus(status: AssignmentStatusValue, message: string): Promise<void> {
    if (busy()) return;
    setBusy(true);
    setFailure(null);
    try {
      await updateAssignment(props.assignment.id, { status });
      if (status === 'observed') props.onNotesOpenChange(true);
      props.onChanged(message);
    } catch (error) {
      const failureValue = failureFrom(error);
      setFailure(failureValue);
      props.onError(failureValue.message);
    } finally {
      setBusy(false);
    }
  }

  async function saveObservation(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (busy()) return;
    setBusy(true);
    setFailure(null);
    const ratingValue = rating() === '' ? null : Number(rating());
    try {
      await updateAssignment(props.assignment.id, {
        status: 'observed',
        observationNotes: notes().trim(),
        seeingRating: ratingValue,
      });
      props.onNotesOpenChange(false);
      props.onChanged('Observation saved.');
    } catch (error) {
      const failureValue = failureFrom(error);
      setFailure(failureValue);
      props.onError(failureValue.message);
    } finally {
      setBusy(false);
    }
  }

  async function remove(): Promise<void> {
    if (busy()) return;
    setBusy(true);
    setFailure(null);
    try {
      await deleteAssignment(props.assignment.id);
      props.onChanged('Assignment removed from the schedule.');
    } catch (error) {
      const failureValue = failureFrom(error);
      setFailure(failureValue);
      props.onError(failureValue.message);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article
      class="assignment"
      data-testid="assignment-card"
      classList={{ 'assignment--done': props.assignment.status !== 'queued' }}
    >
      <header class="assignment__header">
        <div>
          <h4 class="assignment__title">
            {props.assignment.targetName || `Target #${props.assignment.targetId ?? '?'}`}
          </h4>
          <p class="assignment__subtitle">
            <Show
              when={props.assignment.targetKind}
            >{`${props.assignment.targetKind.replace(/-/g, ' ')} · `}</Show>
            {observer()}
          </p>
        </div>
        <StatusBadge
          value={props.assignment.status}
          label={assignmentStatusLabel(props.assignment.status)}
          testId="assignment-status"
        />
      </header>

      <dl class="assignment__facts">
        <div>
          <dt>Window</dt>
          <dd>{formatWindow(props.assignment.plannedStart, props.assignment.plannedEnd)}</dd>
        </div>
        <div>
          <dt>Length</dt>
          <dd>
            {formatDuration(props.assignment.plannedStart, props.assignment.plannedEnd) || '—'}
          </dd>
        </div>
        <div>
          <dt>Priority</dt>
          <dd>{priorityLabelOf(props.assignment.priority)}</dd>
        </div>
        <div>
          <dt>Rating</dt>
          <dd>{props.assignment.rating === null ? 'Not rated' : `${props.assignment.rating}/5`}</dd>
        </div>
      </dl>

      <Show when={props.assignment.notes}>
        {(text) => <p class="assignment__notes">{text()}</p>}
      </Show>

      <Show when={failure()}>
        {(value) => (
          <div class="alert alert--error alert--compact" role="alert">
            <p class="alert__message">{value().message}</p>
          </div>
        )}
      </Show>

      <div class="assignment__actions">
        <Show when={props.assignment.status === 'queued'}>
          <button
            type="button"
            class="button button--primary button--small"
            data-testid="assignment-observed"
            disabled={busy()}
            onClick={() => void changeStatus('observed', 'Marked as observed.')}
          >
            Mark observed
          </button>
          <button
            type="button"
            class="button button--ghost button--small"
            data-testid="assignment-skip"
            disabled={busy()}
            onClick={() => void changeStatus('skipped', 'Assignment skipped.')}
          >
            Skip
          </button>
        </Show>
        <Show when={props.assignment.status === 'observed'}>
          <button
            type="button"
            class="button button--ghost button--small"
            data-testid="assignment-notes-toggle"
            onClick={() => props.onNotesOpenChange(!props.notesOpen)}
          >
            {props.notesOpen ? 'Close notes' : 'Add observation notes'}
          </button>
        </Show>
        <Show when={props.assignment.status === 'queued' && !confirming()}>
          <button
            type="button"
            class="button button--ghost button--small button--danger"
            data-testid="assignment-remove"
            disabled={busy()}
            onClick={() => setConfirming(true)}
          >
            Remove
          </button>
        </Show>
      </div>

      <Show when={confirming()}>
        <div class="confirm" role="alertdialog" aria-label="Remove assignment">
          <p class="confirm__question">Remove this assignment from the schedule?</p>
          <div class="confirm__actions">
            <button
              type="button"
              class="button button--danger button--small"
              data-testid="confirm-remove"
              disabled={busy()}
              onClick={() => void remove()}
            >
              Remove assignment
            </button>
            <button
              type="button"
              class="button button--ghost button--small"
              onClick={() => setConfirming(false)}
            >
              Keep it
            </button>
          </div>
        </div>
      </Show>

      <Show when={props.notesOpen}>
        <form
          class="observation-form"
          data-testid="observation-form"
          onSubmit={(event) => void saveObservation(event)}
        >
          <div class="form__grid">
            <div class="field">
              <label class="field__label" for={`observation-notes-${props.assignment.id}`}>
                Observation notes
              </label>
              <textarea
                id={`observation-notes-${props.assignment.id}`}
                data-testid="observation-notes"
                rows={3}
                maxlength={500}
                value={notes()}
                onInput={(event) => setNotes(event.currentTarget.value)}
              />
            </div>
            <div class="field">
              <label class="field__label" for={`observation-rating-${props.assignment.id}`}>
                Seeing rating
              </label>
              <select
                id={`observation-rating-${props.assignment.id}`}
                data-testid="observation-rating"
                value={rating()}
                onChange={(event) => setRating(event.currentTarget.value)}
              >
                <option value="">No rating</option>
                <option value="1">1 · poor</option>
                <option value="2">2 · fair</option>
                <option value="3">3 · good</option>
                <option value="4">4 · great</option>
                <option value="5">5 · excellent</option>
              </select>
            </div>
          </div>
          <div class="form__actions">
            <button
              type="button"
              class="button button--ghost button--small"
              onClick={() => props.onNotesOpenChange(false)}
              disabled={busy()}
            >
              Close
            </button>
            <button
              type="submit"
              class="button button--primary button--small"
              data-testid="observation-save"
              disabled={busy()}
            >
              {busy() ? 'Saving…' : 'Save observation'}
            </button>
          </div>
        </form>
      </Show>
    </article>
  );
}
