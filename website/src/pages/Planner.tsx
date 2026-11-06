import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Seo } from "../lib/seo";
import {
  initialPlannerState,
  plannerOptions,
  computeRange,
  formatRange,
  styleLabel,
  projectTypeLabel,
  recommendedDirection,
  siteConsiderations,
  type PlannerState,
} from "../data/planner";
import { site } from "../data/site";
import { Eyebrow } from "../components/Ui";

const STORAGE_KEY = "apex-planner-v1";

const steps = [
  { id: "type", title: "Project type" },
  { id: "setting", title: "Setting" },
  { id: "style", title: "Style" },
  { id: "priorities", title: "Priorities" },
  { id: "size", title: "Size & form" },
  { id: "features", title: "Features" },
  { id: "budget", title: "Investment" },
  { id: "contact", title: "Your details" },
  { id: "result", title: "Your concept" },
] as const;

function loadState(): PlannerState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return { ...initialPlannerState, ...JSON.parse(raw) };
  } catch {
    /* localStorage unavailable */
  }
  return initialPlannerState;
}

export default function Planner() {
  const [state, setState] = useState<PlannerState>(loadState);
  const [step, setStep] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [shared, setShared] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      /* non-persistent prototype */
    }
  }, [state]);

  const set = <K extends keyof PlannerState>(key: K, value: PlannerState[K]) =>
    setState((s) => ({ ...s, [key]: value }));

  const toggleMulti = (key: "priorities" | "features", value: string) =>
    setState((s) => ({
      ...s,
      [key]: s[key].includes(value) ? s[key].filter((v) => v !== value) : [...s[key], value],
    }));

  const validate = (stepId: string): boolean => {
    const errs: Record<string, string> = {};
    if (stepId === "type" && !state.projectType) errs.projectType = "Choose a project type to continue.";
    if (stepId === "setting" && !state.setting) errs.setting = "Choose the setting that fits best — 'Other' is fine.";
    if (stepId === "contact") {
      if (!state.name.trim()) errs.name = "Please enter your name.";
      if (!state.email.trim() && !state.phone.trim())
        errs.email = "Give us an email or a phone number so we can reach you.";
      if (state.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(state.email))
        errs.email = "That email doesn't look complete.";
      if (!/^\d{5}$/.test(state.zip)) errs.zip = "Enter a 5-digit ZIP code.";
      if (!state.consent) errs.consent = "Please confirm you're happy for us to contact you.";
    }
    setErrors(errs);
    return Object.keys(errs).length === 0;
  };

  const stepId = steps[step].id;
  const next = () => {
    if (!validate(stepId)) return;
    setStep((s) => Math.min(steps.length - 1, s + 1));
    window.scrollTo({ top: 0 });
  };
  const back = () => setStep((s) => Math.max(0, s - 1));

  const range = useMemo(() => computeRange(state), [state]);
  const considerations = useMemo(() => siteConsiderations(state), [state]);

  const conceptText = () => {
    const lines = [
      "APEX DESIGNER POOLS — CONCEPT CARD (PROTOTYPE)",
      "Your backyard, before it exists.",
      "",
      `Prepared for: ${state.name || "—"}`,
      `Project: ${projectTypeLabel(state.projectType)}`,
      `Style direction: ${styleLabel(state.style)}`,
      `Recommended direction: ${recommendedDirection(state)}`,
      `Priorities: ${state.priorities.join(", ") || "—"}`,
      `Features: ${state.features.join(", ") || "—"}`,
      `Prototype planning range: ${formatRange(range.low, range.high)} (not a quote)`,
      "",
      "Site considerations:",
      ...considerations.map((c) => `- ${c}`),
      "",
      `Next step: book a consultation — ${site.phone}`,
      "This is a locally generated prototype summary; nothing has been submitted to Apex.",
    ];
    return lines.join("\n");
  };

  const downloadCard = () => {
    const blob = new Blob([conceptText()], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "apex-concept-card.txt";
    a.click();
    URL.revokeObjectURL(url);
  };

  const shareCard = async () => {
    if (navigator.share) {
      try {
        await navigator.share({ title: "My Apex backyard concept", text: conceptText() });
        setShared(true);
      } catch {
        /* dismissed */
      }
    } else {
      await navigator.clipboard.writeText(conceptText());
      setShared(true);
    }
  };

  return (
    <>
      <Seo
        title="Design Your Backyard — Interactive Planner | Apex Designer Pools"
        description="Explore styles, sizes, features, and honest investment ranges in three minutes — then bring your concept card to a consultation."
        path="/planner"
      />

      <section className="bg-sand">
        <div className="mx-auto max-w-4xl px-5 sm:px-8 py-14 md:py-20">
          <Eyebrow>Design Your Backyard</Eyebrow>
          <h1 className="font-display text-5xl leading-[0.96] text-ink sm:text-6xl">
            {stepId === "result" ? "Here's your concept." : "Three minutes to a real concept."}
          </h1>

          {/* Progress */}
          <div className="mt-8" aria-hidden={stepId === "result"}>
            <div className="flex items-center justify-between text-sm font-semibold text-body">
              <span>
                {stepId === "result"
                  ? "Concept ready"
                  : `Step ${step + 1} of ${steps.length - 1}: ${steps[step].title}`}
              </span>
              <span>{Math.round(((step + 1) / steps.length) * 100)}%</span>
            </div>
            <div
              className="mt-2 h-1.5 overflow-hidden rounded-full bg-limestone"
              role="progressbar"
              aria-valuenow={Math.round(((step + 1) / steps.length) * 100)}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Planner progress"
            >
              <div
                className="h-full rounded-full bg-apex transition-all duration-500"
                style={{ width: `${((step + 1) / steps.length) * 100}%` }}
              />
            </div>
          </div>

          <div className="mt-10 rounded-lg border border-limestone bg-white p-6 shadow-card sm:p-10">
            {/* STEP 1: project type */}
            {stepId === "type" && (
              <fieldset>
                <legend className="mb-6 text-2xl font-bold text-ink">What are we designing?</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {plannerOptions.projectType.map((o) => (
                    <ChoiceCard
                      key={o.id}
                      selected={state.projectType === o.id}
                      onSelect={() => set("projectType", o.id)}
                      label={o.label}
                      desc={o.desc}
                    />
                  ))}
                </div>
                <FieldError msg={errors.projectType} />
              </fieldset>
            )}

            {/* STEP 2: setting */}
            {stepId === "setting" && (
              <fieldset>
                <legend className="mb-6 text-2xl font-bold text-ink">Where will it live?</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {plannerOptions.setting.map((o) => (
                    <ChoiceCard
                      key={o.id}
                      selected={state.setting === o.id}
                      onSelect={() => set("setting", o.id)}
                      label={o.label}
                      desc={o.desc}
                    />
                  ))}
                </div>
                <FieldError msg={errors.setting} />
              </fieldset>
            )}

            {/* STEP 3: style */}
            {stepId === "style" && (
              <fieldset>
                <legend className="mb-6 text-2xl font-bold text-ink">Which direction feels right?</legend>
                <div className="grid gap-3 sm:grid-cols-2">
                  {plannerOptions.style.map((o) => (
                    <ChoiceCard
                      key={o.id}
                      selected={state.style === o.id}
                      onSelect={() => set("style", o.id)}
                      label={o.label}
                      desc={o.desc}
                    />
                  ))}
                </div>
              </fieldset>
            )}

            {/* STEP 4: priorities (multi) */}
            {stepId === "priorities" && (
              <fieldset>
                <legend className="mb-2 text-2xl font-bold text-ink">What will you use it for?</legend>
                <p className="mb-6 text-body">Choose everything that applies.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {plannerOptions.priorities.map((p) => (
                    <ChoiceCard
                      key={p}
                      selected={state.priorities.includes(p)}
                      onSelect={() => toggleMulti("priorities", p)}
                      label={p}
                      multi
                    />
                  ))}
                </div>
              </fieldset>
            )}

            {/* STEP 5: size */}
            {stepId === "size" && (
              <fieldset>
                <legend className="mb-2 text-2xl font-bold text-ink">How much water?</legend>
                <p className="mb-6 text-body">
                  No measurements needed — pick the description that matches your ambition.
                </p>
                <div className="grid gap-3">
                  {plannerOptions.size.map((o) => (
                    <ChoiceCard
                      key={o.id}
                      selected={state.size === o.id}
                      onSelect={() => set("size", o.id)}
                      label={o.label}
                      desc={o.desc}
                    />
                  ))}
                </div>
              </fieldset>
            )}

            {/* STEP 6: features (multi) */}
            {stepId === "features" && (
              <fieldset>
                <legend className="mb-2 text-2xl font-bold text-ink">Which features matter?</legend>
                <p className="mb-6 text-body">Choose everything you're considering — we'll price the trade-offs.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {plannerOptions.features.map((f) => (
                    <ChoiceCard
                      key={f}
                      selected={state.features.includes(f)}
                      onSelect={() => toggleMulti("features", f)}
                      label={f}
                      multi
                    />
                  ))}
                </div>
              </fieldset>
            )}

            {/* STEP 7: budget */}
            {stepId === "budget" && (
              <fieldset>
                <legend className="mb-2 text-2xl font-bold text-ink">Where should the investment land?</legend>
                <p className="mb-6 text-body">
                  Prototype planning bands — a real number follows the site study. "I need guidance"
                  is a perfectly good answer.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                  {plannerOptions.budget.map((o) => (
                    <ChoiceCard
                      key={o.id}
                      selected={state.budget === o.id}
                      onSelect={() => set("budget", o.id)}
                      label={o.label}
                      desc={o.desc}
                    />
                  ))}
                </div>
              </fieldset>
            )}

            {/* STEP 8: contact */}
            {stepId === "contact" && (
              <fieldset>
                <legend className="mb-2 text-2xl font-bold text-ink">Where do we send the concept?</legend>
                <p className="mb-6 text-body">
                  Your selections stay in this browser. Nothing is sent to a server in this
                  prototype — bring your concept card to your consultation.
                </p>
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field label="Your name" error={errors.name} required>
                    <input
                      className="field"
                      type="text"
                      autoComplete="name"
                      value={state.name}
                      aria-invalid={!!errors.name}
                      onChange={(e) => set("name", e.target.value)}
                    />
                  </Field>
                  <Field label="ZIP code" error={errors.zip} required>
                    <input
                      className="field"
                      type="text"
                      inputMode="numeric"
                      autoComplete="postal-code"
                      maxLength={5}
                      value={state.zip}
                      aria-invalid={!!errors.zip}
                      onChange={(e) => set("zip", e.target.value.replace(/\D/g, ""))}
                    />
                  </Field>
                  <Field label="Email" error={errors.email} required={!state.phone}>
                    <input
                      className="field"
                      type="email"
                      autoComplete="email"
                      value={state.email}
                      aria-invalid={!!errors.email}
                      onChange={(e) => set("email", e.target.value)}
                    />
                  </Field>
                  <Field label="Phone (optional)">
                    <input
                      className="field"
                      type="tel"
                      autoComplete="tel"
                      value={state.phone}
                      onChange={(e) => set("phone", e.target.value)}
                    />
                  </Field>
                  <Field label="Project timing">
                    <select
                      className="field"
                      value={state.timing}
                      onChange={(e) => set("timing", e.target.value)}
                    >
                      <option value="">Choose…</option>
                      {plannerOptions.timing.map((t) => (
                        <option key={t}>{t}</option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Preferred contact">
                    <select
                      className="field"
                      value={state.contactPref}
                      onChange={(e) => set("contactPref", e.target.value)}
                    >
                      <option>Email</option>
                      <option>Phone call</option>
                      <option>Text</option>
                    </select>
                  </Field>
                </div>

                {/* Yard photo upload — local-only UI */}
                <div className="mt-6">
                  <span className="mb-1.5 block text-sm font-semibold text-ink">Yard photos (optional)</span>
                  <label className="flex cursor-pointer flex-col items-center justify-center rounded-md border-2 border-dashed border-limestone bg-sand px-6 py-8 text-center transition-colors hover:border-mint">
                    <input
                      type="file"
                      accept="image/*"
                      multiple
                      className="sr-only"
                      onChange={(e) => {
                        const n = e.target.files?.length ?? 0;
                        const el = document.getElementById("photo-count");
                        if (el && n > 0)
                          el.textContent = `${n} photo${n === 1 ? "" : "s"} selected (stays on your device in this prototype)`;
                      }}
                    />
                    <span className="font-semibold text-apex-deep">Add photos of your yard</span>
                    <span className="mt-1 text-sm text-body" id="photo-count">
                      Photos help us prepare — in this prototype they remain on your device.
                    </span>
                  </label>
                </div>

                <div className="mt-6">
                  <label className="flex items-start gap-3 text-sm text-body">
                    <input
                      type="checkbox"
                      className="mt-1 h-4 w-4 accent-[#65bc7b]"
                      checked={state.consent}
                      aria-invalid={!!errors.consent}
                      onChange={(e) => set("consent", e.target.checked)}
                    />
                    <span>
                      It's OK for Apex to contact me about this project. I understand this prototype
                      stores everything locally in my browser and nothing is sent to a server.
                    </span>
                  </label>
                  <FieldError msg={errors.consent} />
                </div>
              </fieldset>
            )}

            {/* RESULT */}
            {stepId === "result" && (
              <div>
                <div className="rounded-lg bg-ink p-8 text-white">
                  <p className="eyebrow !text-mint">Concept card · prototype</p>
                  <h2 className="mt-3 font-display text-4xl leading-none">
                    {state.name ? `${state.name.split(" ")[0]}'s ` : "Your "}
                    {styleLabel(state.style).toLowerCase()} backyard
                  </h2>
                  <dl className="mt-6 space-y-5">
                    <div>
                      <dt className="text-xs font-bold uppercase tracking-wider text-mint/80">Project</dt>
                      <dd className="mt-1 text-white/90">{projectTypeLabel(state.projectType)}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-bold uppercase tracking-wider text-mint/80">Recommended direction</dt>
                      <dd className="mt-1 leading-relaxed text-white/90">{recommendedDirection(state)}</dd>
                    </div>
                    {state.features.length > 0 && (
                      <div>
                        <dt className="text-xs font-bold uppercase tracking-wider text-mint/80">Your features</dt>
                        <dd className="mt-2 flex flex-wrap gap-1.5">
                          {state.features.map((f) => (
                            <span key={f} className="rounded-full bg-white/10 px-2.5 py-1 text-xs font-semibold text-white/85">
                              {f}
                            </span>
                          ))}
                        </dd>
                      </div>
                    )}
                    <div>
                      <dt className="text-xs font-bold uppercase tracking-wider text-mint/80">Site considerations</dt>
                      <dd>
                        <ul className="mt-2 space-y-1.5 text-sm text-white/80">
                          {considerations.map((c) => (
                            <li key={c} className="flex gap-2">
                              <span aria-hidden="true">·</span>
                              {c}
                            </li>
                          ))}
                        </ul>
                      </dd>
                    </div>
                    <div className="border-t border-white/15 pt-5">
                      <dt className="text-xs font-bold uppercase tracking-wider text-mint/80">
                        Prototype planning range
                      </dt>
                      <dd className="mt-1 font-display text-5xl text-apex">
                        {formatRange(range.low, range.high)}
                      </dd>
                      <dd className="mt-2 text-sm text-white/60">
                        Not a quote. An itemized proposal follows a site study.
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="mt-6 grid gap-3 sm:grid-cols-3">
                  <button
                    type="button"
                    onClick={downloadCard}
                    className="rounded-[4px] border border-ink/25 px-4 py-3 font-semibold text-ink transition-colors hover:bg-ink hover:text-white"
                  >
                    Download concept card
                  </button>
                  <button
                    type="button"
                    onClick={shareCard}
                    className="rounded-[4px] border border-ink/25 px-4 py-3 font-semibold text-ink transition-colors hover:bg-ink hover:text-white"
                  >
                    {shared ? "Copied / shared ✓" : "Share concept"}
                  </button>
                  <Link
                    to="/contact"
                    className="rounded-[4px] bg-apex px-4 py-3 text-center font-bold text-ink-deep transition-colors hover:bg-apex-deep hover:text-white"
                  >
                    Book a consultation
                  </Link>
                </div>

                <p className="mt-5 text-sm leading-relaxed text-body">
                  Suggested next step: bring this card to a discovery consultation. We'll verify it
                  against your actual site — sun, wind, access, soil — and turn it into a measured
                  concept.{" "}
                  <button
                    type="button"
                    onClick={() => {
                      setState(initialPlannerState);
                      setStep(0);
                      try { localStorage.removeItem(STORAGE_KEY); } catch { /* noop */ }
                    }}
                    className="link-underline font-semibold text-apex-deep"
                  >
                    Start over
                  </button>
                </p>
              </div>
            )}

            {/* Nav */}
            {stepId !== "result" && (
              <div className="mt-10 flex items-center justify-between">
                <button
                  type="button"
                  onClick={back}
                  disabled={step === 0}
                  className="rounded-[4px] px-5 py-3 font-semibold text-ink transition-colors hover:bg-sand disabled:opacity-40 disabled:hover:bg-transparent"
                >
                  ← Back
                </button>
                <button
                  type="button"
                  onClick={next}
                  className="rounded-[4px] bg-ink px-7 py-3 font-bold text-white transition-colors hover:bg-ink-deep"
                >
                  {stepId === "contact" ? "Build my concept" : "Continue"}
                </button>
              </div>
            )}
          </div>
        </div>
      </section>
    </>
  );
}

function ChoiceCard({
  label,
  desc,
  selected,
  onSelect,
  multi = false,
}: {
  label: string;
  desc?: string;
  selected: boolean;
  onSelect: () => void;
  multi?: boolean;
}) {
  return (
    <button
      type="button"
      role={multi ? "checkbox" : "radio"}
      aria-checked={selected}
      onClick={onSelect}
      data-selected={selected}
      className="choice-card p-4 text-left"
    >
      <span className="flex items-center gap-3">
        <span
          aria-hidden="true"
          className={`grid h-5 w-5 shrink-0 place-items-center border text-[0.7rem] font-bold ${
            multi ? "rounded-[4px]" : "rounded-full"
          } ${selected ? "border-apex bg-apex text-ink-deep" : "border-limestone text-transparent"}`}
        >
          ✓
        </span>
        <span className="font-semibold text-ink">{label}</span>
      </span>
      {desc && <span className="mt-1.5 block pl-8 text-sm text-body">{desc}</span>}
    </button>
  );
}

function Field({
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
      <FieldError msg={error} />
    </label>
  );
}

function FieldError({ msg }: { msg?: string }) {
  if (!msg) return null;
  return (
    <p role="alert" className="mt-2 text-sm font-semibold text-[#a93226]">
      {msg}
    </p>
  );
}
