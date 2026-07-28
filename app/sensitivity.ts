/**
 * Pure VALORANT sensitivity recommendation logic.
 *
 * eDPI is DPI × in-game sensitivity. The scoring model intentionally uses
 * several observable signals instead of treating the fastest round as best:
 * accuracy, acquisition time, cursor-path efficiency, and overshoot.
 */

export interface SensitivityCandidateSample {
  id?: string;
  sensitivity: number;
  hits: number;
  targets: number;
  averageAcquireMs: number;
  pathEfficiency?: number;
  overshootRate?: number;
  overshoots?: number;
}

export interface SensitivityRecommendationInput {
  dpi: number;
  currentSensitivity: number;
  samples: readonly SensitivityCandidateSample[];
}

export interface NormalizedSensitivitySample {
  id: string;
  sensitivity: number;
  eDpi: number;
  hits: number;
  targets: number;
  averageAcquireMs: number;
  pathEfficiency: number;
  overshootRate: number;
  metricCompleteness: number;
  sourceIndex: number;
}

export interface NormalizedSensitivityInput {
  dpi: number;
  currentSensitivity: number;
  currentEDpi: number;
  samples: NormalizedSensitivitySample[];
  warnings: string[];
}

export interface SensitivityCandidateScore {
  rank: number;
  sensitivity: number;
  eDpi: number;
  hits: number;
  targets: number;
  accuracy: number;
  averageAcquireMs: number;
  pathEfficiency: number;
  overshootRate: number;
  rounds: number;
  score: number;
  score01: number;
}

export interface SensitivityRange {
  min: number;
  max: number;
  minEDpi: number;
  maxEDpi: number;
}

export type SensitivityConfidenceLabel = "low" | "medium" | "high";

export interface SensitivityRecommendation {
  dpi: number;
  currentSensitivity: number;
  currentEDpi: number;
  recommendedSensitivity: number;
  recommendedEDpi: number;
  adjustmentPercent: number;
  range: SensitivityRange;
  confidence: number;
  confidenceLabel: SensitivityConfidenceLabel;
  sampleCount: number;
  candidateCount: number;
  bestCandidate: SensitivityCandidateScore | null;
  rankedCandidates: SensitivityCandidateScore[];
  reasons: string[];
  warnings: string[];
}

export interface SensitivityTestPlanInput {
  dpi: number;
  currentSensitivity: number;
  /** Clamped to 3..5. */
  rounds?: number;
  /** Same seed produces the same test order. */
  seed?: number;
  /** Fractional distance from baseline, clamped to 8%..35%. */
  spread?: number;
}

export interface SensitivityTestCandidate {
  id: string;
  order: number;
  sensitivity: number;
  eDpi: number;
  relativeToBaseline: number;
  label: "slower" | "baseline" | "faster";
}

export interface SensitivityTestPlan {
  dpi: number;
  baselineSensitivity: number;
  baselineEDpi: number;
  rounds: number;
  seed: number;
  candidates: SensitivityTestCandidate[];
}

const FALLBACK_DPI = 800;
const FALLBACK_SENSITIVITY = 0.35;
const MIN_DPI = 100;
const MAX_DPI = 6400;
const MIN_SENSITIVITY = 0.01;
const MAX_SENSITIVITY = 10;
const MIN_TEST_EDPI = 40;
const MAX_TEST_EDPI = 1600;

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function round(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  const result = Math.round(value * factor) / factor;
  return Object.is(result, -0) ? 0 : result;
}

function normalizeRatio(
  value: unknown,
  fallback: number,
): { value: number; supplied: boolean } {
  if (!isFiniteNumber(value)) return { value: fallback, supplied: false };
  const asRatio = Math.abs(value) > 1 ? value / 100 : value;
  return { value: clamp(asRatio, 0, 1), supplied: true };
}

