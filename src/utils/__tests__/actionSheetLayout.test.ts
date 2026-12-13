import {
  EDGE_MARGIN,
  layoutActionSheet,
  MENU_GAP,
  REACTION_OFFSET,
} from '../actionSheetLayout';

// A tall Android phone with 3-button navigation: status bar 40, nav bar 48.
const screen = { screenHeight: 900, insets: { top: 40, bottom: 48 } };
const bottomEdge = 900 - 48 - EDGE_MARGIN; // 840
const menuHeight = 300;

describe('layoutActionSheet', () => {
  it('leaves a message with room below it where it is (menu below, strip above)', () => {
    const l = layoutActionSheet({ ...screen, rect: { y: 200, height: 40 }, menuHeight });
    expect(l).toEqual({ lift: 0, reactionTop: 200 - REACTION_OFFSET, menuTop: 200 + 40 + MENU_GAP });
  });

  it('lifts the newest message at the bottom so the whole menu shows above the nav bar', () => {
    const l = layoutActionSheet({ ...screen, rect: { y: 760, height: 40 }, menuHeight });
    expect(l.lift).toBe(276);
    expect(l.menuTop).toBe(760 - 276 + 40 + MENU_GAP);
    expect(l.menuTop + menuHeight).toBe(bottomEdge);
    expect(l.reactionTop).toBe(760 - 276 - REACTION_OFFSET);
  });

  it('pins the menu above the bottom edge for a message too tall to lift enough', () => {
    const l = layoutActionSheet({ ...screen, rect: { y: 100, height: 700 }, menuHeight });
    expect(l.lift).toBe(0);
    expect(l.menuTop + menuHeight).toBe(bottomEdge);
    expect(l.reactionTop).toBe(60);
  });

  it('never puts the strip under the header or the menu past the bottom edge', () => {
    for (let y = 0; y <= 880; y += 20) {
      for (const height of [30, 120, 400, 800]) {
        const l = layoutActionSheet({ ...screen, rect: { y, height }, menuHeight });
        expect(l.lift).toBeGreaterThanOrEqual(0);
        expect(l.reactionTop).toBeGreaterThanOrEqual(60);
        expect(l.menuTop).toBeGreaterThanOrEqual(60);
        expect(l.menuTop + menuHeight).toBeLessThanOrEqual(bottomEdge);
      }
    }
  });

  it('keeps clear of a tall status bar / notch', () => {
    const l = layoutActionSheet({
      screenHeight: 900,
      insets: { top: 59, bottom: 34 },
      rect: { y: 80, height: 40 },
      menuHeight,
    });
    expect(l.reactionTop).toBe(59 + EDGE_MARGIN);
  });
});
