import assert from "node:assert/strict";
import test from "node:test";

import {
  createSensitivityTestPlan,
  normalizeSensitivityInput,
  recommendSensitivity,
  scoreSensitivityCandidates,
} from "../app/sensitivity.ts";

const balancedSamples = [
  {
    id: "slow",
    sensitivity: 0.25,
    hits: 16,
    targets: 20,
    averageAcquireMs: 690,
    pathEfficiency: 0.88,
    overshootRate: 0.07,
  },
  {
    id: "sweet-spot",
    sensitivity: 0.32,
    hits: 19,
    targets: 20,
    averageAcquireMs: 505,
    pathEfficiency: 0.94,
    overshootRate: 0.04,
  },
  {
    id: "fast",
    sensitivity: 0.4,
    hits: 15,
    targets: 20,
    averageAcquireMs: 390,
    pathEfficiency: 0.63,
    overshootRate: 0.36,
  },
  {
    id: "faster",
    sensitivity: 0.46,
    hits: 13,
    targets: 20,
    averageAcquireMs: 350,
    pathEfficiency: 0.5,
    overshootRate: 0.48,
  },
];

test("recommends the balanced candidate instead of simply the fastest", () => {
  const result = recommendSensitivity({
    dpi: 800,
    currentSensitivity: 0.36,
    samples: balancedSamples,
  });

  assert.equal(result.bestCandidate?.sensitivity, 0.32);
  assert.ok(result.recommendedSensitivity >= 0.3);
  assert.ok(result.recommendedSensitivity <= 0.35);
  assert.equal(
    result.recommendedEDpi,
    Math.round(result.recommendedSensitivity * 800 * 10) / 10,
  );
  assert.ok(result.range.min <= result.recommendedSensitivity);
  assert.ok(result.range.max >= result.recommendedSensitivity);
  assert.equal(result.candidateCount, 4);
  assert.equal(result.sampleCount, 4);
  assert.ok(result.confidence >= 0.46);
  assert.ok(result.reasons.length >= 4);
});

test("high overshoot and poor path efficiency penalize excessive sensitivity", () => {
  const ranked = scoreSensitivityCandidates({
    dpi: 800,
    currentSensitivity: 0.34,
    samples: [
      {
        sensitivity: 0.3,
        hits: 18,
        targets: 20,
        averageAcquireMs: 520,
        pathEfficiency: 0.91,
        overshootRate: 0.04,
      },
      {
        sensitivity: 0.42,
        hits: 18,
        targets: 20,
        averageAcquireMs: 430,
        pathEfficiency: 0.55,
        overshootRate: 0.52,
      },
      {
        sensitivity: 0.36,
        hits: 17,
        targets: 20,
        averageAcquireMs: 470,
        pathEfficiency: 0.79,
        overshootRate: 0.16,
      },
    ],
  });

  assert.equal(ranked[0].sensitivity, 0.3);
  assert.ok(
    ranked.find(({ sensitivity }) => sensitivity === 0.3).score >
      ranked.find(({ sensitivity }) => sensitivity === 0.42).score,
  );
});

test("recommendation and ranking do not depend on randomized test order", () => {
  const input = {
    dpi: 1600,
    currentSensitivity: 0.18,
    samples: balancedSamples.map((sample) => ({
      ...sample,
      sensitivity: sample.sensitivity / 2,
    })),
  };
  const forward = recommendSensitivity(input);
  const reverse = recommendSensitivity({
    ...input,
    samples: input.samples.toReversed(),
  });
  const shuffled = recommendSensitivity({
    ...input,
    samples: [input.samples[2], input.samples[0], input.samples[3], input.samples[1]],
  });

  for (const result of [reverse, shuffled]) {
    assert.equal(result.recommendedSensitivity, forward.recommendedSensitivity);
    assert.equal(result.recommendedEDpi, forward.recommendedEDpi);
    assert.equal(result.confidence, forward.confidence);
    assert.deepEqual(
      result.rankedCandidates.map(({ sensitivity, score }) => [
        sensitivity,
        score,
      ]),
      forward.rankedCandidates.map(({ sensitivity, score }) => [
        sensitivity,
        score,
      ]),
    );
  }
});

test("normalization clamps extremes, drops unusable rounds, and never mutates", () => {
  const source = {
    dpi: Number.POSITIVE_INFINITY,
    currentSensitivity: Number.NaN,
    samples: [
      {
        id: " Extreme Value ",
        sensitivity: 999,
        hits: 999,
        targets: 10.7,
        averageAcquireMs: -5,
        pathEfficiency: 92,
        overshoots: 3,
      },
      {
        sensitivity: Number.NaN,
        hits: 5,
        targets: 10,
        averageAcquireMs: 500,
      },
      {
        sensitivity: 0.3,
        hits: 5,
        targets: 0,
        averageAcquireMs: 500,
      },
    ],
  };
  const before = structuredClone(source);
  const normalized = normalizeSensitivityInput(source);

  assert.deepEqual(source, before);
  assert.equal(normalized.dpi, 800);
  assert.equal(normalized.currentSensitivity, 0.35);
  assert.equal(normalized.samples.length, 1);
  assert.equal(normalized.samples[0].id, "extreme-value");
  assert.equal(normalized.samples[0].sensitivity, 2);
  assert.equal(normalized.samples[0].hits, 11);
  assert.equal(normalized.samples[0].targets, 11);
  assert.equal(normalized.samples[0].averageAcquireMs, 900);
  assert.equal(normalized.samples[0].pathEfficiency, 0.92);
  assert.ok(normalized.warnings.length >= 5);

  const result = recommendSensitivity(source);
  const numericValues = [
    result.dpi,
    result.currentSensitivity,
    result.currentEDpi,
    result.recommendedSensitivity,
    result.recommendedEDpi,
    result.adjustmentPercent,
    result.range.min,
    result.range.max,
    result.confidence,
  ];
  assert.ok(numericValues.every(Number.isFinite));
});

