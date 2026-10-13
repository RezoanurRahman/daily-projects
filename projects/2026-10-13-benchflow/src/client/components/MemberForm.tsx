import { useState } from 'preact/hooks';
import type { Certification, Member, MemberRole } from '../../shared/contracts';
import { createMember, readErrorMessage, readValidationFields, type NotifyHandler } from '../api';

export interface MemberFormProps {
  certifications: Certification[];
  onCancel: () => void;
  onCreated?: (member: Member) => void;
  onChanged?: () => void;
  onNotify?: NotifyHandler;
}

const MAX_CERTIFICATIONS = 5;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function focusFirstInvalidField(errors: Record<string, string>): void {
  const order = ['name', 'email', 'certificationIds'];
  for (const key of order) {
    if (!errors[key]) continue;
    if (key === 'certificationIds') {
      document
        .getElementById('member-certifications')
        ?.querySelector<HTMLInputElement>('input[type="checkbox"]')
        ?.focus();
      return;
    }
    document.getElementById(key === 'name' ? 'member-name' : 'member-email')?.focus();
    return;
  }
}

export default function MemberForm({
  certifications,
  onCancel,
  onCreated,
  onChanged,
  onNotify,
}: MemberFormProps) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<MemberRole>('member');
  const [certificationIds, setCertificationIds] = useState<string[]>([]);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function toggleCertification(id: string) {
    setCertificationIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );
  }

  function validate(): Record<string, string> {
    const errors: Record<string, string> = {};
    const trimmedName = name.trim();
    if (trimmedName.length < 2) {
      errors['name'] = 'Enter the member name (at least 2 characters).';
    } else if (trimmedName.length > 80) {
      errors['name'] = 'Keep the name to 80 characters or fewer.';
    }
    const trimmedEmail = email.trim();
    if (trimmedEmail === '') {
      errors['email'] = 'Enter an email address.';
    } else if (!EMAIL_PATTERN.test(trimmedEmail)) {
      errors['email'] = 'Enter a valid email address, for example name@example.com.';
    }
    if (certificationIds.length > MAX_CERTIFICATIONS) {
      errors['certificationIds'] = `Choose at most ${MAX_CERTIFICATIONS} certifications.`;
    }
    return errors;
  }

  async function submit() {
    setFormError(null);
    setSuccessMessage(null);
    const errors = validate();
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      focusFirstInvalidField(errors);
      setFormError('Please fix the highlighted fields before adding the member.');
      return;
    }
    setSubmitting(true);
    try {
      const member = await createMember({
        name: name.trim(),
        email: email.trim(),
        role,
        certificationIds,
      });
      setSuccessMessage(`${member.name} joined the workspace as a ${member.role}.`);
      onCreated?.(member);
      onChanged?.();
      onNotify?.('success', `${member.name} was added to the member roster.`);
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
      class="member-form"
      data-testid="member-form"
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
          <label for="member-name">Name</label>
          <input
            id="member-name"
            type="text"
            maxLength={80}
            value={name}
            aria-invalid={fieldErrors['name'] ? 'true' : 'false'}
            aria-describedby={fieldErrors['name'] ? 'member-name-error' : undefined}
            onInput={(event) => setName(event.currentTarget.value)}
          />
          {fieldErrors['name'] ? (
            <p class="form-error" id="member-name-error" role="alert">
              {fieldErrors['name']}
            </p>
          ) : null}
        </div>

        <div class="field">
          <label for="member-email">Email</label>
          <input
            id="member-email"
            type="email"
            value={email}
            aria-invalid={fieldErrors['email'] ? 'true' : 'false'}
            aria-describedby={fieldErrors['email'] ? 'member-email-error' : undefined}
            onInput={(event) => setEmail(event.currentTarget.value)}
          />
          {fieldErrors['email'] ? (
            <p class="form-error" id="member-email-error" role="alert">
              {fieldErrors['email']}
            </p>
          ) : null}
        </div>

        <div class="field">
          <label for="member-role">Role</label>
          <select
            id="member-role"
            value={role}
            onChange={(event) => setRole(event.currentTarget.value as MemberRole)}
          >
            <option value="member">Member</option>
            <option value="manager">Manager</option>
          </select>
        </div>
      </div>

      <fieldset class="field member-certifications" id="member-certifications">
        <legend>Certifications</legend>
        <p class="field-hint">
          Choose up to {MAX_CERTIFICATIONS} certifications. Expiry dates are recorded per member.
        </p>
        {certifications.length === 0 ? (
          <p>No certifications are configured in this workspace yet.</p>
        ) : (
          <ul class="list-stack">
            {certifications.map((certification) => (
              <li key={certification.id}>
                <label class="field-check">
                  <input
                    type="checkbox"
                    value={certification.id}
                    checked={certificationIds.includes(certification.id)}
                    aria-invalid={fieldErrors['certificationIds'] ? 'true' : 'false'}
                    aria-describedby={
                      fieldErrors['certificationIds'] ? 'member-certifications-error' : undefined
                    }
                    onChange={() => toggleCertification(certification.id)}
                  />
                  <span>
                    {certification.name}
                    <span class="field-hint"> — {certification.description}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {fieldErrors['certificationIds'] ? (
          <p class="form-error" id="member-certifications-error" role="alert">
            {fieldErrors['certificationIds']}
          </p>
        ) : null}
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
          {submitting ? 'Adding member…' : 'Add member'}
        </button>
      </div>
    </form>
  );
}
