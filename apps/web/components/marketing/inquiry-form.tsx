"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Phone } from "lucide-react";
import { contact, divisions } from "./data";
import { getBrowserInquiryTouch } from "../../lib/inquiry-attribution";

type TurnstileApi = {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      callback: (token: string) => void;
      "expired-callback": () => void;
      "timeout-callback": () => void;
      "error-callback": () => void;
    },
  ): string;
  reset(widgetId?: string): void;
  remove(widgetId?: string): void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}
const turnstileScript =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let turnstileLoader: Promise<TurnstileApi> | undefined;
// A plain script tag, loaded once per page, keeps the widget free of any
// additional dependency. A failed load is not cached so a remount can retry.
function loadTurnstile() {
  turnstileLoader ??= new Promise<TurnstileApi>((resolve, reject) => {
    if (window.turnstile) return resolve(window.turnstile);
    const script = document.createElement("script");
    script.src = turnstileScript;
    script.async = true;
    script.defer = true;
    script.onload = () => {
      if (window.turnstile) return resolve(window.turnstile);
      // Loaded but unusable: drop the cached promise so a remount can retry.
      script.remove();
      turnstileLoader = undefined;
      reject(new Error("Security check unavailable"));
    };
    script.onerror = () => {
      script.remove();
      turnstileLoader = undefined;
      reject(new Error("Security check unavailable"));
    };
    document.head.appendChild(script);
  });
  return turnstileLoader;
}

