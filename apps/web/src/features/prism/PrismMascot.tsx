/* design-lint-ignore-file: decorative SVG mascot artwork palette */
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useAppStore } from "../../stores/appStore.ts";

type PetSpecies = "cat" | "crab" | "dragon" | "whale";

interface PetBody {
  id: PetSpecies;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  stackedOn: PetSpecies | null;
  walkDir: 1 | -1;
  stateTimer: number;
  walking: boolean;
  phase: number;
  squash: number;
}

const PET_WIDTH = 28;
const STACK_STEP_Y = 22;
const GRAVITY = 960;
const IDLE_SLEEP_MS = 40_000;
const ROAM_FRAME_INTERVAL_MS = 42; // ~24fps for idle/running roaming; 60fps while dragging/airborne
const DUAL_ROSTER: PetSpecies[] = ["cat", "crab"];
const FULL_ROSTER: PetSpecies[] = ["cat", "crab", "dragon", "whale"];

function resolveModelFaction(modelId: string | null | undefined): PetSpecies | null {
  if (!modelId) return null;
  const lower = modelId.toLowerCase();
  if (
    lower.includes("claude") ||
    lower.includes("sonnet") ||
    lower.includes("opus") ||
    lower.includes("haiku")
  ) {
    return "crab";
  }
  if (lower.includes("gemini")) return "cat";
  if (lower.includes("deepseek")) return "whale";
  if (
    lower.includes("gpt") ||
    lower.includes("codex") ||
    lower.includes("o1") ||
    lower.includes("o3") ||
    lower.includes("o4")
  ) {
    return "dragon";
  }
  return "cat";
}

