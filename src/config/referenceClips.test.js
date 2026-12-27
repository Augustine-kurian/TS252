import { describe, it, expect } from 'vitest';
import { referenceClips, clipFor } from './referenceClips.js';
import { chapters } from './journeyConfig.js';

describe('reference clips (dev-only)', () => {
  it('only references real chapter ids', () => {
    const ids = chapters.map((c) => c.id);
    Object.keys(referenceClips).forEach((k) => expect(ids).toContain(k));
  });
  it('every clip has landscape + portrait sources served from /reference/ and an alt', () => {
    Object.entries(referenceClips).forEach(([id, e]) => {
      expect(e.alt, id).toBeTruthy();
      ['landscape', 'portrait'].forEach((o) => expect(e[o].src, `${id} ${o}`).toMatch(/^\/reference\/.+\.mp4$/));
    });
  });
  it('returns null for unknown chapters, and covers all six chapters today', () => {
    expect(clipFor('not-a-chapter', 'landscape')).toBeNull();
    chapters.forEach((c) => expect(clipFor(c.id, 'landscape')?.src, c.id).toBeTruthy());
    expect(clipFor('dusk', 'portrait').startAt).toBe(1);
  });
});
