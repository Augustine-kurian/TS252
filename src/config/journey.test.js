import { describe, it, expect } from 'vitest';
import { chapters, chapterAt, localProgress } from './journeyConfig.js';
import { frameIndex } from '../components/journey/SequenceCanvas.jsx';
import { progressFor } from '../hooks/useScrollProgress.js';
import { detectStaticReason } from '../hooks/useLowPowerMode.js';

describe('journey config', () => {
  it('has six chapters covering 0–1 with no gaps', () => {
    expect(chapters).toHaveLength(6);
    expect(chapters[0].range[0]).toBe(0);
    expect(chapters.at(-1).range[1]).toBe(1);
    chapters.slice(1).forEach((c, i) => expect(c.range[0]).toBe(chapters[i].range[1]));
  });
  it('maps progress to chapters', () => {
    expect(chapterAt(0).id).toBe('dusk');
    expect(chapterAt(0.2).id).toBe('tapper');
    expect(chapterAt(1).id).toBe('doorway');
    expect(localProgress(chapters[1], 0.235)).toBeCloseTo(0.5, 1);
  });
  it('keeps draft copy flagged and all sequences placeholders', () => {
    chapters.forEach((c) => {
      expect(c.sequences.landscape.status).toBe('placeholder');
      expect(c.sequences.portrait.status).toBe('placeholder');
    });
  });
});
describe('engine helpers', () => {
  it('clamps frame index', () => {
    expect(frameIndex(0, 60)).toBe(0);
    expect(frameIndex(1, 60)).toBe(59);
  });
  it('computes scroll progress', () => {
    expect(progressFor({ top: 0, height: 3000 }, 1000)).toBe(0);
    expect(progressFor({ top: -1000, height: 3000 }, 1000)).toBe(0.5);
    expect(progressFor({ top: -5000, height: 3000 }, 1000)).toBe(1);
  });
  it('picks the static fallback reason', () => {
    expect(detectStaticReason({ reducedMotion: true })).toBe('reduced_motion');
    expect(detectStaticReason({ saveData: true })).toBe('save_data');
    expect(detectStaticReason({ deviceMemory: 2 })).toBe('low_memory');
    expect(detectStaticReason({ deviceMemory: 8 })).toBe(null);
  });
});
