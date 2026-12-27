// DEV PREVIEW ONLY — AI-generated Higgsfield reference clips, NOT TS252 footage.
//
// Add a clip for a chapter by dropping files into ./reference-media (outside public/, served
// by the dev server at /reference/*) and adding one entry below, keyed by chapter id:
//   dusk | tapper | sap | shop | table | doorway
// `poster`, `startAt` and `position` (CSS object-position crop) are optional. Chapters without an entry keep their placeholder slate.
// This module is imported ONLY from lazy chunks guarded by import.meta.env.DEV, so production
// builds contain neither this data, the components that use it, nor the media.

export const referenceClips = {
  dusk: {
    alt: 'A palm-lined village road at dusk.',
    landscape: { src: '/reference/reel-landscape.mp4', poster: '/reference/dusk-poster-landscape.jpg', startAt: 0 },
    // The portrait clip opens on black; start from the visible palm-road portion.
    portrait: { src: '/reference/reel-portrait.mp4', poster: '/reference/dusk-poster-portrait.jpg', startAt: 1 },
  },
  tapper: {
    alt: 'A tapper climbing a coconut palm.',
    landscape: { src: '/reference/tapper-landscape.mp4', poster: '/reference/tapper-poster-landscape.jpg' },
    // Only a 16:9 clip exists, so mobile reuses it, cropped toward the trunk (`position`).
    // Replace with a real 9:16 file when available (brief §7: portrait crops are separate assets).
    portrait: { src: '/reference/tapper-landscape.mp4', poster: '/reference/tapper-poster-landscape.jpg', position: '58% 50%' },
  },
  sap: {
    alt: 'Close up: sap dripping from a cut stem into a clay pot.',
    landscape: { src: '/reference/sap-landscape.mp4', poster: '/reference/sap-poster-landscape.jpg' },
    // 16:9 only: mobile reuses it, cropped toward the drip and pot. Swap in a real 9:16 file later.
    portrait: { src: '/reference/sap-landscape.mp4', poster: '/reference/sap-poster-landscape.jpg', position: '72% 50%' },
  },
  shop: {
    alt: 'A slow sideways pan along a toddy-shop front with benches, an open door and a lantern.',
    landscape: { src: '/reference/shop-landscape.mp4', poster: '/reference/shop-poster-landscape.jpg' },
    // 16:9 only: mobile reuses it, cropped toward the door and lantern. Swap in a real 9:16 file later.
    portrait: { src: '/reference/shop-landscape.mp4', poster: '/reference/shop-poster-landscape.jpg', position: '60% 50%' },
  },
  table: {
    alt: 'Toddy poured from a bottle into a glass on a wooden table beside a plate of food.',
    landscape: { src: '/reference/table-landscape.mp4', poster: '/reference/table-poster-landscape.jpg' },
    // 16:9 only: mobile reuses it, cropped toward the glass and bottle. Swap in a real 9:16 file later.
    portrait: { src: '/reference/table-landscape.mp4', poster: '/reference/table-poster-landscape.jpg', position: '46% 50%' },
  },
  doorway: {
    alt: 'A door opens from darkness onto a wet New York street at night, with steam rising.',
    landscape: { src: '/reference/doorway-landscape.mp4', poster: '/reference/doorway-poster-landscape.jpg' },
    // 16:9 only: mobile reuses it, cropped toward the street. Swap in a real 9:16 file later.
    portrait: { src: '/reference/doorway-landscape.mp4', poster: '/reference/doorway-poster-landscape.jpg', position: '56% 50%' },
  },
};

export const clipFor = (chapterId, orientation) => {
  const entry = referenceClips[chapterId];
  return entry ? { ...entry[orientation], alt: entry.alt } : null;
};
