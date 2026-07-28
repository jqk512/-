"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { countdownSeconds, segmentIntersectsCircle } from "./aim-math";
import {
  createSensitivityTestPlan,
  recommendSensitivity,
  type SensitivityCandidateSample,
  type SensitivityRecommendation,
} from "./sensitivity";

type SensitivityPhase =
  | "idle"
  | "countdown"
  | "running"
  | "round-done"
  | "complete";

type SensitivityTarget = {
  id: number;
  x: number;
  y: number;
  radius: number;
  bornAt: number;
  startX: number;
  startY: number;
};

const ROUND_DURATION_MS = 9_000;
const TARGET_LIFETIME_MS = 1_350;

const average = (values: readonly number[], fallback = 0) =>
  values.length
    ? values.reduce((total, value) => total + value, 0) / values.length
    : fallback;

export function SensitivityTest({
  dpi,
  currentSensitivity,
  onComplete,
}: {
  dpi: number;
  currentSensitivity: number;
  onComplete: (result: SensitivityRecommendation) => void;
}) {
  const initialPlan = useMemo(
    () =>
      createSensitivityTestPlan({
        dpi,
        currentSensitivity,
        rounds: 4,
        spread: 0.22,
      }),
    [currentSensitivity, dpi],
  );
  const [plan, setPlan] = useState(initialPlan);
  const [phase, setPhaseState] = useState<SensitivityPhase>("idle");
  const [roundIndex, setRoundIndex] = useState(0);
  const [countdown, setCountdown] = useState(3);
  const [remaining, setRemaining] = useState(9);
  const [hits, setHits] = useState(0);
  const [misses, setMisses] = useState(0);
  const [cursor, setCursor] = useState({ x: 0, y: 0 });
  const [target, setTarget] = useState<SensitivityTarget | null>(null);
  const [samples, setSamples] = useState<SensitivityCandidateSample[]>([]);
  const [recommendation, setRecommendation] =
    useState<SensitivityRecommendation | null>(null);
  const [pointerLocked, setPointerLocked] = useState(false);
  const [lockNotice, setLockNotice] = useState(
    "开始后浏览器会锁定指针；按 Esc 可释放。",
  );

  const arenaRef = useRef<HTMLDivElement | null>(null);
  const phaseRef = useRef<SensitivityPhase>("idle");
  const frameRef = useRef<number | null>(null);
  const countdownEndRef = useRef(0);
  const roundEndRef = useRef(0);
  const targetRef = useRef<SensitivityTarget | null>(null);
  const cursorRef = useRef({ x: 0, y: 0, hasValue: false });
  const previousCursorRef = useRef({ x: 0, y: 0, hasValue: false });
  const targetPathRef = useRef(0);
  const targetIdRef = useRef(0);
  const hitsRef = useRef(0);
  const missesRef = useRef(0);
  const acquireTimesRef = useRef<number[]>([]);
  const efficienciesRef = useRef<number[]>([]);
  const overshootsRef = useRef(0);

  const candidate = plan.candidates[roundIndex];

  const setPhase = (next: SensitivityPhase) => {
    phaseRef.current = next;
    setPhaseState(next);
  };

  const releasePointer = () => {
    if (document.pointerLockElement) {
      document.exitPointerLock();
    }
  };

  const spawnTarget = (now: number) => {
    const arena = arenaRef.current;
    if (!arena) return;
    const bounds = arena.getBoundingClientRect();
    const radius = bounds.width < 640 ? 21 : 25;
    const padding = radius + 20;
    const currentCursor = cursorRef.current;
    const previousTarget = targetRef.current;
    let x = bounds.width * 0.72;
    let y = bounds.height * 0.45;

    for (let attempt = 0; attempt < 30; attempt += 1) {
      const candidateX =
        padding + Math.random() * Math.max(1, bounds.width - padding * 2);
      const candidateY =
        padding + 48 + Math.random() * Math.max(1, bounds.height - padding * 2 - 48);
      const farFromCursor =
        !currentCursor.hasValue ||
        Math.hypot(candidateX - currentCursor.x, candidateY - currentCursor.y) >
          125;
      const farFromPrevious =
        !previousTarget ||
        Math.hypot(candidateX - previousTarget.x, candidateY - previousTarget.y) >
          145;
      if (farFromCursor && farFromPrevious) {
        x = candidateX;
        y = candidateY;
        break;
      }
    }

    const nextTarget: SensitivityTarget = {
      id: (targetIdRef.current += 1),
      x,
      y,
      radius,
      bornAt: now,
      startX: currentCursor.hasValue ? currentCursor.x : bounds.width / 2,
      startY: currentCursor.hasValue ? currentCursor.y : bounds.height / 2,
    };
    targetPathRef.current = 0;
    targetRef.current = nextTarget;
    setTarget(nextTarget);
  };

  const finishRound = () => {
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    const targetCount = Math.max(1, hitsRef.current + missesRef.current);
    const nextSample: SensitivityCandidateSample = {
      id: candidate.id,
      sensitivity: candidate.sensitivity,
      hits: hitsRef.current,
      targets: targetCount,
      averageAcquireMs: Math.round(
        average(acquireTimesRef.current, TARGET_LIFETIME_MS),
      ),
      pathEfficiency: average(efficienciesRef.current, 0.4),
      overshoots: overshootsRef.current,
      overshootRate:
        hitsRef.current > 0 ? overshootsRef.current / hitsRef.current : 1,
    };
    const nextSamples = [...samples, nextSample];
    setSamples(nextSamples);
    setTarget(null);
    targetRef.current = null;
    releasePointer();

    if (roundIndex >= plan.candidates.length - 1) {
      const result = recommendSensitivity({
        dpi: plan.dpi,
        currentSensitivity: plan.baselineSensitivity,
        samples: nextSamples,
      });
      setRecommendation(result);
      setPhase("complete");
    } else {
      setPhase("round-done");
    }
  };

  const runFrame = (now: number) => {
    if (phaseRef.current === "countdown") {
      const timeLeft = countdownEndRef.current - now;
      setCountdown(countdownSeconds(countdownEndRef.current, now));
      if (timeLeft <= 0) {
        setPhase("running");
        roundEndRef.current = now + ROUND_DURATION_MS;
        spawnTarget(now);
      }
    } else if (phaseRef.current === "running") {
      const timeLeft = roundEndRef.current - now;
      setRemaining(Math.max(0, Math.ceil(timeLeft / 100) / 10));
      if (timeLeft <= 0) {
        finishRound();
        return;
      }
      const activeTarget = targetRef.current;
      if (activeTarget && now - activeTarget.bornAt >= TARGET_LIFETIME_MS) {
        missesRef.current += 1;
        setMisses(missesRef.current);
        spawnTarget(now);
      }
    }

    if (
      phaseRef.current === "countdown" ||
      phaseRef.current === "running"
    ) {
      frameRef.current = window.requestAnimationFrame(runFrame);
    }
  };

  const requestPointer = () => {
    const arena = arenaRef.current;
    if (!arena?.requestPointerLock) {
      setLockNotice("浏览器不支持指针锁定，已使用区域内移动降级模式。");
      return;
    }
    try {
      const request = arena.requestPointerLock();
      if (request && typeof request.catch === "function") {
        void request.catch(() => {
          setLockNotice("未获得指针锁定权限，已使用区域内移动降级模式。");
        });
      }
    } catch {
      setLockNotice("未获得指针锁定权限，已使用区域内移动降级模式。");
    }
  };

  const startRound = () => {
    const arena = arenaRef.current;
    if (!arena) return;
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
    }
    const bounds = arena.getBoundingClientRect();
    const center = { x: bounds.width / 2, y: bounds.height / 2 };
    cursorRef.current = { ...center, hasValue: true };
    previousCursorRef.current = { ...center, hasValue: true };
    targetRef.current = null;
    targetPathRef.current = 0;
    hitsRef.current = 0;
    missesRef.current = 0;
    acquireTimesRef.current = [];
    efficienciesRef.current = [];
    overshootsRef.current = 0;
    setCursor(center);
    setTarget(null);
    setHits(0);
    setMisses(0);
    setRemaining(9);
    setCountdown(3);
    setLockNotice("移动鼠标控制虚拟准星；目标碰到即命中。");
    requestPointer();
    countdownEndRef.current = performance.now() + 3_000;
    setPhase("countdown");
    frameRef.current = window.requestAnimationFrame(runFrame);
  };

  const handleMouseMove = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (
      phaseRef.current !== "countdown" &&
      phaseRef.current !== "running"
    ) {
      return;
    }
    const arena = arenaRef.current;
    if (!arena) return;
    const bounds = arena.getBoundingClientRect();
    const gain = candidate.sensitivity / plan.baselineSensitivity;
    const previous = previousCursorRef.current.hasValue
      ? previousCursorRef.current
      : { ...cursorRef.current, hasValue: true };
    const next = {
      x: Math.min(
        bounds.width,
        Math.max(0, cursorRef.current.x + event.movementX * gain),
      ),
      y: Math.min(
        bounds.height,
        Math.max(0, cursorRef.current.y + event.movementY * gain),
      ),
      hasValue: true,
    };
    const segmentLength = Math.hypot(next.x - previous.x, next.y - previous.y);
    cursorRef.current = next;
    previousCursorRef.current = next;
    setCursor({ x: next.x, y: next.y });

    if (phaseRef.current !== "running") return;
    targetPathRef.current += segmentLength;
    const activeTarget = targetRef.current;
    if (
      activeTarget &&
      segmentIntersectsCircle(
        previous.x,
        previous.y,
        next.x,
        next.y,
        activeTarget.x,
        activeTarget.y,
        activeTarget.radius,
      )
    ) {
      const now = performance.now();
      const directDistance = Math.hypot(
        activeTarget.x - activeTarget.startX,
        activeTarget.y - activeTarget.startY,
      );
      const efficiency = Math.min(
        1,
        directDistance / Math.max(directDistance, targetPathRef.current),
      );
      if (targetPathRef.current > directDistance * 1.25) {
        overshootsRef.current += 1;
      }
      acquireTimesRef.current.push(now - activeTarget.bornAt);
      efficienciesRef.current.push(efficiency);
      hitsRef.current += 1;
      setHits(hitsRef.current);
      spawnTarget(now);
    }
  };

  const prepareNextRound = () => {
    setRoundIndex((index) => index + 1);
    setPhase("idle");
    setLockNotice("点击开始测试下一档灵敏度。");
  };

  const restart = () => {
    if (frameRef.current !== null) {
      window.cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    }
    releasePointer();
    const nextPlan = createSensitivityTestPlan({
      dpi,
      currentSensitivity,
      rounds: 4,
      spread: 0.22,
      seed: Date.now(),
    });
    setPlan(nextPlan);
    setRoundIndex(0);
    setSamples([]);
    setRecommendation(null);
    setHits(0);
    setMisses(0);
    setTarget(null);
    setPhase("idle");
    setLockNotice("已更换测试顺序，准备开始第一档。");
  };

  useEffect(() => {
    const arena = arenaRef.current;
    const handlePointerLockChange = () => {
      const locked = document.pointerLockElement === arena;
      setPointerLocked(locked);
      if (!locked && phaseRef.current === "running") {
        setLockNotice("指针已释放；可继续移动，或完成本档后重测。");
      }
    };
    document.addEventListener("pointerlockchange", handlePointerLockChange);
    return () => {
      document.removeEventListener(
        "pointerlockchange",
        handlePointerLockChange,
      );
      if (frameRef.current !== null) {
        window.cancelAnimationFrame(frameRef.current);
      }
      if (document.pointerLockElement === arena) {
        document.exitPointerLock();
      }
    };
  }, []);

  const currentRoundSample = samples.at(-1);

  return (
    <div className="sens-test">
      <div className="sens-progress" aria-label="灵敏度测试进度">
        {plan.candidates.map((item, index) => (
          <div
            key={item.id}
            className={[
              index === roundIndex && phase !== "complete" ? "active" : "",
              index < samples.length || phase === "complete" ? "complete" : "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <span>{index < samples.length || phase === "complete" ? "✓" : index + 1}</span>
            <strong>候选 {index + 1}</strong>
            <small>{phase === "complete" ? `${item.eDpi} eDPI` : "隐藏档位"}</small>
          </div>
        ))}
      </div>

      <div className="sens-layout">
        <div
          ref={arenaRef}
          className={`sens-arena ${phase}`}
          onMouseMove={handleMouseMove}
          role="application"
          aria-label="灵敏度移动测试区域"
        >
          <div className="sens-grid" />
          <div className="sens-toolbar">
            <span>
              第 {Math.min(roundIndex + 1, plan.candidates.length)} /{" "}
              {plan.candidates.length} 档
            </span>
            <strong>
              {phase === "running"
                ? `${remaining.toFixed(1)}s`
                : phase === "countdown"
                  ? `${countdown}s`
                  : "READY"}
            </strong>
            <small>{pointerLocked ? "指针已锁定" : "区域移动模式"}</small>
          </div>

          {target && phase === "running" && (
            <div
              className="sens-target"
              style={{
                width: target.radius * 2,
                height: target.radius * 2,
                left: target.x - target.radius,
                top: target.y - target.radius,
              }}
              aria-hidden="true"
            >
              <i />
            </div>
          )}

          {(phase === "countdown" || phase === "running") && (
            <div
              className="sens-cursor"
              style={{ left: cursor.x, top: cursor.y }}
              aria-hidden="true"
            >
              <i />
              <b />
            </div>
          )}

          {phase === "idle" && (
            <div className="sens-overlay">
              <span>ROUND {roundIndex + 1}</span>
              <h2>测试一档隐藏灵敏度</h2>
              <p>
                为避免心理预判，测试过程中只显示候选编号，不显示具体灵敏度。
              </p>
              <button type="button" className="primary-button compact" onClick={startRound}>
                开始 3 秒倒计时 <b>→</b>
              </button>
            </div>
          )}

          {phase === "countdown" && (
            <div className="sens-countdown" aria-live="polite">
              <span>GET READY</span>
              <strong>{countdown || "GO"}</strong>
            </div>
          )}

          {phase === "round-done" && currentRoundSample && (
            <div className="sens-overlay">
              <span>ROUND COMPLETE</span>
              <h2>{currentRoundSample.hits} 次命中</h2>
              <p>
                命中率{" "}
                {Math.round(
                  (currentRoundSample.hits /
                    Math.max(1, currentRoundSample.targets)) *
                    100,
                )}
                % · 平均获取 {Math.round(currentRoundSample.averageAcquireMs)} ms
              </p>
              <button
                type="button"
                className="primary-button compact"
                onClick={prepareNextRound}
              >
                准备下一档 <b>→</b>
              </button>
            </div>
          )}

          {phase === "complete" && recommendation && (
            <div className="sens-overlay sens-final-overlay">
              <span>SENSITIVITY FOUND</span>
              <h2>{recommendation.recommendedSensitivity.toFixed(3)}</h2>
              <p>
                {recommendation.recommendedEDpi.toFixed(0)} eDPI · 建议范围{" "}
                {recommendation.range.min.toFixed(3)}–
                {recommendation.range.max.toFixed(3)}
              </p>
              <div>
                <button type="button" className="secondary-button" onClick={restart}>
                  重新测试
                </button>
                <button
                  type="button"
                  className="primary-button compact"
                  onClick={() => onComplete(recommendation)}
                >
                  采用推荐并生成准星 <b>→</b>
                </button>
              </div>
            </div>
          )}
        </div>

        <aside className="sens-sidebar">
          <div className="sens-live-stats">
            <span>本档实时数据</span>
            <div>
              <p>
                命中<strong>{hits}</strong>
              </p>
              <p>
                超时<strong>{misses}</strong>
              </p>
              <p>
                候选<strong>#{roundIndex + 1}</strong>
              </p>
            </div>
          </div>

          <div className="sens-baseline">
            <span>测试基准</span>
            <strong>{plan.baselineSensitivity.toFixed(3)}</strong>
            <small>
              {plan.dpi} DPI · {plan.baselineEDpi.toFixed(0)} eDPI
            </small>
          </div>

          {recommendation ? (
            <div className="sens-ranking">
              <span>候选表现排行</span>
              {recommendation.rankedCandidates.map((item) => (
                <div key={item.sensitivity}>
                  <b>#{item.rank}</b>
                  <span>
                    <strong>{item.sensitivity.toFixed(3)}</strong>
                    <small>{Math.round(item.eDpi)} eDPI</small>
                  </span>
                  <em>{Math.round(item.score01 * 100)}</em>
                </div>
              ))}
              <p>{recommendation.reasons[0]}</p>
            </div>
          ) : (
            <div className="sens-guide">
              <span>测试说明</span>
              <ol>
                <li>每档 9 秒，顺序随机</li>
                <li>只移动鼠标，不用点击</li>
                <li>综合速度、命中与过冲</li>
              </ol>
              <p>{lockNotice}</p>
            </div>
          )}
        </aside>
      </div>
      <p className="sens-method-note">
        推荐值来自浏览器内相对增益测试，是便于缩小范围的实验建议；进入游戏后建议在训练场上下微调
        0.01–0.02。
      </p>
    </div>
  );
}