function PixelSprite({
  species,
  sleeping,
  active,
}: {
  species: PetSpecies;
  sleeping: boolean;
  active: boolean;
}) {
  if (species === "cat") {
    return (
      <svg className="h-7 w-7" viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
        {/* Ears */}
        <rect x="3" y="2" width="2" height="2" fill="#a78bfa" />
        <rect x="11" y="2" width="2" height="2" fill="#a78bfa" />
        <rect x="4" y="3" width="1" height="1" fill="#f472b6" />
        <rect x="11" y="3" width="1" height="1" fill="#f472b6" />
        {/* Head & body */}
        <rect x="3" y="4" width="10" height="8" fill="#8b5cf6" />
        <rect x="2" y="6" width="1" height="4" fill="#7c3aed" />
        <rect x="13" y="6" width="1" height="4" fill="#7c3aed" />
        {/* Forehead gem sparkle */}
        <rect x="7" y="5" width="2" height="1" fill={active ? "#38bdf8" : "#c4b5fd"} />
        {/* Eyes */}
        {sleeping ? (
          <>
            <rect x="5" y="7" width="2" height="1" fill="#ede9fe" />
            <rect x="9" y="7" width="2" height="1" fill="#ede9fe" />
          </>
        ) : (
          <>
            <rect x="5" y="6" width="2" height="2" fill="#ffffff" />
            <rect x="9" y="6" width="2" height="2" fill="#ffffff" />
            <rect x="6" y="7" width="1" height="1" fill="#1e1b4b" />
            <rect x="10" y="7" width="1" height="1" fill="#1e1b4b" />
          </>
        )}
        {/* Nose, paws & tail */}
        <rect x="7" y="9" width="2" height="1" fill="#f472b6" />
        <rect x="4" y="12" width="2" height="2" fill="#6d28d9" />
        <rect x="10" y="12" width="2" height="2" fill="#6d28d9" />
        <rect x="14" y="9" width="1" height="2" fill="#a78bfa" />
        <rect x="15" y="7" width="1" height="2" fill="#c4b5fd" />
      </svg>
    );
  }

  if (species === "crab") {
    return (
      <svg className="h-7 w-7" viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
        {/* Claws */}
        <rect x="1" y="3" width="2" height="2" fill="#fb7185" />
        <rect x="2" y="5" width="2" height="2" fill="#f43f5e" />
        <rect x="13" y="3" width="2" height="2" fill="#fb7185" />
        <rect x="12" y="5" width="2" height="2" fill="#f43f5e" />
        {/* Shell */}
        <rect x="4" y="5" width="8" height="6" fill="#f43f5e" />
        <rect x="3" y="6" width="10" height="4" fill="#fb7185" />
        <rect x="5" y="5" width="6" height="1" fill="#fda4af" />
        {/* Eyes */}
        {sleeping ? (
          <>
            <rect x="5" y="7" width="2" height="1" fill="#ffe4e6" />
            <rect x="9" y="7" width="2" height="1" fill="#ffe4e6" />
          </>
        ) : (
          <>
            <rect x="5" y="6" width="2" height="2" fill="#ffffff" />
            <rect x="9" y="6" width="2" height="2" fill="#ffffff" />
            <rect x="6" y="7" width="1" height="1" fill="#1f2937" />
            <rect x="10" y="7" width="1" height="1" fill="#1f2937" />
          </>
        )}
        {/* Legs */}
        <rect x="3" y="11" width="1" height="3" fill="#e11d48" />
        <rect x="6" y="11" width="1" height="3" fill="#e11d48" />
        <rect x="9" y="11" width="1" height="3" fill="#e11d48" />
        <rect x="12" y="11" width="1" height="3" fill="#e11d48" />
      </svg>
    );
  }

  if (species === "dragon") {
    return (
      <svg className="h-7 w-7" viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
        {/* Horns */}
        <rect x="4" y="2" width="1" height="2" fill="#7dd3fc" />
        <rect x="10" y="2" width="1" height="2" fill="#7dd3fc" />
        {/* Wing */}
        <rect x="1" y="6" width="2" height="3" fill="#bae6fd" />
        <rect x="2" y="5" width="1" height="2" fill="#e0f2fe" />
        {/* White body */}
        <rect x="3" y="4" width="9" height="8" fill="#f1f5f9" />
        <rect x="5" y="9" width="5" height="3" fill="#cbd5e1" />
        {/* Snout & tail */}
        <rect x="12" y="6" width="2" height="3" fill="#e2e8f0" />
        <rect x="14" y="9" width="1" height="2" fill="#7dd3fc" />
        {/* Eyes */}
        {sleeping ? (
          <>
            <rect x="6" y="7" width="2" height="1" fill="#475569" />
            <rect x="10" y="7" width="1" height="1" fill="#475569" />
          </>
        ) : (
          <>
            <rect x="6" y="6" width="2" height="2" fill="#0284c7" />
            <rect x="10" y="6" width="2" height="2" fill="#0284c7" />
            <rect x="7" y="6" width="1" height="1" fill="#ffffff" />
            <rect x="11" y="6" width="1" height="1" fill="#ffffff" />
          </>
        )}
        {/* Feet */}
        <rect x="4" y="12" width="2" height="2" fill="#94a3b8" />
        <rect x="9" y="12" width="2" height="2" fill="#94a3b8" />
      </svg>
    );
  }

  // Deep-sea whale
  return (
    <svg className="h-7 w-7" viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden="true">
      {/* Water spout when active */}
      {!sleeping && (
        <>
          <rect x="7" y="2" width="1" height="2" fill={active ? "#38bdf8" : "#7dd3fc"} />
          <rect x="6" y="1" width="1" height="1" fill="#bae6fd" />
          <rect x="8" y="1" width="1" height="1" fill="#bae6fd" />
        </>
      )}
      {/* Tail fin */}
      <rect x="1" y="5" width="2" height="2" fill="#3b82f6" />
      <rect x="2" y="7" width="1" height="3" fill="#2563eb" />
      {/* Whale body */}
      <rect x="3" y="5" width="10" height="7" fill="#2563eb" />
      <rect x="4" y="4" width="8" height="1" fill="#3b82f6" />
      <rect x="13" y="7" width="2" height="4" fill="#2563eb" />
      {/* Belly */}
      <rect x="5" y="10" width="8" height="2" fill="#bfdbfe" />
      {/* Eye */}
      {sleeping ? (
        <rect x="11" y="8" width="2" height="1" fill="#dbeafe" />
      ) : (
        <>
          <rect x="11" y="7" width="2" height="2" fill="#ffffff" />
          <rect x="12" y="8" width="1" height="1" fill="#0f172a" />
        </>
      )}
    </svg>
  );
}

