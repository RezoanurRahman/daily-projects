import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Certification, Member, MemberRole, MemberStatus } from '../../shared/contracts';
import {
  getCertifications,
  getMembers,
  isAbortError,
  readErrorMessage,
  updateMemberStatus,
  type OperationalViewProps,
} from '../api';
import MemberForm from '../components/MemberForm';
import Modal from '../components/Modal';
import StatusBadge from '../components/StatusBadge';

type RoleFilter = 'all' | MemberRole;
type StatusFilter = 'all' | MemberStatus;

const ROLE_FILTER_OPTIONS: ReadonlyArray<{ value: RoleFilter; label: string }> = [
  { value: 'all', label: 'All roles' },
  { value: 'member', label: 'Member' },
  { value: 'manager', label: 'Manager' },
];

const STATUS_FILTER_OPTIONS: ReadonlyArray<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: 'All statuses' },
  { value: 'active', label: 'Active' },
  { value: 'suspended', label: 'Suspended' },
];

const expiryFormatter = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});
const joinedFormatter = new Intl.DateTimeFormat('en-US', { month: 'short', year: 'numeric' });

function formatDate(value: string | null): string {
  if (!value) return 'No expiry recorded';
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return value;
  return expiryFormatter.format(new Date(time));
}

function roleLabel(role: MemberRole): string {
  return role === 'manager' ? 'Manager' : 'Member';
}

