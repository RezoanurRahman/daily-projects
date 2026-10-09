import { For, createSignal, type JSX } from 'solid-js';
import type { Target } from '../../shared/contracts';
import { createTarget, type TargetInput } from '../api';
import { failureForField, failureFrom, type FormFailure } from '../errors';
import { labelFromSlug } from '../guards';
import { Dialog } from './Dialog';
import { Field, FormErrorAlert } from './Bits';

export interface TargetFormProps {
  kindOptions: readonly string[];
  onCancel: () => void;
  onSaved: (target: Target) => void;
}

const SEASON_SUGGESTIONS = ['winter', 'spring', 'summer', 'autumn', 'year-round'];

export function TargetForm(props: TargetFormProps): JSX.Element {
  const [name, setName] = createSignal('');
  const [kind, setKind] = createSignal(props.kindOptions[0] ?? 'galaxy');
  const [magnitude, setMagnitude] = createSignal('');
  const [bestSeason, setBestSeason] = createSignal('');
  const [notes, setNotes] = createSignal('');
  const [saving, setSaving] = createSignal(false);
  const [failure, setFailure] = createSignal<FormFailure | null>(null);

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (saving()) return;
    setFailure(null);

    const nameValue = name().trim();
    const details = [];
    if (nameValue.length < 2)
      details.push({ field: 'name', message: 'Use at least 2 characters.' });
    if (kind().trim() === '') details.push({ field: 'kind', message: 'Choose a target kind.' });
    const magnitudeText = magnitude().trim();
    let magnitudeValue: number | null = null;
    if (magnitudeText !== '') {
      const parsed = Number(magnitudeText);
      if (!Number.isFinite(parsed) || parsed < -30 || parsed > 30) {
        details.push({ field: 'magnitude', message: 'Magnitude has to be between -30 and 30.' });
      } else {
        magnitudeValue = parsed;
      }
    }
    if (details.length > 0) {
      setFailure({ message: 'Some details still need attention.', details });
      return;
    }

    const input: TargetInput = {
      name: nameValue,
      kind: kind().trim(),
      magnitude: magnitudeValue,
      bestSeason: bestSeason().trim(),
      notes: notes().trim(),
    };
    setSaving(true);
    try {
      const saved = await createTarget(input);
      props.onSaved(saved);
    } catch (error) {
      setFailure(failureFrom(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      title="Add a target"
      description="Targets are shared across the club library."
      onClose={props.onCancel}
    >
      <form
        class="form"
        data-testid="target-form"
        aria-busy={saving()}
        onSubmit={(event) => void save(event)}
      >
        <FormErrorAlert failure={failure()} />
        <div class="form__grid">
          <Field
            id="target-name"
            label="Name"
            error={failureForField(failure(), 'name')}
            hint="For example: M31 · Andromeda Galaxy."
          >
            <input
              id="target-name"
              data-testid="target-name"
              name="name"
              type="text"
              required
              minlength={2}
              maxlength={80}
              autofocus
              value={name()}
              onInput={(event) => setName(event.currentTarget.value)}
            />
          </Field>
          <Field id="target-kind" label="Kind" error={failureForField(failure(), 'kind')}>
            <select
              id="target-kind"
              data-testid="target-kind"
              name="kind"
              required
              value={kind()}
              onChange={(event) => setKind(event.currentTarget.value)}
            >
              <For each={props.kindOptions}>
                {(option) => <option value={option}>{labelFromSlug(option)}</option>}
              </For>
            </select>
          </Field>
          <Field
            id="target-magnitude"
            label="Magnitude"
            error={failureForField(failure(), 'magnitude')}
            hint="Optional apparent magnitude; dimmer objects have larger numbers."
          >
            <input
              id="target-magnitude"
              data-testid="target-magnitude"
              name="magnitude"
              type="number"
              step="0.1"
              min="-30"
              max="30"
              value={magnitude()}
              onInput={(event) => setMagnitude(event.currentTarget.value)}
            />
          </Field>
          <Field
            id="target-season"
            label="Best season"
            error={failureForField(failure(), 'bestSeason')}
          >
            <input
              id="target-season"
              data-testid="target-season"
              name="bestSeason"
              type="text"
              list="target-season-options"
              maxlength={40}
              placeholder="autumn"
              value={bestSeason()}
              onInput={(event) => setBestSeason(event.currentTarget.value)}
            />
            <datalist id="target-season-options">
              <For each={SEASON_SUGGESTIONS}>{(season) => <option value={season} />}</For>
            </datalist>
          </Field>
        </div>
        <Field
          id="target-notes"
          label="Notes"
          error={failureForField(failure(), 'notes')}
          hint="Optional: filters, eyepiece, or framing notes."
        >
          <textarea
            id="target-notes"
            data-testid="target-notes"
            name="notes"
            rows={3}
            maxlength={500}
            value={notes()}
            onInput={(event) => setNotes(event.currentTarget.value)}
          />
        </Field>
        <div class="form__actions">
          <button
            type="button"
            class="button button--ghost"
            onClick={() => props.onCancel()}
            disabled={saving()}
          >
            Cancel
          </button>
          <button
            type="submit"
            class="button button--primary"
            data-testid="target-save"
            disabled={saving()}
          >
            {saving() ? 'Saving…' : 'Add target'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