function createInitialBodies(roster: PetSpecies[], railWidth: number): PetBody[] {
  const safeWidth = Math.max(140, railWidth);
  const spacing = Math.min(64, Math.max(36, (safeWidth - PET_WIDTH) / (roster.length + 1)));
  return roster.map((id, idx) => ({
    id,
    x: Math.max(6, Math.min(safeWidth - PET_WIDTH - 6, spacing * (idx + 1))),
    y: 0,
    vx: 0,
    vy: 0,
    facing: idx % 2 === 0 ? 1 : -1,
    stackedOn: null,
    walkDir: idx % 2 === 0 ? 1 : -1,
    stateTimer: 1.2 + idx * 0.7,
    walking: idx % 2 === 0,
    phase: idx * 1.4,
    squash: 0,
  }));
}

function getStackDepth(pet: PetBody, byId: Map<PetSpecies, PetBody>): number {
  let depth = 0;
  let cur = pet.stackedOn;
  const seen = new Set<PetSpecies>([pet.id]);
  while (cur && !seen.has(cur)) {
    seen.add(cur);
    depth += 1;
    cur = byId.get(cur)?.stackedOn ?? null;
  }
  return depth;
}

function hasRiders(id: PetSpecies, bodies: PetBody[]): boolean {
  return bodies.some((b) => b.stackedOn === id);
}

