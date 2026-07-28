import assert from "node:assert/strict";
import test from "node:test";

import {
  WEAPONS,
  generateProfiles,
  normalizeCrosshair,
  normalizeHex,
  parseCrosshairCode,
  serializeCrosshair,
  validateCrosshairCode,
  validateCrosshairRoundTrip,
} from "../app/crosshair.ts";

test("normalizes CSS and VALORANT colour variants", () => {
  assert.equal(normalizeHex("#0cf"), "#00CCFF");
  assert.equal(normalizeHex("12ab34"), "#12AB34");
  assert.equal(normalizeHex("12ab34ff"), "#12AB34");
  assert.equal(normalizeHex("0xABCDEF"), "#ABCDEF");
  assert.equal(normalizeHex("not-a-colour"), "#00FFFF");
  assert.equal(normalizeHex("", "#ff6bd6"), "#FF6BD6");
});

test("normalizes every game-facing boundary without mutating input", () => {
  const source = {
    id: "  My Crosshair! ",
    name: " Test ",
    category: "training",
    color: "#abc",
    outlineOpacity: 9,
    outlineThickness: -20,
    dotOpacity: -1,
    dotThickness: 99,
    sniperDotSize: 99,
    inner: {
      enabled: true,
      lengthX: -5,
      lengthY: 999,
      thickness: 11,
      offset: 30,
      opacity: 1.5,
      movementError: true,
      firingError: false,
    },
    outer: {
      enabled: true,
      lengthX: 20,
      lengthY: 0,
      thickness: 0,
      offset: 20,
      opacity: 0,
      movementError: false,
      firingError: true,
    },
  };
  const before = structuredClone(source);
  const normalized = normalizeCrosshair(source);

  assert.deepEqual(source, before);
  assert.equal(normalized.id, "my-crosshair");
  assert.equal(normalized.color, "#AABBCC");
  assert.equal(normalized.outlineOpacity, 1);
  assert.equal(normalized.outlineThickness, 1);
  assert.equal(normalized.dotOpacity, 0);
  assert.equal(normalized.dotThickness, 6);
  assert.equal(normalized.sniperDotSize, 4);
  assert.deepEqual(
    {
      x: normalized.inner.lengthX,
      y: normalized.inner.lengthY,
      thickness: normalized.inner.thickness,
      offset: normalized.inner.offset,
      opacity: normalized.inner.opacity,
    },
    { x: 0, y: 20, thickness: 10, offset: 20, opacity: 1 },
  );
});

test("serializes current custom-colour Primary and Sniper sections", () => {
  const config = generateProfiles({
    dpi: 800,
    sensitivity: 0.32,
    reactionMedianMs: 238,
    aimHits: 29,
    aimTimeouts: 1,
    aimAcquireMedianMs: 510,
    pathEfficiency: 0.88,
    color: "#12ab34",
  })[0].config;
  const code = serializeCrosshair(config);

  assert.match(code, /^0;s;1;p;1;P;/);
  assert.match(code, /;c;8;u;12AB34FF;b;1;/);
  assert.match(code, /;0b;[01];0t;\d+;0l;\d+;0v;\d+;/);
  assert.match(code, /;1b;[01];1t;\d+;1l;\d+;1v;\d+;/);
  assert.match(
    code,
    /;S;b;1;c;8;t;12AB34FF;d;1;s;(?:\d+(?:\.\d+)?);o;1$/,
  );
  assert.equal(validateCrosshairCode(code), true);
  assert.equal(validateCrosshairRoundTrip(config), true);
});

test("parses compact in-game codes and canonicalizes them", () => {
  const compact =
    "0;P;c;5;h;0;d;1;z;3;0t;1;0l;2;0o;1;0a;1;0f;0;1b;0";
  const parsed = parseCrosshairCode(compact);

  assert.equal(parsed.color, "#00FFFF");
  assert.equal(parsed.outlines, false);
  assert.equal(parsed.centerDot, true);
  assert.equal(parsed.dotThickness, 3);
  assert.equal(parsed.inner.lengthX, 2);
  assert.equal(parsed.inner.lengthY, 2);
  assert.equal(parsed.inner.firingError, false);
  assert.equal(parsed.outer.enabled, false);
  assert.equal(parsed.sniperDotSize, 1);

  const canonical = serializeCrosshair(parsed);
  assert.equal(serializeCrosshair(parseCrosshairCode(canonical)), canonical);
  assert.equal(validateCrosshairCode(compact), true);
});

