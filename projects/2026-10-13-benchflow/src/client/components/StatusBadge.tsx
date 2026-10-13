export type StatusTone = 'success' | 'warn' | 'danger' | 'info' | 'progress' | 'neutral';

const STATUS_LABELS: Record<string, string> = {
  requested: 'Requested',
  confirmed: 'Confirmed',
  checked_in: 'Checked in',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No-show',
  active: 'Active',
  suspended: 'Suspended',
  available: 'Available',
  maintenance: 'In maintenance',
  retired: 'Retired',
  scheduled: 'Scheduled',
  low_stock: 'Reorder soon',
  out_of_stock: 'Out of stock',
  in_stock: 'In stock',
};

const STATUS_TONES: Record<string, StatusTone> = {
  requested: 'info',
  confirmed: 'progress',
  checked_in: 'progress',
  completed: 'success',
  cancelled: 'neutral',
  no_show: 'danger',
  active: 'success',
  suspended: 'warn',
  available: 'success',
  maintenance: 'warn',
  retired: 'neutral',
  scheduled: 'info',
  low_stock: 'warn',
  out_of_stock: 'danger',
  in_stock: 'success',
};

export function statusLabel(status: string): string {
  const known = STATUS_LABELS[status];
  if (known) return known;
  const words = status.replace(/[_-]+/g, ' ').trim();
  if (words === '') return 'Unknown';
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function statusTone(status: string): StatusTone {
  return STATUS_TONES[status] ?? 'neutral';
}

export interface StatusBadgeProps {
  status: string;
  label?: string;
  tone?: StatusTone;
  class?: string;
}

export default function StatusBadge({ status, label, tone, class: className }: StatusBadgeProps) {
  const resolvedTone = tone ?? statusTone(status);
  const text = label ?? statusLabel(status);
  const classes = ['status-badge', `status-${status}`, `tone-${resolvedTone}`];
  if (className) classes.push(className);
  return (
    <span class={classes.join(' ')} data-status={status} title={text}>
      {text}
    </span>
  );
}
