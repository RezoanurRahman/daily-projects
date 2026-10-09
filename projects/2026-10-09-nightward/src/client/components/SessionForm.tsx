import { createSignal, type JSX } from 'solid-js';
import type { Session } from '../../shared/contracts';
import { createSession, updateSession, type SessionInput } from '../api';
import { failureForField, failureFrom, type FormFailure } from '../errors';
import {
  entityIdOf,
  sessionEndOf,
  sessionNotesOf,
  sessionSiteOf,
  sessionStartOf,
  sessionTitleOf,
} from '../entities';
import { fromDateTimeLocal, toDateTimeLocal } from '../format';
import { Dialog } from './Dialog';
import { Field, FormErrorAlert } from './Bits';

export interface SessionFormProps {
  session: Session | null;
  onCancel: () => void;
  onSaved: (session: Session, mode: 'created' | 'updated') => void;
}

export function SessionForm(props: SessionFormProps): JSX.Element {
  const editing = props.session !== null;
  const [title, setTitle] = createSignal(
    editing && props.session ? sessionTitleOf(props.session) : '',
  );
  const [site, setSite] = createSignal(
    editing && props.session ? sessionSiteOf(props.session) : '',
  );
  const [startsAt, setStartsAt] = createSignal(
    editing && props.session ? toDateTimeLocal(sessionStartOf(props.session)) : '',
  );
  const [endsAt, setEndsAt] = createSignal(
    editing && props.session ? toDateTimeLocal(sessionEndOf(props.session)) : '',
  );
  const [notes, setNotes] = createSignal(
    editing && props.session ? sessionNotesOf(props.session) : '',
  );
  const [saving, setSaving] = createSignal(false);
  const [failure, setFailure] = createSignal<FormFailure | null>(null);

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (saving()) return;
    setFailure(null);

    const titleValue = title().trim();
    const siteValue = site().trim();
    const startIso = fromDateTimeLocal(startsAt());
    const endIso = fromDateTimeLocal(endsAt());
    const details = [];
    if (titleValue.length < 3)
      details.push({ field: 'title', message: 'Use at least 3 characters.' });
    if (siteValue.length === 0) details.push({ field: 'site', message: 'Add the observing site.' });
    if (startIso === null)
      details.push({ field: 'startsAt', message: 'Choose a start date and time.' });
    if (endIso === null) details.push({ field: 'endsAt', message: 'Choose an end date and time.' });
    if (
      startIso !== null &&
      endIso !== null &&
      new Date(endIso).getTime() <= new Date(startIso).getTime()
    ) {
      details.push({ field: 'endsAt', message: 'The session has to end after it starts.' });
    }
    if (details.length > 0 || startIso === null || endIso === null) {
      setFailure({ message: 'Some details still need attention.', details });
      return;
    }

    const input: SessionInput = {
      title: titleValue,
      site: siteValue,
      startsAt: startIso,
      endsAt: endIso,
      notes: notes().trim(),
    };
    setSaving(true);
    try {
      const saved =
        editing && props.session
          ? await updateSession(entityIdOf(props.session), input)
          : await createSession(input);
      props.onSaved(saved, editing ? 'updated' : 'created');
    } catch (error) {
      setFailure(failureFrom(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      title={editing ? 'Edit observing session' : 'New observing session'}
      description="Plan the window, the site, and anything the club should bring."
      onClose={props.onCancel}
    >
      <form
        class="form"
        data-testid="session-form"
        aria-busy={saving()}
        onSubmit={(event) => void save(event)}
      >
        <FormErrorAlert failure={failure()} />
        <div class="form__grid">
          <Field
            id="session-title"
            label="Title"
            error={failureForField(failure(), 'title')}
            hint="For example: Perseid watch at the ridge."
          >
            <input
              id="session-title"
              data-testid="session-title"
              name="title"
              type="text"
              required
              minlength={3}
              maxlength={80}
              autofocus
              value={title()}
              onInput={(event) => setTitle(event.currentTarget.value)}
            />
          </Field>
          <Field
            id="session-site"
            label="Site"
            error={failureForField(failure(), 'site')}
            hint="Where the club will set up."
          >
            <input
              id="session-site"
              data-testid="session-site"
              name="site"
              type="text"
              required
              minlength={2}
              maxlength={120}
              value={site()}
              onInput={(event) => setSite(event.currentTarget.value)}
            />
          </Field>
          <Field
            id="session-start"
            label="Starts at"
            error={failureForField(failure(), 'startsAt')}
            hint="Local time of the first setup."
          >
            <input
              id="session-start"
              data-testid="session-start"
              name="startsAt"
              type="datetime-local"
              required
              min="2000-01-01T00:00"
              max="2100-01-01T00:00"
              value={startsAt()}
              onInput={(event) => setStartsAt(event.currentTarget.value)}
            />
          </Field>
          <Field
            id="session-end"
            label="Ends at"
            error={failureForField(failure(), 'endsAt')}
            hint="Usually a little before dawn."
          >
            <input
              id="session-end"
              data-testid="session-end"
              name="endsAt"
              type="datetime-local"
              required
              min={startsAt() || '2000-01-01T00:00'}
              max="2100-01-01T00:00"
              value={endsAt()}
              onInput={(event) => setEndsAt(event.currentTarget.value)}
            />
          </Field>
        </div>
        <Field
          id="session-notes"
          label="Notes"
          error={failureForField(failure(), 'notes')}
          hint="Optional: gear, weather backups, meeting point."
        >
          <textarea
            id="session-notes"
            data-testid="session-notes"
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
            data-testid="session-save"
            disabled={saving()}
          >
            {saving() ? 'Saving…' : editing ? 'Save session' : 'Create session'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
