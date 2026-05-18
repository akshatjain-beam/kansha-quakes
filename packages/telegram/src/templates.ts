import { escapeMd, fmtMag, fmtKm } from './escape.js';

export interface AlertEqContext {
  id: string;
  mag: number | null;
  place: string | null;
  time: Date;
  depthKm: number | null;
  alert: string | null;
  felt: number | null;
  url: string | null;
}

const PAGER_EMOJI: Record<string, string> = {
  green: '🟢',
  yellow: '🟡',
  orange: '🟠',
  red: '🔴',
};

function magEmoji(mag: number | null): string {
  if (mag == null) return '⚪';
  if (mag >= 7) return '🔴';
  if (mag >= 6) return '🟠';
  if (mag >= 5) return '🟡';
  if (mag >= 4) return '🟢';
  return '⚪';
}

function severityEmoji(eq: AlertEqContext): string {
  if (eq.alert && PAGER_EMOJI[eq.alert]) return PAGER_EMOJI[eq.alert]!;
  return magEmoji(eq.mag);
}

function relativeTime(eventMs: number, nowMs: number): string {
  const sec = Math.max(0, Math.round((nowMs - eventMs) / 1000));
  if (sec < 60) return 'just now';
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} minute${min === 1 ? '' : 's'} ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} hour${hr === 1 ? '' : 's'} ago`;
  const day = Math.round(hr / 24);
  return `${day} day${day === 1 ? '' : 's'} ago`;
}

function toUtcString(d: Date): string {
  return d
    .toISOString()
    .replace('T', ' ')
    .replace(/\.\d+Z$/, ' UTC');
}

export interface BuildTemplateOpts {
  baseUrl: string;
  nowMs?: number;
}

export function highSeverityGlobalMessage(
  eq: AlertEqContext,
  opts: BuildTemplateOpts,
): string {
  const now = opts.nowMs ?? Date.now();
  const emoji = severityEmoji(eq);
  const lines = [
    `${emoji} *M${fmtMag(eq.mag)} earthquake* — High severity`,
    `📍 ${escapeMd(eq.place ?? 'Unknown location')}`,
    `🕒 ${escapeMd(relativeTime(eq.time.getTime(), now))} \\(${escapeMd(toUtcString(eq.time))}\\)`,
  ];

  const meta: string[] = [];
  if (eq.depthKm != null) meta.push(`Depth: ${fmtKm(eq.depthKm)}`);
  if (eq.alert) meta.push(`PAGER: ${escapeMd(eq.alert)}`);
  if (eq.felt != null) meta.push(`Felt by ${escapeMd(String(eq.felt))}`);
  if (meta.length) lines.push(meta.join(' · '));

  const usgs = eq.url ? `[USGS details](${eq.url})` : '';
  const dash = `[Open dashboard](${opts.baseUrl}/?focus=${encodeURIComponent(eq.id)})`;
  lines.push(`🔗 ${[usgs, dash].filter(Boolean).join(' · ')}`);

  return lines.join('\n');
}

export interface LocationContext {
  id: string;
  name: string;
  thresholdMag: number;
  radiusKm: number;
}

export function highSeverityLocationMessage(
  eq: AlertEqContext,
  loc: LocationContext,
  distanceKm: number,
  opts: BuildTemplateOpts,
): string {
  const now = opts.nowMs ?? Date.now();
  const emoji = severityEmoji(eq);
  return [
    `${emoji} *M${fmtMag(eq.mag)} near "${escapeMd(loc.name)}"* \\(${fmtKm(distanceKm)} away\\)`,
    `🕒 ${escapeMd(relativeTime(eq.time.getTime(), now))} · Depth: ${fmtKm(eq.depthKm ?? 0)}`,
    `This crossed your threshold \\(M ≥ ${escapeMd(loc.thresholdMag.toFixed(1))} within ${fmtKm(loc.radiusKm)}\\)\\.`,
    `🔗 ${eq.url ? `[USGS](${eq.url}) · ` : ''}[Dashboard](${opts.baseUrl}/locations/${encodeURIComponent(loc.id)})`,
  ].join('\n');
}

export interface SwarmContext {
  countWithin30min: number;
  centroidLat: number;
  centroidLon: number;
  largestMag: number;
  smallestMag: number;
  placeHint: string | null;
}

export function swarmMessage(s: SwarmContext, opts: BuildTemplateOpts): string {
  const where = s.placeHint
    ? `near ${escapeMd(s.placeHint)}`
    : `near \\(${escapeMd(s.centroidLat.toFixed(2))}°, ${escapeMd(s.centroidLon.toFixed(2))}°\\)`;
  return [
    `⚠️ *Earthquake swarm detected*`,
    `${escapeMd(String(s.countWithin30min))} events in the last 30 minutes within 200 km ${where}`,
    `Largest: M${fmtMag(s.largestMag)} · Smallest: M${fmtMag(s.smallestMag)}`,
    `🔗 [Open cluster on dashboard](${opts.baseUrl}/?cluster=${s.centroidLat.toFixed(2)},${s.centroidLon.toFixed(2)})`,
  ].join('\n');
}

export function sourceSilenceMessage(
  lastSuccessAt: Date | null,
  ageMin: number,
  opts: BuildTemplateOpts,
): string {
  const last = lastSuccessAt ? toUtcString(lastSuccessAt) : 'never (since boot)';
  return [
    `🟡 *Ingestion alert*: USGS feed has not been polled successfully in ${escapeMd(String(ageMin))} minutes\\.`,
    `Last successful poll: ${escapeMd(last)}\\.`,
    `We are continuing to retry\\. Risk scores may be stale\\.`,
    `🔗 [System Health](${opts.baseUrl}/health)`,
  ].join('\n');
}

// --- Daily summary ---------------------------------------------------------

export interface SummarySection {
  totalEvents: number;
  bands: { label: string; count: number }[];
  topRegions: { name: string; count: number }[];
  alertsFired: { kind: string; count: number }[];
  riskScores: { name: string; score: number }[];
  health: {
    pollSuccessRate: number; // 0..1
    pollFailures: number;
    silenceAlerts: number;
  };
  windowLabel: string;
}

export function dailySummaryMessage(s: SummarySection, opts: BuildTemplateOpts): string {
  const lines: string[] = [];
  lines.push(`📊 *Daily Earthquake Summary* — ${escapeMd(s.windowLabel)}`);
  lines.push('');

  lines.push(`*Total events:* ${escapeMd(String(s.totalEvents))}`);
  lines.push('');

  if (s.bands.length) {
    lines.push(`*By magnitude:*`);
    const max = Math.max(1, ...s.bands.map((b) => b.count));
    for (const b of s.bands) {
      const barLen = Math.round((b.count / max) * 10);
      const bar = '▆'.repeat(Math.max(barLen, b.count > 0 ? 1 : 0));
      lines.push(`  ${escapeMd(b.label.padEnd(5))} ${escapeMd(String(b.count).padStart(4))} ${bar}`);
    }
    lines.push('');
  }

  if (s.topRegions.length) {
    lines.push(`*Top 3 active regions:*`);
    s.topRegions.slice(0, 3).forEach((r, i) => {
      lines.push(`  ${i + 1}\\. ${escapeMd(r.name)} — ${escapeMd(String(r.count))} events`);
    });
    lines.push('');
  }

  lines.push(`*Alerts fired:*`);
  if (s.alertsFired.length === 0) {
    lines.push(`  none`);
  } else {
    for (const a of s.alertsFired) {
      lines.push(`  • ${escapeMd(a.kind)}: ${escapeMd(String(a.count))}`);
    }
  }
  lines.push('');

  if (s.riskScores.length) {
    lines.push(`*Your locations \\(risk now\\):*`);
    for (const r of s.riskScores) {
      lines.push(`  • ${escapeMd(r.name)}: ${escapeMd(r.score.toFixed(0))}/100`);
    }
    lines.push('');
  }

  lines.push(`*System health:*`);
  lines.push(
    `  Poll success: ${escapeMd(((s.health.pollSuccessRate || 0) * 100).toFixed(1))}%`,
  );
  lines.push(`  Failures: ${escapeMd(String(s.health.pollFailures))}`);
  lines.push(`  Silence alerts: ${escapeMd(String(s.health.silenceAlerts))}`);
  lines.push('');
  lines.push(`🔗 [Open dashboard](${opts.baseUrl}/)`);

  return lines.join('\n');
}

export function welcomeMessage(opts: BuildTemplateOpts): string {
  return [
    `👋 *Welcome to Kansha Quake Monitor*`,
    ``,
    `You will receive:`,
    `• Real\\-time alerts for high\\-severity quakes \\(M ≥ 5 globally, or M ≥ 4 within 500 km of your saved locations\\)`,
    `• Earthquake swarm warnings`,
    `• Source\\-silence notifications if our ingestion stalls`,
    `• A daily summary at 09:00 UTC \\(use /timezone to change\\)`,
    ``,
    `*Commands:*`,
    `  /risk — current risk score for your saved locations`,
    `  /health — ingestion system health`,
    `  /mute \\<hours\\> — pause alerts`,
    `  /timezone \\<IANA\\> — e\\.g\\. Asia/Kolkata`,
    `  /stop — unsubscribe`,
    `  /help — this list`,
    ``,
    `🔗 [Open the dashboard](${opts.baseUrl}/) to add up to 3 locations\\.`,
  ].join('\n');
}
