"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, Phone } from "lucide-react";
import { contact, divisions } from "./data";
import { getBrowserInquiryTouch } from "../../lib/inquiry-attribution";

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
  const [status, setStatus] = useState<
    "idle" | "pending" | "error" | "success"
  >("idle");
  const attempt = useRef<{ fingerprint: string; submissionId: string } | null>(
    null,
  );
  const submitting = useRef(false);
  useEffect(() => {
    getBrowserInquiryTouch();
  }, []);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;
    const form = new FormData(event.currentTarget);
    const payload = {
      name: String(form.get("name") ?? "").trim(),
      email: String(form.get("email") ?? "").trim(),
      phone: String(form.get("phone") ?? "").trim(),
      division: String(form.get("division") ?? ""),
      serviceInterest: String(form.get("serviceInterest") ?? "").trim(),
      details: String(form.get("project") ?? "").trim(),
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
        }),
      });
      if (!response.ok) throw new Error("Inquiry could not be saved");
      setStatus("success");
    } catch {
      setStatus("error");
    } finally {
      submitting.current = false;
    }
  }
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
        <button
          className="m-button m-button-primary inquiry-wide"
          type="submit"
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
          We couldn’t confirm your inquiry was received. Please retry. Your
          details are still here. You can also call{" "}
          <a href={contact.phoneHref}>{contact.phone}</a>.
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