function safeDpi(value: unknown, warnings?: string[]): number {
  if (!isFiniteNumber(value) || value <= 0) {
    warnings?.push(`DPI 无效，已使用默认值 ${FALLBACK_DPI}。`);
    return FALLBACK_DPI;
  }
  const normalized = Math.round(clamp(value, MIN_DPI, MAX_DPI));
  if (normalized !== Math.round(value)) {
    warnings?.push(`DPI 已限制在 ${MIN_DPI}–${MAX_DPI}。`);
  }
  return normalized;
}

function safeSensitivity(
  value: unknown,
  fallback: number,
  warnings?: string[],
  context = "当前灵敏度",
): number {
  if (!isFiniteNumber(value) || value <= 0) {
    warnings?.push(`${context}无效，已使用 ${round(fallback, 3)}。`);
    return fallback;
  }
  const normalized = clamp(value, MIN_SENSITIVITY, MAX_SENSITIVITY);
  if (normalized !== value) {
    warnings?.push(
      `${context}已限制在 ${MIN_SENSITIVITY}–${MAX_SENSITIVITY}。`,
    );
  }
  return round(normalized, 4);
}

function sensitivityBoundsForDpi(dpi: number): {
  minimum: number;
  maximum: number;
} {
  const rawMinimum = Math.max(MIN_SENSITIVITY, MIN_TEST_EDPI / dpi);
  const rawMaximum = Math.min(MAX_SENSITIVITY, MAX_TEST_EDPI / dpi);
  return {
    // VALORANT's editor uses three decimal places. Rounding inward prevents a
    // displayed boundary value from crossing the eDPI guard by a fraction.
    minimum: Math.ceil(rawMinimum * 1000) / 1000,
    maximum: Math.floor(rawMaximum * 1000) / 1000,
  };
}

function stableId(value: unknown, index: number): string {
  if (typeof value !== "string") return `sample-${index + 1}`;
  const id = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return id || `sample-${index + 1}`;
}

/**
 * Sanitizes UI/test data without mutating it. Structurally unusable rounds are
 * omitted and described in warnings; incomplete optional metrics receive
 * conservative neutral values.
 */
