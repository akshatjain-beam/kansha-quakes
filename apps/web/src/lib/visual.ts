/**
 * Marker visual encoding shared by map and table.
 *
 * - Color by USGS PAGER alert when present (expert-graded impact);
 *   fall back to a magnitude scale.
 * - Size = magnitude (logarithmic of energy).
 */
export const PAGER_COLOR: Record<string, string> = {
  green: '#22c55e',
  yellow: '#eab308',
  orange: '#f97316',
  red: '#ef4444',
};

export function magColor(mag: number | null, alert: string | null): string {
  if (alert && PAGER_COLOR[alert]) return PAGER_COLOR[alert]!;
  if (mag == null) return '#94a3b8';
  if (mag >= 7) return '#dc2626';
  if (mag >= 6) return '#f97316';
  if (mag >= 5) return '#eab308';
  if (mag >= 4) return '#22c55e';
  if (mag >= 3) return '#38bdf8';
  return '#64748b';
}

export function magRadius(mag: number | null): number {
  if (mag == null) return 4;
  // Visual scale: small for M0-2, big for M7+
  return Math.min(28, 4 + (mag * mag) / 2);
}

export function magBadge(mag: number | null): string {
  if (mag == null) return 'N/A';
  return mag.toFixed(1);
}

export function relativeTime(d: Date | string, now = Date.now()): string {
  const t = typeof d === 'string' ? new Date(d).getTime() : d.getTime();
  const sec = Math.max(0, Math.round((now - t) / 1000));
  if (sec < 60) return `${sec}s`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h`;
  const day = Math.round(hr / 24);
  return `${day}d`;
}
