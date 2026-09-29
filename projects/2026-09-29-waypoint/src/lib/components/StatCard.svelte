<script lang="ts">
  export let label: string;
  export let value: string;
  export let meta: string;
  export let accent: string;

  const ACCENT_ALIASES: Record<string, string> = {
    navy: 'ink',
    slate: 'ink',
    blue: 'sky',
    green: 'teal',
    orange: 'amber',
    red: 'coral'
  };

  const STYLESHEET_ACCENTS = new Set(['coral', 'amber', 'teal', 'sky', 'ink']);

  const ACCENT_COLORS: Record<string, string> = {
    coral: '#e2664e',
    amber: '#d99a2b',
    teal: '#2f8f83',
    sky: '#3d7fd6',
    ink: '#22303f',
    violet: '#7a6bd4',
    rose: '#d2537f'
  };

  function accentToken(input: string): string {
    const token = (input || '').trim().toLowerCase();
    return ACCENT_ALIASES[token] ?? token;
  }

  function accentColor(input: string): string {
    const token = (input || '').trim().toLowerCase();
    return (ACCENT_COLORS[token] ?? (input || '').trim()) || ACCENT_COLORS.ink;
  }

  $: token = accentToken(accent);
  $: accentClass = STYLESHEET_ACCENTS.has(token) ? `accent-${token}` : '';
  $: accentStyle = accentClass
    ? ''
    : `--accent: ${accentColor(accent)}; --stat-accent: ${accentColor(accent)}`;
</script>

<article class="stat-card {accentClass}" style={accentStyle || null}>
  <p class="stat-label">{label}</p>
  <p class="stat-value">{value}</p>
  <p class="stat-hint">{meta}</p>
</article>