export function normalizeSensitivityInput(
  input: SensitivityRecommendationInput,
): NormalizedSensitivityInput {
  const warnings: string[] = [];
  const dpi = safeDpi(input?.dpi, warnings);
  const rawCurrentSensitivity = safeSensitivity(
    input?.currentSensitivity,
    FALLBACK_SENSITIVITY,
    warnings,
  );
  const bounds = sensitivityBoundsForDpi(dpi);
  const currentSensitivity = round(
    clamp(rawCurrentSensitivity, bounds.minimum, bounds.maximum),
    4,
  );
  if (currentSensitivity !== rawCurrentSensitivity) {
    warnings.push(
      `当前 eDPI 过于极端，已将计算基准限制为 ${MIN_TEST_EDPI}–${MAX_TEST_EDPI} eDPI。`,
    );
  }
  const rawSamples = Array.isArray(input?.samples)
    ? input.samples.slice(0, 50)
    : [];
  if (!Array.isArray(input?.samples)) {
    warnings.push("候选测试数据缺失。");
  } else if (input.samples.length > 50) {
    warnings.push("只使用前 50 个候选回合，避免异常数据影响结果。");
  }

  const samples: NormalizedSensitivitySample[] = [];
  for (let sourceIndex = 0; sourceIndex < rawSamples.length; sourceIndex += 1) {
    const sample = rawSamples[sourceIndex];
    if (!sample || typeof sample !== "object") {
      warnings.push(`第 ${sourceIndex + 1} 回合格式无效，已忽略。`);
      continue;
    }
    if (!isFiniteNumber(sample.sensitivity) || sample.sensitivity <= 0) {
      warnings.push(`第 ${sourceIndex + 1} 回合灵敏度无效，已忽略。`);
      continue;
    }
    if (!isFiniteNumber(sample.targets) || sample.targets <= 0) {
      warnings.push(`第 ${sourceIndex + 1} 回合目标数无效，已忽略。`);
      continue;
    }

    const sensitivity = round(
      clamp(sample.sensitivity, bounds.minimum, bounds.maximum),
      4,
    );
    if (sensitivity !== round(sample.sensitivity, 4)) {
      warnings.push(
        `第 ${sourceIndex + 1} 回合灵敏度已限制在 ${round(bounds.minimum, 4)}–${round(bounds.maximum, 4)}。`,
      );
    }
    const targets = Math.round(clamp(sample.targets, 1, 1000));
    const hits = Math.round(
      clamp(isFiniteNumber(sample.hits) ? sample.hits : 0, 0, targets),
    );
    if (!isFiniteNumber(sample.hits)) {
      warnings.push(`第 ${sourceIndex + 1} 回合命中数无效，按 0 处理。`);
    }

    const acquireSupplied =
      isFiniteNumber(sample.averageAcquireMs) &&
      sample.averageAcquireMs > 0;
    const averageAcquireMs = round(
      clamp(
        acquireSupplied ? sample.averageAcquireMs : 900,
        80,
        5000,
      ),
      1,
    );
    if (!acquireSupplied) {
      warnings.push(`第 ${sourceIndex + 1} 回合获取时间缺失，使用中性值。`);
    }

    const efficiency = normalizeRatio(sample.pathEfficiency, 0.72);
    let overshoot: { value: number; supplied: boolean };
    if (isFiniteNumber(sample.overshootRate)) {
      overshoot = normalizeRatio(sample.overshootRate, 0.18);
    } else if (isFiniteNumber(sample.overshoots)) {
      overshoot = {
        value: clamp(sample.overshoots / targets, 0, 1),
        supplied: true,
      };
    } else {
      overshoot = { value: 0.18, supplied: false };
    }

    samples.push({
      id: stableId(sample.id, sourceIndex),
      sensitivity,
      eDpi: round(dpi * sensitivity, 1),
      hits,
      targets,
      averageAcquireMs,
      pathEfficiency: round(efficiency.value, 4),
      overshootRate: round(overshoot.value, 4),
      metricCompleteness:
        (1 + Number(acquireSupplied) + Number(efficiency.supplied) +
          Number(overshoot.supplied)) /
        4,
      sourceIndex,
    });
  }

  return {
    dpi,
    currentSensitivity,
    currentEDpi: round(dpi * currentSensitivity, 1),
    samples,
    warnings,
  };
}

interface CandidateAggregate {
  sensitivity: number;
  eDpi: number;
  hits: number;
  targets: number;
  averageAcquireMs: number;
  pathEfficiency: number;
  overshootRate: number;
  metricCompleteness: number;
  rounds: number;
}

function aggregateCandidates(
  normalized: NormalizedSensitivityInput,
): CandidateAggregate[] {
  const groups = new Map<
    string,
    {
      sensitivityTotal: number;
      hits: number;
      targets: number;
      acquireTotal: number;
      efficiencyTotal: number;
      overshootTotal: number;
      completenessTotal: number;
      rounds: number;
    }
  >();

  for (const sample of normalized.samples) {
    const key = sample.sensitivity.toFixed(4);
    const group = groups.get(key) ?? {
      sensitivityTotal: 0,
      hits: 0,
      targets: 0,
      acquireTotal: 0,
      efficiencyTotal: 0,
      overshootTotal: 0,
      completenessTotal: 0,
      rounds: 0,
    };
    group.sensitivityTotal += sample.sensitivity * sample.targets;
    group.hits += sample.hits;
    group.targets += sample.targets;
    group.acquireTotal += sample.averageAcquireMs * sample.targets;
    group.efficiencyTotal += sample.pathEfficiency * sample.targets;
    group.overshootTotal += sample.overshootRate * sample.targets;
    group.completenessTotal += sample.metricCompleteness;
    group.rounds += 1;
    groups.set(key, group);
  }

  return [...groups.values()].map((group) => {
    const sensitivity = group.sensitivityTotal / group.targets;
    return {
      sensitivity: round(sensitivity, 4),
      eDpi: round(normalized.dpi * sensitivity, 1),
      hits: group.hits,
      targets: group.targets,
      averageAcquireMs: round(group.acquireTotal / group.targets, 1),
      pathEfficiency: round(group.efficiencyTotal / group.targets, 4),
      overshootRate: round(group.overshootTotal / group.targets, 4),
      metricCompleteness: group.completenessTotal / group.rounds,
      rounds: group.rounds,
    };
  });
}

