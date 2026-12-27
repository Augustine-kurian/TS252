import { journeyCopy } from './content/journey.js';

// Sequence status (brief §7):
//   'placeholder' -> black slate: chapter, shot ID, "Original footage pending"
//   'reference'   -> frames shown with "Reference only — not TS252 footage"
//   'original'    -> shown normally
// Swap real footage in by changing status + pathPattern here only.
const seq = (shot, orientation, frameCount, width, alt) => ({
  id: `${shot}-${orientation}`,
  shot,
  orientation,
  pathPattern: `/sequences/${shot.toLowerCase()}-${orientation}/{n}.webp`,
  frameCount,
  width,
  status: 'placeholder',
  alt,
});

const chapter = (id, n, name, range, shot, sense, safeZone, motion, alt, frames) => ({
  id,
  n,
  name,
  range,
  shot,
  sense,
  safeZone,
  motion,
  copy: journeyCopy.chapters[id].text,
  sequences: {
    landscape: seq(shot, 'landscape', frames[0], 1600, alt),
    portrait: seq(shot, 'portrait', frames[1], 900, alt),
  },
});

export const chapters = [
  chapter('dusk', 1, 'Dusk', [0, 0.15], 'S1', 'Sight', 'bottom', 'push-in',
    'Placeholder for footage: palm silhouettes over a village road at dusk.', [60, 30]),
  chapter('tapper', 2, 'The tapper', [0.15, 0.32], 'S2', 'Sound', 'left', 'rise',
    'Placeholder for footage: a tapper climbing a coconut palm.', [75, 36]),
  chapter('sap', 3, 'The sap', [0.32, 0.48], 'S3', 'Touch', 'top', 'drip',
    'Placeholder for footage: sap dripping into a pot, close up.', [60, 30]),
  chapter('shop', 4, 'The shop', [0.48, 0.64], 'S4', 'Smell', 'bottom', 'pan',
    'Placeholder for footage: a toddy-shop front with sign, benches and a lamp.', [90, 45]),
  chapter('table', 5, 'The table', [0.64, 0.8], 'S5', 'Taste', 'right', 'pour',
    'Placeholder for footage: toddy poured into a glass beside tapioca and fish curry.', [75, 36]),
  chapter('doorway', 6, 'The doorway', [0.8, 1], 'S6', null, 'bottom', 'door',
    'Placeholder for footage: a door opening onto a New York street at night.', [60, 30]),
];

export const wrapperHeightVh = { desktop: 600, mobile: 450 };

export function chapterAt(progress) {
  const p = Math.min(Math.max(progress, 0), 1);
  const found = chapters.find((c) => p >= c.range[0] && p < c.range[1]);
  return found ?? chapters[chapters.length - 1];
}

export function localProgress(chapter, progress) {
  const [a, b] = chapter.range;
  return Math.min(Math.max((progress - a) / (b - a), 0), 1);
}