test("aggregates repeated candidate rounds before ranking", () => {
  const ranked = scoreSensitivityCandidates({
    dpi: 800,
    currentSensitivity: 0.35,
    samples: [
      {
        sensitivity: 0.3,
        hits: 8,
        targets: 10,
        averageAcquireMs: 600,
        pathEfficiency: 0.8,
        overshootRate: 0.1,
      },
      {
        sensitivity: 0.3,
        hits: 10,
        targets: 10,
        averageAcquireMs: 500,
        pathEfficiency: 0.9,
        overshootRate: 0.05,
      },
      {
        sensitivity: 0.4,
        hits: 15,
        targets: 20,
        averageAcquireMs: 430,
        pathEfficiency: 0.6,
        overshootRate: 0.35,
      },
    ],
  });

  const combined = ranked.find(({ sensitivity }) => sensitivity === 0.3);
  assert.equal(ranked.length, 2);
  assert.equal(combined.rounds, 2);
  assert.equal(combined.hits, 18);
  assert.equal(combined.targets, 20);
  assert.equal(combined.averageAcquireMs, 550);
});

test("returns a safe low-confidence fallback when no round is usable", () => {
  const result = recommendSensitivity({
    dpi: 800,
    currentSensitivity: 0.325,
    samples: [],
  });

  assert.equal(result.recommendedSensitivity, 0.325);
  assert.equal(result.recommendedEDpi, 260);
  assert.equal(result.confidenceLabel, "low");
  assert.ok(result.confidence < 0.2);
  assert.equal(result.bestCandidate, null);
  assert.deepEqual(result.rankedCandidates, []);
  assert.ok(result.range.min < result.recommendedSensitivity);
  assert.ok(result.range.max > result.recommendedSensitivity);
});

test("creates seeded 3–5 round plans with a stable set and random order", () => {
  const first = createSensitivityTestPlan({
    dpi: 800,
    currentSensitivity: 0.35,
    rounds: 5,
    seed: 7,
  });
  const repeated = createSensitivityTestPlan({
    dpi: 800,
    currentSensitivity: 0.35,
    rounds: 5,
    seed: 7,
  });
  const anotherOrder = createSensitivityTestPlan({
    dpi: 800,
    currentSensitivity: 0.35,
    rounds: 5,
    seed: 99,
  });

  assert.deepEqual(first, repeated);
  assert.equal(first.rounds, 5);
  assert.equal(first.candidates.length, 5);
  assert.equal(
    new Set(first.candidates.map(({ sensitivity }) => sensitivity)).size,
    5,
  );
  assert.ok(first.candidates.some(({ label }) => label === "baseline"));
  assert.deepEqual(
    first.candidates
      .map(({ sensitivity }) => sensitivity)
      .toSorted((a, b) => a - b),
    anotherOrder.candidates
      .map(({ sensitivity }) => sensitivity)
      .toSorted((a, b) => a - b),
  );
  assert.notDeepEqual(
    first.candidates.map(({ id }) => id),
    anotherOrder.candidates.map(({ id }) => id),
  );

  assert.equal(
    createSensitivityTestPlan({
      dpi: 800,
      currentSensitivity: 0.35,
      rounds: 1,
    }).rounds,
    3,
  );
  assert.equal(
    createSensitivityTestPlan({
      dpi: 800,
      currentSensitivity: 0.35,
      rounds: 99,
    }).rounds,
    5,
  );
});

test("fuzzed malformed inputs always produce finite bounded output", () => {
  let state = 0xdecafbad;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
  const maybeBad = (value) => {
    const choice = Math.floor(random() * 12);
    if (choice === 0) return Number.NaN;
    if (choice === 1) return Number.POSITIVE_INFINITY;
    if (choice === 2) return -value;
    return value;
  };

  for (let caseIndex = 0; caseIndex < 300; caseIndex += 1) {
    const samples = Array.from(
      { length: Math.floor(random() * 8) },
      (_, sampleIndex) => ({
        id: `fuzz-${caseIndex}-${sampleIndex}`,
        sensitivity: maybeBad(random() * 12),
        hits: maybeBad(random() * 1200),
        targets: maybeBad(random() * 1200),
        averageAcquireMs: maybeBad(random() * 7000),
        pathEfficiency: maybeBad(random() * 150),
        overshootRate: maybeBad(random() * 150),
      }),
    );
    const result = recommendSensitivity({
      dpi: maybeBad(random() * 8000),
      currentSensitivity: maybeBad(random() * 12),
      samples,
    });
    const values = [
      result.dpi,
      result.currentSensitivity,
      result.currentEDpi,
      result.recommendedSensitivity,
      result.recommendedEDpi,
      result.adjustmentPercent,
      result.range.min,
      result.range.max,
      result.range.minEDpi,
      result.range.maxEDpi,
      result.confidence,
      ...result.rankedCandidates.flatMap((candidate) => [
        candidate.sensitivity,
        candidate.eDpi,
        candidate.accuracy,
        candidate.averageAcquireMs,
        candidate.pathEfficiency,
        candidate.overshootRate,
        candidate.score,
      ]),
    ];
    assert.ok(values.every(Number.isFinite), `case ${caseIndex}`);
    assert.ok(result.recommendedSensitivity >= 0.01, `case ${caseIndex}`);
    assert.ok(result.recommendedSensitivity <= 10, `case ${caseIndex}`);
    assert.ok(result.range.min <= result.recommendedSensitivity);
    assert.ok(result.range.max >= result.recommendedSensitivity);
    assert.ok(result.confidence >= 0 && result.confidence <= 1);
  }
});