function relativeMetric(
  value: number,
  values: readonly number[],
  higherIsBetter = true,
): number {
  const minimum = Math.min(...values);
  const maximum = Math.max(...values);
  if (maximum - minimum < 1e-9) return 0.5;
  const normalized = (value - minimum) / (maximum - minimum);
  return higherIsBetter ? normalized : 1 - normalized;
}

function scoreNormalizedCandidates(
  normalized: NormalizedSensitivityInput,
): SensitivityCandidateScore[] {
  const candidates = aggregateCandidates(normalized);
  if (!candidates.length) return [];

  const accuracies = candidates.map(({ hits, targets }) => hits / targets);
  const acquisitions = candidates.map(({ averageAcquireMs }) => averageAcquireMs);
  const efficiencies = candidates.map(({ pathEfficiency }) => pathEfficiency);
  const overshoots = candidates.map(({ overshootRate }) => overshootRate);

  const scored = candidates.map((candidate) => {
    const accuracy = candidate.hits / candidate.targets;
    // A small beta prior prevents a 1/1 round from outranking a reliable 19/20.
    const smoothedAccuracy =
      (candidate.hits + 1.5) / (candidate.targets + 3);
    const accuracyAbsolute = clamp((smoothedAccuracy - 0.35) / 0.65, 0, 1);
    const speedAbsolute = clamp(
      (1900 - candidate.averageAcquireMs) / 1650,
      0,
      1,
    );
    const efficiencyAbsolute = clamp(
      (candidate.pathEfficiency - 0.3) / 0.7,
      0,
      1,
    );
    const overshootAbsolute = 1 - clamp(candidate.overshootRate / 0.6, 0, 1);
    const absoluteScore =
      accuracyAbsolute * 0.48 +
      speedAbsolute * 0.24 +
      efficiencyAbsolute * 0.2 +
      overshootAbsolute * 0.08;

    const relativeScore =
      relativeMetric(accuracy, accuracies) * 0.5 +
      relativeMetric(candidate.averageAcquireMs, acquisitions, false) * 0.24 +
      relativeMetric(candidate.pathEfficiency, efficiencies) * 0.18 +
      relativeMetric(candidate.overshootRate, overshoots, false) * 0.08;
    const sampleReliability = clamp(candidate.targets / 24, 0.35, 1);
    const completenessFactor = 0.9 + candidate.metricCompleteness * 0.1;
    const score01 = clamp(
      (absoluteScore * 0.72 + relativeScore * 0.28) *
        (0.92 + sampleReliability * 0.08) *
        completenessFactor,
      0,
      1,
    );

    return {
      rank: 0,
      sensitivity: candidate.sensitivity,
      eDpi: candidate.eDpi,
      hits: candidate.hits,
      targets: candidate.targets,
      accuracy: round(accuracy, 4),
      averageAcquireMs: candidate.averageAcquireMs,
      pathEfficiency: candidate.pathEfficiency,
      overshootRate: candidate.overshootRate,
      rounds: candidate.rounds,
      score: round(score01 * 100, 1),
      score01: round(score01, 5),
    };
  });

  scored.sort(
    (left, right) =>
      right.score01 - left.score01 ||
      Math.abs(
        Math.log(left.sensitivity / normalized.currentSensitivity),
      ) -
        Math.abs(
          Math.log(right.sensitivity / normalized.currentSensitivity),
        ) ||
      left.sensitivity - right.sensitivity,
  );
  return scored.map((candidate, index) => ({
    ...candidate,
    rank: index + 1,
  }));
}

