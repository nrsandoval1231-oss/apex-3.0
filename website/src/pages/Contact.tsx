import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { Seo } from "../lib/seo";
import { site } from "../data/site";
import { Section, Eyebrow } from "../components/Ui";

const projectTypes = ["New custom pool", "Pool & outdoor living", "Renovation", "Not sure yet"];
const timings = ["As soon as possible", "Within 3–6 months", "6–12 months", "Next year", "Just exploring"];
const budgetBands = ["$85k – $140k", "$140k – $260k", "$260k – $400k+", "I need guidance"];

/** Prototype scheduler: renders availability UI; no real booking occurs. */
const days = ["Mon", "Tue", "Wed", "Thu", "Fri"];
const times = ["9:00 am", "11:30 am", "2:00 pm", "4:30 pm"];

export default function Contact() {
  const navigate = useNavigate();
  const [form, setForm] = useState({
    name: "",
    email: "",
    phone: "",
    zip: "",
    projectType: "",
    timing: "",
    address: "",
    budget: "",
    notes: "",
    slot: "",
    honey: "", // honeypot — bots only
    consent: false,
  });
  const [showMore, setShowMore] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);

  const set = (k: keyof typeof form, v: string | boolean) => setForm((f) => ({ ...f, [k]: v }));

  const validate = () => {
    const e: Record<string, string> = {};
    if (!form.name.trim()) e.name = "Please enter your name.";
    if (!form.email.trim() && !form.phone.trim())
      e.email = "Give us an email or a phone number so we can reach you.";
    if (form.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email))
      e.email = "That email doesn't look complete.";
    if (!/^\d{5}$/.test(form.zip)) e.zip = "Enter a 5-digit ZIP code.";
    if (!form.projectType) e.projectType = "Choose a project type.";
    if (!form.timing) e.timing = "Choose a rough timing.";
    if (!form.consent) e.consent = "Please confirm you're happy for us to contact you.";
    setErrors(e);
    return Object.keys(e).length === 0;
  };

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (form.honey) return; // honeypot tripped — silently discard
    if (!validate()) return;
    setSubmitting(true);
    // Prototype: no backend. Persist locally so /thank-you can summarize honestly.
    try {
      localStorage.setItem("apex-consultation-request", JSON.stringify({ ...form, honey: undefined, at: new Date().toISOString() }));
    } catch {
      /* noop */
    }
    await new Promise((r) => setTimeout(r, 600));
    navigate("/thank-you");
  };

  return (
    <>
      <Seo
        title="Book a Consultation — Apex Designer Pools, Lubbock TX"
        description="Request a design consultation with Apex. What happens next, exactly: review within one business day, an introductory call, then a site consultation."
        path="/contact"
      />
      <Section className="bg-sand">
        <div className="grid gap-14 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <Eyebrow>Book a consultation</Eyebrow>
            <h1 className="font-display text-6xl leading-[0.94] text-ink sm:text-7xl">
              Let's talk about your backyard.
            </h1>
            <p className="mt-6 text-lg leading-relaxed text-body">
              Tell us a little about the project. This form adapts — it starts short and only asks
              for more when it helps us prepare.
            </p>

            <div className="mt-10 rounded-lg border border-limestone bg-white p-7">
              <h2 className="font-display text-2xl text-ink">What happens next</h2>
              <ol className="mt-4 space-y-3 text-body">
                <li className="flex gap-3">
                  <span className="font-display text-xl leading-6 text-apex-deep">1</span>
                  Apex reviews your project details within one business day.
                </li>
                <li className="flex gap-3">
                  <span className="font-display text-xl leading-6 text-apex-deep">2</span>
                  A design consultant schedules an introductory call.
                </li>
                <li className="flex gap-3">
                  <span className="font-display text-xl leading-6 text-apex-deep">3</span>
                  If the project is a fit, the next step is a site consultation at your home.
                </li>
              </ol>
            </div>

            <div className="mt-6 text-body">
              <p>
                Prefer to call?{" "}
                <a href={site.phoneHref} className="link-underline font-semibold text-apex-deep">
                  {site.phone}
                </a>
              </p>
              <p className="mt-2">{site.hours}</p>
            </div>
          </div>

          <div className="lg:col-span-7">
            <form
              onSubmit={submit}
              noValidate
              className="rounded-lg border border-limestone bg-white p-7 shadow-card sm:p-10"
            >
              {/* honeypot */}
              <div className="absolute -left-[9999px]" aria-hidden="true">
                <label>
                  Leave this field empty
                  <input
                    type="text"
                    tabIndex={-1}
                    autoComplete="off"
                    value={form.honey}
                    onChange={(e) => set("honey", e.target.value)}
                  />
                </label>
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <CField label="Your name" error={errors.name} required>
                  <input
                    className="field"
                    type="text"
                    autoComplete="name"
                    value={form.name}
                    aria-invalid={!!errors.name}
                    onChange={(e) => set("name", e.target.value)}
                  />
                </CField>
                <CField label="ZIP code" error={errors.zip} required>
                  <input
                    className="field"
                    type="text"
                    inputMode="numeric"
                    maxLength={5}
                    autoComplete="postal-code"
                    value={form.zip}
                    aria-invalid={!!errors.zip}
                    onChange={(e) => set("zip", e.target.value.replace(/\D/g, ""))}
                  />
                </CField>
                <CField label="Email" error={errors.email} required={!form.phone}>
                  <input
                    className="field"
                    type="email"
                    autoComplete="email"
                    value={form.email}
                    aria-invalid={!!errors.email}
                    onChange={(e) => set("email", e.target.value)}
                  />
                </CField>
                <CField label="Phone (optional)">
                  <input
                    className="field"
                    type="tel"
                    autoComplete="tel"
                    value={form.phone}
                    onChange={(e) => set("phone", e.target.value)}
                  />
                </CField>
                <CField label="Project type" error={errors.projectType} required>
                  <select
                    className="field"
                    value={form.projectType}
                    aria-invalid={!!errors.projectType}
                    onChange={(e) => set("projectType", e.target.value)}
                  >
                    <option value="">Choose…</option>
                    {projectTypes.map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                </CField>
                <CField label="Preferred timing" error={errors.timing} required>
                  <select
                    className="field"
                    value={form.timing}
                    aria-invalid={!!errors.timing}
                    onChange={(e) => set("timing", e.target.value)}
                  >
                    <option value="">Choose…</option>
                    {timings.map((t) => (
                      <option key={t}>{t}</option>
                    ))}
                  </select>
                </CField>
              </div>

              {/* Adaptive reveal */}
              {!showMore ? (
                <button
                  type="button"
                  onClick={() => setShowMore(true)}
                  className="link-underline mt-6 font-semibold text-apex-deep"
                >
                  Add more detail (address, budget, photos, notes) ↓
                </button>
              ) : (
                <div className="mt-8 border-t border-limestone pt-8">
                  <p className="mb-5 text-sm font-semibold uppercase tracking-wider text-body">
                    Helpful, not required
                  </p>
                  <div className="grid gap-5 sm:grid-cols-2">
                    <CField label="Property address">
                      <input
                        className="field"
                        type="text"
                        autoComplete="street-address"
                        value={form.address}
                        onChange={(e) => set("address", e.target.value)}
                      />
                    </CField>
                    <CField label="Budget expectation">
                      <select
                        className="field"
                        value={form.budget}
                        onChange={(e) => set("budget", e.target.value)}
                      >
                        <option value="">Choose…</option>
                        {budgetBands.map((b) => (
                          <option key={b}>{b}</option>
                        ))}
                      </select>
                    </CField>
                  </div>
                  <div className="mt-5">
                    <span className="mb-1.5 block text-sm font-semibold text-ink">Yard photos</span>
                    <label className="flex cursor-pointer flex-col items-center justify-center rounded-md border-2 border-dashed border-limestone bg-sand px-6 py-7 text-center transition-colors hover:border-mint">
                      <input type="file" accept="image/*" multiple className="sr-only" />
                      <span className="font-semibold text-apex-deep">Add photos of your yard</span>
                      <span className="mt-1 text-sm text-body">
                        Prototype: files stay on your device until a backend is connected.
                      </span>
                    </label>
                  </div>
                  <div className="mt-5">
                    <CField label="Anything else we should know?">
                      <textarea
                        className="field min-h-28"
                        value={form.notes}
                        onChange={(e) => set("notes", e.target.value)}
                      />
                    </CField>
                  </div>
                </div>
              )}

              {/* Scheduling prototype */}
              <div className="mt-8 border-t border-limestone pt-8">
                <p className="mb-1 text-sm font-semibold uppercase tracking-wider text-body">
                  Prefer a time? (optional)
                </p>
                <p className="mb-4 text-sm text-body">
                  Prototype scheduler — selecting a slot is a preference, not a confirmed
                  appointment. We confirm every booking personally.
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {days.flatMap((d) =>
                    times.slice(0, 2).map((t) => {
                      const id = `${d} ${t}`;
                      return (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={form.slot === id}
                          onClick={() => set("slot", form.slot === id ? "" : id)}
                          className={`rounded-[4px] border px-2 py-2.5 text-sm font-semibold transition-colors ${
                            form.slot === id
                              ? "border-apex bg-apex/10 text-ink"
                              : "border-limestone text-body hover:border-mint"
                          }`}
                        >
                          {id}
                        </button>
                      );
                    })
                  )}
                </div>
              </div>

              <div className="mt-8">
                <label className="flex items-start gap-3 text-sm text-body">
                  <input
                    type="checkbox"
                    className="mt-1 h-4 w-4 accent-[#65bc7b]"
                    checked={form.consent}
                    aria-invalid={!!errors.consent}
                    onChange={(e) => set("consent", e.target.checked)}
                  />
                  <span>
                    It's OK for Apex to contact me about this project. My information is used only to
                    respond to this request — never sold, never shared.{" "}
                    <a href="/privacy" className="link-underline font-semibold text-apex-deep">
                      Privacy policy
                    </a>
                    .
                  </span>
                </label>
                {errors.consent && (
                  <p role="alert" className="mt-2 text-sm font-semibold text-[#a93226]">
                    {errors.consent}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="mt-8 w-full rounded-[4px] bg-apex px-7 py-4 text-lg font-bold text-ink-deep transition-colors hover:bg-apex-deep hover:text-white disabled:opacity-60"
              >
                {submitting ? "Sending…" : "Request my consultation"}
              </button>
              <p className="mt-4 text-center text-xs leading-relaxed text-body">
                Prototype note: this demo stores your request in this browser only — no CRM
                connected yet. Nothing is transmitted to a server.
              </p>
            </form>
          </div>
        </div>
      </Section>
    </>
  );
}

function CField({
  label,
  error,
  required,
  children,
}: {
  label: string;
  error?: string;
  required?: boolean;
  children: React.ReactElement;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold text-ink">
        {label} {required && <span className="text-apex-deep" aria-hidden="true">*</span>}
      </span>
      {children}
      {error && (
        <p role="alert" className="mt-2 text-sm font-semibold text-[#a93226]">
          {error}
        </p>
      )}
    </label>
  );
}
