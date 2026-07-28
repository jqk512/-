/**
 * VALORANT crosshair profile logic.
 *
 * The share-code format is a semicolon separated, versioned profile:
 *   0;...;P;...;A;...;S;...
 * P is the primary crosshair and S is the sniper-scope centre dot.  The
 * serializer deliberately emits explicit values instead of relying on game
 * defaults so a copied profile stays deterministic across machines.
 */

export type CrosshairCategory = "competitive" | "training" | "fun";

export type CrosshairPreference =
  | "balanced"
  | "precision"
  | "visibility"
  | "dot"
  | "dynamic"
  | "fun";

export interface CrosshairLineConfig {
  enabled: boolean;
  lengthX: number;
  lengthY: number;
  thickness: number;
  offset: number;
  opacity: number;
  movementError: boolean;
  firingError: boolean;
}

export interface CrosshairConfig {
  id: string;
  name: string;
  category: CrosshairCategory;
  summary: string;
  /** CSS colour in canonical #RRGGBB form. */
  color: string;
  outlines: boolean;
  outlineOpacity: number;
  outlineThickness: number;
  centerDot: boolean;
  dotOpacity: number;
  dotThickness: number;
  inner: CrosshairLineConfig;
  outer: CrosshairLineConfig;
  /** Sniper-scope centre-dot thickness, in VALORANT's 0..4 range. */
  sniperDotSize: number;
}

export interface CrosshairProfile {
  id: string;
  name: string;
  category: CrosshairCategory;
  summary: string;
  config: CrosshairConfig;
  code: string;
  rationale: string[];
}

export interface TestProfileInput {
  dpi: number;
  sensitivity?: number;
  reactionMedianMs?: number;
  /** Alias accepted for simpler UIs. */
  reactionMs?: number;
  reactionTimesMs?: readonly number[];
  aimHits?: number;
  hits?: number;
  aimTimeouts?: number;
  timeouts?: number;
  aimAcquireMedianMs?: number;
  /** Aliases accepted for existing Aim Lab-style result models. */
  aimMedianMs?: number;
  averageAimTimeMs?: number;
  targetTimesMs?: readonly number[];
  /**
   * Direct path / actual cursor path. Accepts either 0..1 or a percentage
   * (for example 82 means 82%).
   */
  pathEfficiency?: number;
  aimPathEfficiency?: number;
  preference?: CrosshairPreference | string;
  preferredStyle?: CrosshairPreference | string;
  color?: string;
  preferredColor?: string;
}

export interface WeaponOption {
  id: string;
  name: string;
  category:
    | "sidearm"
    | "smg"
    | "shotgun"
    | "rifle"
    | "sniper"
    | "machine-gun";
}

/** Every firearm currently represented by VALORANT's shared primary crosshair. */
export const WEAPONS: readonly WeaponOption[] = Object.freeze([
  { id: "classic", name: "Classic", category: "sidearm" },
  { id: "shorty", name: "Shorty", category: "sidearm" },
  { id: "frenzy", name: "Frenzy", category: "sidearm" },
  { id: "ghost", name: "Ghost", category: "sidearm" },
  { id: "sheriff", name: "Sheriff", category: "sidearm" },
  { id: "bandit", name: "Bandit", category: "sidearm" },
  { id: "stinger", name: "Stinger", category: "smg" },
  { id: "spectre", name: "Spectre", category: "smg" },
  { id: "bucky", name: "Bucky", category: "shotgun" },
  { id: "judge", name: "Judge", category: "shotgun" },
  { id: "bulldog", name: "Bulldog", category: "rifle" },
  { id: "guardian", name: "Guardian", category: "rifle" },
  { id: "phantom", name: "Phantom", category: "rifle" },
  { id: "vandal", name: "Vandal", category: "rifle" },
  { id: "marshal", name: "Marshal", category: "sniper" },
  { id: "outlaw", name: "Outlaw", category: "sniper" },
  { id: "operator", name: "Operator", category: "sniper" },
  { id: "ares", name: "Ares", category: "machine-gun" },
  { id: "odin", name: "Odin", category: "machine-gun" },
]);

const BUILT_IN_COLORS = [
  "#FFFFFF",
  "#00FF00",
  "#7FFF00",
  "#DFFF00",
  "#FFFF00",
  "#00FFFF",
  "#FF00FF",
  "#FF0000",
] as const;