/** Returns best-first candidate scores. Input order never affects ranking. */
export function scoreSensitivityCandidates(
  input: SensitivityRecommendationInput,
): SensitivityCandidateScore[] {
  return scoreNormalizedCandidates(normalizeSensitivityInput(input));
}

function confidenceLabel(
  confidence: number,
): SensitivityConfidenceLabel {
  if (confidence >= 0.72) return "high";
  if (confidence >= 0.46) return "medium";
  return "low";
}

function calculateConfidence(
  normalized: NormalizedSensitivityInput,
  ranked: readonly SensitivityCandidateScore[],
): number {
  if (!ranked.length) return 0.08;
  const countQuality = clamp((ranked.length - 1) / 4, 0, 1);
  const targetQuality = clamp(
    normalized.samples.reduce((sum, sample) => sum + sample.targets, 0) /
      Math.max(1, ranked.length * 20),
    0,
    1,
  );
  const metricQuality =
    normalized.samples.reduce(
      (sum, sample) => sum + sample.metricCompleteness,
      0,
    ) / normalized.samples.length;
  const sensitivities = ranked.map(({ sensitivity }) => sensitivity);
  const coverage = clamp(
    Math.log(Math.max(...sensitivities) / Math.min(...sensitivities)) /
      Math.log(1.45),
    0,
    1,
  );
  const separation =
    ranked.length > 1
      ? clamp((ranked[0].score - ranked[1].score) / 10, 0, 1)
      : 0;

  let confidence =
    countQuality * 0.25 +
    targetQuality * 0.23 +
    metricQuality * 0.2 +
    coverage * 0.17 +
    separation * 0.15;
  if (ranked.length < 3) confidence = Math.min(confidence, 0.42);

  const sorted = ranked.toSorted(
    (left, right) => left.sensitivity - right.sensitivity,
  );
  const bestAtBoundary =
    ranked[0].sensitivity === sorted[0].sensitivity ||
    ranked[0].sensitivity === sorted.at(-1)!.sensitivity;
  if (bestAtBoundary && ranked.length >= 3) {
    confidence = Math.min(confidence, 0.76);
  }
  return round(clamp(confidence, 0.08, 0.96), 3);
}

function weightedRecommendation(
  normalized: NormalizedSensitivityInput,
  ranked: readonly SensitivityCandidateScore[],
  confidence: number,
): number {
  if (!ranked.length) return round(normalized.currentSensitivity, 3);
  const bestScore = ranked[0].score;
  const contenders = ranked
    .filter((candidate) => bestScore - candidate.score <= 9)
    .slice(0, 3);
  let weightedLog = 0;
  let totalWeight = 0;
  for (const candidate of contenders) {
    const weight = Math.exp((candidate.score - bestScore) / 4.5);
    weightedLog += Math.log(candidate.sensitivity) * weight;
    totalWeight += weight;
  }
  const testedCentre = Math.exp(weightedLog / Math.max(totalWeight, 1));
  // Low-confidence tests should suggest a smaller change from current settings.
  const adoption = 0.45 + confidence * 0.55;
  const recommendation =
    normalized.currentSensitivity +
    (testedCentre - normalized.currentSensitivity) * adoption;
  const bounds = sensitivityBoundsForDpi(normalized.dpi);
  return round(clamp(recommendation, bounds.minimum, bounds.maximum), 3);
}

