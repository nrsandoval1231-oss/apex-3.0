"use client";
import { useId, useState } from "react";

/**
 * A number input that keeps what was typed. Out-of-range or empty text is not
 * written into the model: it is reported through `onProblem` so the editor can
 * hide the quantities that would otherwise be wrong, and the model keeps its last
 * valid value until the field is fixed.
 */
export function NumberField({
  id,
  label,
  value,
  unit,
  min,
  max,
  step = 0.5,
  integer = false,
  disabled = false,
  onValue,
  onProblem,
}: {
  id: string;
  label: string;
  value: number;
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  integer?: boolean;
  disabled?: boolean;
  onValue: (value: number) => void;
  onProblem: (id: string, message: string | null) => void;
}) {
  const reactId = useId();
  const [text, setText] = useState(String(value));
  const [problem, setProblem] = useState("");
  const [seen, setSeen] = useState(value);
  // The value changed from outside (a drag, an arrow key): show it, unless the
  // person is part-way through typing something invalid.
  if (value !== seen) {
    setSeen(value);
    if (!problem) setText(String(value));
  }
  const describedBy = problem ? `${reactId}-problem` : undefined;
  return (
    <div className="de-field">
      <label htmlFor={reactId}>
        {label}
        {unit ? <span className="de-unit"> ({unit})</span> : null}
      </label>
      <input
        id={reactId}
        data-field={id}
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={text}
        disabled={disabled}
        aria-invalid={problem ? true : undefined}
        aria-describedby={describedBy}
        data-step={step}
        onChange={(event) => {
          const next = event.target.value;
          setText(next);
          const parsed = Number(next);
          let message = "";
          if (next.trim() === "" || !Number.isFinite(parsed))
            message = "Enter a number.";
          else if (integer && !Number.isInteger(parsed))
            message = "Enter a whole number.";
          else if (min !== undefined && parsed < min)
            message = `Must be at least ${min}.`;
          else if (max !== undefined && parsed > max)
            message = `Must be at most ${max}.`;
          setProblem(message);
          onProblem(id, message ? `${label}: ${message}` : null);
          if (!message) {
            setSeen(parsed);
            onValue(parsed);
          }
        }}
        onKeyDown={(event) => {
          if (disabled) return;
          if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
          const parsed = Number(text);
          if (!Number.isFinite(parsed)) return;
          event.preventDefault();
          const next =
            Math.round(
              (parsed + (event.key === "ArrowUp" ? step : -step)) * 1e6,
            ) / 1e6;
          if (
            (min !== undefined && next < min) ||
            (max !== undefined && next > max)
          )
            return;
          setText(String(next));
          setSeen(next);
          setProblem("");
          onProblem(id, null);
          onValue(next);
        }}
      />
      {problem ? (
        <p id={`${reactId}-problem`} className="de-problem">
          {problem}
        </p>
      ) : null}
    </div>
  );
}

export function TextField({
  label,
  value,
  onValue,
  disabled = false,
  maxLength,
  multiline = false,
  required = false,
}: {
  label: string;
  value: string;
  onValue: (value: string) => void;
  disabled?: boolean;
  maxLength?: number;
  multiline?: boolean;
  required?: boolean;
}) {
  const id = useId();
  return (
    <div className="de-field">
      <label htmlFor={id}>{label}</label>
      {multiline ? (
        <textarea
          id={id}
          rows={3}
          value={value}
          maxLength={maxLength}
          required={required}
          disabled={disabled}
          onChange={(event) => onValue(event.target.value)}
        />
      ) : (
        <input
          id={id}
          type="text"
          value={value}
          maxLength={maxLength}
          required={required}
          disabled={disabled}
          onChange={(event) => onValue(event.target.value)}
        />
      )}
    </div>
  );
}
