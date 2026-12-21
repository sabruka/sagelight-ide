// The Factory's areas, the steps of the team's flow that work moves through, and where the owner put each one on the
// Factory's floor. Shared, so main checks a saved layout and the renderer draws it.

/** The Factory's areas, in the order work moves through them. */
export const FACTORY_STEPS = ['awaiting', 'development', 'qa', 'review', 'shipped'] as const;
export type FactoryStep = (typeof FACTORY_STEPS)[number];

/** A spot on the Factory's floor, as fractions of its width and height (0 to 1), so it holds when the window resizes. */
export interface FactoryPoint {
  x: number;
  y: number;
}

/** Each area's centre. */
export type FactoryLayout = Readonly<Record<FactoryStep, FactoryPoint>>;

/** A loose loop the flow walks round clockwise: along the top, down the right, back along the bottom. */
export const DEFAULT_FACTORY_LAYOUT: FactoryLayout = {
  awaiting: { x: 0.15, y: 0.24 },
  development: { x: 0.55, y: 0.21 },
  qa: { x: 0.85, y: 0.5 },
  review: { x: 0.55, y: 0.77 },
  shipped: { x: 0.16, y: 0.75 },
};
