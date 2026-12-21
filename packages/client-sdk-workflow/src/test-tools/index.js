// Tools for testing and debugging the workflows: a pseudo-random runner,
// reproducible by seed, and the hooks it drives the SDK by. Kept off the main
// entry, as they pull in the mock API (the lorem plugin of the dev tool).
import ask from './scenarios/ask.js';

export { PrngRunner } from './runner.js';
export { default as TestablePlugin } from './testable.js';
export { VirtualClock } from './clock.js';
export { VirtualPage } from './page.js';
export { diff } from './diff.js';
export { pickWeighted } from './utils.js';
export * from './format.js';

export const scenarios = Object.freeze({ ask });
