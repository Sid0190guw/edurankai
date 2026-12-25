/** Pure HEI v0.4 score rules. Public ranks must use the same complete, evidenced inputs. */
export interface HeiScoreDimension {
  id: string;
  title?: string;
  weightPercent: string | number | null | undefined;
}

export interface HeiDimensionScore {
  dimensionId: string;
  score: string | number | null | undefined;
  notes?: string | null;
}

export type HeiScoreResult =
  | { eligible: true; score: number; scoreText: string; covered: number; total: number }
  | { eligible: false; reason: string; missing: string[]; covered: number; total: number };

const WEIGHT_TOLERANCE = 0.01;

/** Only absolute HTTPS references are shown as evidence links on public profiles. */
export function normalizeHeiEvidenceUrl(value: string | null | undefined): string | null {
  const raw = (value || '').trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || !url.hostname || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * THE ONE PUBLIC LINE IN A SCORE NOTE. Both score writers store `notes` as
 *
 *   Evidence URL: https://...
 *   Editorial note: ...            (manual scoring)
 *   Internal reviewer note: ...    (accepted institutional submission)
 *
 * Only the first line is evidence, and only it may be shown publicly. An earlier version took every
 * https link anywhere in the text, so a URL typed into the editorial note, a field the form labels
 * internal, would have been published as evidence and counted towards the composite. Notes written
 * before this format have no evidence line: they publish nothing and are not eligible until the
 * dimension is scored again with an explicit evidence URL.
 */
const EVIDENCE_LINE = /^Evidence URL: (\S+)$/;
const NOTE_LABEL = /^(Editorial note|Internal reviewer note): /;

export function heiPublicEvidenceUrl(notes: string | null | undefined): string | null {
  const first = String(notes || '').split(/\r?\n/, 1)[0].trim();
  const m = EVIDENCE_LINE.exec(first);
  return m ? normalizeHeiEvidenceUrl(m[1]) : null;
}

/** The internal note alone, without the evidence line or its label, so re-saving never nests it. */
export function heiEditorialNote(notes: string | null | undefined): string {
  const text = String(notes || '');
  const lines = text.split(/\r?\n/);
  if (!EVIDENCE_LINE.test((lines[0] || '').trim())) return text.trim();
  return lines.slice(1).join('\n').replace(NOTE_LABEL, '').trim();
}

/** The stored form of a manually entered score note. */
export function formatHeiScoreNotes(evidenceUrl: string, editorialNote?: string | null): string {
  const note = String(editorialNote || '').trim();
  return 'Evidence URL: ' + evidenceUrl + (note ? '\nEditorial note: ' + note : '');
}

/**
 * A published composite requires every published dimension, valid 0-100 scores, at least one
 * public evidence URL per dimension, and weights that sum to 100. Missing data is never
 * renormalized into a deceptively complete score.
 */
export function computeHeiScore(
  dimensions: HeiScoreDimension[],
  scores: HeiDimensionScore[],
): HeiScoreResult {
  const total = dimensions.length;
  const missing: string[] = [];
  if (total === 0) {
    return { eligible: false, reason: 'No published dimensions are configured.', missing, covered: 0, total };
  }

  const totalWeight = dimensions.reduce((sum, dimension) => {
    const weight = Number(dimension.weightPercent);
    return sum + (Number.isFinite(weight) ? weight : 0);
  }, 0);
  const weightsValid = dimensions.every((dimension) => {
    const weight = Number(dimension.weightPercent);
    return Number.isFinite(weight) && weight >= 0;
  });
  if (!weightsValid || Math.abs(totalWeight - 100) > WEIGHT_TOLERANCE) {
    return {
      eligible: false,
      reason: 'Published dimension weights must be valid and total 100%.',
      missing,
      covered: 0,
      total,
    };
  }

  const byDimension = new Map<string, HeiDimensionScore>();
  for (const score of scores) {
    if (byDimension.has(score.dimensionId)) {
      return {
        eligible: false,
        reason: 'A dimension has more than one score record.',
        missing,
        covered: byDimension.size,
        total,
      };
    }
    byDimension.set(score.dimensionId, score);
  }

  let weightedSum = 0;
  for (const dimension of dimensions) {
    const row = byDimension.get(dimension.id);
    const score = row ? Number(row.score) : Number.NaN;
    const weight = Number(dimension.weightPercent);
    const evidence = row ? heiPublicEvidenceUrl(row.notes) : null;
    if (!row || !Number.isFinite(score) || score < 0 || score > 100 || !evidence) {
      missing.push(dimension.id);
      continue;
    }
    weightedSum += score * weight / 100;
  }

  if (missing.length > 0) {
    return {
      eligible: false,
      reason: 'Every published dimension needs a valid score and at least one HTTPS evidence reference.',
      missing,
      covered: total - missing.length,
      total,
    };
  }

  const score = Math.round((weightedSum + Number.EPSILON) * 100) / 100;
  return { eligible: true, score, scoreText: score.toFixed(2), covered: total, total };
}
