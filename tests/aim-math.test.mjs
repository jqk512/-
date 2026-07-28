import assert from "node:assert/strict";
import test from "node:test";

import {
  countdownSeconds,
  remainingSecondsTenths,
  segmentIntersectsCircle,
} from "../app/aim-math.ts";

test("countdown derives from an absolute deadline and catches up after delayed frames", () => {
  const deadline = 10_000;
  assert.equal(countdownSeconds(deadline, 7_001), 3);
  assert.equal(countdownSeconds(deadline, 8_670), 2);
  assert.equal(countdownSeconds(deadline, 9_999), 1);
  assert.equal(countdownSeconds(deadline, 10_000), 0);
  assert.equal(countdownSeconds(deadline, 15_000), 0);

  assert.equal(remainingSecondsTenths(40_000, 10_000), 30);
  assert.equal(remainingSecondsTenths(40_000, 25_051), 15);
  assert.equal(remainingSecondsTenths(40_000, 39_951), 0.1);
  assert.equal(remainingSecondsTenths(40_000, 40_001), 0);
});

test("a fast pointer segment counts when it crosses a target without landing on it", () => {
  assert.equal(segmentIntersectsCircle(0, 50, 200, 50, 100, 50, 22), true);
  assert.equal(segmentIntersectsCircle(0, 0, 80, 0, 100, 0, 22), true);
  assert.equal(segmentIntersectsCircle(0, 0, 75, 0, 100, 0, 22), false);
  assert.equal(segmentIntersectsCircle(100, 50, 100, 50, 100, 50, 22), true);
});
