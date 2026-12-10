/**
 * Group "system" lines ("Alice added Bob and Carol"). The server stores these
 * as plaintext JSON (membership is server-known anyway); this turns one into
 * a sentence. Pure + unit tested.
 */

import i18n from '../i18n';

interface SystemEvent {
  event?: unknown;
  actor_id?: unknown;
  actor_name?: unknown;
  target_ids?: unknown;
  target_names?: unknown;
  name?: unknown;
}

const str = (v: unknown, fallback = i18n.t('system.someone')) =>
  typeof v === 'string' && v.trim() ? v : fallback;

function joinNames(names: string[]): string {
  if (names.length === 0) return i18n.t('system.someoneLower');
  if (names.length === 1) return names[0];
  if (names.length === 2) return i18n.t('system.twoNames', { a: names[0], b: names[1] });
  if (names.length === 3) return i18n.t('system.threeNames', { a: names[0], b: names[1], c: names[2] });
  return i18n.t('system.manyNames', { a: names[0], b: names[1], count: names.length - 2 });
}

/** Display text for a system message payload, from `myUserId`'s point of view. */
export function describeSystemEvent(payload: string, myUserId: string | null): string {
  let e: SystemEvent;
  try {
    e = JSON.parse(payload) as SystemEvent;
  } catch {
    return i18n.t('system.groupUpdated');
  }
  if (!e || typeof e !== 'object') return i18n.t('system.groupUpdated');

  const actorIsMe = !!myUserId && e.actor_id === myUserId;
  const actor = actorIsMe ? i18n.t('system.you') : str(e.actor_name);
  const you = i18n.t('system.youLower');
  const ids = Array.isArray(e.target_ids) ? e.target_ids : [];
  const names = Array.isArray(e.target_names) ? e.target_names : [];
  const targets = ids.map((id, i) =>
    myUserId && id === myUserId ? you : str(names[i], i18n.t('system.someoneLower')),
  );
  // "you" reads better first: "Alice added you and Bob".
  targets.sort((a, b) => (a === you ? -1 : b === you ? 1 : 0));
  const groupName = typeof e.name === 'string' ? e.name : '';

  switch (e.event) {
    case 'group_created':
      return groupName
        ? i18n.t('system.createdNamed', { actor, name: groupName })
        : i18n.t('system.created', { actor });
    case 'members_added':
      return i18n.t('system.added', { actor, targets: joinNames(targets) });
    case 'member_removed':
      return i18n.t('system.removed', { actor, targets: joinNames(targets) });
    case 'member_left':
      return i18n.t('system.left', { actor });
    case 'renamed':
      return groupName
        ? i18n.t('system.renamedTo', { actor, name: groupName })
        : i18n.t('system.renamed', { actor });
    default:
      return i18n.t('system.groupUpdated');
  }
}
