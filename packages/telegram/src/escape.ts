/**
 * Escape text for Telegram MarkdownV2.
 * Reserved characters per https://core.telegram.org/bots/api#markdownv2-style:
 *   _ * [ ] ( ) ~ ` > # + - = | { } . !
 */
const RESERVED = /[_*\[\]()~`>#+\-=|{}.!]/g;

export function escapeMd(s: string | null | undefined): string {
  if (s == null) return '';
  return String(s).replace(RESERVED, '\\$&');
}

/** Format a number for MD (escapes the dot in decimals). */
export function fmtMag(mag: number | null | undefined): string {
  if (mag == null || !Number.isFinite(mag)) return 'N/A';
  return escapeMd(mag.toFixed(1));
}

export function fmtKm(km: number | null | undefined): string {
  if (km == null || !Number.isFinite(km)) return 'N/A';
  return escapeMd(`${Math.round(km)} km`);
}