const DEFAULT_LINE: CrosshairLineConfig = Object.freeze({
  enabled: true,
  lengthX: 4,
  lengthY: 4,
  thickness: 2,
  offset: 2,
  opacity: 1,
  movementError: false,
  firingError: false,
});

const DISABLED_LINE: CrosshairLineConfig = Object.freeze({
  enabled: false,
  lengthX: 0,
  lengthY: 0,
  thickness: 1,
  offset: 0,
  opacity: 0,
  movementError: false,
  firingError: false,
});

const START_KEYS = new Set(["s", "c", "p"]);
const PRIMARY_KEYS = new Set([
  "c",
  "u",
  "b",
  "h",
  "o",
  "t",
  "d",
  "a",
  "z",
  "f",
  "s",
  "m",
  "0b",
  "0a",
  "0l",
  "0v",
  "0g",
  "0t",
  "0o",
  "0m",
  "0s",
  "0f",
  "0e",
  "1b",
  "1a",
  "1l",
  "1v",
  "1g",
  "1t",
  "1o",
  "1m",
  "1s",
  "1f",
  "1e",
]);
const SNIPER_KEYS = new Set(["b", "c", "t", "d", "o", "s"]);
const SECTION_MARKERS = new Set(["P", "A", "S"]);

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function clamp(value: number, minimum: number, maximum: number): number {
  return Math.min(maximum, Math.max(minimum, value));
}

function clampInteger(
  value: unknown,
  minimum: number,
  maximum: number,
  fallback: number,
): number {
  return Math.round(
    clamp(finiteNumber(value, fallback), minimum, maximum),
  );
}

function clampDecimal(
  value: unknown,
  minimum: number,
  maximum: number,
  fallback: number,
): number {
  const bounded = clamp(finiteNumber(value, fallback), minimum, maximum);
  return Math.round(bounded * 1000) / 1000;
}

function median(values: readonly number[] | undefined): number | undefined {
  if (!values?.length) return undefined;
  const sorted = values.filter(Number.isFinite).toSorted((a, b) => a - b);
  if (!sorted.length) return undefined;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
}

function firstFinite(
  values: readonly (number | undefined)[],
  fallback: number,
): number {
  return values.find((value) => Number.isFinite(value)) ?? fallback;
}

