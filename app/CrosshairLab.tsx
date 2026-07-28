"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  generateProfiles,
  normalizeHex,
  serializeCrosshair,
  validateCrosshairCode,
  type CrosshairConfig,
  type CrosshairProfile,
} from "./crosshair";
import {
  countdownSeconds,
  remainingSecondsTenths,
  segmentIntersectsCircle,
} from "./aim-math";
import { SensitivityTest } from "./SensitivityTest";
import type { SensitivityRecommendation } from "./sensitivity";

type Stage = "profile" | "reaction" | "aim" | "sensitivity" | "result";
type ReactionPhase = "idle" | "waiting" | "ready" | "feedback" | "done";
type AimPhase = "idle" | "countdown" | "running" | "paused" | "finished";
type Playstyle = "precision" | "balanced" | "tracking";
type PreviewMode = "still" | "move" | "burst" | "ads";
type PreviewScene = "range" | "bright" | "smoke";
type InterfaceTheme = "tactical" | "ice" | "ember" | "light";

type AimTarget = {
  id: number;
  x: number;
  y: number;
  radius: number;
  bornAt: number;
  startX: number;
  startY: number;
};

type AimSummary = {
  hits: number;
  misses: number;
  medianAcquireMs: number;
  efficiency: number;
  pathPx: number;
};

type WeaponMeta = {
  en: string;
  zh: string;
  price: number;
  fireRate: number;
  magazine: number;
};

const AIM_DURATION_MS = 30_000;
const TARGET_LIFETIME_MS = 1_500;
const REACTION_VALID_MIN = 100;
const REACTION_VALID_MAX = 1_000;

const THEMES: Array<{
  id: InterfaceTheme;
  name: string;
  detail: string;
  swatches: [string, string];
}> = [
  {
    id: "tactical",
    name: "战术薄荷",
    detail: "默认深色，高对比",
    swatches: ["#080d0d", "#6cf2c2"],
  },
  {
    id: "ice",
    name: "冰川蓝",
    detail: "冷色、低视觉疲劳",
    swatches: ["#08121c", "#6ab9ff"],
  },
  {
    id: "ember",
    name: "赤焰红",
    detail: "暖色竞技氛围",
    swatches: ["#160b0c", "#ff5968"],
  },
  {
    id: "light",
    name: "训练场亮色",
    detail: "日间与强光环境",
    swatches: ["#edf1e7", "#087a62"],
  },
];

const STAGES: Array<{ id: Stage; index: string; label: string }> = [
  { id: "profile", index: "01", label: "习惯建档" },
  { id: "reaction", index: "02", label: "反应测试" },
  { id: "aim", index: "03", label: "瞄准测试" },
  { id: "sensitivity", index: "04", label: "灵敏度测试" },
  { id: "result", index: "05", label: "生成方案" },
];

const WEAPON_GROUPS: Array<{
  label: string;
  weapons: WeaponMeta[];
}> = [
  {
    label: "佩枪",
    weapons: [
      { en: "Bandit", zh: "追猎", price: 600, fireRate: 5.1, magazine: 8 },
      { en: "Classic", zh: "标配", price: 0, fireRate: 6.75, magazine: 12 },
      { en: "Shorty", zh: "短炮", price: 300, fireRate: 3, magazine: 2 },
      { en: "Frenzy", zh: "狂怒", price: 450, fireRate: 10, magazine: 15 },
      { en: "Ghost", zh: "鬼魅", price: 500, fireRate: 6.75, magazine: 13 },
      { en: "Sheriff", zh: "正义", price: 800, fireRate: 4, magazine: 6 },
    ],
  },
  {
    label: "冲锋枪",
    weapons: [
      { en: "Stinger", zh: "蜂刺", price: 1_100, fireRate: 16, magazine: 20 },
      {
        en: "Spectre",
        zh: "骇灵",
        price: 1_600,
        fireRate: 13.33,
        magazine: 30,
      },
    ],
  },
  {
    label: "霰弹枪",
    weapons: [
      { en: "Bucky", zh: "雄鹿", price: 850, fireRate: 1.1, magazine: 5 },
      { en: "Judge", zh: "判官", price: 1_850, fireRate: 3.5, magazine: 5 },
    ],
  },
  {
    label: "步枪",
    weapons: [
      {
        en: "Bulldog",
        zh: "獠犬",
        price: 2_050,
        fireRate: 10,
        magazine: 24,
      },
      {
        en: "Guardian",
        zh: "戍卫",
        price: 2_250,
        fireRate: 5.25,
        magazine: 12,
      },
      {
        en: "Phantom",
        zh: "幻影",
        price: 2_900,
        fireRate: 11,
        magazine: 30,
      },
      {
        en: "Vandal",
        zh: "狂徒",
        price: 2_900,
        fireRate: 9.75,
        magazine: 25,
      },
    ],
  },
  {
    label: "狙击枪",
    weapons: [
      { en: "Marshal", zh: "飞将", price: 950, fireRate: 1.5, magazine: 5 },
      {
        en: "Outlaw",
        zh: "莽侠",
        price: 2_400,
        fireRate: 2.75,
        magazine: 2,
      },
      {
        en: "Operator",
        zh: "冥驹",
        price: 4_700,
        fireRate: 0.6,
        magazine: 5,
      },
    ],
  },
  {
    label: "重武器",
    weapons: [
      { en: "Ares", zh: "战神", price: 1_600, fireRate: 13, magazine: 50 },
      { en: "Odin", zh: "奥丁", price: 3_200, fireRate: 12, magazine: 100 },
    ],
  },
];

const median = (values: number[]) => {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]
    : (sorted[middle - 1] + sorted[middle]) / 2;
};

function Crosshair({
  config,
  scale = 1,
  mode = "still",
  sniper = false,
  className = "",
}: {
  config: CrosshairConfig;
  scale?: number;
  mode?: PreviewMode;
  sniper?: boolean;
  className?: string;
}) {
  const spread =
    mode === "move" ? 1.7 : mode === "burst" ? 2.25 : mode === "ads" ? 0.78 : 1;
  const color = config.color;
  const outline = config.outlines
    ? `0 0 0 ${Math.max(1, config.outlineThickness) * scale}px rgba(0,0,0,${
        config.outlineOpacity
      })`
    : "none";
  const style = {
    "--crosshair-color": color,
    "--crosshair-scale": scale,
    "--crosshair-spread": spread,
    "--crosshair-outline": outline,
  } as CSSProperties;

  if (sniper) {
    return (
      <div className={`crosshair sniper-dot ${className}`} style={style}>
        <i
          style={{
            width: `${Math.max(2, config.sniperDotSize * 2) * scale}px`,
            height: `${Math.max(2, config.sniperDotSize * 2) * scale}px`,
            background: color,
            boxShadow: outline,
          }}
        />
      </div>
    );
  }

  const renderLines = (
    kind: "inner" | "outer",
    line: CrosshairConfig["inner"],
  ) => {
    if (!line.enabled) return null;
    const gap =
      (line.offset + (kind === "outer" ? 4 : 0)) * scale * spread + 1;
    const thickness = Math.max(1, line.thickness * scale);
    const horizontalLength = Math.max(0, line.lengthX * scale);
    const verticalLength = Math.max(0, line.lengthY * scale);
    const shared: CSSProperties = {
      background: color,
      opacity: line.opacity,
      boxShadow: outline,
    };
    return (
      <>
        <i
          className={`${kind}-line line-left`}
          style={{
            ...shared,
            width: `${horizontalLength}px`,
            height: `${thickness}px`,
            transform: `translate(calc(-100% - ${gap}px), -50%)`,
          }}
        />
        <i
          className={`${kind}-line line-right`}
          style={{
            ...shared,
            width: `${horizontalLength}px`,
            height: `${thickness}px`,
            transform: `translate(${gap}px, -50%)`,
          }}
        />
        <i
          className={`${kind}-line line-top`}
          style={{
            ...shared,
            width: `${thickness}px`,
            height: `${verticalLength}px`,
            transform: `translate(-50%, calc(-100% - ${gap}px))`,
          }}
        />
        <i
          className={`${kind}-line line-bottom`}
          style={{
            ...shared,
            width: `${thickness}px`,
            height: `${verticalLength}px`,
            transform: `translate(-50%, ${gap}px)`,
          }}
        />
      </>
    );
  };

  return (
    <div className={`crosshair ${className}`} style={style} aria-hidden="true">
      {renderLines("outer", config.outer)}
      {renderLines("inner", config.inner)}
      {config.centerDot && (
        <i
          className="center-dot"
          style={{
            width: `${Math.max(1, config.dotThickness * scale)}px`,
            height: `${Math.max(1, config.dotThickness * scale)}px`,
            background: color,
            boxShadow: outline,
          }}
        />
      )}
    </div>
  );
}

