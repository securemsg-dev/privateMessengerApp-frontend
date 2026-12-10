/**
 * Chat-header presence text. Pure + unit tested.
 *
 * The server sends {online, last_seen}; a hidden or blocked peer arrives as
 * online=false with last_seen=null, which renders as nothing at all (we never
 * claim "offline" for someone who chose to hide it).
 */

import i18n from '../i18n';

export interface PeerPresence {
  userId: string;
  online: boolean;
  /** ISO timestamp, or null when unknown/hidden. */
  lastSeen: string | null;
}

const pad = (n: number) => n.toString().padStart(2, '0');
const hhmm = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/** Returns "" when there's nothing to show. */
export function formatPresence(p: PeerPresence | null | undefined, now: Date = new Date()): string {
  if (!p) return '';
  if (p.online) return i18n.t('presence.online');
  if (!p.lastSeen) return '';
  const seen = new Date(p.lastSeen);
  if (Number.isNaN(seen.getTime())) return '';

  const diffMin = Math.floor((now.getTime() - seen.getTime()) / 60000);
  if (diffMin < 1) return i18n.t('presence.justNow');
  if (diffMin < 60) return i18n.t('presence.minutesAgo', { count: diffMin });
  if (sameDay(seen, now)) return i18n.t('presence.today', { time: hhmm(seen) });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (sameDay(seen, yesterday)) return i18n.t('presence.yesterday', { time: hhmm(seen) });
  const date = seen.toLocaleDateString(i18n.language, {
    month: 'short',
    day: 'numeric',
    ...(seen.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
  return i18n.t('presence.onDate', { date });
}