function parseHexDigits(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  let digits = value.trim().replace(/^#/, "").replace(/^0x/i, "");
  if (/^[\da-f]{3}$/i.test(digits)) {
    digits = digits
      .split("")
      .map((digit) => digit + digit)
      .join("");
  } else if (/^[\da-f]{4}$/i.test(digits)) {
    digits = digits
      .slice(0, 3)
      .split("")
      .map((digit) => digit + digit)
      .join("");
  } else if (/^[\da-f]{8}$/i.test(digits)) {
    digits = digits.slice(0, 6);
  } else if (!/^[\da-f]{6}$/i.test(digits)) {
    return undefined;
  }
  return digits.toUpperCase();
}

/**
 * Converts #RGB, RGB, #RGBA, RRGGBB, or RRGGBBAA to canonical #RRGGBB.
 * Invalid values use the supplied fallback and ultimately cyan.
 */
export function normalizeHex(
  hex: string | null | undefined,
  fallback = "#00FFFF",
): string {
  const digits = parseHexDigits(hex) ?? parseHexDigits(fallback) ?? "00FFFF";
  return `#${digits}`;
}

function normalizeText(
  value: unknown,
  fallback: string,
  maximumLength: number,
): string {
  if (typeof value !== "string") return fallback;
  const normalized = value.trim().replace(/\s+/g, " ");
  return normalized ? normalized.slice(0, maximumLength) : fallback;
}

function normalizeId(value: unknown): string {
  const id = normalizeText(value, "crosshair", 48)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return id || "crosshair";
}

function normalizeLine(
  line: Partial<CrosshairLineConfig> | undefined,
  fallback: CrosshairLineConfig,
): CrosshairLineConfig {
  return {
    enabled:
      typeof line?.enabled === "boolean" ? line.enabled : fallback.enabled,
    lengthX: clampInteger(line?.lengthX, 0, 20, fallback.lengthX),
    lengthY: clampInteger(line?.lengthY, 0, 20, fallback.lengthY),
    thickness: clampInteger(line?.thickness, 0, 10, fallback.thickness),
    offset: clampInteger(line?.offset, 0, 20, fallback.offset),
    opacity: clampDecimal(line?.opacity, 0, 1, fallback.opacity),
    movementError:
      typeof line?.movementError === "boolean"
        ? line.movementError
        : fallback.movementError,
    firingError:
      typeof line?.firingError === "boolean"
        ? line.firingError
        : fallback.firingError,
  };
}

/**
 * Produces a new, render-safe and share-code-safe config. It never mutates the
 * object supplied by the UI.
 */
export function normalizeCrosshair(
  config: Partial<CrosshairConfig>,
): CrosshairConfig {
  const category: CrosshairCategory =
    config.category === "training" || config.category === "fun"
      ? config.category
      : "competitive";
  return {
    id: normalizeId(config.id),
    name: normalizeText(config.name, "自定义准星", 64),
    category,
    summary: normalizeText(
      config.summary,
      "已规范化为可导入 VALORANT 的准星参数。",
      180,
    ),
    color: normalizeHex(config.color),
    outlines:
      typeof config.outlines === "boolean" ? config.outlines : true,
    outlineOpacity: clampDecimal(config.outlineOpacity, 0, 1, 0.7),
    outlineThickness: clampInteger(config.outlineThickness, 1, 6, 1),
    centerDot:
      typeof config.centerDot === "boolean" ? config.centerDot : false,
    dotOpacity: clampDecimal(config.dotOpacity, 0, 1, 1),
    dotThickness: clampInteger(config.dotThickness, 1, 6, 2),
    inner: normalizeLine(config.inner, DEFAULT_LINE),
    outer: normalizeLine(config.outer, DISABLED_LINE),
    sniperDotSize: clampDecimal(config.sniperDotSize, 0, 4, 0.75),
  };
}

function formatNumber(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

function boolCode(value: boolean): string {
  return value ? "1" : "0";
}

/**
 * Serializes a deterministic current profile code. Custom colour is always
 * emitted as c;8;u;RRGGBBFF;b;1, and the same colour is assigned to the
 * sniper-scope segment using its native `t` key.
 */
export function serializeCrosshair(config: CrosshairConfig): string {
  const normalized = normalizeCrosshair(config);
  const color = `${normalized.color.slice(1)}FF`;
  const tokens: string[] = [
    "0",
    "s",
    "1",
    "p",
    "1",
    "P",
    "c",
    "8",
    "u",
    color,
    "b",
    "1",
    "h",
    boolCode(normalized.outlines),
    "o",
    formatNumber(normalized.outlineOpacity),
    "t",
    formatNumber(normalized.outlineThickness),
    "d",
    boolCode(normalized.centerDot),
    "a",
    formatNumber(normalized.dotOpacity),
    "z",
    formatNumber(normalized.dotThickness),
    "f",
    "0",
    "0b",
    boolCode(normalized.inner.enabled),
    "0t",
    formatNumber(normalized.inner.thickness),
    "0l",
    formatNumber(normalized.inner.lengthX),
    "0v",
    formatNumber(normalized.inner.lengthY),
    "0g",
    boolCode(normalized.inner.lengthX !== normalized.inner.lengthY),
    "0o",
    formatNumber(normalized.inner.offset),
    "0a",
    formatNumber(normalized.inner.opacity),
    "0m",
    boolCode(normalized.inner.movementError),
    "0f",
    boolCode(normalized.inner.firingError),
    "1b",
    boolCode(normalized.outer.enabled),
    "1t",
    formatNumber(normalized.outer.thickness),
    "1l",
    formatNumber(normalized.outer.lengthX),
    "1v",
    formatNumber(normalized.outer.lengthY),
    "1g",
    boolCode(normalized.outer.lengthX !== normalized.outer.lengthY),
    "1o",
    formatNumber(normalized.outer.offset),
    "1a",
    formatNumber(normalized.outer.opacity),
    "1m",
    boolCode(normalized.outer.movementError),
    "1f",
    boolCode(normalized.outer.firingError),
    "S",
    "b",
    "1",
    "c",
    "8",
    "t",
    color,
    "d",
    "1",
    "s",
    formatNumber(normalized.sniperDotSize),
    "o",
    "1",
  ];
  return tokens.join(";");
}

type CodeSection = "start" | "P" | "A" | "S";

function allowedKeys(section: CodeSection): Set<string> {
  if (section === "start") return START_KEYS;
  if (section === "S") return SNIPER_KEYS;
  return PRIMARY_KEYS;
}

function decodeSections(code: string): Map<CodeSection, Map<string, string>> {
  if (typeof code !== "string") throw new TypeError("准星代码必须是字符串");
  const trimmed = code.trim();
  if (trimmed.length < 3 || trimmed.length > 2048) {
    throw new RangeError("准星代码长度无效");
  }
  if (/\s/.test(trimmed)) throw new SyntaxError("准星代码不能包含空白字符");
  const tokens = trimmed.split(";");
  if (tokens.at(-1) === "") tokens.pop();
  if (tokens.some((token) => token === "")) {
    throw new SyntaxError("准星代码包含空字段");
  }
  if (tokens[0] !== "0") {
    throw new SyntaxError("不支持的准星代码版本");
  }

  const sections = new Map<CodeSection, Map<string, string>>([
    ["start", new Map()],
    ["P", new Map()],
    ["A", new Map()],
    ["S", new Map()],
  ]);
  let section: CodeSection = "start";
  let sawPrimary = false;

  for (let index = 1; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (SECTION_MARKERS.has(token)) {
      section = token as CodeSection;
      sawPrimary ||= section === "P";
      continue;
    }
    const value = tokens[index + 1];
    if (value === undefined || SECTION_MARKERS.has(value)) {
      throw new SyntaxError(`字段 ${token} 缺少值`);
    }
    if (!allowedKeys(section).has(token)) {
      throw new SyntaxError(`不支持的 ${section} 字段: ${token}`);
    }
    const fields = sections.get(section)!;
    if (fields.has(token)) {
      throw new SyntaxError(`${section} 字段重复: ${token}`);
    }
    fields.set(token, value);
    index += 1;
  }
  if (!sawPrimary) throw new SyntaxError("准星代码缺少 Primary 段");
  return sections;
}

function readBoolean(
  fields: Map<string, string>,
  key: string,
  fallback: boolean,
): boolean {
  const value = fields.get(key);
  if (value === undefined) return fallback;
  if (value !== "0" && value !== "1") {
    throw new RangeError(`${key} 必须是 0 或 1`);
  }
  return value === "1";
}

function readNumber(
  fields: Map<string, string>,
  key: string,
  fallback: number,
  minimum: number,
  maximum: number,
  integer = false,
): number {
  const raw = fields.get(key);
  if (raw === undefined) return fallback;
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,3})?$/.test(raw)) {
    throw new TypeError(`${key} 不是合法数值`);
  }
  const value = Number(raw);
  if (
    !Number.isFinite(value) ||
    value < minimum ||
    value > maximum ||
    (integer && !Number.isInteger(value))
  ) {
    throw new RangeError(`${key} 超出 ${minimum}..${maximum} 范围`);
  }
  return value;
}

