"use client";

import * as Dialog from "@radix-ui/react-dialog";
import { ArrowLeft, ArrowRight, CalendarDays, Clock3, X } from "lucide-react";
import Link from "next/link";
import { useRef, useState, useSyncExternalStore } from "react";
import { calendarEvents } from "../lib/operations";
import { useOperations } from "./operations-provider";
import { localDateKey } from "../lib/local-date";
import type { CalendarEvent } from "../lib/calendar";
import {
  eventsForDate,
  formatCalendarDate,
  getMonthGrid,
  getRecordHref,
  getWeekDays,
  parseCalendarDate,
  shiftCalendarDate,
  type CalendarMode,
} from "../lib/calendar";
import "./calendar.css";

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const fullDate = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
  year: "numeric",
});
const monthLabel = new Intl.DateTimeFormat("en-US", {
  month: "long",
  year: "numeric",
});
const compactDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
});
const fullCompactDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
});

function timeLabel(time: string) {
  if (!time) return "All day";
  const [hour, minute] = time.split(":").map(Number);
  return new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(2020, 0, 1, hour, minute));
}

function eventHref(event: CalendarEvent) {
  return getRecordHref(event);
}

/**
 * Notifies just after each local midnight, so an open calendar moves its
 * "today" when the viewer's day changes. Timers can be delayed while a device
 * sleeps, so focus and visibility changes also re-check the date (React only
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
 * The viewer's local calendar day. The server cannot know the viewer's time
 * zone, so it renders nothing date-specific (null) and the browser fills it in
 * after hydration, keeping the server and client markup identical.
 */
function useLocalToday(): string | null {
  return useSyncExternalStore(subscribeToLocalDay, localDateKey, () => null);
}

export function Calendar({ initialDate }: { initialDate?: string }) {
  const today = useLocalToday();
  if (!today)
    return (
      <p className="calendar-loading" role="status">
        Loading calendar…
      </p>
    );
  return <CalendarWorkspace initialDate={initialDate ?? today} today={today} />;
}

