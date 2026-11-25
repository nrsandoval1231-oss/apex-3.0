"use client";

import { useSyncExternalStore } from "react";
import { localDateKey } from "../lib/local-date";

/**
 * Notifies just after each local midnight, so open views move their "today"
 * when the viewer's day changes. Timers can be delayed while a device sleeps,
 * so focus and visibility changes also re-check the date (React only
 * re-renders when the returned day key actually differs).
 */
function subscribeToLocalDay(onChange: () => void) {
  let timer: ReturnType<typeof setTimeout>;
  const schedule = () => {
    const now = new Date();
    const nextMidnight = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + 1,
    );
    timer = setTimeout(
      () => {
        onChange();
        schedule();
      },
      nextMidnight.getTime() - now.getTime() + 1000,
    );
  };
  schedule();
  window.addEventListener("focus", onChange);
  document.addEventListener("visibilitychange", onChange);
  return () => {
    clearTimeout(timer);
    window.removeEventListener("focus", onChange);
    document.removeEventListener("visibilitychange", onChange);
  };
}

/**
 * The viewer's local calendar day, kept current across midnight. The server
 * cannot know the viewer's time zone, so it renders null; the browser fills in
 * its own day after hydration, keeping server and client markup identical.
 */
export function useLocalToday(): string | null {
  return useSyncExternalStore(subscribeToLocalDay, localDateKey, () => null);
}

/**
 * The viewer's local day for views that only render date judgements once
 * workspace data has loaded in the browser (never in server HTML), so they
 * can always work with a concrete day.
 */
export function useTodayKey(): string {
  return useLocalToday() ?? localDateKey();
}