export default function MembersView({
  refreshToken = 0,
  onChanged,
  onNotify,
}: OperationalViewProps) {
  const [members, setMembers] = useState<Member[]>([]);
  const [certifications, setCertifications] = useState<Certification[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<RoleFilter>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [formOpen, setFormOpen] = useState(false);
  const [confirmTarget, setConfirmTarget] = useState<Member | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [confirmError, setConfirmError] = useState<string | null>(null);
  const hasLoaded = useRef(false);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      if (!hasLoaded.current) setLoading(true);
      setLoadError(null);
      try {
        const [nextMembers, nextCertifications] = await Promise.all([
          getMembers({}, controller.signal),
          getCertifications(controller.signal),
        ]);
        hasLoaded.current = true;
        setMembers(nextMembers);
        setCertifications(nextCertifications);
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

  const filteredMembers = useMemo(() => {
    const query = search.trim().toLowerCase();
    return [...members]
      .filter((member) => {
        if (roleFilter !== 'all' && member.role !== roleFilter) return false;
        if (statusFilter !== 'all' && member.status !== statusFilter) return false;
        if (query === '') return true;
        return (
          member.name.toLowerCase().includes(query) || member.email.toLowerCase().includes(query)
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [members, search, roleFilter, statusFilter]);

  function requestStatusChange(member: Member) {
    setConfirmTarget(member);
    setConfirmError(null);
  }

  async function confirmStatusChange() {
    if (!confirmTarget) return;
    const nextStatus: MemberStatus = confirmTarget.status === 'active' ? 'suspended' : 'active';
    setConfirmBusy(true);
    setConfirmError(null);
    try {
      const updated = await updateMemberStatus(confirmTarget.id, nextStatus);
      setMembers((current) =>
        current.map((member) => (member.id === updated.id ? updated : member)),
      );
      onNotify?.(
        'success',
        nextStatus === 'suspended'
          ? `${updated.name} is now suspended and cannot create bookings.`
          : `${updated.name} is active again.`,
      );
      onChanged?.();
      setConfirmTarget(null);
    } catch (error) {
      const message = readErrorMessage(error);
      setConfirmError(message);
      onNotify?.('error', message);
    } finally {
      setConfirmBusy(false);
    }
  }

  function handleCreated(member: Member) {
    setFormOpen(false);
    setMembers((current) => {
      const others = current.filter((item) => item.id !== member.id);
      return [...others, member].sort((a, b) => a.name.localeCompare(b.name));
    });
    onChanged?.();
  }

  const suspendMode = confirmTarget?.status === 'active';

  return (
    <section class="view-stack" data-testid="view-members" aria-label="Members and certifications">
      <div class="section">
        <div class="section-header">
          <div>
            <h2>Member roster</h2>
            <p class="section-note">
              Active certification records decide who may reserve which machine. Suspending a member
              keeps their history but blocks new bookings.
            </p>
          </div>
          <div class="cluster">
            <button type="button" class="button button-primary" onClick={() => setFormOpen(true)}>
              Add member
            </button>
          </div>
        </div>

        <div class="panel">
          <div class="panel-header">
            <h2>Members</h2>
            <div class="panel-actions">
              <div class="field">
                <label for="member-search">Search members</label>
                <input
                  id="member-search"
                  type="search"
                  value={search}
                  placeholder="Name or email"
                  onInput={(event) => setSearch(event.currentTarget.value)}
                />
              </div>
              <div class="field">
                <label for="member-role-filter">Filter by role</label>
                <select
                  id="member-role-filter"
                  value={roleFilter}
                  onChange={(event) => setRoleFilter(event.currentTarget.value as RoleFilter)}
                >
                  {ROLE_FILTER_OPTIONS.map((option) => (
                    <option value={option.value} key={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
              <div class="field">
                <label for="member-status-filter">Filter by status</label>
                <select
                  id="member-status-filter"
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.currentTarget.value as StatusFilter)}
                >
                  {STATUS_FILTER_OPTIONS.map((option) => (
                    <option value={option.value} key={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {loading ? (
            <div class="loading-block" role="status">
              <span class="spinner" aria-hidden="true" />
              <span>Loading members and certifications…</span>
            </div>
          ) : null}

          {!loading && loadError ? (
            <div class="panel-body">
              <div class="alert alert-error" role="alert">
                <p class="alert-title">The member roster could not be loaded</p>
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

          {!loading && !loadError && filteredMembers.length === 0 ? (
            <div class="panel-body">
              <div class="empty-state">
                <h3>No members match</h3>
                <p>
                  {members.length === 0
                    ? 'The roster is empty. Add the first member to start certifying and booking.'
                    : 'Adjust the search or filters, or add a new member.'}
                </p>
                <button
                  type="button"
                  class="button button-primary"
                  onClick={() => setFormOpen(true)}
                >
                  Add member
                </button>
              </div>
            </div>
          ) : null}

          {!loading && !loadError && filteredMembers.length > 0 ? (
            <div class="table-wrap">
              <table class="data-table">
                <caption>Members with role, standing, certifications and booking counts.</caption>
                <thead>
                  <tr>
                    <th scope="col">Member</th>
                    <th scope="col">Role</th>
                    <th scope="col">Status</th>
                    <th scope="col">Certifications</th>
                    <th scope="col" class="num">
                      Bookings
                    </th>
                    <th scope="col">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredMembers.map((member) => (
                    <tr key={member.id} data-member-id={member.id} data-testid="member-row">
                      <td>
                        <strong>{member.name}</strong>
                        <br />
                        <span class="text-muted">{member.email}</span>
                        <br />
                        <span class="text-muted mono">
                          Joined {joinedFormatter.format(new Date(member.joinedAt))}
                        </span>
                      </td>
                      <td>{roleLabel(member.role)}</td>
                      <td>
                        <StatusBadge status={member.status} />
                      </td>
                      <td>
                        {member.certifications.length === 0 ? (
                          <span class="text-muted">No certifications</span>
                        ) : (
                          <ul class="stat-list">
                            {member.certifications.map((certification) => (
                              <li class="stat-row" key={certification.certificationId}>
                                <span class="stat-label">{certification.name}</span>
                                <span class="stat-value">
                                  {certification.valid ? 'Valid' : 'Expired'} ·{' '}
                                  {formatDate(certification.expiresOn)}
                                </span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                      <td class="num">{member.bookingCount}</td>
                      <td>
                        {member.status === 'active' ? (
                          <button
                            type="button"
                            class="button button-danger button-small"
                            onClick={() => requestStatusChange(member)}
                          >
                            Suspend
                          </button>
                        ) : (
                          <button
                            type="button"
                            class="button button-secondary button-small"
                            onClick={() => requestStatusChange(member)}
                          >
                            Reactivate
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </div>
      </div>

      {formOpen ? (
        <Modal
          title="Add member"
          description="Create a roster entry with a role and certification set. An email address may only be used once."
          wide
          onClose={() => setFormOpen(false)}
        >
          <MemberForm
            certifications={certifications}
            onCancel={() => setFormOpen(false)}
            onCreated={handleCreated}
            onChanged={onChanged}
            onNotify={onNotify}
          />
        </Modal>
      ) : null}

      {confirmTarget ? (
        <Modal
          title={suspendMode ? 'Suspend member?' : 'Reactivate member?'}
          description={
            suspendMode
              ? `${confirmTarget.name} will keep their history but cannot create new bookings while suspended.`
              : `${confirmTarget.name} will be able to create new bookings again.`
          }
          onClose={() => {
            if (!confirmBusy) setConfirmTarget(null);
          }}
        >
          {confirmError ? (
            <div class="form-error" role="alert">
              {confirmError}
            </div>
          ) : null}
          <div class="form-actions">
            <button
              type="button"
              class="button button-secondary"
              onClick={() => setConfirmTarget(null)}
              disabled={confirmBusy}
            >
              Cancel
            </button>
            <button
              type="button"
              class={suspendMode ? 'button button-danger' : 'button button-primary'}
              disabled={confirmBusy}
              aria-busy={confirmBusy ? 'true' : 'false'}
              onClick={() => {
                void confirmStatusChange();
              }}
            >
              {confirmBusy ? 'Updating…' : suspendMode ? 'Suspend member' : 'Reactivate member'}
            </button>
          </div>
        </Modal>
      ) : null}
    </section>
  );
}