export function InquiryAttributionTracker() {
  useEffect(() => {
    getBrowserInquiryTouch();
  }, []);
  return null;
}
export function InquiryForm({
  initialDivision = "",
}: {
  initialDivision?: string;
}) {
  // Inlined at build time. Without it the form cannot be verified, so it is not offered.
  const siteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
  const [status, setStatus] = useState<
    "idle" | "pending" | "error" | "success"
  >("idle");
  const [token, setToken] = useState<string | null>(null);
  const [checkFailed, setCheckFailed] = useState(false);
  const attempt = useRef<{ fingerprint: string; submissionId: string } | null>(
    null,
  );
  const submitting = useRef(false);
  const widgetContainer = useRef<HTMLDivElement>(null);
  const widgetId = useRef<string | null>(null);
  useEffect(() => {
    getBrowserInquiryTouch();
  }, []);
  useEffect(() => {
    const container = widgetContainer.current;
    if (!siteKey || !container) return;
    let cancelled = false;
    loadTurnstile().then(
      (turnstile) => {
        if (cancelled) return;
        widgetId.current = turnstile.render(container, {
          sitekey: siteKey,
          callback: (value) => {
            setCheckFailed(false);
            setToken(value);
          },
          "expired-callback": () => setToken(null),
          "timeout-callback": () => setToken(null),
          "error-callback": () => {
            setToken(null);
            setCheckFailed(true);
          },
        });
      },
      () => {
        if (!cancelled) setCheckFailed(true);
      },
    );
    return () => {
      cancelled = true;
      if (widgetId.current !== null) {
        window.turnstile?.remove(widgetId.current);
        widgetId.current = null;
      }
    };
  }, [siteKey]);
  // A Turnstile token is single use: every submit, successful or not, needs a fresh one.
  function renewCheck() {
    setToken(null);
    if (widgetId.current !== null) window.turnstile?.reset(widgetId.current);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current || !token) return;
    const form = new FormData(event.currentTarget);
    const projectAddress = String(form.get("projectAddress") ?? "").trim();
    const payload = {
      name: String(form.get("name") ?? "").trim(),
      email: String(form.get("email") ?? "").trim(),
      phone: String(form.get("phone") ?? "").trim(),
      division: String(form.get("division") ?? ""),
      serviceInterest: String(form.get("serviceInterest") ?? "").trim(),
      details: String(form.get("project") ?? "").trim(),
      ...(projectAddress ? { projectAddress } : {}),
      consent: form.get("consent") === "on",
      ...getBrowserInquiryTouch(),
    };
    const fingerprint = JSON.stringify(payload);
    if (attempt.current?.fingerprint !== fingerprint) {
      attempt.current = { fingerprint, submissionId: crypto.randomUUID() };
    }
    submitting.current = true;
    setStatus("pending");
    try {
      const response = await fetch("/api/inquiries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(20_000),
        body: JSON.stringify({
          ...payload,
          submissionId: attempt.current.submissionId,
          turnstileToken: token,
        }),
      });
      if (!response.ok) throw new Error("Inquiry could not be saved");
      setToken(null);
      setStatus("success");
    } catch {
      setStatus("error");
      renewCheck();
    } finally {
      submitting.current = false;
    }
  }
  if (!siteKey)
    return (
      <div className="inquiry-form">
        <p className="inquiry-note inquiry-wide" role="status">
          Online inquiries are temporarily unavailable. Please call APEX at{" "}
          <a href={contact.phoneHref}>{contact.phone}</a>.
        </p>
        <a href={contact.phoneHref} className="inquiry-call inquiry-wide">
          <Phone size={18} />
          Prefer to talk? {contact.phone}
        </a>
      </div>
    );
  return (
    <form
      className="inquiry-form"
      onSubmit={submit}
      onChange={() => {
        attempt.current = null;
        if (status !== "pending") setStatus("idle");
      }}
      aria-busy={status === "pending"}
    >
      <fieldset
        className="inquiry-fields inquiry-wide"
        disabled={status === "pending" || status === "success"}
      >
        <legend className="sr-only">Project inquiry details</legend>
        <label>
          Your name
          <input name="name" autoComplete="name" maxLength={100} required />
        </label>
        <label>
          Email address
          <input
            name="email"
            type="email"
            autoComplete="email"
            maxLength={150}
            required
          />
        </label>
        <label>
          Phone number <span>(optional)</span>
          <input name="phone" type="tel" autoComplete="tel" maxLength={35} />
        </label>
        <label>
          Interested in
          <select
            name="division"
            defaultValue={
              divisions.find((d) => d.slug === initialDivision)?.slug ?? ""
            }
            required
          >
            <option value="" disabled>
              Select a specialty
            </option>
            {divisions.map((d) => (
              <option key={d.slug} value={d.slug}>
                {d.name}
              </option>
            ))}
          </select>
        </label>
        <label className="inquiry-wide">
          Tell us about your project
          <textarea name="project" rows={5} maxLength={1800} required />
        </label>
        <label className="inquiry-wide">
          Project address <span>(optional)</span>
          <input
            name="projectAddress"
            autoComplete="street-address"
            maxLength={300}
            placeholder="Street, city and ZIP of the project site"
          />
        </label>
        <label className="inquiry-wide">
          Service interest
          <input
            name="serviceInterest"
            maxLength={200}
            placeholder="For example, a new pool or garage floor coating"
            required
          />
        </label>
        <label className="inquiry-consent inquiry-wide">
          <input name="consent" type="checkbox" />
          <span>
            I agree that APEX may contact me by email, phone, or text about my
            project. (Optional)
          </span>
        </label>
        <p className="inquiry-note inquiry-wide">
          Submit your project details directly to the APEX team.
        </p>
        <div
          className="inquiry-wide inquiry-check"
          hidden={status === "success"}
          role="group"
          aria-labelledby="inquiry-check-label"
        >
          <p className="inquiry-note" id="inquiry-check-label">
            Security check
          </p>
          <div ref={widgetContainer} className="inquiry-widget" />
          <p
            className="inquiry-note"
            id="inquiry-check-status"
            aria-live="polite"
          >
            {checkFailed ? (
              <>
                The security check could not load. Please reload the page or
                call <a href={contact.phoneHref}>{contact.phone}</a>.
              </>
            ) : token ? (
              "Security check complete."
            ) : (
              "Complete the security check to enable submitting."
            )}
          </p>
        </div>
        <button
          className="m-button m-button-primary inquiry-wide"
          type="submit"
          disabled={!token}
          aria-describedby="inquiry-check-status"
        >
          {status === "pending"
            ? "Submitting…"
            : status === "error"
              ? "Retry inquiry"
              : "Submit inquiry"}
          <ArrowRight size={20} />
        </button>
      </fieldset>
      {status === "error" && (
        <p className="inquiry-note inquiry-wide" role="alert">
          We couldn’t confirm your inquiry was received. Please complete the
          security check again and retry. Your details are still here. You can
          also call <a href={contact.phoneHref}>{contact.phone}</a>.
        </p>
      )}
      {status === "success" && (
        <div className="inquiry-ready inquiry-wide" role="status">
          <h2>Your inquiry has been received.</h2>
          <p>Thank you for sharing your project with APEX.</p>
          <button
            className="m-button m-button-primary"
            type="button"
            onClick={(event) => {
              event.currentTarget.form?.reset();
              attempt.current = null;
              renewCheck();
              setStatus("idle");
            }}
          >
            Start another inquiry
          </button>
        </div>
      )}
      <a href={contact.phoneHref} className="inquiry-call inquiry-wide">
        <Phone size={18} />
        Prefer to talk? {contact.phone}
      </a>
    </form>
  );
}