function recommendationRange(
  normalized: NormalizedSensitivityInput,
  ranked: readonly SensitivityCandidateScore[],
  recommended: number,
  confidence: number,
): SensitivityRange {
  const bounds = sensitivityBoundsForDpi(normalized.dpi);
  const uncertainty = 0.045 + (1 - confidence) * 0.12;
  const closeCandidates = ranked.filter(
    (candidate) => ranked[0].score - candidate.score <= 5,
  );
  const closeMinimum = closeCandidates.length
    ? Math.min(...closeCandidates.map(({ sensitivity }) => sensitivity))
    : recommended;
  const closeMaximum = closeCandidates.length
    ? Math.max(...closeCandidates.map(({ sensitivity }) => sensitivity))
    : recommended;
  let minimum = clamp(
    Math.min(recommended * (1 - uncertainty), closeMinimum),
    bounds.minimum,
    bounds.maximum,
  );
  let maximum = clamp(
    Math.max(recommended * (1 + uncertainty), closeMaximum),
    bounds.minimum,
    bounds.maximum,
  );
  minimum = round(minimum, 3);
  maximum = round(maximum, 3);
  if (minimum >= maximum) {
    minimum = round(Math.max(bounds.minimum, recommended - 0.001), 3);
    maximum = round(Math.min(bounds.maximum, recommended + 0.001), 3);
  }
  return {
    min: minimum,
    max: maximum,
    minEDpi: round(minimum * normalized.dpi, 1),
    maxEDpi: round(maximum * normalized.dpi, 1),
  };
}

function createReasons(
  normalized: NormalizedSensitivityInput,
  ranked: readonly SensitivityCandidateScore[],
  recommended: number,
  confidence: number,
): string[] {
  if (!ranked.length) {
    return [
      "没有足够的有效候选回合，暂时保留当前灵敏度。",
      "完成至少 3 个不同灵敏度、每轮 15 个以上目标后再生成正式建议。",
    ];
  }
  const best = ranked[0];
  const adjustment =
    ((recommended - normalized.currentSensitivity) /
      normalized.currentSensitivity) *
    100;
  const reasons = [
    `${round(best.sensitivity, 3)} 在综合评分中最高：命中率 ${Math.round(best.accuracy * 100)}%，平均获取 ${Math.round(best.averageAcquireMs)} ms。`,
    `该回合路径效率 ${Math.round(best.pathEfficiency * 100)}%，过冲率 ${Math.round(best.overshootRate * 100)}%。`,
  ];
  if (Math.abs(adjustment) < 2.5) {
    reasons.push("测试最优区间接近当前设置，建议保持并做小幅微调。");
  } else if (adjustment > 0) {
    reasons.push(
      `建议提高约 ${Math.round(adjustment)}%，兼顾获取速度并避免直接跳到极端值。`,
    );
  } else {
    reasons.push(
      `建议降低约 ${Math.round(Math.abs(adjustment))}%，减少过冲并提升微调控制。`,
    );
  }
  const bySensitivity = ranked.toSorted(
    (left, right) => left.sensitivity - right.sensitivity,
  );
  if (
    best.sensitivity === bySensitivity[0].sensitivity ||
    best.sensitivity === bySensitivity.at(-1)!.sensitivity
  ) {
    reasons.push("最高分出现在测试边界，建议下一轮向该方向再扩一档验证。");
  }
  reasons.push(
    `当前置信度 ${Math.round(confidence * 100)}%；更多目标和完整轨迹指标会缩小推荐范围。`,
  );
  return reasons;
}

/**
 * Produces a complete, UI-ready recommendation and never returns NaN.
 * Supplying fewer than three valid candidates is allowed but confidence is
 * deliberately capped.
 */
export function recommendSensitivity(
  input: SensitivityRecommendationInput,
): SensitivityRecommendation {
  const normalized = normalizeSensitivityInput(input);
  const rankedCandidates = scoreNormalizedCandidates(normalized);
  const confidence = calculateConfidence(normalized, rankedCandidates);
  const recommendedSensitivity = weightedRecommendation(
    normalized,
    rankedCandidates,
    confidence,
  );
  const range = recommendationRange(
    normalized,
    rankedCandidates,
    recommendedSensitivity,
    confidence,
  );
  const adjustmentPercent = round(
    ((recommendedSensitivity - normalized.currentSensitivity) /
      normalized.currentSensitivity) *
      100,
    1,
  );

  return {
    dpi: normalized.dpi,
    currentSensitivity: normalized.currentSensitivity,
    currentEDpi: normalized.currentEDpi,
    recommendedSensitivity,
    recommendedEDpi: round(normalized.dpi * recommendedSensitivity, 1),
    adjustmentPercent,
    range,
    confidence,
    confidenceLabel: confidenceLabel(confidence),
    sampleCount: normalized.samples.length,
    candidateCount: rankedCandidates.length,
    bestCandidate: rankedCandidates[0] ?? null,
    rankedCandidates,
    reasons: createReasons(
      normalized,
      rankedCandidates,
      recommendedSensitivity,
      confidence,
    ),
    warnings: normalized.warnings,
  };
}

