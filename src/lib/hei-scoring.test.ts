import { describe, expect, it } from 'vitest';
import {
  computeHeiScore, formatHeiScoreNotes, heiEditorialNote, heiPublicEvidenceUrl, normalizeHeiEvidenceUrl,
} from './hei-scoring';

const dimensions = [
  { id: 'learning', weightPercent: 60 },
  { id: 'wellbeing', weightPercent: '40' },
];

describe('computeHeiScore', () => {
  it('computes a fixed-weight score when every published dimension has evidence', () => {
    expect(computeHeiScore(dimensions, [
      { dimensionId: 'learning', score: '80', notes: 'Evidence URL: https://example.org/learning' },
      { dimensionId: 'wellbeing', score: 70, notes: 'Evidence URL: https://example.org/wellbeing\nInternal reviewer note: checked' },
    ])).toEqual({ eligible: true, score: 76, scoreText: '76.00', covered: 2, total: 2 });
  });

  it('does not renormalize a partial score to 100', () => {
    const result = computeHeiScore(dimensions, [
      { dimensionId: 'learning', score: 100, notes: 'Evidence URL: https://example.org/learning' },
    ]);
    expect(result.eligible).toBe(false);
    if (!result.eligible) {
      expect(result.missing).toEqual(['wellbeing']);
      expect(result.reason).toContain('Every published dimension');
    }
  });

  it('rejects missing evidence, out-of-range scores and malformed weight totals', () => {
    expect(computeHeiScore(dimensions, [
      { dimensionId: 'learning', score: 80, notes: 'reviewed internally' },
      { dimensionId: 'wellbeing', score: 70, notes: 'Evidence URL: https://example.org/wellbeing' },
    ]).eligible).toBe(false);
    expect(computeHeiScore(dimensions, [
      { dimensionId: 'learning', score: 101, notes: 'Evidence URL: https://example.org/learning' },
      { dimensionId: 'wellbeing', score: 70, notes: 'Evidence URL: https://example.org/wellbeing' },
    ]).eligible).toBe(false);
    expect(computeHeiScore([{ id: 'learning', weightPercent: 80 }], [
      { dimensionId: 'learning', score: 80, notes: 'Evidence URL: https://example.org/learning' },
    ]).eligible).toBe(false);
  });

  it('does not count a link inside an internal note as evidence', () => {
    // The old notes field was labelled internal. A URL typed there is not a published source.
    const result = computeHeiScore(dimensions, [
      { dimensionId: 'learning', score: 80, notes: 'Evidence URL: https://example.org/learning' },
      { dimensionId: 'wellbeing', score: 70, notes: 'See https://intranet.example.org/draft for the draft' },
    ]);
    expect(result.eligible).toBe(false);
    if (!result.eligible) expect(result.missing).toEqual(['wellbeing']);
  });
});

describe('HEI evidence URL handling', () => {
  it('accepts only absolute HTTPS URLs without embedded credentials', () => {
    expect(normalizeHeiEvidenceUrl('https://example.org/report')).toBe('https://example.org/report');
    expect(normalizeHeiEvidenceUrl('http://example.org/report')).toBeNull();
    expect(normalizeHeiEvidenceUrl('https://user:pass@example.org/report')).toBeNull();
    expect(normalizeHeiEvidenceUrl('javascript:alert(1)')).toBeNull();
  });

  it('publishes only the evidence line, never a link from the note below it', () => {
    const notes = 'Evidence URL: https://example.org/a\nEditorial note: compare https://intranet.example.org/b';
    expect(heiPublicEvidenceUrl(notes)).toBe('https://example.org/a');
    expect(heiPublicEvidenceUrl('Source https://example.org/a')).toBeNull();
    expect(heiPublicEvidenceUrl('Evidence URL: http://example.org/a')).toBeNull();
    expect(heiPublicEvidenceUrl(null)).toBeNull();
  });

  it('gives back the internal note alone, so saving the form again does not nest it', () => {
    const once = formatHeiScoreNotes('https://example.org/a', 'checked twice');
    expect(once).toBe('Evidence URL: https://example.org/a\nEditorial note: checked twice');
    const shown = heiEditorialNote(once);
    expect(shown).toBe('checked twice');
    expect(formatHeiScoreNotes('https://example.org/a', shown)).toBe(once);
    expect(heiEditorialNote('Evidence URL: https://example.org/a\nInternal reviewer note: ok')).toBe('ok');
    expect(heiEditorialNote('an older free-text note')).toBe('an older free-text note');
    expect(formatHeiScoreNotes('https://example.org/a', '')).toBe('Evidence URL: https://example.org/a');
  });
});
