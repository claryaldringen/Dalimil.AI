"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Hook that returns an animated percentage that smoothly fills toward
 * the next expected target. Estimates step duration from prior steps:
 * if previous steps took ~X seconds each, the bar fills the current
 * step's range over ~X seconds using ease-out. When a step finishes
 * early the bar snaps forward; when it takes longer the bar pauses
 * near the ceiling and waits.
 *
 * @param target - Current confirmed target percentage (0–100)
 * @param active - Whether the process is still running
 */
export function useAnimatedProgress(target: number, active: boolean): number {
  const [display, setDisplay] = useState(target);
  const [prev, setPrev] = useState({ target, active });

  // Animation tracking — only accessed inside effects
  const animRef = useRef({
    history: [] as { time: number; value: number }[],
    lastChangeTime: 0,
  });

  // Render-time state adjustment: snap display when target or active changes
  if (target !== prev.target) {
    setPrev({ target, active });
    setDisplay(target);
  } else if (active !== prev.active) {
    setPrev({ target, active });
    if (!active) {
      setDisplay(target);
    }
  }

  // Reset animation tracking when process ends
  useEffect(() => {
    if (!active) {
      animRef.current.history = [];
      animRef.current.lastChangeTime = 0;
    }
  }, [active]);

  // Record timestamps and animate between confirmed targets
  useEffect(() => {
    if (!active) return;

    const s = animRef.current;
    const now = Date.now();

    // Initialise or record new target timestamp
    if (s.lastChangeTime === 0) {
      s.lastChangeTime = now;
    }
    const lastRecorded = s.history[s.history.length - 1];
    if (!lastRecorded || lastRecorded.value !== target) {
      s.history.push({ time: now, value: target });
      s.lastChangeTime = now;
    }

    const history = s.history;

    // Estimate average step duration and step size from past transitions
    let estDuration = 10_000; // default 10 s before we have data
    let estStep = 8; // default 8 pp

    if (history.length >= 2) {
      let totalDuration = 0;
      let totalStep = 0;
      for (let i = 1; i < history.length; i++) {
        totalDuration += history[i].time - history[i - 1].time;
        totalStep += history[i].value - history[i - 1].value;
      }
      const count = history.length - 1;
      estDuration = totalDuration / count;
      estStep = Math.max(totalStep / count, 1);
    }

    const from = target;
    // Fill toward ~92 % of estimated next step, never past 98 % overall
    const to = Math.min(from + estStep * 0.92, 98);
    if (to <= from) return;

    const start = s.lastChangeTime;
    const duration = Math.max(estDuration, 500);

    let rafId: number;

    const tick = () => {
      const elapsed = Date.now() - start;
      const t = Math.min(elapsed / duration, 1);
      // Quadratic ease-out: fills quickly then slows near ceiling
      const eased = 1 - (1 - t) * (1 - t);
      const value = from + (to - from) * eased;

      setDisplay((prev) => Math.max(prev, value)); // never go backwards
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };

    // Tiny delay so the snap settles before animation starts
    const tid = setTimeout(() => {
      rafId = requestAnimationFrame(tick);
    }, 50);

    return () => {
      clearTimeout(tid);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [target, active]);

  return Math.round(display);
}