function parseLine(
  fields: Map<string, string>,
  prefix: "0" | "1",
): CrosshairLineConfig {
  const inner = prefix === "0";
  return {
    enabled: readBoolean(fields, `${prefix}b`, true),
    lengthX: readNumber(fields, `${prefix}l`, 6, 0, 20, true),
    lengthY: readNumber(
      fields,
      `${prefix}v`,
      readNumber(fields, `${prefix}l`, 6, 0, 20, true),
      0,
      20,
      true,
    ),
    thickness: readNumber(fields, `${prefix}t`, 2, 0, 10, true),
    offset: readNumber(fields, `${prefix}o`, inner ? 3 : 10, 0, 20, true),
    opacity: readNumber(fields, `${prefix}a`, inner ? 0.8 : 0.35, 0, 1),
    movementError: readBoolean(fields, `${prefix}m`, false),
    firingError: readBoolean(fields, `${prefix}f`, true),
  };
}

/**
 * Parses both canonical generator codes and compact codes exported by the
 * game. Invalid keys, duplicate fields, malformed numbers and out-of-range
 * line settings throw instead of being silently guessed.
 */
export function parseCrosshairCode(code: string): CrosshairConfig {
  const sections = decodeSections(code);
  const primary = sections.get("P")!;
  const sniper = sections.get("S")!;

  const colorIndex = readNumber(primary, "c", 0, 0, 8, true);
  const customColor = primary.get("u");
  if (colorIndex === 8 && !customColor) {
    throw new SyntaxError("自定义颜色 c;8 必须包含 u;RRGGBBFF");
  }
  if (customColor && !/^[\da-f]{6}(?:[\da-f]{2})?$/i.test(customColor)) {
    throw new SyntaxError("u 必须是 RRGGBB 或 RRGGBBAA");
  }
  if (primary.has("b") && !readBoolean(primary, "b", false)) {
    throw new RangeError("自定义颜色启用字段 b 必须为 1");
  }

  if (sniper.has("t") && !/^[\da-f]{6}(?:[\da-f]{2})?$/i.test(sniper.get("t")!)) {
    throw new SyntaxError("Sniper t 必须是 RRGGBB 或 RRGGBBAA");
  }
  if (sniper.has("b") && !readBoolean(sniper, "b", false)) {
    throw new RangeError("Sniper 自定义颜色启用字段 b 必须为 1");
  }
  readNumber(sniper, "c", 0, 0, 8, true);
  readBoolean(sniper, "d", true);

  return normalizeCrosshair({
    id: "imported-crosshair",
    name: "导入的准星",
    category: "competitive",
    summary: "由 VALORANT 分享代码反向解析。",
    color:
      colorIndex === 8
        ? normalizeHex(customColor)
        : customColor && !primary.has("c")
          ? normalizeHex(customColor)
          : BUILT_IN_COLORS[colorIndex] ?? "#FFFFFF",
    outlines: readBoolean(primary, "h", true),
    outlineOpacity: readNumber(primary, "o", 0.5, 0, 1),
    outlineThickness: readNumber(primary, "t", 1, 1, 6, true),
    centerDot: readBoolean(primary, "d", false),
    dotOpacity: readNumber(primary, "a", 1, 0, 1),
    dotThickness: readNumber(primary, "z", 2, 1, 6, true),
    inner: parseLine(primary, "0"),
    outer: parseLine(primary, "1"),
    sniperDotSize: readNumber(sniper, "s", 1, 0, 4),
  });
}