function Metric({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <article className="metric-card">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}

export function CrosshairLab() {
  const [stage, setStage] = useState<Stage>("profile");
  const [interfaceTheme, setInterfaceTheme] =
    useState<InterfaceTheme>("tactical");
  const [appearanceOpen, setAppearanceOpen] = useState(false);
  const themeStorageReadyRef = useRef(false);
  const [dpi, setDpi] = useState(800);
  const [sensitivity, setSensitivity] = useState(0.35);
  const [includeSensitivity, setIncludeSensitivity] = useState(true);
  const [playstyle, setPlaystyle] = useState<Playstyle>("balanced");
  const [inputDevice, setInputDevice] = useState<"mouse" | "trackpad">("mouse");
  const [preferredColor, setPreferredColor] = useState("#65FFD0");

  const [reactionPhase, setReactionPhase] =
    useState<ReactionPhase>("idle");
  const [reactionScores, setReactionScores] = useState<number[]>([]);
  const [reactionPracticeDone, setReactionPracticeDone] = useState(false);
  const [reactionNotice, setReactionNotice] = useState(
    "先做 1 次练习，再记录 5 次有效成绩。",
  );
  const reactionTimerRef = useRef<number | null>(null);
  const reactionReadyAtRef = useRef(0);
  const reactionPracticeRef = useRef(false);
  const reactionScoresRef = useRef<number[]>([]);

  const [aimPhase, setAimPhaseState] = useState<AimPhase>("idle");
  const [aimCountdown, setAimCountdown] = useState(3);
  const [aimRemaining, setAimRemaining] = useState(30);
  const [aimTarget, setAimTarget] = useState<AimTarget | null>(null);
  const [aimHits, setAimHits] = useState(0);
  const [aimMisses, setAimMisses] = useState(0);
  const [cursor, setCursor] = useState({ x: 0, y: 0, visible: false });
  const [aimSummary, setAimSummary] = useState<AimSummary | null>(null);
  const arenaRef = useRef<HTMLDivElement | null>(null);
  const aimPhaseRef = useRef<AimPhase>("idle");
  const aimFrameRef = useRef<number | null>(null);
  const countdownEndRef = useRef(0);
  const runEndRef = useRef(0);
  const pausedRemainingRef = useRef(AIM_DURATION_MS);
  const targetRef = useRef<AimTarget | null>(null);
  const cursorRef = useRef({ x: 0, y: 0, hasValue: false });
  const previousCursorRef = useRef({ x: 0, y: 0, hasValue: false });
  const targetPathRef = useRef(0);
  const totalPathRef = useRef(0);
  const hitsRef = useRef(0);
  const missesRef = useRef(0);
  const seekTimesRef = useRef<number[]>([]);
  const efficienciesRef = useRef<number[]>([]);
  const targetIdRef = useRef(0);

  const [profiles, setProfiles] = useState<CrosshairProfile[]>([]);
  const [activeProfileId, setActiveProfileId] = useState("");
  const [activeConfig, setActiveConfig] = useState<CrosshairConfig | null>(null);
  const [copied, setCopied] = useState(false);
  const [selectedWeapon, setSelectedWeapon] = useState("Vandal");
  const [previewMode, setPreviewMode] = useState<PreviewMode>("still");
  const [previewScene, setPreviewScene] = useState<PreviewScene>("range");
  const [previewZoom, setPreviewZoom] = useState(2);
  const [sensitivityRecommendation, setSensitivityRecommendation] =
    useState<SensitivityRecommendation | null>(null);

  const reactionMedian = useMemo(
    () => Math.round(median(reactionScores)),
    [reactionScores],
  );
  const activeStageIndex = STAGES.findIndex((item) => item.id === stage);
  const selectedWeaponGroup =
    WEAPON_GROUPS.find((group) =>
      group.weapons.some((weapon) => weapon.en === selectedWeapon),
    )?.label ?? "步枪";
  const selectedWeaponInfo =
    WEAPON_GROUPS.flatMap((group) => group.weapons).find(
      (weapon) => weapon.en === selectedWeapon,
    ) ?? WEAPON_GROUPS[3].weapons[3];
  const isSniper = selectedWeaponGroup === "狙击枪";
  const code = activeConfig ? serializeCrosshair(activeConfig) : "";
  const codeIsValid = activeConfig ? validateCrosshairCode(code) : false;
  const eDpi = includeSensitivity ? Math.round(dpi * sensitivity) : null;
  const abstractPresets = useMemo(() => {
    const base = profiles[0]?.config;
    const cat = profiles[2]?.config;
    if (!base || !cat) return [];
    const color = activeConfig?.color ?? base.color;
    const shape = (
      id: string,
      name: string,
      summary: string,
      changes: Partial<CrosshairConfig>,
    ): CrosshairConfig => ({
      ...base,
      ...changes,
      id,
      name,
      category: "fun",
      summary,
      color,
      inner: { ...base.inner, ...(changes.inner ?? {}) },
      outer: { ...base.outer, ...(changes.outer ?? {}) },
    });
    return [
      {
        ...cat,
        color,
        name: "像素小猫",
        summary: "用中心点、横纵独立线段近似猫脸轮廓。",
      },
      shape("native-flower", "四叶花", "粗短内线围绕中心点形成花瓣感。", {
        centerDot: true,
        dotThickness: 2,
        inner: {
          ...base.inner,
          enabled: true,
          lengthX: 1,
          lengthY: 1,
          thickness: 4,
          offset: 2,
        },
        outer: { ...base.outer, enabled: false },
      }),
      shape("native-halo", "微光环", "小间隙外线构成紧凑的空心光环。", {
        centerDot: false,
        inner: { ...base.inner, enabled: false },
        outer: {
          ...base.outer,
          enabled: true,
          lengthX: 2,
          lengthY: 2,
          thickness: 2,
          offset: 4,
          opacity: 1,
        },
      }),
      shape("native-brackets", "像素括号", "横向较长、纵向收短，突出头部宽度。", {
        centerDot: true,
        dotThickness: 1,
        inner: {
          ...base.inner,
          enabled: true,
          lengthX: 5,
          lengthY: 2,
          thickness: 2,
          offset: 3,
        },
        outer: {
          ...base.outer,
          enabled: true,
          lengthX: 1,
          lengthY: 4,
          thickness: 1,
          offset: 7,
          opacity: 1,
        },
      }),
      shape("native-star", "星芒", "中心点配双层短线，像素化星芒但保持原生。", {
        centerDot: true,
        dotThickness: 2,
        inner: {
          ...base.inner,
          enabled: true,
          lengthX: 3,
          lengthY: 3,
          thickness: 1,
          offset: 1,
        },
        outer: {
          ...base.outer,
          enabled: true,
          lengthX: 1,
          lengthY: 1,
          thickness: 1,
          offset: 6,
          opacity: 1,
        },
      }),
    ];
  }, [activeConfig?.color, profiles]);

  const setAimPhase = (next: AimPhase) => {
    aimPhaseRef.current = next;
    setAimPhaseState(next);
  };

  useEffect(() => {
    return () => {
      if (reactionTimerRef.current !== null) {
        window.clearTimeout(reactionTimerRef.current);
      }
      if (aimFrameRef.current !== null) {
        window.cancelAnimationFrame(aimFrameRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      themeStorageReadyRef.current = true;
      try {
        const saved = window.localStorage.getItem("vscope-interface-theme");
        if (THEMES.some((theme) => theme.id === saved)) {
          setInterfaceTheme(saved as InterfaceTheme);
        } else {
          window.localStorage.setItem("vscope-interface-theme", "tactical");
        }
      } catch {
        // Some browsers disable storage for file:// pages; themes still work.
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (themeStorageReadyRef.current) {
      try {
        window.localStorage.setItem("vscope-interface-theme", interfaceTheme);
      } catch {
        // Keep the selected theme for this session when storage is unavailable.
      }
    }
  }, [interfaceTheme]);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [stage]);

  const goToStage = (next: Stage) => {
    const nextIndex = STAGES.findIndex((item) => item.id === next);
    if (nextIndex <= activeStageIndex) setStage(next);
  };

  const scheduleReactionRound = () => {
    if (reactionTimerRef.current !== null) {
      window.clearTimeout(reactionTimerRef.current);
    }
    setReactionPhase("waiting");
    setReactionNotice("等待颜色变化…");
    const delay = 1_500 + Math.random() * 2_000;
    reactionTimerRef.current = window.setTimeout(() => {
      reactionReadyAtRef.current = performance.now();
      setReactionPhase("ready");
      setReactionNotice("现在！");
    }, delay);
  };

  const startReactionTest = () => {
    reactionScoresRef.current = [];
    reactionPracticeRef.current = false;
    setReactionPracticeDone(false);
    setReactionScores([]);
    scheduleReactionRound();
  };

  const handleReactionPanel = () => {
    if (reactionPhase === "idle" || reactionPhase === "done") return;
    if (reactionPhase === "feedback") return;
    if (reactionPhase === "waiting") {
      if (reactionTimerRef.current !== null) {
        window.clearTimeout(reactionTimerRef.current);
      }
      setReactionPhase("feedback");
      setReactionNotice("抢跑了，这一轮不计分。");
      reactionTimerRef.current = window.setTimeout(scheduleReactionRound, 900);
      return;
    }
    if (reactionPhase !== "ready") return;
    const elapsed = Math.round(performance.now() - reactionReadyAtRef.current);
    setReactionPhase("feedback");
    if (elapsed < REACTION_VALID_MIN || elapsed > REACTION_VALID_MAX) {
      setReactionNotice(
        elapsed < REACTION_VALID_MIN
          ? `${elapsed} ms · 判定为预判，请重做`
          : `${elapsed} ms · 本轮超时，请重做`,
      );
      reactionTimerRef.current = window.setTimeout(scheduleReactionRound, 900);
      return;
    }
    if (!reactionPracticeRef.current) {
      reactionPracticeRef.current = true;
      setReactionPracticeDone(true);
      setReactionNotice(`${elapsed} ms · 练习完成，正式测试开始`);
      reactionTimerRef.current = window.setTimeout(scheduleReactionRound, 900);
      return;
    }
    const nextScores = [...reactionScoresRef.current, elapsed];
    reactionScoresRef.current = nextScores;
    setReactionScores(nextScores);
    if (nextScores.length >= 5) {
      setReactionPhase("done");
      setReactionNotice(
        `完成 · 中位反应 ${Math.round(median(nextScores))} ms`,
      );
    } else {
      setReactionNotice(
        `${elapsed} ms · 已记录 ${nextScores.length}/5`,
      );
      reactionTimerRef.current = window.setTimeout(scheduleReactionRound, 850);
    }
  };

  const spawnTarget = (now: number) => {
    const arena = arenaRef.current;
    if (!arena) return;
    const bounds = arena.getBoundingClientRect();
    const radius = bounds.width < 640 ? 19 : 22;
    const padding = radius + 18;
    const previous = targetRef.current;
    const mouse = cursorRef.current;
    let x = bounds.width / 2;
    let y = bounds.height / 2;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      const candidateX = padding + Math.random() * (bounds.width - padding * 2);
      const candidateY =
        padding + 56 + Math.random() * (bounds.height - padding * 2 - 56);
      const farFromMouse =
        !mouse.hasValue ||
        Math.hypot(candidateX - mouse.x, candidateY - mouse.y) > 115;
      const farFromPrevious =
        !previous ||
        Math.hypot(candidateX - previous.x, candidateY - previous.y) > 145;
      if (farFromMouse && farFromPrevious) {
        x = candidateX;
        y = candidateY;
        break;
      }
    }
    const next: AimTarget = {
      id: (targetIdRef.current += 1),
      x,
      y,
      radius,
      bornAt: now,
      startX: mouse.hasValue ? mouse.x : bounds.width / 2,
      startY: mouse.hasValue ? mouse.y : bounds.height / 2,
    };
    targetPathRef.current = 0;
    targetRef.current = next;
    setAimTarget(next);
  };

  const finishAimTest = () => {
    if (aimFrameRef.current !== null) {
      window.cancelAnimationFrame(aimFrameRef.current);
      aimFrameRef.current = null;
    }
    setAimPhase("finished");
    setAimTarget(null);
    targetRef.current = null;
    const summary: AimSummary = {
      hits: hitsRef.current,
      misses: missesRef.current,
      medianAcquireMs: Math.round(median(seekTimesRef.current)),
      efficiency: Math.round(median(efficienciesRef.current) * 100),
      pathPx: Math.round(totalPathRef.current),
    };
    setAimSummary(summary);
  };

  const runAimFrame = (now: number) => {
    if (aimPhaseRef.current === "countdown") {
      const remaining = countdownEndRef.current - now;
      setAimCountdown(countdownSeconds(countdownEndRef.current, now));
      if (remaining <= 0) {
        setAimPhase("running");
        runEndRef.current = now + pausedRemainingRef.current;
        previousCursorRef.current = {
          ...cursorRef.current,
          hasValue: cursorRef.current.hasValue,
        };
        spawnTarget(now);
      }
    } else if (aimPhaseRef.current === "running") {
      const remaining = runEndRef.current - now;
      setAimRemaining(remainingSecondsTenths(runEndRef.current, now));
      if (remaining <= 0) {
        finishAimTest();
        return;
      }
      const currentTarget = targetRef.current;
      if (
        currentTarget &&
        now - currentTarget.bornAt >= TARGET_LIFETIME_MS
      ) {
        missesRef.current += 1;
        setAimMisses(missesRef.current);
        spawnTarget(now);
      }
    }
    if (
      aimPhaseRef.current === "countdown" ||
      aimPhaseRef.current === "running"
    ) {
      aimFrameRef.current = window.requestAnimationFrame(runAimFrame);
    }
  };

  const startAimTest = () => {
    if (aimFrameRef.current !== null) {
      window.cancelAnimationFrame(aimFrameRef.current);
    }
    hitsRef.current = 0;
    missesRef.current = 0;
    seekTimesRef.current = [];
    efficienciesRef.current = [];
    totalPathRef.current = 0;
    targetPathRef.current = 0;
    targetRef.current = null;
    cursorRef.current = { x: 0, y: 0, hasValue: false };
    previousCursorRef.current = { x: 0, y: 0, hasValue: false };
    pausedRemainingRef.current = AIM_DURATION_MS;
    setAimHits(0);
    setAimMisses(0);
    setAimSummary(null);
    setAimTarget(null);
    setAimRemaining(30);
    setAimCountdown(3);
    countdownEndRef.current = performance.now() + 3_000;
    setAimPhase("countdown");
    aimFrameRef.current = window.requestAnimationFrame(runAimFrame);
  };

  const pauseAimTest = () => {
    if (aimPhaseRef.current !== "running") return;
    pausedRemainingRef.current = Math.max(0, runEndRef.current - performance.now());
    setAimPhase("paused");
    setAimTarget(null);
    targetRef.current = null;
    if (aimFrameRef.current !== null) {
      window.cancelAnimationFrame(aimFrameRef.current);
      aimFrameRef.current = null;
    }
  };

  const resumeAimTest = () => {
    setAimCountdown(3);
    countdownEndRef.current = performance.now() + 3_000;
    setAimPhase("countdown");
    aimFrameRef.current = window.requestAnimationFrame(runAimFrame);
  };

  const handleArenaMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType && event.pointerType !== "mouse") return;
    const arena = arenaRef.current;
    if (!arena) return;
    const bounds = arena.getBoundingClientRect();
    const current = {
      x: event.clientX - bounds.left,
      y: event.clientY - bounds.top,
      hasValue: true,
    };
    const previous = previousCursorRef.current.hasValue
      ? previousCursorRef.current
      : current;
    const segmentLength = Math.hypot(
      current.x - previous.x,
      current.y - previous.y,
    );
    cursorRef.current = current;
    setCursor({ x: current.x, y: current.y, visible: true });

    if (aimPhaseRef.current === "running") {
      targetPathRef.current += segmentLength;
      totalPathRef.current += segmentLength;
      const target = targetRef.current;
      if (
        target &&
        segmentIntersectsCircle(
          previous.x,
          previous.y,
          current.x,
          current.y,
          target.x,
          target.y,
          target.radius,
        )
      ) {
        const now = performance.now();
        if (now < runEndRef.current) {
          const direct = Math.hypot(
            target.x - target.startX,
            target.y - target.startY,
          );
          const efficiency = Math.min(
            1,
            direct / Math.max(direct, targetPathRef.current),
          );
          seekTimesRef.current.push(now - target.bornAt);
          efficienciesRef.current.push(efficiency);
          hitsRef.current += 1;
          setAimHits(hitsRef.current);
          spawnTarget(now);
        }
      }
    }
    previousCursorRef.current = current;
  };

  const buildProfiles = (
    recommendation: SensitivityRecommendation | null =
      sensitivityRecommendation,
  ) => {
    if (!aimSummary) return;
    const finalSensitivity =
      recommendation?.recommendedSensitivity ??
      (includeSensitivity ? sensitivity : undefined);
    const generated = generateProfiles({
      dpi,
      sensitivity: finalSensitivity,
      reactionMs: reactionMedian,
      hits: aimSummary.hits,
      timeouts: aimSummary.misses,
      aimAcquireMedianMs: aimSummary.medianAcquireMs,
      pathEfficiency: aimSummary.efficiency,
      preference: playstyle,
      color: normalizeHex(preferredColor),
    });
    setProfiles(generated);
    setActiveProfileId(generated[0].id);
    setActiveConfig(generated[0].config);
    if (recommendation) {
      setSensitivityRecommendation(recommendation);
    }
    setStage("result");
  };

  const chooseProfile = (profile: CrosshairProfile) => {
    setActiveProfileId(profile.id);
    setActiveConfig(profile.config);
    setCopied(false);
  };

  const updateConfig = (
    changes: Omit<Partial<CrosshairConfig>, "inner" | "outer"> & {
      inner?: Partial<CrosshairConfig["inner"]>;
      outer?: Partial<CrosshairConfig["outer"]>;
    },
  ) => {
    setActiveConfig((current) => {
      if (!current) return current;
      return {
        ...current,
        ...changes,
        inner: { ...current.inner, ...(changes.inner ?? {}) },
        outer: { ...current.outer, ...(changes.outer ?? {}) },
      };
    });
    setCopied(false);
  };

  const copyCode = async () => {
    if (!codeIsValid) return;
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      const textarea = document.createElement("textarea");
      textarea.value = code;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand("copy");
      textarea.remove();
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2_000);
  };

  const restart = () => {
    if (reactionTimerRef.current !== null) {
      window.clearTimeout(reactionTimerRef.current);
    }
    if (aimFrameRef.current !== null) {
      window.cancelAnimationFrame(aimFrameRef.current);
    }
    setReactionPhase("idle");
    setReactionScores([]);
    setReactionPracticeDone(false);
    setReactionNotice("先做 1 次练习，再记录 5 次有效成绩。");
    setAimPhase("idle");
    setAimSummary(null);
    setSensitivityRecommendation(null);
    setProfiles([]);
    setActiveConfig(null);
    setStage("profile");
  };

  const accuracy = aimSummary
    ? Math.round(
        (aimSummary.hits / Math.max(1, aimSummary.hits + aimSummary.misses)) *
          100,
      )
    : 0;
  const reactionGrade =
    reactionMedian <= 190 ? "迅捷" : reactionMedian <= 250 ? "均衡" : "视觉强化";
  const confidence = sensitivityRecommendation
    ? sensitivityRecommendation.confidenceLabel === "high"
      ? "高"
      : sensitivityRecommendation.confidenceLabel === "medium"
        ? "中"
        : "低"
    : inputDevice === "mouse" && (aimSummary?.hits ?? 0) >= 10
      ? includeSensitivity
        ? "高"
        : "中"
      : "低";

  return (
    <div className={`app-shell theme-${interfaceTheme}`}>
      <header className="topbar">
        <button className="brand" onClick={restart} aria-label="返回首页并重置">
          <span className="brand-mark">V</span>
          <span>
            <strong>无畏准星实验室</strong>
            <small>V-SCOPE PERSONAL LAB</small>
          </span>
        </button>
        <nav className="stage-nav" aria-label="生成进度">
          {STAGES.map((item, index) => (
            <button
              key={item.id}
              className={[
                index === activeStageIndex ? "active" : "",
                index < activeStageIndex ? "complete" : "",
              ]
                .filter(Boolean)
                .join(" ")}
              onClick={() => goToStage(item.id)}
              disabled={index > activeStageIndex}
            >
              <span>{index < activeStageIndex ? "✓" : item.index}</span>
              {item.label}
            </button>
          ))}
        </nav>
        <div className="topbar-actions">
          <div className="appearance-control">
            <button
              type="button"
              className="appearance-button"
              onClick={() => setAppearanceOpen((current) => !current)}
              aria-expanded={appearanceOpen}
              aria-controls="appearance-menu"
            >
              <i />
              界面外观
            </button>
            {appearanceOpen && (
              <div
                className="appearance-menu"
                id="appearance-menu"
                role="dialog"
                aria-label="选择界面外观"
              >
                <span>界面主题</span>
                {THEMES.map((theme) => (
                  <button
                    type="button"
                    key={theme.id}
                    className={interfaceTheme === theme.id ? "selected" : ""}
                    onClick={() => {
                      setInterfaceTheme(theme.id);
                      setAppearanceOpen(false);
                    }}
                  >
                    <i>
                      <b style={{ background: theme.swatches[0] }} />
                      <b style={{ background: theme.swatches[1] }} />
                    </i>
                    <span>
                      <strong>{theme.name}</strong>
                      <small>{theme.detail}</small>
                    </span>
                    <em>{interfaceTheme === theme.id ? "✓" : ""}</em>
                  </button>
                ))}
              </div>
            )}
          </div>
          <div className="version-chip">
            <i />
            13.01 格式
          </div>
        </div>
      </header>

      <main>
        {stage === "profile" && (
          <section className="stage profile-stage">
            <div className="hero-copy">
              <p className="eyebrow">
                <span>PERSONAL AIM SIGNATURE</span>
                <i />
                  <span>01 / 05</span>
              </p>
              <h1>
                不是找一个准星，
                <br />
                是生成<span>你的准星。</span>
              </h1>
              <p className="hero-description">
                用设备数据、颜色反应与鼠标移动轨迹，分析你的视觉捕捉速度和控制方式，
                最后生成能直接导入《无畏契约》的原生准星代码。
              </p>
              <div className="hero-proof">
                <span>30 秒瞄准画像</span>
                <span>四档灵敏度实测</span>
                <span>19 把现役枪械预览</span>
                <span>本地计算，不上传数据</span>
              </div>
            </div>

            <div className="setup-layout">
              <div className="setup-card">
                <div className="card-heading">
                  <div>
                    <span className="step-number">STEP 01</span>
                    <h2>建立你的操作档案</h2>
                  </div>
                  <span className="status-dot">LOCAL</span>
                </div>

                <div className="field-grid">
                  <label className="field">
                    <span>鼠标 DPI</span>
                    <div className="input-suffix">
                      <input
                        data-testid="dpi-input"
                        type="number"
                        min={100}
                        max={32_000}
                        value={dpi}
                        onChange={(event) =>
                          setDpi(
                            Math.max(
                              100,
                              Math.min(32_000, Number(event.target.value)),
                            ),
                          )
                        }
                      />
                      <small>DPI</small>
                    </div>
                    <em>请填写鼠标驱动中真实使用的档位</em>
                  </label>

                  <label className="field">
                    <span className="field-label-row">
                      当前游戏灵敏度
                      <button
                        type="button"
                        className={`mini-toggle ${
                          includeSensitivity ? "on" : ""
                        }`}
                        onClick={() =>
                          setIncludeSensitivity((current) => !current)
                        }
                        aria-label="是否填写游戏灵敏度"
                      >
                        <i />
                      </button>
                    </span>
                    <div className="input-suffix">
                      <input
                        type="number"
                        min={0.01}
                        max={10}
                        step={0.01}
                        value={sensitivity}
                        disabled={!includeSensitivity}
                        onChange={(event) =>
                          setSensitivity(
                            Math.max(
                              0.01,
                              Math.min(10, Number(event.target.value)),
                            ),
                          )
                        }
                      />
                      <small>SENS</small>
                    </div>
                    <em>
                      {eDpi
                        ? `当前 eDPI：${eDpi}，将围绕此值实测`
                        : "未填写时以 240 eDPI 作为测试起点"}
                    </em>
                  </label>
                </div>

                <fieldset className="choice-field">
                  <legend>主要瞄准习惯</legend>
                  <div className="choice-grid">
                    {[
                      ["precision", "点射 / 一发", "更重视微小目标与头线"],
                      ["balanced", "均衡打法", "点射与连续跟枪都使用"],
                      ["tracking", "连续跟枪", "更重视移动中的可见性"],
                    ].map(([value, title, detail]) => (
                      <button
                        type="button"
                        key={value}
                        className={playstyle === value ? "selected" : ""}
                        onClick={() => setPlaystyle(value as Playstyle)}
                      >
                        <i />
                        <span>
                          <strong>{title}</strong>
                          <small>{detail}</small>
                        </span>
                      </button>
                    ))}
                  </div>
                </fieldset>

                <div className="bottom-fields">
                  <fieldset className="device-field">
                    <legend>输入设备</legend>
                    <div>
                      {[
                        ["mouse", "鼠标"],
                        ["trackpad", "触控板"],
                      ].map(([value, label]) => (
                        <button
                          type="button"
                          key={value}
                          className={inputDevice === value ? "selected" : ""}
                          onClick={() =>
                            setInputDevice(value as "mouse" | "trackpad")
                          }
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </fieldset>

                  <label className="color-field">
                    <span>偏好颜色</span>
                    <div>
                      <input
                        type="color"
                        value={preferredColor}
                        onChange={(event) =>
                          setPreferredColor(event.target.value.toUpperCase())
                        }
                      />
                      <code>{preferredColor.toUpperCase()}</code>
                    </div>
                  </label>
                </div>

                <button
                  className="primary-button"
                  type="button"
                  onClick={() => setStage("reaction")}
                >
                  开始建立瞄准画像
                  <span>→</span>
                </button>
              </div>

              <aside className="profile-preview">
                <div className="preview-grid" />
                <span className="preview-label">LIVE BASELINE</span>
                <Crosshair
                  config={{
                    id: "baseline",
                    name: "基准准星",
                    category: "competitive",
                    summary: "",
                    color: normalizeHex(preferredColor),
                    outlines: true,
                    outlineOpacity: 0.7,
                    outlineThickness: 1,
                    centerDot: false,
                    dotOpacity: 1,
                    dotThickness: 2,
                    inner: {
                      enabled: true,
                      lengthX: 4,
                      lengthY: 4,
                      thickness: 2,
                      offset: 2,
                      opacity: 1,
                      movementError: false,
                      firingError: false,
                    },
                    outer: {
                      enabled: false,
                      lengthX: 2,
                      lengthY: 2,
                      thickness: 1,
                      offset: 6,
                      opacity: 1,
                      movementError: false,
                      firingError: false,
                    },
                    sniperDotSize: 1,
                  }}
                  scale={2}
                />
                <div className="coordinate top">Y · 0.00</div>
                <div className="coordinate side">X · 0.00</div>
                <div className="preview-readout">
                  <div>
                    <span>输入</span>
                    <strong>{dpi} DPI</strong>
                  </div>
                  <div>
                    <span>有效灵敏度</span>
                    <strong>{eDpi ?? "待补全"}</strong>
                  </div>
                  <div>
                    <span>方案置信度</span>
                    <strong>{includeSensitivity ? "待测试" : "中"}</strong>
                  </div>
                </div>
              </aside>
            </div>
          </section>
        )}

        {stage === "reaction" && (
          <section className="stage test-stage">
            <div className="test-heading">
              <p className="eyebrow">
                <span>VISUAL REACTION</span>
                <i />
                  <span>02 / 05</span>
              </p>
              <h1>先测你的视觉捕捉速度。</h1>
              <p>
                面板会在随机时间由红变绿。变绿后立即点击；提前点击会判定为抢跑。
              </p>
            </div>

            <div className="reaction-layout">
              <div className="reaction-card">
                <div className="test-toolbar">
                  <span>
                    {reactionPracticeDone
                      ? `正式成绩 ${reactionScores.length}/5`
                      : "练习轮"}
                  </span>
                  <strong>
                    {reactionPhase === "idle"
                      ? "READY"
                      : reactionPhase === "done"
                        ? `${reactionMedian} MS`
                        : "LIVE"}
                  </strong>
                </div>
                <button
                  data-testid="reaction-panel"
                  type="button"
                  className={`reaction-panel ${reactionPhase}`}
                  onClick={handleReactionPanel}
                  aria-label={
                    reactionPhase === "ready"
                      ? "颜色已变化，现在点击"
                      : "等待颜色变化"
                  }
                  disabled={
                    reactionPhase === "idle" || reactionPhase === "done"
                  }
                >
                  <span />
                </button>
                <div className="reaction-status">
                  <div>
                    <i className={reactionPhase} />
                    <span>{reactionNotice}</span>
                  </div>
                  {reactionScores.length > 0 && (
                    <div className="score-dots">
                      {reactionScores.map((score, index) => (
                        <span key={`${score}-${index}`}>{score}</span>
                      ))}
                    </div>
                  )}
                </div>
                {reactionPhase === "idle" && (
                  <button
                    type="button"
                    className="primary-button compact"
                    onClick={startReactionTest}
                  >
                    启动颜色反应测试 <span>→</span>
                  </button>
                )}
                {reactionPhase === "done" && (
                  <button
                    type="button"
                    className="primary-button compact"
                    onClick={() => setStage("aim")}
                  >
                    进入瞄准测试 <span>→</span>
                  </button>
                )}
              </div>

              <aside className="test-notes">
                <span className="note-index">TEST / A</span>
                <h2>测量规则</h2>
                <ol>
                  <li>
                    <span>01</span>
                    <div>
                      <strong>随机等待</strong>
                      <small>每轮 1.5–3.5 秒，避免形成节奏预判</small>
                    </div>
                  </li>
                  <li>
                    <span>02</span>
                    <div>
                      <strong>只看颜色</strong>
                      <small>测试区不放倒计时与干扰文字</small>
                    </div>
                  </li>
                  <li>
                    <span>03</span>
                    <div>
                      <strong>中位数计分</strong>
                      <small>自动排除抢跑、预判与明显漏测</small>
                    </div>
                  </li>
                </ol>
                <div className="safety-note">
                  <i>i</i>
                  <p>
                    浏览器无法读取真实鼠标 DPI。你填写的数据只用于辅助解释，测试表现拥有更高权重。
                  </p>
                </div>
              </aside>
            </div>
          </section>
        )}

        {stage === "aim" && (
          <section className="stage aim-stage">
            <div className="aim-heading">
              <div>
                <p className="eyebrow">
                  <span>POINTER AIM TEST</span>
                  <i />
                  <span>03 / 05</span>
                </p>
                <h1>移动碰到，即算命中。</h1>
                <p>
                  这是内嵌的 Aim Lab 风格移动测试；全程无需点击目标。
                </p>
              </div>
              <div className="live-score">
                <div>
                  <span>命中</span>
                  <strong data-testid="aim-hits">{aimHits}</strong>
                </div>
                <div>
                  <span>超时</span>
                  <strong>{aimMisses}</strong>
                </div>
                <div>
                  <span>剩余</span>
                  <strong data-testid="aim-countdown">
                    {aimPhase === "countdown"
                      ? aimCountdown
                      : Math.ceil(aimRemaining)}
                    <small>s</small>
                  </strong>
                </div>
              </div>
            </div>

            <div
              ref={arenaRef}
              className={`aim-arena ${aimPhase}`}
              data-testid="aim-arena"
              onPointerMove={handleArenaMove}
              onPointerEnter={() =>
                setCursor((current) => ({ ...current, visible: true }))
              }
              onPointerLeave={() => {
                setCursor((current) => ({ ...current, visible: false }));
                pauseAimTest();
              }}
            >
              <div className="arena-grid" />
              <div className="arena-corner top-left">MOVEMENT PATH</div>
              <div className="arena-corner bottom-right">NO CLICK · HOVER HIT</div>

              {aimTarget && aimPhase === "running" && (
                <div
                  className="aim-target"
                  data-testid="aim-target"
                  style={{
                    width: aimTarget.radius * 2,
                    height: aimTarget.radius * 2,
                    left: aimTarget.x - aimTarget.radius,
                    top: aimTarget.y - aimTarget.radius,
                  }}
                >
                  <i />
                </div>
              )}

              {cursor.visible && aimPhase !== "idle" && (
                <div
                  className="custom-cursor"
                  style={{ left: cursor.x, top: cursor.y }}
                >
                  <i className="cursor-horizontal" />
                  <i className="cursor-vertical" />
                  <b />
                </div>
              )}

              {aimPhase === "idle" && (
                <div className="arena-overlay">
                  <span className="overlay-kicker">30 SECOND TEST</span>
                  <h2>准备好后，将鼠标移入测试区</h2>
                  <p>
                    目标每 1.5 秒刷新。高速甩过目标也会通过轨迹碰撞判定命中。
                  </p>
                  <button
                    type="button"
                    className="primary-button compact"
                    onClick={startAimTest}
                  >
                    开始 3 秒倒计时 <span>→</span>
                  </button>
                </div>
              )}

              {aimPhase === "countdown" && (
                <div className="countdown-overlay" aria-live="polite">
                  <span>GET READY</span>
                  <strong>{aimCountdown || "GO"}</strong>
                  <small>倒计时使用绝对时间校准</small>
                </div>
              )}

              {aimPhase === "paused" && (
                <div className="arena-overlay paused-overlay">
                  <span className="overlay-kicker">PAUSED</span>
                  <h2>鼠标已离开测试区</h2>
                  <p>测试已暂停，不会偷偷扣减时间。继续前会重新倒数 3 秒。</p>
                  <button
                    type="button"
                    className="primary-button compact"
                    onClick={resumeAimTest}
                  >
                    继续测试 <span>→</span>
                  </button>
                </div>
              )}

              {aimPhase === "finished" && aimSummary && (
                <div className="arena-overlay result-overlay">
                  <span className="overlay-kicker">TEST COMPLETE</span>
                  <h2>{aimSummary.hits} 次命中</h2>
                  <p>
                    命中率 {accuracy}% · 寻敌中位{" "}
                    {aimSummary.medianAcquireMs || "—"} ms · 路径效率{" "}
                    {aimSummary.efficiency || "—"}%
                  </p>
                  <div className="overlay-actions">
                    <button
                      type="button"
                      className="secondary-button"
                      onClick={startAimTest}
                    >
                      重测
                    </button>
                    <button
                      type="button"
                      className="primary-button compact"
                      onClick={() => setStage("sensitivity")}
                    >
                      继续测试灵敏度 <span>→</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="aim-footnote">
              <span>
                <i className="mint" />
                鼠标移动轨迹判定
              </span>
              <span>
                <i className="red" />
                点击不会额外得分
              </span>
              <span>
                <i className="blue" />
                移出区域自动暂停
              </span>
              {inputDevice === "trackpad" && (
                <strong>触控板测试将标记为低置信度</strong>
              )}
            </div>
          </section>
        )}

        {stage === "sensitivity" && aimSummary && (
          <section className="stage sensitivity-stage">
            <div className="aim-heading sensitivity-heading">
              <div>
                <p className="eyebrow">
                  <span>SENSITIVITY FINDER</span>
                  <i />
                  <span>04 / 05</span>
                </p>
                <h1>找出更适合你的灵敏度。</h1>
                <p>
                  依次测试四档灵敏度。鼠标移动会控制区内虚拟准星，碰到目标即可，
                  不需要点击。
                </p>
              </div>
            </div>
            <SensitivityTest
              dpi={dpi}
              currentSensitivity={
                includeSensitivity ? sensitivity : Math.round((240 / dpi) * 1000) / 1000
              }
              onComplete={(recommendation) => {
                setSensitivity(recommendation.recommendedSensitivity);
                setIncludeSensitivity(true);
                buildProfiles(recommendation);
              }}
            />
          </section>
        )}

        {stage === "result" && activeConfig && aimSummary && (
          <section className="stage result-stage">
            <div className="result-hero">
              <div>
                <p className="eyebrow">
                  <span>PERSONAL PROFILE READY</span>
                  <i />
                  <span>05 / 05</span>
                </p>
                <h1>
                  你的瞄准签名，
                  <br />
                  已经生成。
                </h1>
                <p>
                  推荐主要依据测试表现，DPI 与灵敏度只作弱修正。你可以切换方案、颜色和参数，代码会同步重建。
                </p>
              </div>
              <div className="result-seal">
                <span>推荐置信度</span>
                <strong>{confidence}</strong>
                <small>
                  {confidence === "高"
                    ? "三项测试数据完整"
                    : "建议使用鼠标重测以提高精度"}
                </small>
              </div>
            </div>

            <div className="metrics-grid">
              <Metric
                label="颜色反应"
                value={`${reactionMedian} ms`}
                detail={`${reactionGrade} · 5 次中位数`}
              />
              <Metric
                label="目标捕捉"
                value={`${aimSummary.medianAcquireMs || "—"} ms`}
                detail={`${aimSummary.hits} 次有效移动命中`}
              />
              <Metric
                label="命中率"
                value={`${accuracy}%`}
                detail={`${aimSummary.misses} 次目标超时`}
              />
              <Metric
                label="路径效率"
                value={`${aimSummary.efficiency || "—"}%`}
                detail={`${aimSummary.pathPx.toLocaleString()} px 总轨迹`}
              />
              <Metric
                label="推荐灵敏度"
                value={
                  sensitivityRecommendation
                    ? sensitivityRecommendation.recommendedSensitivity.toFixed(3)
                    : "—"
                }
                detail={
                  sensitivityRecommendation
                    ? `${Math.round(sensitivityRecommendation.recommendedEDpi)} eDPI · ${
                        sensitivityRecommendation.confidenceLabel === "high"
                          ? "高"
                          : sensitivityRecommendation.confidenceLabel === "medium"
                            ? "中"
                            : "低"
                      }置信度`
                    : "完成灵敏度测试后生成"
                }
              />
            </div>

            {sensitivityRecommendation && (
              <div className="sensitivity-result-card">
                <div>
                  <span>最适合你的 VALORANT 灵敏度</span>
                  <strong>
                    {sensitivityRecommendation.recommendedSensitivity.toFixed(3)}
                  </strong>
                  <small>
                    {dpi} DPI ·{" "}
                    {Math.round(sensitivityRecommendation.recommendedEDpi)} eDPI
                  </small>
                </div>
                <div className="sensitivity-range">
                  <span>建议微调范围</span>
                  <strong>
                    {sensitivityRecommendation.range.min.toFixed(3)} –{" "}
                    {sensitivityRecommendation.range.max.toFixed(3)}
                  </strong>
                  <small>
                    当前 {sensitivityRecommendation.currentSensitivity.toFixed(3)}
                    {" · "}
                    {sensitivityRecommendation.adjustmentPercent > 0 ? "+" : ""}
                    {sensitivityRecommendation.adjustmentPercent}%
                  </small>
                </div>
                <p>{sensitivityRecommendation.reasons[0]}</p>
              </div>
            )}

            <div className="recommendation-strip">
              <span>算法判断</span>
              <p>
                {aimSummary.efficiency >= 72 && accuracy >= 90
                  ? "你的路径控制干净、目标捕捉稳定，适合更小的静态准星，减少头部区域遮挡。"
                  : aimSummary.efficiency < 60
                    ? "你的移动速度不错，但路径有轻微过冲；中心锚点与描边能帮助快速刹停。"
                    : "你的速度与稳定性较均衡，建议使用中等间隙的静态十字作为长期主方案。"}
              </p>
              <strong>
                {dpi} DPI{" "}
                {sensitivityRecommendation
                  ? `· 推荐 ${Math.round(sensitivityRecommendation.recommendedEDpi)} eDPI`
                  : eDpi
                    ? `· ${eDpi} eDPI`
                    : "· 未提供 eDPI"}
              </strong>
            </div>

            <div className="profile-section">
              <div className="section-title">
                <div>
                  <span>01 / 选择形态</span>
                  <h2>三套原生方案</h2>
                </div>
                <p>
                  趣味形态也只使用游戏原生点、内线与外线，不使用叠加层图片。
                </p>
              </div>
              <div className="profile-options">
                {profiles.map((profile, index) => (
                  <button
                    key={profile.id}
                    type="button"
                    className={activeProfileId === profile.id ? "selected" : ""}
                    onClick={() => chooseProfile(profile)}
                  >
                    <div className="profile-option-top">
                      <span>0{index + 1}</span>
                      <em>{profile.category}</em>
                    </div>
                    <div className="mini-preview">
                      <Crosshair config={profile.config} scale={1.5} />
                    </div>
                    <h3>{profile.name}</h3>
                    <p>{profile.summary}</p>
                    <small>
                      {activeProfileId === profile.id ? "当前使用" : "选择方案"}
                      <i>→</i>
                    </small>
                  </button>
                ))}
              </div>
              <div className="abstract-library">
                <div>
                  <span>ABSTRACT / NATIVE</span>
                  <strong>抽象原生类目</strong>
                  <small>小猫、花、光环等均由游戏内矩形线段近似</small>
                </div>
                <div className="abstract-options">
                  {abstractPresets.map((preset) => (
                    <button
                      type="button"
                      key={preset.id}
                      className={activeProfileId === preset.id ? "selected" : ""}
                      onClick={() => {
                        setActiveProfileId(preset.id);
                        setActiveConfig(preset);
                        setCopied(false);
                      }}
                    >
                      <span>
                        <Crosshair config={preset} scale={1.05} />
                      </span>
                      <strong>{preset.name}</strong>
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="workbench">
              <div className="section-title workbench-title">
                <div>
                  <span>02 / 实战预览</span>
                  <h2>19 把现役枪械场景</h2>
                </div>
                <div className="scene-switcher">
                  {[
                    ["range", "训练场"],
                    ["bright", "亮色墙面"],
                    ["smoke", "烟雾"],
                  ].map(([value, label]) => (
                    <button
                      type="button"
                      key={value}
                      className={previewScene === value ? "selected" : ""}
                      onClick={() => setPreviewScene(value as PreviewScene)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="workbench-grid">
                <aside className="weapon-selector">
                  <div className="weapon-count">
                    <span>WEAPON INDEX</span>
                    <strong>19</strong>
                  </div>
                  <div className="weapon-scroll">
                    {WEAPON_GROUPS.map((group) => (
                      <div className="weapon-group" key={group.label}>
                        <span>{group.label}</span>
                        <div>
                          {group.weapons.map((weapon) => (
                            <button
                              type="button"
                              key={weapon.en}
                              className={
                                selectedWeapon === weapon.en ? "selected" : ""
                              }
                              onClick={() => {
                                setSelectedWeapon(weapon.en);
                                if (
                                  group.label !== "狙击枪" &&
                                  previewMode === "ads"
                                ) {
                                  setPreviewMode("still");
                                }
                              }}
                            >
                              <strong>{weapon.zh}</strong>
                              <small>
                                {weapon.en} · {weapon.price || "免费"}
                              </small>
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </aside>

                <div className="game-preview-panel">
                  <div className="preview-toolbar">
                    <div>
                      <span>{selectedWeaponGroup}</span>
                      <strong>{selectedWeaponInfo.zh}</strong>
                      <small>{selectedWeaponInfo.en}</small>
                    </div>
                    <div className="preview-modes">
                      {[
                        ["still", "静止"],
                        ["move", "移动"],
                        ["burst", "连射"],
                        ["ads", "ADS"],
                      ].map(([value, label]) => (
                        <button
                          type="button"
                          key={value}
                          className={previewMode === value ? "selected" : ""}
                          onClick={() => setPreviewMode(value as PreviewMode)}
                          disabled={value === "ads" && !isSniper}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <div className="zoom-control">
                      {[1, 2, 4].map((zoom) => (
                        <button
                          type="button"
                          key={zoom}
                          className={previewZoom === zoom ? "selected" : ""}
                          onClick={() => setPreviewZoom(zoom)}
                        >
                          {zoom}×
                        </button>
                      ))}
                    </div>
                  </div>

                  <div
                    className={`game-scene ${previewScene} ${
                      isSniper && previewMode === "ads" ? "scoped" : ""
                    }`}
                  >
                    <div className="scene-sky" />
                    <div className="scene-architecture left" />
                    <div className="scene-architecture right" />
                    <div className="scene-depth-lines" />
                    <div className="enemy-silhouette">
                      <i />
                      <b />
                    </div>
                    {isSniper && previewMode === "ads" && (
                      <div className="scope-overlay">
                        <i className="scope-horizontal" />
                        <i className="scope-vertical" />
                      </div>
                    )}
                    <Crosshair
                      config={activeConfig}
                      scale={previewZoom}
                      mode={previewMode}
                      sniper={isSniper && previewMode === "ads"}
                      className="scene-crosshair"
                    />
                    <span className="range-marker">22 M</span>
                    <div className="weapon-hud">
                      <span>
                        {selectedWeaponInfo.zh} /{" "}
                        {selectedWeaponInfo.en.toUpperCase()}
                      </span>
                      <strong>
                        {previewMode === "ads" ? "ADS" : "HIP"} /{" "}
                        {previewMode === "burst" ? "SPRAY SIM" : "STATIC"}
                      </strong>
                    </div>
                  </div>
                  <div className="weapon-specs" aria-label="当前枪械参数">
                    <div>
                      <span>价格</span>
                      <strong>
                        {selectedWeaponInfo.price
                          ? selectedWeaponInfo.price.toLocaleString()
                          : "免费"}
                      </strong>
                    </div>
                    <div>
                      <span>主射击射速</span>
                      <strong>{selectedWeaponInfo.fireRate} 发/秒</strong>
                    </div>
                    <div>
                      <span>弹匣</span>
                      <strong>{selectedWeaponInfo.magazine} 发</strong>
                    </div>
                    <small>国服中文名优先 · 参数以当前 PC 版基础主射击为准</small>
                  </div>
                  <div className="preview-disclaimer">
                    <span>视觉模拟</span>
                    枪械选择用于观察不同场景；VALORANT 的主准星档案通常对枪械通用，不会由网页自动逐枪绑定。
                  </div>
                </div>

                <aside className="tuning-panel">
                  <div className="tuning-heading">
                    <span>LIVE TUNING</span>
                    <strong>原生参数微调</strong>
                  </div>

                  <label className="tuning-color">
                    <span>准星颜色</span>
                    <div>
                      <input
                        type="color"
                        value={activeConfig.color}
                        onChange={(event) =>
                          updateConfig({ color: normalizeHex(event.target.value) })
                        }
                      />
                      <input
                        aria-label="准星十六进制颜色"
                        type="text"
                        maxLength={7}
                        value={activeConfig.color}
                        onChange={(event) =>
                          updateConfig({ color: normalizeHex(event.target.value) })
                        }
                      />
                    </div>
                  </label>

                  <label className="range-field">
                    <span>
                      内线长度 <strong>{activeConfig.inner.lengthX}</strong>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={20}
                      step={1}
                      value={activeConfig.inner.lengthX}
                      onChange={(event) =>
                        updateConfig({
                          inner: {
                            lengthX: Number(event.target.value),
                            lengthY: Number(event.target.value),
                          },
                        })
                      }
                    />
                  </label>

                  <label className="range-field">
                    <span>
                      内线粗细 <strong>{activeConfig.inner.thickness}</strong>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={10}
                      step={1}
                      value={activeConfig.inner.thickness}
                      onChange={(event) =>
                        updateConfig({
                          inner: { thickness: Number(event.target.value) },
                        })
                      }
                    />
                  </label>

                  <label className="range-field">
                    <span>
                      中心间隙 <strong>{activeConfig.inner.offset}</strong>
                    </span>
                    <input
                      type="range"
                      min={0}
                      max={20}
                      step={1}
                      value={activeConfig.inner.offset}
                      onChange={(event) =>
                        updateConfig({
                          inner: { offset: Number(event.target.value) },
                        })
                      }
                    />
                  </label>

                  <div className="toggle-list">
                    {[
                      ["outlines", "黑色描边", activeConfig.outlines],
                      ["centerDot", "中心点", activeConfig.centerDot],
                      ["outer", "外线", activeConfig.outer.enabled],
                    ].map(([key, label, enabled]) => (
                      <button
                        type="button"
                        key={String(key)}
                        onClick={() => {
                          if (key === "outlines")
                            updateConfig({ outlines: !enabled });
                          if (key === "centerDot")
                            updateConfig({ centerDot: !enabled });
                          if (key === "outer")
                            updateConfig({
                              outer: { enabled: !enabled },
                            });
                        }}
                      >
                        <span>{label}</span>
                        <i className={enabled ? "on" : ""}>
                          <b />
                        </i>
                      </button>
                    ))}
                  </div>

                  <div className="native-badge">
                    <i>✓</i>
                    <span>
                      <strong>仅使用游戏原生能力</strong>
                      <small>无图片叠加、无第三方注入</small>
                    </span>
                  </div>
                </aside>
              </div>
            </div>

            <div className="code-section">
              <div className="code-heading">
                <div>
                  <span>03 / 导入游戏</span>
                  <h2>可直接粘贴的准星代码</h2>
                </div>
                <span className={`validation-badge ${codeIsValid ? "valid" : ""}`}>
                  <i>{codeIsValid ? "✓" : "!"}</i>
                  {codeIsValid ? "格式回写校验通过" : "代码校验失败"}
                </span>
              </div>
              <div className="code-box">
                <code data-testid="crosshair-code">{code}</code>
                <button
                  type="button"
                  onClick={copyCode}
                  disabled={!codeIsValid}
                  data-testid="copy-code"
                >
                  {copied ? "已复制" : "复制代码"}
                  <span>{copied ? "✓" : "⌘"}</span>
                </button>
              </div>
              <div className="import-steps">
                <span>导入路径</span>
                <ol>
                  <li>
                    <b>01</b>
                    打开游戏设置
                  </li>
                  <li>
                    <b>02</b>
                    进入「准星」
                  </li>
                  <li>
                    <b>03</b>
                    点击档案旁导入图标
                  </li>
                  <li>
                    <b>04</b>
                    粘贴并导入
                  </li>
                </ol>
              </div>
              <p className="format-note">
                代码使用 VALORANT 原生准星档案结构生成，并完成生成→解析→回写一致性检查。
                自定义色使用 6 位 RGB，分享代码会自动带入游戏所需的不透明度位。核对版本：
                13.01（2026-07-14）。
                <span>
                  <a
                    href="https://playvalorant.com/en-us/news/game-updates/valorant-patch-notes-4-05/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    官方导入说明
                  </a>
                  <a
                    href="https://playvalorant.com/en-us/news/game-updates/valorant-patch-notes-5-04/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    官方自定义色说明
                  </a>
                  <a
                    href="https://playvalorant.com/en-us/arsenal/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    当前武器库
                  </a>
                  <a
                    href="https://valorant-api.com/v1/weapons?language=zh-CN"
                    target="_blank"
                    rel="noreferrer"
                  >
                    国服名称与参数
                  </a>
                </span>
              </p>
            </div>
          </section>
        )}
      </main>

      <footer>
        <span>V-SCOPE / LOCAL AIM PROFILER</span>
        <p>
          非 Riot Games 或 Aimlabs 官方产品。VALORANT 与相关名称归其权利人所有。
        </p>
        <button type="button" onClick={restart}>
          重新测试
        </button>
      </footer>
    </div>
  );
}
