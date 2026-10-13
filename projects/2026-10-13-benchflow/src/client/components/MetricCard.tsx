/** @jsxImportSource preact */

export type MetricTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

export interface MetricCardProps {
  label: string;
  value: string | number;
  helper?: string;
  tone?: MetricTone;
}

export function MetricCard({ label, value, helper, tone = 'neutral' }: MetricCardProps) {
  return (
    <article class={`metric-card metric-card--${tone}`} data-tone={tone}>
      <h3 class="metric-label">{label}</h3>
      <p class="metric-value">{value}</p>
      {helper ? <p class="metric-helper">{helper}</p> : null}
    </article>
  );
}

export default MetricCard;