function shapeSignature(config: CrosshairConfig): string {
  const normalized = normalizeCrosshair(config);
  return JSON.stringify({
    color: normalized.color,
    outlines: normalized.outlines,
    outlineOpacity: normalized.outlineOpacity,
    outlineThickness: normalized.outlineThickness,
    centerDot: normalized.centerDot,
    dotOpacity: normalized.dotOpacity,
    dotThickness: normalized.dotThickness,
    inner: normalized.inner,
    outer: normalized.outer,
    sniperDotSize: normalized.sniperDotSize,
  });
}

/** Returns true only when a code parses and survives canonical round-trip. */
export function validateCrosshairCode(code: string): boolean {
  try {
    const parsed = parseCrosshairCode(code);
    const reparsed = parseCrosshairCode(serializeCrosshair(parsed));
    return shapeSignature(parsed) === shapeSignature(reparsed);
  } catch {
    return false;
  }
}

/** Useful for editor state and tests before exposing a copy button. */
export function validateCrosshairRoundTrip(
  config: CrosshairConfig,
): boolean {
  try {
    const normalized = normalizeCrosshair(config);
    const parsed = parseCrosshairCode(serializeCrosshair(normalized));
    return shapeSignature(normalized) === shapeSignature(parsed);
  } catch {
    return false;
  }
}

function normalizedPreference(input: TestProfileInput): CrosshairPreference {
  const raw = String(input.preference ?? input.preferredStyle ?? "balanced")
    .trim()
    .toLowerCase();
  if (/precision|精准|精确|竞技/.test(raw)) return "precision";
  if (/visibility|清晰|醒目|大/.test(raw)) return "visibility";
  if (/dot|点/.test(raw)) return "dot";
  if (/dynamic|动态|训练/.test(raw)) return "dynamic";
  if (/fun|趣味|小猫|抽象/.test(raw)) return "fun";
  return "balanced";
}

