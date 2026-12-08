/**
 * Whether a pointer position lies far outside the window. On the owner's Mac, Chromium interleaves the real mouse
 * moves over an element with trusted leaves about 900 px above the window while the pointer stays put; those cleared
 * hover state (CSS :hover too), so hover-only UI flickered and vanished. A real exit lands near an edge.
 */
const STRAY_PX = 100;
export const isStrayPointer = (x: number, y: number): boolean =>
  x < -STRAY_PX || y < -STRAY_PX || x > window.innerWidth + STRAY_PX || y > window.innerHeight + STRAY_PX;

/** Whether a point lies inside an element's box. */
export const isInside = (element: Element, x: number, y: number): boolean => {
  const box = element.getBoundingClientRect();
  return x >= box.left && x < box.right && y >= box.top && y < box.bottom;
};