function seedToUint(value: unknown, dpi: number, sensitivity: number): number {
  if (isFiniteNumber(value)) return Math.round(value) >>> 0;
  return (
    Math.imul(dpi, 2654435761) ^
    Math.round(sensitivity * 1_000_000)
  ) >>> 0;
}

function seededRandom(seed: number): () => number {
  let state = seed || 0x9e3779b9;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
}

function shuffled<T>(values: readonly T[], seed: number): T[] {
  const result = [...values];
  const random = seededRandom(seed);
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
}

/**
 * Creates 3–5 logarithmically spaced candidates and randomizes their order.
 * Pass a different seed for a new order; the candidate set remains identical.
 */
export function createSensitivityTestPlan(
  input: SensitivityTestPlanInput,
): SensitivityTestPlan {
  const dpi = safeDpi(input?.dpi);
  const current = safeSensitivity(
    input?.currentSensitivity,
    FALLBACK_SENSITIVITY,
  );
  const bounds = sensitivityBoundsForDpi(dpi);
  const baselineSensitivity = round(
    clamp(current, bounds.minimum, bounds.maximum),
    3,
  );
  const rounds = Math.round(
    clamp(isFiniteNumber(input?.rounds) ? input.rounds : 5, 3, 5),
  );
  const spread = clamp(
    isFiniteNumber(input?.spread) ? input.spread : 0.22,
    0.08,
    0.35,
  );
  const positions =
    rounds === 3
      ? [-1, 0, 1]
      : rounds === 4
        ? [-1, -1 / 3, 0, 1]
        : [-1, -0.5, 0, 0.5, 1];
  const logSpread = Math.log1p(spread);
  const used = new Set<number>();
  const orderedBySpeed = positions.map((position, index) => {
    let sensitivity = round(
      clamp(
        baselineSensitivity * Math.exp(position * logSpread),
        bounds.minimum,
        bounds.maximum,
      ),
      3,
    );
    // Very small sensitivities can collide at three decimals. Nudge inward
    // while staying legal so every round remains independently identifiable.
    while (used.has(sensitivity)) {
      const direction = position < 0 ? -1 : 1;
      sensitivity = round(
        clamp(sensitivity + direction * 0.001, bounds.minimum, bounds.maximum),
        3,
      );
      if (used.has(sensitivity) && direction < 0) {
        sensitivity = round(
          clamp(sensitivity + 0.002, bounds.minimum, bounds.maximum),
          3,
        );
      }
    }
    used.add(sensitivity);
    return {
      id: `sens-${index + 1}-${sensitivity.toFixed(3)}`,
      order: 0,
      sensitivity,
      eDpi: round(dpi * sensitivity, 1),
      relativeToBaseline: round(
        (sensitivity - baselineSensitivity) / baselineSensitivity,
        4,
      ),
      label:
        position < -0.05
          ? ("slower" as const)
          : position > 0.05
            ? ("faster" as const)
            : ("baseline" as const),
    };
  });
  const seed = seedToUint(input?.seed, dpi, baselineSensitivity);
  const candidates = shuffled(orderedBySpeed, seed).map(
    (candidate, index) => ({
      ...candidate,
      order: index + 1,
    }),
  );

  return {
    dpi,
    baselineSensitivity,
    baselineEDpi: round(dpi * baselineSensitivity, 1),
    rounds,
    seed,
    candidates,
  };
}