function CalendarWorkspace({
  initialDate,
  today: currentDate,
}: {
  initialDate: string;
  today: string;
}) {
  const { data } = useOperations();
  const events = data ? calendarEvents(data) : [];
  const [mode, setMode] = useState<CalendarMode>("month");
  const [cursor, setCursor] = useState(() => parseCalendarDate(initialDate));
  const [selected, setSelected] = useState(initialDate);
  const [inspected, setInspected] = useState<CalendarEvent | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const grid = mode === "month" ? getMonthGrid(cursor) : getWeekDays(cursor);
  const selectedDate = parseCalendarDate(selected);
  const selectedEvents = eventsForDate(events, selectedDate);
  const visibleEvents =
    mode === "month"
      ? events.filter((event) =>
          event.date.startsWith(
            `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, "0")}`,
          ),
        )
      : events.filter(
          (event) =>
            event.date >= formatCalendarDate(grid[0]) &&
            event.date <= formatCalendarDate(grid[6]),
        );
  const rangeLabel =
    mode === "month"
      ? monthLabel.format(cursor)
      : grid[0].getMonth() === grid[6].getMonth() &&
          grid[0].getFullYear() === grid[6].getFullYear()
        ? `${grid[0].toLocaleDateString("en-US", { month: "short" })} ${grid[0].getDate()} – ${grid[6].getDate()}, ${grid[6].getFullYear()}`
        : `${compactDate.format(grid[0])} – ${fullCompactDate.format(grid[6])}`;

  function selectDate(date: Date) {
    const key = formatCalendarDate(date);
    setCursor(date);
    setSelected(key);
  }

  function shift(amount: number) {
    const base =
      mode === "month"
        ? new Date(cursor.getFullYear(), cursor.getMonth(), 1, 12)
        : cursor;
    const next = shiftCalendarDate(base, mode, amount);
    setCursor(next);
    setSelected(formatCalendarDate(next));
  }

  function goToday() {
    const today = parseCalendarDate(currentDate);
    setCursor(today);
    setSelected(currentDate);
  }

  return (
    <>
      <section className="calendar-workspace" aria-label="Operational calendar">
        <div className="calendar-toolbar">
          <div className="calendar-range">
            <div className="calendar-nav-controls">
              <button
                className="calendar-icon-button"
                onClick={() => shift(-1)}
                aria-label={
                  mode === "month" ? "Previous month" : "Previous week"
                }
              >
                <ArrowLeft size={17} />
              </button>
              <button
                className="calendar-icon-button"
                onClick={() => shift(1)}
                aria-label={mode === "month" ? "Next month" : "Next week"}
              >
                <ArrowRight size={17} />
              </button>
              <button
                className="button button-secondary calendar-today"
                onClick={goToday}
              >
                Today
              </button>
            </div>
            <h2 aria-live="polite">{rangeLabel}</h2>
          </div>
          <div
            className="calendar-mode"
            role="group"
            aria-label="Calendar view"
          >
            <button
              className={mode === "month" ? "selected" : ""}
              aria-pressed={mode === "month"}
              onClick={() => setMode("month")}
            >
              Month
            </button>
            <button
              className={mode === "week" ? "selected" : ""}
              aria-pressed={mode === "week"}
              onClick={() => setMode("week")}
            >
              Week
            </button>
          </div>
        </div>

        <div
          className={`calendar-board ${mode === "week" ? "week-view" : "month-view"}`}
        >
          <div className="calendar-weekdays" aria-hidden="true">
            {weekdays.map((day) => (
              <span key={day}>
                {day}
                <span className="weekday-long">
                  {day === "Sun"
                    ? "day"
                    : day === "Mon"
                      ? "day"
                      : day === "Tue"
                        ? "sday"
                        : day === "Wed"
                          ? "nesday"
                          : day === "Thu"
                            ? "rsday"
                            : day === "Fri"
                              ? "day"
                              : "urday"}
                </span>
              </span>
            ))}
          </div>
          <div className="calendar-grid">
            {grid.map((date) => {
              const key = formatCalendarDate(date);
              const dayEvents = eventsForDate(events, date);
              const inMonth = date.getMonth() === cursor.getMonth();
              const isToday = key === currentDate;
              return (
                <div
                  className={`calendar-day ${!inMonth && mode === "month" ? "outside-month" : ""} ${key === selected ? "is-selected" : ""} ${isToday ? "is-today" : ""}`}
                  key={key}
                >
                  <button
                    className="calendar-date"
                    onClick={() => selectDate(date)}
                    aria-label={`${fullDate.format(date)}${dayEvents.length ? `, ${dayEvents.length} events` : ""}`}
                    aria-pressed={key === selected}
                  >
                    <span className="calendar-date-number">
                      {date.getDate()}
                    </span>
                    {isToday && <span className="today-label">Today</span>}
                    {dayEvents.length > 0 && (
                      <span className="mobile-event-count">
                        {dayEvents.length}{" "}
                        {dayEvents.length === 1 ? "event" : "events"}
                      </span>
                    )}
                  </button>
                  <div className="calendar-day-events">
                    {dayEvents.slice(0, 3).map((event) => (
                      <button
                        className={`calendar-event ${event.kind}`}
                        key={event.id}
                        onClick={(interaction) => {
                          openerRef.current = interaction.currentTarget;
                          setInspected(event);
                        }}
                        aria-label={`${timeLabel(event.time)}, ${event.title}`}
                      >
                        <span className="event-time">
                          {timeLabel(event.time)}
                        </span>
                        <span className="event-title">{event.title}</span>
                      </button>
                    ))}
                    {dayEvents.length > 3 && (
                      <span className="more-events">
                        +{dayEvents.length - 3} more
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <aside className="calendar-agenda" aria-live="polite">
          <div className="agenda-heading">
            <div>
              <span className="agenda-date-label">
                <CalendarDays size={14} /> Selected day
              </span>
              <h3>{fullDate.format(selectedDate)}</h3>
            </div>
            <span className="agenda-count">
              {selectedEvents.length}{" "}
              {selectedEvents.length === 1 ? "event" : "events"}
            </span>
          </div>
          {selectedEvents.length ? (
            <div className="agenda-list">
              {selectedEvents.map((event) => (
                <button
                  className="agenda-event"
                  key={event.id}
                  onClick={(interaction) => {
                    openerRef.current = interaction.currentTarget;
                    setInspected(event);
                  }}
                >
                  <span className={`agenda-marker ${event.kind}`} />
                  <span className="agenda-event-time">
                    <Clock3 size={14} />
                    {timeLabel(event.time)}
                  </span>
                  <span className="agenda-event-copy">
                    <strong>{event.title}</strong>
                    <small>
                      {event.kind === "milestone"
                        ? "Project milestone"
                        : "Project task"}
                    </small>
                  </span>
                  <ArrowRight size={16} className="agenda-arrow" />
                </button>
              ))}
            </div>
          ) : (
            <div className="calendar-empty">
              <span className="calendar-empty-icon">
                <CalendarDays size={19} />
              </span>
              <p>No events scheduled for this day.</p>
              <span>Choose another date to view its milestones and tasks.</span>
            </div>
          )}
        </aside>
      </section>

      <div
        className="calendar-summary"
        aria-label={
          mode === "month" ? "Events in this month" : "Events this week"
        }
      >
        <span>
          {visibleEvents.filter((event) => event.kind === "milestone").length}{" "}
          project milestones
        </span>
        <span className="summary-separator">·</span>
        <span>
          {visibleEvents.filter((event) => event.kind === "task").length}{" "}
          scheduled tasks
        </span>
      </div>

      <Dialog.Root
        open={inspected !== null}
        onOpenChange={(open) => {
          if (!open) setInspected(null);
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="dialog-overlay" />
          {inspected && (
            <Dialog.Content
              className="event-dialog"
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                openerRef.current?.focus();
              }}
            >
              <div className="event-dialog-top">
                <span className={`event-kind-label ${inspected.kind}`}>
                  {inspected.kind === "milestone"
                    ? "Project milestone"
                    : "Project task"}
                </span>
                <Dialog.Close asChild>
                  <button
                    className="icon-button"
                    aria-label="Close event details"
                  >
                    <X size={17} />
                  </button>
                </Dialog.Close>
              </div>
              <Dialog.Title className="event-dialog-title">
                {inspected.title}
              </Dialog.Title>
              <Dialog.Description className="event-dialog-description">
                {inspected.description}
              </Dialog.Description>
              <div className="event-dialog-meta">
                <CalendarDays size={16} />
                <span>
                  {fullDate.format(parseCalendarDate(inspected.date))}
                </span>
                <Clock3 size={16} />
                <span>{timeLabel(inspected.time)}</span>
              </div>
              <Link
                className="button event-record-link"
                href={eventHref(inspected)}
                onClick={() => setInspected(null)}
              >
                {inspected.kind === "milestone" ? "Open project" : "Open task"}{" "}
                <ArrowRight size={16} />
              </Link>
            </Dialog.Content>
          )}
        </Dialog.Portal>
      </Dialog.Root>
    </>
  );
}
