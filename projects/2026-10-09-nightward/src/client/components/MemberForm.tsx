import { createSignal, type JSX } from 'solid-js';
import type { Member } from '../../shared/contracts';
import { createMember, type MemberInput } from '../api';
import { failureForField, failureFrom, type FormFailure } from '../errors';
import { Dialog } from './Dialog';
import { Field, FormErrorAlert } from './Bits';

export interface MemberFormProps {
  onCancel: () => void;
  onSaved: (member: Member) => void;
}

export function MemberForm(props: MemberFormProps): JSX.Element {
  const [name, setName] = createSignal('');
  const [callsign, setCallsign] = createSignal('');
  const [role, setRole] = createSignal('observer');
  const [saving, setSaving] = createSignal(false);
  const [failure, setFailure] = createSignal<FormFailure | null>(null);

  async function save(event: SubmitEvent): Promise<void> {
    event.preventDefault();
    if (saving()) return;
    setFailure(null);

    const nameValue = name().trim();
    const callsignValue = callsign().trim();
    const roleValue = role().trim();
    const details = [];
    if (nameValue.length < 2)
      details.push({ field: 'name', message: 'Use at least 2 characters.' });
    if (callsignValue.length < 2)
      details.push({ field: 'callsign', message: 'Use at least 2 characters.' });
    if (roleValue.length === 0) details.push({ field: 'role', message: 'Add a club role.' });
    if (details.length > 0) {
      setFailure({ message: 'Some details still need attention.', details });
      return;
    }

    const input: MemberInput = { name: nameValue, callsign: callsignValue, role: roleValue };
    setSaving(true);
    try {
      const saved = await createMember(input);
      props.onSaved(saved);
    } catch (error) {
      setFailure(failureFrom(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog
      title="Add a member"
      description="Members can be assigned targets on any session."
      onClose={props.onCancel}
    >
      <form
        class="form"
        data-testid="member-form"
        aria-busy={saving()}
        onSubmit={(event) => void save(event)}
      >
        <FormErrorAlert failure={failure()} />
        <div class="form__grid">
          <Field id="member-name" label="Name" error={failureForField(failure(), 'name')}>
            <input
              id="member-name"
              data-testid="member-name"
              name="name"
              type="text"
              required
              minlength={2}
              maxlength={60}
              autofocus
              value={name()}
              onInput={(event) => setName(event.currentTarget.value)}
            />
          </Field>
          <Field
            id="member-callsign"
            label="Callsign"
            error={failureForField(failure(), 'callsign')}
            hint="Short handle used on the schedule."
          >
            <input
              id="member-callsign"
              data-testid="member-callsign"
              name="callsign"
              type="text"
              required
              minlength={2}
              maxlength={24}
              value={callsign()}
              onInput={(event) => setCallsign(event.currentTarget.value)}
            />
          </Field>
          <Field
            id="member-role"
            label="Role"
            error={failureForField(failure(), 'role')}
            hint="For example: observer, lead, guest."
          >
            <input
              id="member-role"
              data-testid="member-role"
              name="role"
              type="text"
              required
              maxlength={40}
              value={role()}
              onInput={(event) => setRole(event.currentTarget.value)}
            />
          </Field>
        </div>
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
            data-testid="member-save"
            disabled={saving()}
          >
            {saving() ? 'Saving…' : 'Add member'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