export function PrismComposerMascots({
  isRunning,
  activeModelId,
  obscured = false,
}: {
  isRunning: boolean;
  activeModelId: string | null;
  obscured?: boolean;
}) {
  const { t } = useTranslation();
  const enabled = useAppStore((s) => s.config.prismMascot);

  const railRef = useRef<HTMLDivElement>(null);
  const railWidthRef = useRef(480);
  const bodiesRef = useRef<PetBody[]>(createInitialBodies(DUAL_ROSTER, 480));
  const dragRef = useRef<{
    id: PetSpecies;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    lastClientX: number;
    lastClientY: number;
    lastTime: number;
    vx: number;
    vy: number;
    moved: boolean;
  } | null>(null);

  const [fullRoster, setFullRoster] = useState(false);
  const [rainbow, setRainbow] = useState(false);
  const [sleeping, setSleeping] = useState(false);
  const [bubble, setBubble] = useState<{ petId: PetSpecies; text: string } | null>(null);
  const [rosterIds, setRosterIds] = useState<PetSpecies[]>(() =>
    bodiesRef.current.map((b) => b.id),
  );
  const outerElRefs = useRef<Map<PetSpecies, HTMLDivElement>>(new Map());
  const innerElRefs = useRef<Map<PetSpecies, HTMLDivElement>>(new Map());
  const activeFactionRef = useRef<PetSpecies | null>(null);
  const sleepingRef = useRef(sleeping);
  sleepingRef.current = sleeping;

  const isRunningRef = useRef(isRunning);
  isRunningRef.current = isRunning;

  const lastActiveRef = useRef(Date.now());
  const bubbleTimerRef = useRef<number | null>(null);
  const clickStreakRef = useRef<{ id: PetSpecies | null; count: number; lastMs: number }>({
    id: null,
    count: 0,
    lastMs: 0,
  });

  const activeFaction = resolveModelFaction(activeModelId);
  activeFactionRef.current = activeFaction;

  // Apply GPU-composited transforms directly to DOM nodes without triggering React reconciliation.
  const applyTransformsToDom = useCallback(() => {
    const running = isRunningRef.current;
    const isSleep = sleepingRef.current;
    const faction = activeFactionRef.current;
    for (const b of bodiesRef.current) {
      const outer = outerElRefs.current.get(b.id);
      const inner = innerElRefs.current.get(b.id);
      const isFactionLead = faction === b.id;
      const waddleDeg = !isSleep && b.walking && b.y <= 0.5 ? Math.sin(b.phase) * 5.5 : 0;
      const runningBounce =
        !isSleep && running && b.y <= 0.5
          ? Math.abs(Math.sin(b.phase * 0.85)) * (isFactionLead ? 4.5 : 2.5)
          : 0;
      const scaleX = b.facing * (1 + b.squash * 0.14);
      const scaleY = 1 - b.squash * 0.16;
      if (outer) {
        outer.style.transform = `translate3d(${b.x.toFixed(1)}px, ${(-(b.y + runningBounce)).toFixed(1)}px, 0)`;
      }
      if (inner) {
        inner.style.transform = `scale(${scaleX.toFixed(3)}, ${scaleY.toFixed(3)}) rotate(${waddleDeg.toFixed(1)}deg)`;
      }
    }
  }, []);

  const wakeUp = useCallback(() => {
    lastActiveRef.current = Date.now();
    setSleeping(false);
  }, []);

  const showBubble = useCallback((petId: PetSpecies, text: string) => {
    setBubble({ petId, text });
    if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
    bubbleTimerRef.current = window.setTimeout(() => setBubble(null), 2000);
  }, []);

  // Keep roster synced when user toggles dual/full squad via right-click
  useEffect(() => {
    const desired = fullRoster ? FULL_ROSTER : DUAL_ROSTER;
    const existing = new Map(bodiesRef.current.map((b) => [b.id, b]));
    const w = railWidthRef.current;
    const next: PetBody[] = desired.map((id, idx) => {
      const prev = existing.get(id);
      if (prev) {
        const validParent =
          prev.stackedOn && desired.includes(prev.stackedOn) ? prev.stackedOn : null;
        return { ...prev, stackedOn: validParent };
      }
      return {
        id,
        x: Math.max(8, Math.min(w - PET_WIDTH - 8, 48 + idx * 54)),
        y: 28,
        vx: 0,
        vy: 60,
        facing: idx % 2 === 0 ? 1 : -1,
        stackedOn: null,
        walkDir: idx % 2 === 0 ? 1 : -1,
        stateTimer: 1.5,
        walking: true,
        phase: idx * 1.2,
        squash: 0,
      };
    });
    bodiesRef.current = next;
    setRosterIds(next.map((b) => b.id));
    wakeUp();
  }, [fullRoster, wakeUp]);

  // Measure composer top rail width dynamically
  useEffect(() => {
    if (!enabled) return;
    const el = railRef.current;
    if (!el) return;
    const syncWidth = () => {
      const w = Math.max(120, el.clientWidth);
      railWidthRef.current = w;
      const maxX = Math.max(0, w - PET_WIDTH);
      for (const b of bodiesRef.current) {
        if (b.x > maxX) b.x = maxX;
      }
    };
    syncWidth();
    const ro = new ResizeObserver(syncWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [enabled]);

  // Wake up immediately whenever AI begins running
  useEffect(() => {
    if (enabled && isRunning) {
      wakeUp();
    }
  }, [enabled, isRunning, wakeUp]);

  // Cleanup timers
  useEffect(() => {
    return () => {
      if (bubbleTimerRef.current) window.clearTimeout(bubbleTimerRef.current);
    };
  }, []);

  // Main lightweight physics & roaming loop (halts completely when sleeping -> 0fps)
  useEffect(() => {
    if (!enabled || sleeping) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    let rafId = 0;
    let lastTs = performance.now();
    let lastCommitTs = 0;

    // Paint initial transforms immediately on wake/mount
    applyTransformsToDom();

    const step = (now: number) => {
      if (document.hidden) {
        lastTs = now;
        rafId = window.requestAnimationFrame(step);
        return;
      }

      const drag = dragRef.current;
      const bodies = bodiesRef.current;
      const anyAirborne = bodies.some((b) => !b.stackedOn && (b.y > 0.5 || Math.abs(b.vy) > 5));

      // Throttle ground roaming to ~24fps while keeping dragging/airborne physics at full 60fps.
      if (!drag && !anyAirborne && now - lastCommitTs < ROAM_FRAME_INTERVAL_MS) {
        rafId = window.requestAnimationFrame(step);
        return;
      }
      lastCommitTs = now;

      const dt = Math.min(0.08, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      const running = isRunningRef.current;
      const maxX = Math.max(0, railWidthRef.current - PET_WIDTH);
      const byId = new Map(bodies.map((b) => [b.id, b]));

      // Check idle sleep condition (0fps when nobody is flying/dragged and AI is idle)
      if (!running && !drag && !anyAirborne && Date.now() - lastActiveRef.current > IDLE_SLEEP_MS) {
        setSleeping(true);
        return;
      }

      // 1. Update free/ground bodies first
      for (const b of bodies) {
        if (drag?.id === b.id) continue;
        if (b.squash > 0) {
          b.squash = Math.max(0, b.squash - dt * 5.2);
        }

        if (b.stackedOn) {
          // Stacked rider follows host in pass 2
          b.phase += dt * (running ? 9 : 4);
          continue;
        }

        if (b.y > 0 || b.vy > 0) {
          // Airborne physics: gravity + horizontal inertia + bounce off walls
          b.vy -= GRAVITY * dt;
          b.x += b.vx * dt;
          b.y += b.vy * dt;

          if (b.x < 0) {
            b.x = 0;
            b.vx = Math.abs(b.vx) * 0.55;
            b.facing = 1;
          } else if (b.x > maxX) {
            b.x = maxX;
            b.vx = -Math.abs(b.vx) * 0.55;
            b.facing = -1;
          }

          // Check stack landing onto top of another pet while descending
          if (b.vy < 0) {
            for (const target of bodies) {
              if (target.id === b.id) continue;
              if (drag?.id === target.id) continue;
              // Can only land on the top pet of a stack (no existing rider on target)
              if (hasRiders(target.id, bodies)) continue;
              // Prevent stacking on own descendant
              if (target.stackedOn === b.id) continue;

              const targetTopY = target.y + STACK_STEP_Y;
              const dx = Math.abs(b.x - target.x);
              if (dx < 20 && b.y <= targetTopY + 6 && b.y >= targetTopY - 12) {
                b.stackedOn = target.id;
                b.x = target.x;
                b.y = targetTopY;
                b.vx = 0;
                b.vy = 0;
                b.squash = 1;
                target.squash = 0.7;
                showBubble(b.id, t("prismMascotStacked"));
                break;
              }
            }
          }

          // Ground landing on composer top rail
          if (!b.stackedOn && b.y <= 0) {
            b.y = 0;
            if (Math.abs(b.vy) > 90) {
              b.squash = 1;
            }
            b.vy = 0;
            b.vx *= 0.25;
            if (Math.abs(b.vx) < 8) b.vx = 0;
          }
          continue;
        }

        // Ground roaming state machine
        const carrying = hasRiders(b.id, bodies);
        b.stateTimer -= dt;
        if (b.stateTimer <= 0) {
          if (running) {
            b.walking = true;
            b.walkDir = Math.random() < 0.5 ? 1 : -1;
            b.stateTimer = 1.1 + Math.random() * 1.8;
          } else {
            b.walking = Math.random() < 0.58;
            if (b.walking && Math.random() < 0.45) {
              b.walkDir = b.walkDir === 1 ? -1 : 1;
            }
            b.stateTimer = b.walking ? 1.8 + Math.random() * 2.6 : 1.6 + Math.random() * 3.0;
          }
        }

        if (b.walking) {
          const baseSpeed = running ? 34 : 21;
          const speed = carrying ? baseSpeed * 0.55 : baseSpeed;
          b.x += b.walkDir * speed * dt;
          b.facing = b.walkDir;
          b.phase += dt * (running ? 13 : 8.5);

          if (b.x <= 2) {
            b.x = 2;
            b.walkDir = 1;
            b.facing = 1;
          } else if (b.x >= maxX - 2) {
            b.x = maxX - 2;
            b.walkDir = -1;
            b.facing = -1;
          }
        } else if (running) {
          // Excited little hop when AI is generating
          b.phase += dt * 11;
        }
      }

      // 2. Sync stacked riders in bottom-to-top depth order
      const sortedByDepth = [...bodies].sort(
        (a, b) => getStackDepth(a, byId) - getStackDepth(b, byId),
      );
      for (const b of sortedByDepth) {
        if (!b.stackedOn || drag?.id === b.id) continue;
        const host = byId.get(b.stackedOn);
        if (!host) {
          b.stackedOn = null;
          continue;
        }
        // Subtle pendulum sway on top of the stack while walking
        const sway = host.walking ? Math.sin(host.phase) * 1.6 : 0;
        b.x = host.x + sway;
        b.y = host.y + STACK_STEP_Y;
        b.facing = host.facing;
      }

      applyTransformsToDom();
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [enabled, sleeping, showBubble, t, applyTransformsToDom]);

  const toggleStackAll = useCallback(
    (anchorId: PetSpecies) => {
      wakeUp();
      const bodies = bodiesRef.current;
      const stackedCount = bodies.filter((b) => b.stackedOn !== null).length;

      if (stackedCount >= bodies.length - 1) {
        // Scatter tower joyfully
        bodies.forEach((b, idx) => {
          b.stackedOn = null;
          b.vy = 155 + idx * 35;
          b.vx = (idx % 2 === 0 ? -1 : 1) * (70 + idx * 24);
        });
        showBubble(anchorId, t("prismMascotScatter"));
        return;
      }

      // Build neat pixel tower on top of anchor (or ground base)
      const base = bodies.find((b) => b.id === anchorId) ?? bodies[0];
      if (!base) return;
      base.stackedOn = null;
      base.y = 0;
      base.vx = 0;
      base.vy = 0;
      base.squash = 0.85;

      let prevId: PetSpecies = base.id;
      let level = 1;
      for (const b of bodies) {
        if (b.id === base.id) continue;
        b.stackedOn = prevId;
        b.x = base.x;
        b.y = level * STACK_STEP_Y;
        b.vx = 0;
        b.vy = 0;
        b.squash = 1;
        prevId = b.id;
        level += 1;
      }
      showBubble(prevId, t("prismMascotStacked"));
    },
    [showBubble, t, wakeUp],
  );

  if (!enabled) return null;

  const handlePointerDown = (id: PetSpecies, e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    wakeUp();

    const bodies = bodiesRef.current;
    const pet = bodies.find((b) => b.id === id);
    if (!pet) return;

    // Detach this pet and release any direct rider above it so gravity acts naturally
    pet.stackedOn = null;
    for (const other of bodies) {
      if (other.stackedOn === id) {
        other.stackedOn = null;
        other.vy = 40;
      }
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      id,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: pet.x,
      origY: pet.y,
      lastClientX: e.clientX,
      lastClientY: e.clientY,
      lastTime: performance.now(),
      vx: 0,
      vy: 0,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;

    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      drag.moved = true;
    }
    if (!drag.moved) return;

    const now = performance.now();
    const dt = Math.max(0.008, (now - drag.lastTime) / 1000);
    const instVx = (e.clientX - drag.lastClientX) / dt;
    const instVy = -(e.clientY - drag.lastClientY) / dt;
    drag.vx = drag.vx * 0.55 + Math.max(-420, Math.min(420, instVx)) * 0.45;
    drag.vy = drag.vy * 0.55 + Math.max(-360, Math.min(460, instVy)) * 0.45;
    drag.lastClientX = e.clientX;
    drag.lastClientY = e.clientY;
    drag.lastTime = now;

    const pet = bodiesRef.current.find((b) => b.id === drag.id);
    if (!pet) return;
    const maxX = Math.max(0, railWidthRef.current - PET_WIDTH);
    pet.x = Math.max(0, Math.min(maxX, drag.origX + dx));
    pet.y = Math.max(0, Math.min(180, drag.origY - dy));
    if (Math.abs(instVx) > 25) {
      pet.facing = instVx > 0 ? 1 : -1;
    }
  };

  const handlePointerUp = (id: PetSpecies, e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.id !== id) return;
    dragRef.current = null;
    wakeUp();

    const pet = bodiesRef.current.find((b) => b.id === id);
    if (!pet) return;

    if (drag.moved) {
      // Snap immediately if released right above another free top pet
      let snapped = false;
      for (const target of bodiesRef.current) {
        if (target.id === id) continue;
        if (hasRiders(target.id, bodiesRef.current)) continue;
        const targetTopY = target.y + STACK_STEP_Y;
        if (Math.abs(pet.x - target.x) < 24 && Math.abs(pet.y - targetTopY) < 20) {
          pet.stackedOn = target.id;
          pet.x = target.x;
          pet.y = targetTopY;
          pet.vx = 0;
          pet.vy = 0;
          pet.squash = 1;
          target.squash = 0.7;
          snapped = true;
          showBubble(id, t("prismMascotStacked"));
          break;
        }
      }
      if (!snapped) {
        pet.vx = drag.vx;
        pet.vy = drag.vy;
      }
      return;
    }

    // Click interaction: hop + triple-click aurora easter egg
    const now = Date.now();
    if (clickStreakRef.current.id === id && now - clickStreakRef.current.lastMs < 950) {
      clickStreakRef.current.count += 1;
    } else {
      clickStreakRef.current = { id, count: 1, lastMs: now };
    }
    clickStreakRef.current.lastMs = now;

    if (clickStreakRef.current.count >= 3) {
      clickStreakRef.current.count = 0;
      setRainbow((prev) => {
        const next = !prev;
        showBubble(id, next ? t("prismMascotAuroraOn") : t("prismMascotAuroraOff"));
        return next;
      });
    } else {
      if (!pet.stackedOn) {
        pet.vy = 215;
      } else {
        pet.squash = 0.9;
      }
      showBubble(id, isRunning ? t("prismMascotWorking") : t("prismMascotGreet"));
    }

    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const handleDoubleClick = (id: PetSpecies, e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    toggleStackAll(id);
  };

  const handleContextMenu = (id: PetSpecies, e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setFullRoster((prev) => {
      const next = !prev;
      showBubble(id, next ? t("prismMascotSquadFull") : t("prismMascotSquadDual"));
      return next;
    });
  };

  return (
    <div
      ref={railRef}
      style={{ contain: "layout style" }}
      className={`pointer-events-none absolute right-5 bottom-full left-5 z-10 h-0 select-none transition-opacity duration-200 ${
        obscured ? "opacity-20" : "opacity-100"
      }`}
    >
      {rosterIds.map((petId) => {
        const body = bodiesRef.current.find((b) => b.id === petId);
        const initX = body?.x ?? 24;
        const initY = body?.y ?? 0;
        const initFacing = body?.facing ?? 1;
        const isFactionLead = activeFaction === petId;

        return (
          <div
            key={petId}
            ref={(el) => {
              if (el) outerElRefs.current.set(petId, el);
              else outerElRefs.current.delete(petId);
            }}
            role="application"
            aria-label={t("prismMascotLabel")}
            title={t("prismMascotTooltip")}
            onMouseEnter={wakeUp}
            onPointerDown={(e) => handlePointerDown(petId, e)}
            onPointerMove={handlePointerMove}
            onPointerUp={(e) => handlePointerUp(petId, e)}
            onDoubleClick={(e) => handleDoubleClick(petId, e)}
            onContextMenu={(e) => handleContextMenu(petId, e)}
            style={{
              transform: `translate3d(${initX.toFixed(1)}px, ${(-initY).toFixed(1)}px, 0)`,
              bottom: 2,
              willChange: "transform",
            }}
            className={`absolute left-0 cursor-grab active:cursor-grabbing ${
              obscured ? "pointer-events-none" : "pointer-events-auto"
            }`}
          >
            {bubble?.petId === petId && (
              <div className="pointer-events-none absolute bottom-full left-1/2 mb-1 -translate-x-1/2 whitespace-nowrap rounded-full border border-[var(--border-strong)] bg-[var(--ds-bg-popover)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-primary)] shadow-sm backdrop-blur-md">
                {bubble.text}
              </div>
            )}

            <div
              ref={(el) => {
                if (el) innerElRefs.current.set(petId, el);
                else innerElRefs.current.delete(petId);
              }}
              className={`relative origin-bottom ${rainbow ? "prism-mascot-rainbow" : ""}`}
              style={{
                transform: `scale(${initFacing}, 1)`,
                willChange: "transform",
              }}
            >
              <PixelSprite
                species={petId}
                sleeping={sleeping}
                active={isFactionLead || isRunning}
              />
            </div>

            {sleeping && !body?.stackedOn && (
              <span className="pointer-events-none absolute -top-2 -right-2 font-mono text-[9px] font-semibold text-[var(--text-muted)]">
                zZ
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}