function buildProfile(
  config: CrosshairConfig,
  rationale: string[],
): CrosshairProfile {
  const normalized = normalizeCrosshair(config);
  return {
    id: normalized.id,
    name: normalized.name,
    category: normalized.category,
    summary: normalized.summary,
    config: normalized,
    code: serializeCrosshair(normalized),
    rationale,
  };
}

/**
 * Creates three deliberately distinct native profiles from the user's input:
 * a compact competitive recommendation, a feedback-oriented training profile,
 * and a pixel-cat approximation made only from settings accepted by VALORANT.
 */
export function generateProfiles(
  input: TestProfileInput,
): [CrosshairProfile, CrosshairProfile, CrosshairProfile] {
  const dpi = clampInteger(input.dpi, 100, 6400, 800);
  const sensitivity =
    typeof input.sensitivity === "number" &&
    Number.isFinite(input.sensitivity) &&
    input.sensitivity > 0
      ? clampDecimal(input.sensitivity, 0.01, 10, 0.35)
      : undefined;
  const reaction = clampDecimal(
    firstFinite(
      [
        input.reactionMedianMs,
        input.reactionMs,
        median(input.reactionTimesMs),
      ],
      280,
    ),
    100,
    1200,
    280,
  );
  const hits = clampInteger(input.aimHits ?? input.hits, 0, 10000, 18);
  const timeouts = clampInteger(
    input.aimTimeouts ?? input.timeouts,
    0,
    10000,
    2,
  );
  const attempts = Math.max(1, hits + timeouts);
  const hitRate = hits / attempts;
  const acquire = clampDecimal(
    firstFinite(
      [
        input.aimAcquireMedianMs,
        input.aimMedianMs,
        input.averageAimTimeMs,
        median(input.targetTimesMs),
      ],
      650,
    ),
    100,
    3000,
    650,
  );
  const rawEfficiency = firstFinite(
    [input.pathEfficiency, input.aimPathEfficiency],
    0.78,
  );
  const pathEfficiency = clamp(
    rawEfficiency > 1 ? rawEfficiency / 100 : rawEfficiency,
    0,
    1,
  );
  const preference = normalizedPreference(input);
  const eDpi = sensitivity === undefined ? undefined : dpi * sensitivity;

  const reactionNeed = clamp((reaction - 180) / 520, 0, 1);
  const acquireNeed = clamp((acquire - 280) / 1500, 0, 1);
  const missNeed = 1 - hitRate;
  const pathNeed = 1 - pathEfficiency;
  const visibilityNeed = clamp(
    reactionNeed * 0.3 +
      acquireNeed * 0.25 +
      missNeed * 0.25 +
      pathNeed * 0.2 +
      (preference === "visibility" ? 0.22 : 0) -
      (preference === "precision" || preference === "dot" ? 0.12 : 0),
    0,
    1,
  );
  const precisionScore = clamp(
    (1 - reactionNeed) * 0.25 +
      (1 - acquireNeed) * 0.25 +
      hitRate * 0.3 +
      pathEfficiency * 0.2,
    0,
    1,
  );
  const highSensitivityNeed =
    eDpi === undefined
      ? clamp((dpi - 800) / 5600, 0, 1) * 0.2
      : clamp((eDpi - 240) / 500, 0, 1);

  const requestedColor = input.color ?? input.preferredColor;
  const primaryColor = normalizeHex(
    requestedColor,
    preference === "visibility" ? "#D7FF3F" : "#2DE2E6",
  );
  const trainingColor = normalizeHex(requestedColor, "#7CFF6B");
  const funColor = normalizeHex(requestedColor, "#FF6BD6");

  const competitiveLength = clampInteger(
    2 + visibilityNeed * 2.4,
    1,
    5,
    3,
  );
  const competitiveThickness = clampInteger(
    1 + visibilityNeed * 1.2 + highSensitivityNeed * 0.35,
    1,
    3,
    1,
  );
  const competitiveOffset = clampInteger(
    1 +
      visibilityNeed * 2 -
      (preference === "precision" || preference === "dot" ? 0.5 : 0),
    0,
    4,
    2,
  );
  const useDot =
    preference === "dot" ||
    (precisionScore >= 0.87 && competitiveLength <= 2);

  const competitive = buildProfile(
    {
      id: "competitive-primary",
      name: "竞技主方案",
      category: "competitive",
      summary: "静态短线与清晰中心区，优先首发定位和实战可读性。",
      color: primaryColor,
      outlines: true,
      outlineOpacity: clampDecimal(0.55 + visibilityNeed * 0.35, 0, 1, 0.7),
      outlineThickness: visibilityNeed > 0.78 ? 2 : 1,
      centerDot: useDot,
      dotOpacity: 1,
      dotThickness: visibilityNeed > 0.68 ? 2 : 1,
      inner: {
        enabled: preference !== "dot",
        lengthX: competitiveLength,
        lengthY: competitiveLength,
        thickness: competitiveThickness,
        offset: competitiveOffset,
        opacity: 1,
        movementError: false,
        firingError: false,
      },
      outer: { ...DISABLED_LINE },
      sniperDotSize: clampDecimal(
        0.55 + visibilityNeed * 0.45,
        0,
        4,
        0.75,
      ),
    },
    [
      `反应中位数 ${Math.round(reaction)} ms，准星可见性补偿 ${Math.round(visibilityNeed * 100)}%。`,
      `Aim 命中率 ${Math.round(hitRate * 100)}%，路径效率 ${Math.round(pathEfficiency * 100)}%。`,
      eDpi === undefined
        ? `DPI ${dpi}；未填写游戏灵敏度，因此仅做轻量 DPI 修正。`
        : `DPI ${dpi} × 灵敏度 ${formatNumber(sensitivity!)} = eDPI ${Math.round(eDpi)}。`,
    ],
  );

  const training = buildProfile(
    {
      id: "stable-training",
      name: "稳定训练方案",
      category: "training",
      summary: "较大主线稳定追踪，低透明外线反馈移动与开火误差。",
      color: trainingColor,
      outlines: true,
      outlineOpacity: 0.72,
      outlineThickness: 1,
      centerDot: false,
      dotOpacity: 1,
      dotThickness: 2,
      inner: {
        enabled: true,
        lengthX: clampInteger(competitiveLength + 2, 3, 7, 5),
        lengthY: clampInteger(competitiveLength + 2, 3, 7, 5),
        thickness: clampInteger(competitiveThickness + 1, 1, 4, 2),
        offset: clampInteger(competitiveOffset + 1, 1, 6, 3),
        opacity: 1,
        movementError: false,
        firingError: false,
      },
      outer: {
        enabled: true,
        lengthX: 2,
        lengthY: 2,
        thickness: 1,
        offset: clampInteger(competitiveOffset + 5, 4, 9, 7),
        opacity: 0.38,
        movementError: true,
        firingError: true,
      },
      sniperDotSize: clampDecimal(
        0.72 + visibilityNeed * 0.38,
        0,
        4,
        0.8,
      ),
    },
    [
      "内线保持静态，让眼睛建立稳定的中心参照。",
      "外线开启移动与开火误差，用于练习停枪和首发节奏。",
      `寻敌中位数 ${Math.round(acquire)} ms；超时 ${timeouts}/${attempts}。`,
    ],
  );

  const cat = buildProfile(
    {
      id: "pixel-cat-native",
      name: "像素小猫 · 原生近似",
      category: "fun",
      summary: "只用游戏原生中心点与非等长线拼出像素猫脸意象，可直接导入。",
      color: funColor,
      outlines: true,
      outlineOpacity: 0.8,
      outlineThickness: 1,
      centerDot: true,
      dotOpacity: 1,
      dotThickness: 2,
      inner: {
        enabled: true,
        lengthX: 1,
        lengthY: 1,
        thickness: 4,
        offset: 0,
        opacity: 1,
        movementError: false,
        firingError: false,
      },
      outer: {
        enabled: true,
        lengthX: 4,
        lengthY: 1,
        thickness: 1,
        offset: 4,
        opacity: 1,
        movementError: false,
        firingError: false,
      },
      sniperDotSize: 0.8,
    },
    [
      "VALORANT 不支持图片准星；该造型由中心点、独立横纵长度和外线原生近似。",
      "所有尺寸都在游戏允许范围内，趣味造型仍可作为休闲模式准星。",
    ],
  );

  return [competitive, training, cat];
}