test("rejects malformed, ambiguous, and out-of-range codes", () => {
  const invalid = [
    "",
    "1;P;c;5",
    "0;c;1",
    "0;P;c",
    "0;P;c;9",
    "0;P;c;8;b;1",
    "0;P;c;8;u;XYZXYZFF;b;1",
    "0;P;c;8;u;00FFFFFF;b;0",
    "0;P;c;5;0l;21",
    "0;P;c;5;0a;1.001",
    "0;P;c;5;0l;2;0l;3",
    "0;P;c;5;unknown;1",
    "0;P;c;5;;0l;2",
  ];

  for (const code of invalid) {
    assert.equal(validateCrosshairCode(code), false, code);
    assert.throws(() => parseCrosshairCode(code), code);
  }
});

test("generates competitive, training, and native pixel-cat presets", () => {
  const profiles = generateProfiles({
    dpi: 1600,
    sensitivity: 0.16,
    reactionMedianMs: 225,
    aimHits: 38,
    aimTimeouts: 2,
    aimAcquireMedianMs: 470,
    pathEfficiency: 91,
    preference: "precision",
  });

  assert.equal(profiles.length, 3);
  assert.deepEqual(
    profiles.map(({ id, category }) => [id, category]),
    [
      ["competitive-primary", "competitive"],
      ["stable-training", "training"],
      ["pixel-cat-native", "fun"],
    ],
  );
  assert.ok(profiles.every(({ code }) => validateCrosshairCode(code)));
  assert.equal(profiles[0].config.inner.movementError, false);
  assert.equal(profiles[0].config.inner.firingError, false);
  assert.equal(profiles[1].config.outer.movementError, true);
  assert.equal(profiles[1].config.outer.firingError, true);
  assert.notEqual(
    profiles[2].config.outer.lengthX,
    profiles[2].config.outer.lengthY,
  );
  assert.match(profiles[2].summary, /原生|导入/);
});

test("weak test results produce a more visible main reticle", () => {
  const strong = generateProfiles({
    dpi: 800,
    reactionMedianMs: 190,
    aimHits: 40,
    aimTimeouts: 0,
    aimAcquireMedianMs: 330,
    pathEfficiency: 0.98,
    preference: "precision",
  })[0].config;
  const developing = generateProfiles({
    dpi: 800,
    reactionMedianMs: 720,
    aimHits: 13,
    aimTimeouts: 17,
    aimAcquireMedianMs: 1900,
    pathEfficiency: 0.38,
    preference: "visibility",
  })[0].config;

  assert.ok(developing.inner.lengthX > strong.inner.lengthX);
  assert.ok(developing.inner.offset >= strong.inner.offset);
  assert.ok(developing.outlineOpacity > strong.outlineOpacity);
  assert.ok(developing.sniperDotSize > strong.sniperDotSize);
});

test("all firearm options are unique and cover every weapon class", () => {
  assert.equal(WEAPONS.length, 19);
  assert.equal(new Set(WEAPONS.map(({ id }) => id)).size, WEAPONS.length);
  assert.deepEqual(
    new Set(WEAPONS.map(({ category }) => category)),
    new Set(["sidearm", "smg", "shotgun", "rifle", "sniper", "machine-gun"]),
  );
});

test("random legal samples preserve their render shape over round-trip", () => {
  let state = 0x51f15e;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
  const integer = (maximum) => Math.floor(random() * (maximum + 1));

  for (let index = 0; index < 300; index += 1) {
    const config = normalizeCrosshair({
      id: `random-${index}`,
      name: `Random ${index}`,
      category: index % 3 === 0 ? "fun" : "competitive",
      color: `#${integer(0xffffff).toString(16).padStart(6, "0")}`,
      outlines: random() > 0.5,
      outlineOpacity: random(),
      outlineThickness: 1 + integer(5),
      centerDot: random() > 0.5,
      dotOpacity: random(),
      dotThickness: 1 + integer(5),
      inner: {
        enabled: random() > 0.25,
        lengthX: integer(20),
        lengthY: integer(20),
        thickness: integer(10),
        offset: integer(20),
        opacity: random(),
        movementError: random() > 0.5,
        firingError: random() > 0.5,
      },
      outer: {
        enabled: random() > 0.5,
        lengthX: integer(20),
        lengthY: integer(20),
        thickness: integer(10),
        offset: integer(20),
        opacity: random(),
        movementError: random() > 0.5,
        firingError: random() > 0.5,
      },
      sniperDotSize: random() * 4,
    });
    const code = serializeCrosshair(config);
    assert.equal(validateCrosshairRoundTrip(config), true, `sample ${index}`);
    assert.equal(validateCrosshairCode(code), true, `sample ${index}`);
    assert.equal(serializeCrosshair(parseCrosshairCode(code)), code);
  }
});
