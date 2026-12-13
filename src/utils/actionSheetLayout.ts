/**
 * utils/actionSheetLayout.ts
 * ───────────────────────────
 * Where the long-press menu's pieces go: the reaction strip above the
 * message, the lifted message copy, and the action menu below it.
 *
 * When the menu doesn't fit below the message (e.g. the newest message at
 * the bottom of the chat), the whole group moves up until it does, as far as
 * the top of the screen allows. A message too tall for that gets the menu
 * pinned just above the bottom edge, over the lower part of the message.
 * All values are window coordinates, like the bubble's measureInWindow rect.
 */

/** Reaction strip's top, measured up from the message's top edge. */
export const REACTION_OFFSET = 64;
/** Space between the message's bottom edge and the menu. */
export const MENU_GAP = 16;
/** Kept clear at the top and bottom of the screen, inside the safe area. */
export const EDGE_MARGIN = 12;
/** The reaction strip never goes higher than this (clear of the chat header). */
const MIN_TOP = 60;

export interface ActionSheetLayoutInput {
  /** The pressed message bubble, from measureInWindow. */
  rect: { y: number; height: number };
  menuHeight: number;
  screenHeight: number;
  insets: { top: number; bottom: number };
}

export interface ActionSheetLayout {
  /** How far the message copy moves up from where the bubble is (≥ 0). */
  lift: number;
  reactionTop: number;
  menuTop: number;
}

export function layoutActionSheet({
  rect,
  menuHeight,
  screenHeight,
  insets,
}: ActionSheetLayoutInput): ActionSheetLayout {
  const top = Math.max(MIN_TOP, insets.top + EDGE_MARGIN);
  const bottom = screenHeight - insets.bottom - EDGE_MARGIN;

  // How far the menu would run past the bottom edge…
  const overflow = rect.y + rect.height + MENU_GAP + menuHeight - bottom;
  // …and how far the group can move up before the reaction strip hits the top.
  const room = rect.y - REACTION_OFFSET - top;
  const lift = Math.max(0, Math.min(overflow, room));

  const bubbleTop = rect.y - lift;
  const reactionTop = Math.max(top, bubbleTop - REACTION_OFFSET);
  const menuTop = Math.max(top, Math.min(bubbleTop + rect.height + MENU_GAP, bottom - menuHeight));
  return { lift, reactionTop, menuTop };
}
