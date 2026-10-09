import { For, createMemo, createSignal, type JSX } from 'solid-js';
import type { AssignmentPriority, Member, Target } from '../../shared/contracts';
import { addAssignment, type AssignmentInput } from '../api';
import { failureForField, failureFrom, type FormFailure } from '../errors';
import {
  entityIdOf,
  memberCallsignOf,
  memberNameOf,
  normalizePriority,
  priorityLabelOf,
  targetKindOf,
  targetNameOf,
} from '../entities';
import { addMinutesToLocal, fromDateTimeLocal, toDateTimeLocal } from '../format';
import { Field, FormErrorAlert } from './Bits';

export interface AssignmentFormProps {
  sessionId: number;
  sessionStart: string;
  sessionEnd: string;
  targets: readonly Target[];
  members: readonly Member[];
  priorityOptions: readonly AssignmentPriority[];
  onAdded: (message: string) => void;
}

function defaultPriority(options: readonly AssignmentPriority[]): AssignmentPriority {
  return options.includes(2) ? 2 : (options[0] ?? 2);
}

export function AssignmentForm(props: AssignmentFormProps): JSX.Element {
  const [targetId, setTargetId] = createSignal('');
  const [memberId, setMemberId] = createSignal('');
  const [plannedStart, setPlannedStart] = createSignal(toDateTimeLocal(props.sessionStart));
  const [plannedEnd, setPlannedEnd] = createSignal(addMinutesToLocal(props.sessionStart, 45));
  const [priority, setPriority] = createSignal<AssignmentPriority>(
    defaultPriority(props.priorityOptions),
  );
  const selectedPriority = createMemo<AssignmentPriority>(() => {
    const options = props.priorityOptions;
    const current = priority();
    if (options.length === 0 || options.includes(current)) return current;
    return defaultPriority(options);
  });
  const [saving, setSaving] = createSignal(false);
  const [failure, setFailure] = createSignal<FormFailure | null>(null);

  async function submit(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (saving()) return;
    setFailure(null);

    const targetValue = Number(targetId());
    const memberValue = Number(memberId());
    const startIso = fromDateTimeLocal(plannedStart());
    const endIso = fromDateTimeLocal(plannedEnd());
    const details = [];
    if (!Number.isInteger(targetValue) || targetValue <= 0) {
      details.push({ field: 'targetId', message: 'Choose a target from the library.' });
    }
    if (!Number.isInteger(memberValue) || memberValue <= 0) {
      details.push({ field: 'memberId', message: 'Choose the observer for this slot.' });
    }
    if (startIso === null)
      details.push({ field: 'plannedStart', message: 'Choose a planned start.' });
    if (endIso === null) details.push({ field: 'plannedEnd', message: 'Choose a planned end.' });
    if (
      startIso !== null &&
      endIso !== null &&
      new Date(endIso).getTime() <= new Date(startIso).getTime()
    ) {
      details.push({ field: 'plannedEnd', message: 'The slot has to end after it starts.' });
    }
    if (details.length > 0 || startIso === null || endIso === null) {
      setFailure({ message: 'Some details still need attention.', details });
      return;
    }

    const input: AssignmentInput = {
      targetId: targetValue,
      memberId: memberValue,
      plannedStart: startIso,
      plannedEnd: endIso,
      priority: selectedPriority(),
    };
    setSaving(true);
    try {
      await addAssignment(props.sessionId, input);
      setTargetId('');
      setMemberId('');
      props.onAdded('Target added to the schedule.');
    } catch (error) {
      setFailure(failureFrom(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      class="form form--inline"
      data-testid="assignment-form"
      aria-busy={saving()}
      onSubmit={(event) => void submit(event)}
    >
      <FormErrorAlert failure={failure()} />
      <div class="form__grid form__grid--assignment">
        <Field id="assignment-target" label="Target" error={failureForField(failure(), 'targetId')}>
          <select
            id="assignment-target"
            data-testid="assignment-target"
            name="targetId"
            required
            value={targetId()}
            onChange={(event) => setTargetId(event.currentTarget.value)}
          >
            <option value="" disabled>
              Select a target
            </option>
            <For each={props.targets}>
              {(target) => (
                <option value={String(entityIdOf(target))}>
                  {targetNameOf(target)}
                  {targetKindOf(target) ? ` · ${targetKindOf(target).replace(/-/g, ' ')}` : ''}
                </option>
              )}
            </For>
          </select>
        </Field>
        <Field
          id="assignment-member"
          label="Observer"
          error={failureForField(failure(), 'memberId')}
        >
          <select
            id="assignment-member"
            data-testid="assignment-member"
            name="memberId"
            required
            value={memberId()}
            onChange={(event) => setMemberId(event.currentTarget.value)}
          >
            <option value="" disabled>
              Select an observer
            </option>
            <For each={props.members}>
              {(member) => (
                <option value={String(entityIdOf(member))}>
                  {memberNameOf(member)}
                  {memberCallsignOf(member) ? ` (${memberCallsignOf(member)})` : ''}
                </option>
              )}
            </For>
          </select>
        </Field>
        <Field
          id="assignment-start"
          label="Planned start"
          error={failureForField(failure(), 'plannedStart')}
        >
          <input
            id="assignment-start"
            data-testid="assignment-start"
            name="plannedStart"
            type="datetime-local"
            required
            value={plannedStart()}
            min={toDateTimeLocal(props.sessionStart) || '2000-01-01T00:00'}
            max={toDateTimeLocal(props.sessionEnd) || '2100-01-01T00:00'}
            onInput={(event) => setPlannedStart(event.currentTarget.value)}
          />
        </Field>
        <Field
          id="assignment-end"
          label="Planned end"
          error={failureForField(failure(), 'plannedEnd')}
        >
          <input
            id="assignment-end"
            data-testid="assignment-end"
            name="plannedEnd"
            type="datetime-local"
            required
            value={plannedEnd()}
            min={plannedStart() || '2000-01-01T00:00'}
            max={toDateTimeLocal(props.sessionEnd) || '2100-01-01T00:00'}
            onInput={(event) => setPlannedEnd(event.currentTarget.value)}
          />
        </Field>
        <Field
          id="assignment-priority"
          label="Priority"
          error={failureForField(failure(), 'priority')}
        >
          <select
            id="assignment-priority"
            data-testid="assignment-priority"
            name="priority"
            required
            value={String(selectedPriority())}
            onChange={(event) => setPriority(normalizePriority(event.currentTarget.value))}
          >
            <For each={props.priorityOptions}>
              {(option) => <option value={String(option)}>{priorityLabelOf(option)}</option>}
            </For>
          </select>
        </Field>
      </div>
      <div class="form__actions">
        <button
          type="submit"
          class="button button--primary"
          data-testid="assignment-save"
          disabled={saving()}
        >
          {saving() ? 'Adding…' : 'Add to schedule'}
        </button>
      </div>
    </form>
  );
}
