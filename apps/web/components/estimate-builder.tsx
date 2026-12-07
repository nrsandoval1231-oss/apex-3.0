"use client";
// Estimate builder: staff build a priced, contract-ready proposal with forms. Every
// amount shown here comes from the shared domain functions (exact BigInt line
// arithmetic and calculateProposalFinancials); this component never adds money itself.
import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type Ref,
} from "react";
import {
  assessEstimateCompleteness,
  describeEstimateMoneyText,
  emptyEstimateDraft,
  emptyEstimateLine,
  ESTIMATE_CONFIRMATIONS,
  estimateConfirmationCoverage,
  estimateDraftTotals,
  estimateToProposalInputs,
  EstimateDraftError,
  formatEstimateMoneyText,
  formatEstimatePercentText,
  parseEstimateDraft,
  parseEstimateMoneyText,
  parseEstimatePercentText,
  type EstimateConfirmationKey,
  type EstimateDraft,
  type EstimateDraftLine,
  type EstimateLineKind,
} from "../../../packages/domain/src/estimate-draft";
import { readJsonBody } from "../lib/read-json";
import {
  investmentRows,
  PRELIMINARY_ESTIMATE_NOTE,
  PROPOSAL_TOTAL_LABEL,
  taxNotes,
} from "../lib/proposal-investment";
import {
  confirmToSend,
  dropSent,
  lostTicks,
  lostTicksMessage,
  untickAll,
  untickUnsaved,
} from "../lib/estimate-confirm";
import {
  clearSavedDraft,
  dropOtherUsersDrafts,
  findKeptDrafts,
  readSavedDraft,
  savedDraftKey,
  writeSavedDraft,
} from "../lib/estimate-drafts";
import { formatMinor } from "./contract-panel";
import { useOperations } from "./operations-provider";
import { Button } from "./ui";
import type { ProposalDesignOption } from "./proposal-launchpad";

export type EstimateReference = { id: string; version: number };
/** How the studio asks the builder to save before it generates. */
export type EstimateController = {
  /**
   * The saved estimate to generate from, "none" when nothing was entered, null when the
   * estimate is not loaded or could not be saved (the reason is shown in the builder).
   * Saves are serialized: a call waits for any save already running.
   */
  save: (options?: {
    /** Ask first when the unsaved edits were restored from an earlier session. */
    confirmRestored?: boolean;
  }) => Promise<EstimateReference | "none" | null>;
  /** Forget the edits kept in this tab (after a confirmed leave). */
  discard: () => void;
};
export type EstimateBuilderState = {
  dirty: boolean;
  loaded: boolean;
  failed: boolean;
};

const KIND_LABELS: Record<EstimateLineKind, string> = {
  direct: "Direct cost",
  allowance: "Allowance",
  tax: "Tax",
  excluded: "Excluded from the price (for your reference only)",
};
const AREA_LABELS: Record<string, string> = {
  project: "Customer and project site",
  design: "Pool",
  lines: "Cost lines",
  fee: "Builder fee",
  terms: "Fee terms",
  scope: "What is included",
  materials: "Materials",
  quantities: "Quantities",
  confirmations: "Confirmations",
};
const CONFIRMATION_LABELS: Record<EstimateConfirmationKey, string> = {
  measurements:
    "I have checked the pool measurements against the plans or site measurements.",
  quantities: "I have checked the quantities.",
  prices: "I have checked the prices against their sources.",
  terms: "I have checked the builder fee and the fee agreement terms.",
  materials: "I have checked the material selections (or that none apply).",
};
const fieldId = (path: string) => `est-${path.replaceAll(".", "-")}`;
const newId = (prefix: string) =>
  `${prefix}-${crypto.randomUUID().replaceAll("-", "").slice(0, 10)}`;
export const ESTIMATE_LOCKED_NOTE =
  "This proposal was accepted and its contract executed; the estimate is locked.";
const LEAVE_MESSAGE =
  "You have unsaved estimate changes. Leave without saving them?";

type Project = { customerLinked: boolean; propertyLinked: boolean };

function priceTexts(draft: EstimateDraft): Record<string, string> {
  const texts: Record<string, string> = {};
  for (const line of draft.lines)
    texts[line.id] =
      line.unitPriceMinor === null
        ? ""
        : formatEstimateMoneyText(line.unitPriceMinor);
  return texts;
}
const badMoney = (text: string) =>
  text.trim() !== "" && parseEstimateMoneyText(text) === null;

export function EstimateBuilder({
  opportunityId,
  designs,
  designRevisionId,
  ref,
  onStateChange,
  readOnly = false,
  inputsDisabled = false,
}: {
  opportunityId: string;
  designs: ProposalDesignOption[];
  designRevisionId: string;
  ref: Ref<EstimateController>;
  onStateChange: (state: EstimateBuilderState) => void;
  /** Locked after the proposal was accepted and its contract executed. */
  readOnly?: boolean;
  /** Fields are off while it is not yet known whether the estimate is locked. */
  inputsDisabled?: boolean;
}) {
  const { data } = useOperations();
  const userId = data?.currentUser.id ?? "";
  const [draft, setDraft] = useState<EstimateDraft>(emptyEstimateDraft);
  const [saved, setSaved] = useState<{
    id: string;
    version: number;
    json: string;
  } | null>(null);
  const [baseline, setBaseline] = useState(() =>
    JSON.stringify(emptyEstimateDraft()),
  );
  const [prices, setPrices] = useState<Record<string, string>>({});
  const [feeRate, setFeeRate] = useState("");
  const [feeAmount, setFeeAmount] = useState("");
  const [project, setProject] = useState<Project | null>(null);
  const [tenantId, setTenantId] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [conflict, setConflict] = useState(false);
  const [notice, setNotice] = useState("");
  const [bulk, setBulk] = useState({ source: "", from: "", to: "" });
  const [reloadKey, setReloadKey] = useState(0);

  // Latest values for callbacks that outlive a render (serialized saves, the controller).
  const latest = useRef({
    draft,
    saved,
    baseline,
    prices,
    feeRate,
    feeAmount,
    loaded,
  });
  useEffect(() => {
    latest.current = {
      draft,
      saved,
      baseline,
      prices,
      feeRate,
      feeAmount,
      loaded,
    };
  });
  const saveChain = useRef<Promise<unknown>>(Promise.resolve());
  const restoredRef = useRef(false);
  // The confirmations this person ticked by hand and has not yet had saved. Only these
  // are sent as `confirm`; an edit that clears a tick removes it from here too.
  const ticked = useRef(new Set<EstimateConfirmationKey>());
  const keyRef = useRef<string | null>(null);
  const [older, setOlder] = useState<{
    key: string;
    version: string;
    json: string;
  } | null>(null);
  const clearedRef = useRef(new Set<EstimateConfirmationKey>());
  const prefilled = useRef(new Set<string>());
  const stateCallback = useRef(onStateChange);
  useEffect(() => {
    stateCallback.current = onStateChange;
  });
  // A locked estimate never restores kept edits, reports unsaved work or guards leaving.
  const readOnlyRef = useRef(readOnly);
  useEffect(() => {
    readOnlyRef.current = readOnly;
  });

  const badPrice = draft.lines.find((line) => badMoney(prices[line.id] ?? ""));
  const feeInvalid =
    (draft.fee.kind === "percentage" &&
      feeRate.trim() !== "" &&
      parseEstimatePercentText(feeRate) === null) ||
    (draft.fee.kind === "fixed" && badMoney(feeAmount));
  const unparsed = !!badPrice || feeInvalid;
  const dirty =
    !readOnly &&
    loaded &&
    (unparsed || JSON.stringify(draft) !== (saved ? saved.json : baseline));
  useEffect(() => {
    stateCallback.current({ dirty, loaded, failed: !!loadError });
  }, [dirty, loaded, loadError]);
  useEffect(
    () => () =>
      stateCallback.current({ dirty: false, loaded: false, failed: false }),
    [],
  );

  // Warn before closing the tab and before following an in-app link while work is unsaved.
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    const guardLinks = (event: MouseEvent) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      )
        return;
      const anchor = (event.target as Element | null)?.closest?.("a[href]") as
        HTMLAnchorElement | null | undefined;
      if (!anchor || (anchor.target && anchor.target !== "_self")) return;
      if (anchor.hasAttribute("download")) return;
      const to = new URL(anchor.href, window.location.href);
      if (
        to.origin !== window.location.origin ||
        (to.pathname === window.location.pathname &&
          to.search === window.location.search)
      )
        return;
      if (!window.confirm(LEAVE_MESSAGE)) {
        event.preventDefault();
        event.stopPropagation();
      } else if (keyRef.current) clearSavedDraft(keyRef.current);
    };
    window.addEventListener("beforeunload", warn);
    document.addEventListener("click", guardLinks, true);
    return () => {
      window.removeEventListener("beforeunload", warn);
      document.removeEventListener("click", guardLinks, true);
    };
  }, [dirty]);

  const adopt = useCallback(
    (
      content: EstimateDraft,
      reference: { id: string; version: number } | null,
    ) => {
      setDraft(content);
      setPrices(priceTexts(content));
      setFeeRate(
        content.fee.kind === "percentage" && content.fee.rateBps !== null
          ? formatEstimatePercentText(content.fee.rateBps)
          : "",
      );
      setFeeAmount(
        content.fee.kind === "fixed" && content.fee.amountMinor !== null
          ? formatEstimateMoneyText(content.fee.amountMinor)
          : "",
      );
      setSaved(
        reference ? { ...reference, json: JSON.stringify(content) } : null,
      );
    },
    [],
  );

  // Shows a draft as unsaved edits (restored from this tab, not from the server).
  const showDraft = useCallback((restored: EstimateDraft) => {
    setDraft(restored);
    setPrices(priceTexts(restored));
    setFeeRate(
      restored.fee.kind === "percentage" && restored.fee.rateBps !== null
        ? formatEstimatePercentText(restored.fee.rateBps)
        : "",
    );
    setFeeAmount(
      restored.fee.kind === "fixed" && restored.fee.amountMinor !== null
        ? formatEstimateMoneyText(restored.fee.amountMinor)
        : "",
    );
  }, []);

  // Load (and reload) the saved estimate. The form is hidden until this succeeds.
  useEffect(() => {
    if (!userId) return;
    let alive = true;
    setLoaded(false);
    setLoadError("");
    setConflict(false);
    restoredRef.current = false;
    ticked.current.clear();
    dropOtherUsersDrafts(userId);
    (async () => {
      const response = await fetch(
        `/api/estimates?opportunityId=${encodeURIComponent(opportunityId)}`,
        { cache: "no-store" },
      );
      const result = await readJsonBody(response);
      if (!response.ok)
        throw new Error(result.error ?? "The estimate could not be loaded.");
      if (!alive) return;
      setProject(result.project);
      setTenantId(result.tenantId);
      const version: number | null = result.estimate?.version ?? null;
      const content: EstimateDraft = result.estimate
        ? parseEstimateDraft(result.estimate.content)
        : emptyEstimateDraft();
      adopt(
        content,
        result.estimate
          ? { id: result.estimate.id, version: result.estimate.version }
          : null,
      );
      setBaseline(JSON.stringify(emptyEstimateDraft()));
      // Edits kept in this tab (for example through a session that expired) come back
      // only for the same user, tenant, opportunity and estimate version.
      const key = savedDraftKey({
        userId,
        tenantId: result.tenantId,
        opportunityId,
        version,
      });
      const kept = readOnlyRef.current ? null : readSavedDraft(key);
      if (kept) {
        try {
          const keptDraft = parseEstimateDraft(JSON.parse(kept));
          // Ticks nobody saved are not claimed again on someone's behalf.
          const restored = {
            ...keptDraft,
            confirmations: untickUnsaved(
              keptDraft.confirmations,
              content.confirmations,
            ),
          };
          if (JSON.stringify(restored) !== JSON.stringify(content)) {
            showDraft(restored);
            restoredRef.current = true;
            setNotice(
              "Restored your unsaved edits from earlier in this browser tab. They are not saved yet.",
            );
          } else clearSavedDraft(key);
        } catch {
          clearSavedDraft(key);
        }
      }
      // Edits kept for another version of this estimate are never dropped silently.
      const other = findKeptDrafts({
        userId,
        tenantId: result.tenantId,
        opportunityId,
      }).find((entry) => entry.key !== key);
      setOlder(readOnlyRef.current ? null : (other ?? null));
      setLoaded(true);
    })().catch((cause) => {
      if (alive)
        setLoadError(
          cause instanceof Error
            ? cause.message
            : "The estimate could not be loaded.",
        );
    });
    return () => {
      alive = false;
    };
  }, [opportunityId, userId, adopt, showDraft, reloadKey]);

  // Keep a copy of unsaved edits in this tab; drop it as soon as nothing is unsaved.
  const storageKey =
    userId && tenantId
      ? savedDraftKey({
          userId,
          tenantId,
          opportunityId,
          version: saved ? saved.version : null,
        })
      : null;
  useEffect(() => {
    keyRef.current = storageKey;
  });
  // Locking after load drops anything typed: the saved estimate is what is shown.
  useEffect(() => {
    if (!readOnly || !loaded) return;
    try {
      adopt(
        saved
          ? parseEstimateDraft(JSON.parse(saved.json))
          : emptyEstimateDraft(),
        saved ? { id: saved.id, version: saved.version } : null,
      );
    } catch {
      setReloadKey((key) => key + 1);
    }
    setOlder(null);
    // Only the moment the lock turns on matters, not later changes to `saved`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readOnly, loaded]);
  useEffect(() => {
    if (readOnly || !storageKey || !loaded) return;
    if (dirty) writeSavedDraft(storageKey, JSON.stringify(draft));
    else clearSavedDraft(storageKey);
  }, [readOnly, storageKey, loaded, dirty, draft]);

  // Prefill the pool title and description once per chosen design revision (blanks only),
  // so clearing a field on purpose is never undone.
  useEffect(() => {
    if (!loaded || !designRevisionId) return;
    const tag = `${opportunityId}:${designRevisionId}`;
    if (prefilled.current.has(tag)) return;
    const design = designs.find((entry) => entry.id === designRevisionId);
    if (!design) return;
    prefilled.current.add(tag);
    setDraft((current) => ({
      ...current,
      design: {
        ...current.design,
        title: current.design.title.trim()
          ? current.design.title
          : design.title.slice(0, 200),
        description: current.design.description.trim()
          ? current.design.description
          : (design.description ?? "").slice(0, 2000),
      },
    }));
  }, [loaded, designRevisionId, designs, opportunityId]);

  const totals = useMemo(() => estimateDraftTotals(draft), [draft]);
  // Whether the proposal would call its estimate preliminary: the same evidence rules the
  // server applies (every price, the quantities and the terms confirmed), fed by the ticks.
  const previewPreliminary = useMemo(() => {
    try {
      const evidence = Object.fromEntries(
        ESTIMATE_CONFIRMATIONS.filter((key) => draft.confirmations[key]).map(
          (key) => [key, { by: "you", at: "now" }],
        ),
      );
      const inputs = estimateToProposalInputs(draft, {
        estimateId: "preview",
        version: 1,
        evidence,
      });
      return (
        inputs.financial.status === "available" && !inputs.financial.verified
      );
    } catch {
      return false;
    }
  }, [draft]);
  const issues = useMemo(
    () => assessEstimateCompleteness(draft, { asOf: new Date().toISOString() }),
    [draft],
  );

  // Every edit goes through here: a confirmation that is still ticked after an edit to
  // the content it covers is cleared, so a confirmation never outlives what it checked.
  const patch = (fn: (current: EstimateDraft) => EstimateDraft) =>
    setDraft((current) => {
      const next = fn(current);
      const before = estimateConfirmationCoverage(current);
      const after = estimateConfirmationCoverage(next);
      const confirmations = { ...next.confirmations };
      let changed = false;
      for (const key of ESTIMATE_CONFIRMATIONS)
        if (
          current.confirmations[key] &&
          next.confirmations[key] &&
          before[key] !== after[key]
        ) {
          confirmations[key] = false;
          clearedRef.current.add(key);
          ticked.current.delete(key);
          changed = true;
        }
      return changed ? { ...next, confirmations } : next;
    });
  useEffect(() => {
    if (!clearedRef.current.size) return;
    const names = [...clearedRef.current].join(", ");
    clearedRef.current.clear();
    setNotice(
      `Cleared the confirmation${names.includes(",") ? "s" : ""} for ${names}, because what ${names.includes(",") ? "they" : "it"} covers changed. Confirm again when it is checked.`,
    );
  }, [draft]);
  const patchLine = (id: string, change: Partial<EstimateDraftLine>) =>
    patch((current) => ({
      ...current,
      lines: current.lines.map((line) =>
        line.id === id
          ? {
              ...line,
              ...change,
              ...((change.kind ?? line.kind) === "excluded"
                ? { reimbursable: false }
                : {}),
            }
          : line,
      ),
    }));

  const doSave = useCallback(
    async (options?: {
      confirmRestored?: boolean;
    }): Promise<EstimateReference | "none" | null> => {
      const now = latest.current;
      if (!now.loaded) {
        setError("The estimate has not loaded yet.");
        return null;
      }
      setError("");
      setNotice("");
      const lineIndex = now.draft.lines.findIndex((line) =>
        badMoney(now.prices[line.id] ?? ""),
      );
      if (lineIndex >= 0) {
        setError(
          `Cost line ${lineIndex + 1}: ${describeEstimateMoneyText(now.prices[now.draft.lines[lineIndex].id] ?? "")}`,
        );
        return null;
      }
      if (
        now.draft.fee.kind === "percentage" &&
        now.feeRate.trim() !== "" &&
        parseEstimatePercentText(now.feeRate) === null
      ) {
        setError(
          "Builder fee percentage: enter a percentage from 0 to 100 with at most two decimals.",
        );
        return null;
      }
      if (now.draft.fee.kind === "fixed" && badMoney(now.feeAmount)) {
        setError(
          `Fixed builder fee: ${describeEstimateMoneyText(now.feeAmount)}`,
        );
        return null;
      }
      const current = now.draft;
      const json = JSON.stringify(current);
      if (json === (now.saved ? now.saved.json : now.baseline))
        return now.saved
          ? { id: now.saved.id, version: now.saved.version }
          : "none";
      if (
        options?.confirmRestored &&
        restoredRef.current &&
        !window.confirm(
          "These edits were restored from an earlier session and have not been saved. Save them and generate from them?",
        )
      ) {
        setError(
          "Nothing was saved or generated: the restored edits were not confirmed.",
        );
        return null;
      }
      try {
        parseEstimateDraft(current);
      } catch (cause) {
        setError(
          cause instanceof EstimateDraftError
            ? cause.message
            : "The estimate cannot be saved yet.",
        );
        return null;
      }
      const sentConfirm = confirmToSend(ticked.current, current.confirmations);
      setSaving(true);
      try {
        const response = await fetch("/api/estimates", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            opportunityId,
            ...(now.saved ? { version: now.saved.version } : {}),
            content: current,
            // Only the confirmations ticked by hand are stamped by the server.
            confirm: sentConfirm,
          }),
        });
        const result = await readJsonBody(response);
        if (response.status === 409) {
          setConflict(true);
          setError(
            result.error ??
              "Someone else changed this estimate. Your edits are still here.",
          );
          return null;
        }
        if (response.status === 401) {
          setError(
            "Your session has ended. Sign in again in this tab; your unsaved edits are kept here and will be restored.",
          );
          return null;
        }
        if (!response.ok)
          throw new Error(result.error ?? "The estimate could not be saved.");
        setConflict(false);
        const stored = parseEstimateDraft(result.estimate.content);
        const reference = {
          id: result.estimate.id as string,
          version: result.estimate.version as number,
        };
        // Callbacks queued behind this save read these before the next render.
        latest.current = {
          ...latest.current,
          saved: { ...reference, json: JSON.stringify(stored) },
        };
        if (userId && tenantId) {
          clearSavedDraft(
            savedDraftKey({
              userId,
              tenantId,
              opportunityId,
              version: now.saved ? now.saved.version : null,
            }),
          );
          clearSavedDraft(
            savedDraftKey({
              userId,
              tenantId,
              opportunityId,
              version: reference.version,
            }),
          );
        }
        dropSent(ticked.current, sentConfirm);
        // A tick that was on in what was sent but is off in the stored copy was not kept:
        // show the stored copy and stop, so nothing is generated from it.
        const lost = lostTicks(current.confirmations, stored.confirmations);
        if (lost.length) {
          adopt(stored, reference);
          ticked.current.clear();
          restoredRef.current = false;
          setError(lostTicksMessage(lost));
          return null;
        }
        // Keep anything typed while the save was in flight; otherwise adopt the stored copy.
        if (JSON.stringify(latest.current.draft) === json)
          adopt(stored, reference);
        else setSaved({ ...reference, json: JSON.stringify(stored) });
        restoredRef.current = false;
        setNotice(`Estimate saved (version ${reference.version}).`);
        return reference;
      } catch (cause) {
        setError(
          cause instanceof Error
            ? cause.message
            : "The estimate could not be saved.",
        );
        return null;
      } finally {
        setSaving(false);
      }
    },
    [opportunityId, adopt, userId, tenantId],
  );

  // One save at a time; a caller (Generate included) waits for the one in flight.
  const save = useCallback(
    (options?: { confirmRestored?: boolean }) => {
      const run = saveChain.current.then(
        () => doSave(options),
        () => doSave(options),
      );
      saveChain.current = run.catch(() => null);
      return run;
    },
    [doSave],
  );
  useImperativeHandle(
    ref,
    () => ({
      save,
      discard: () => {
        if (keyRef.current) clearSavedDraft(keyRef.current);
        restoredRef.current = false;
      },
    }),
    [save],
  );

  function viewOlder() {
    if (!older) return;
    if (
      dirty &&
      !window.confirm(
        "Opening the kept edits replaces what you are editing now. Continue?",
      )
    )
      return;
    try {
      // Older edits come back unticked: their confirmations covered older content.
      showDraft({
        ...parseEstimateDraft(JSON.parse(older.json)),
        confirmations: untickAll(),
      });
      ticked.current.clear();
      restoredRef.current = true;
      clearSavedDraft(older.key);
      setNotice(
        "Opened the kept edits as unsaved changes. Review them, then save or reload to drop them.",
      );
    } catch {
      clearSavedDraft(older.key);
      setError("The kept edits could not be read, so they were discarded.");
    }
    setOlder(null);
  }
  function discardOlder() {
    if (older) clearSavedDraft(older.key);
    setOlder(null);
  }

  function reload() {
    if (
      dirty &&
      !window.confirm(
        "Reloading replaces your unsaved edits with the latest saved estimate. Continue?",
      )
    )
      return;
    if (storageKey) clearSavedDraft(storageKey);
    restoredRef.current = false;
    setError("");
    setNotice("Loaded the latest saved estimate.");
    setReloadKey((key) => key + 1);
  }

  if (loadError)
    return (
      <section className="estimate-builder" aria-labelledby="estimate-heading">
        <h2 id="estimate-heading" tabIndex={-1}>
          Estimate
        </h2>
        <div className="proposal-error" role="alert">
          <p>{loadError}</p>
          <Button type="button" onClick={() => setReloadKey((key) => key + 1)}>
            Retry loading the estimate
          </Button>
        </div>
      </section>
    );
  if (!loaded)
    return (
      <section className="estimate-builder" aria-labelledby="estimate-heading">
        <h2 id="estimate-heading" tabIndex={-1}>
          Estimate
        </h2>
        <p aria-live="polite">Loading the estimate…</p>
      </section>
    );

  const missing = [
    ...(project && !project.customerLinked
      ? [
          {
            key: "customer",
            area: "project",
            message: "Link a customer to this opportunity.",
            path: "",
          },
        ]
      : []),
    ...(project && project.customerLinked && !project.propertyLinked
      ? [
          {
            key: "site",
            area: "project",
            message: "Link the project site (property) to this opportunity.",
            path: "",
          },
        ]
      : []),
    ...issues.map((issue) => ({
      key: `${issue.path}|${issue.message}`,
      area: issue.area as string,
      message: issue.message,
      path: issue.path,
    })),
  ];
  const money = (minor: number | null | undefined) =>
    formatMinor(minor ?? 0, draft.currency);
  const breakdown = totals.breakdown;
  // The same rows and tax note the generated proposal prints for this disclosure.
  const previewRows = breakdown
    ? investmentRows({
        disclosure: draft.terms.disclosure,
        feeKind: draft.fee.kind,
        totalMinor: breakdown.estimatedCustomerTotal.amountMinor,
        customerReimbursablesMinor: breakdown.customerReimbursables.amountMinor,
        builderFeeMinor: breakdown.builderFee.amountMinor,
        taxesMinor: breakdown.taxes.amountMinor,
      })
    : [];
  const previewNotes = breakdown
    ? [
        ...taxNotes(
          draft.lines.flatMap((line) => {
            const amountMinor = totals.lineTotals[line.id];
            return line.kind === "tax" && typeof amountMinor === "number"
              ? [
                  {
                    kind: line.kind,
                    reimbursable: line.reimbursable,
                    amount: { amountMinor },
                  },
                ]
              : [];
          }),
          true,
        ),
        ...(previewPreliminary ? [PRELIMINARY_ESTIMATE_NOTE] : []),
      ]
    : [];
  const priceError = (id: string) => `${fieldId(id)}-price-error`;

  return (
    <section className="estimate-builder" aria-labelledby="estimate-heading">
      <div className="estimate-heading">
        <div>
          <h2 id="estimate-heading" tabIndex={-1}>
            Estimate
          </h2>
          <p>
            Build the priced scope here. Totals are calculated for you; nothing
            is sent to the customer.
          </p>
        </div>
        <div className="estimate-save">
          <span aria-live="polite">
            {saving
              ? "Saving…"
              : dirty
                ? "Unsaved changes"
                : saved
                  ? `Saved · version ${saved.version}`
                  : "Not saved yet"}
          </span>
          {!readOnly && (
            <Button
              type="button"
              variant="primary"
              disabled={saving || !dirty || inputsDisabled}
              onClick={() => void save()}
            >
              Save estimate
            </Button>
          )}
        </div>
      </div>
      {readOnly && (
        <p className="proposal-notice" id="estimate-locked-note" role="status">
          {ESTIMATE_LOCKED_NOTE}
        </p>
      )}
      {error && (
        <div className="proposal-error" role="alert">
          <p>{error}</p>
          {conflict && (
            <Button type="button" onClick={reload}>
              Reload the latest version
            </Button>
          )}
        </div>
      )}
      {notice && (
        <p className="proposal-notice" aria-live="polite">
          {notice}
        </p>
      )}
      {older && !readOnly && (
        <div className="proposal-notice" role="group" aria-label="Kept edits">
          <p>
            Unsaved edits are kept in this browser tab from{" "}
            {older.version === "new"
              ? "before this estimate was first saved"
              : `version ${older.version} of this estimate`}
            . The estimate has changed since, so they were not applied.
          </p>
          <Button type="button" onClick={viewOlder}>
            View them as unsaved edits
          </Button>{" "}
          <Button type="button" onClick={discardOlder}>
            Discard them
          </Button>
        </div>
      )}

      <fieldset
        className="estimate-lock"
        disabled={readOnly || inputsDisabled}
        aria-describedby={readOnly ? "estimate-locked-note" : undefined}
      >
        <fieldset className="estimate-section">
          <legend>Pool</legend>
          <label>
            Pool title
            <input
              id={fieldId("design.title")}
              value={draft.design.title}
              maxLength={200}
              onChange={(event) =>
                patch((c) => ({
                  ...c,
                  design: { ...c.design, title: event.target.value },
                }))
              }
            />
          </label>
          <label>
            Pool description
            <textarea
              id={fieldId("design.description")}
              rows={3}
              value={draft.design.description}
              maxLength={2000}
              onChange={(event) =>
                patch((c) => ({
                  ...c,
                  design: { ...c.design, description: event.target.value },
                }))
              }
            />
          </label>
          <div className="estimate-grid">
            <label>
              Measurement unit
              <select
                value={draft.design.unit}
                onChange={(event) =>
                  patch((c) => ({
                    ...c,
                    design: {
                      ...c.design,
                      unit: event.target.value === "m" ? "m" : "ft",
                    },
                  }))
                }
              >
                <option value="ft">Feet</option>
                <option value="m">Meters</option>
              </select>
            </label>
            <label>
              Pool length
              <input
                id={fieldId("design.length")}
                inputMode="decimal"
                value={draft.design.length}
                onChange={(event) =>
                  patch((c) => ({
                    ...c,
                    design: { ...c.design, length: event.target.value },
                  }))
                }
              />
            </label>
            <label>
              Pool width
              <input
                id={fieldId("design.width")}
                inputMode="decimal"
                value={draft.design.width}
                onChange={(event) =>
                  patch((c) => ({
                    ...c,
                    design: { ...c.design, width: event.target.value },
                  }))
                }
              />
            </label>
          </div>
          <p
            className="estimate-hint"
            id={fieldId("design.profile")}
            tabIndex={-1}
          >
            Depth sections run along the pool length. Each section starts at the
            depth where the previous one ends, and together they add up to the
            pool length.
          </p>
          {draft.design.profile.map((segment, index) => (
            <fieldset className="estimate-row" key={index}>
              <legend>Depth section {index + 1}</legend>
              {(
                [
                  ["length", "Section length"],
                  ["startDepth", "Start depth"],
                  ["endDepth", "End depth"],
                ] as const
              ).map(([field, label]) => (
                <label key={field}>
                  {label}
                  <input
                    id={fieldId(`design.profile.${index}.${field}`)}
                    inputMode="decimal"
                    value={segment[field]}
                    onChange={(event) =>
                      patch((c) => ({
                        ...c,
                        design: {
                          ...c.design,
                          profile: c.design.profile.map((s, i) =>
                            i === index
                              ? { ...s, [field]: event.target.value }
                              : s,
                          ),
                        },
                      }))
                    }
                  />
                </label>
              ))}
              <Button
                type="button"
                onClick={() =>
                  patch((c) => ({
                    ...c,
                    design: {
                      ...c.design,
                      profile: c.design.profile.filter((_, i) => i !== index),
                    },
                  }))
                }
              >
                Remove depth section {index + 1}
              </Button>
            </fieldset>
          ))}
          <Button
            type="button"
            disabled={draft.design.profile.length >= 64}
            onClick={() =>
              patch((c) => ({
                ...c,
                design: {
                  ...c.design,
                  profile: [
                    ...c.design.profile,
                    {
                      length: "",
                      startDepth: c.design.profile.at(-1)?.endDepth ?? "",
                      endDepth: "",
                    },
                  ],
                },
              }))
            }
          >
            Add a depth section
          </Button>
        </fieldset>

        <fieldset
          className="estimate-section"
          id={fieldId("lines")}
          tabIndex={-1}
        >
          <legend>Cost lines</legend>
          <p className="estimate-hint">
            Price dates are UTC days: a price applies from the start of its
            first day until the end of its last day (midnight UTC).
          </p>
          <p className="estimate-hint">
            {draft.terms.disclosure === "total-only"
              ? "The customer sees only the total, not line prices, the fee or the taxes."
              : "The customer sees a summary of costs, fee and taxes, not line prices."}
          </p>
          <div className="estimate-bulk">
            <p>
              Apply one price source and date range to every line at once (it
              replaces what is on each line).
            </p>
            <div className="estimate-grid">
              <label>
                Price source for all lines
                <input
                  value={bulk.source}
                  maxLength={300}
                  onChange={(event) =>
                    setBulk({ ...bulk, source: event.target.value })
                  }
                />
              </label>
              <label>
                Prices apply from (all lines)
                <input
                  type="date"
                  value={bulk.from}
                  onChange={(event) =>
                    setBulk({ ...bulk, from: event.target.value })
                  }
                />
              </label>
              <label>
                Prices apply until (all lines)
                <input
                  type="date"
                  value={bulk.to}
                  onChange={(event) =>
                    setBulk({ ...bulk, to: event.target.value })
                  }
                />
              </label>
            </div>
            <Button
              type="button"
              disabled={!draft.lines.length}
              onClick={() =>
                patch((c) => ({
                  ...c,
                  lines: c.lines.map((line) => ({
                    ...line,
                    priceSource: bulk.source,
                    effectiveFrom: bulk.from,
                    effectiveTo: bulk.to,
                  })),
                }))
              }
            >
              Apply this price source and date to all lines
            </Button>
          </div>
          {!draft.lines.length && (
            <p className="estimate-hint">
              No cost lines yet. Add the first one below.
            </p>
          )}
          {draft.lines.map((line, index) => {
            const total = totals.lineTotals[line.id];
            const priceBad = badMoney(prices[line.id] ?? "");
            return (
              <fieldset className="estimate-line" key={line.id}>
                <legend>Cost line {index + 1}</legend>
                <label className="estimate-wide">
                  Description
                  <input
                    id={fieldId(`lines.${line.id}.description`)}
                    value={line.description}
                    maxLength={300}
                    onChange={(event) =>
                      patchLine(line.id, { description: event.target.value })
                    }
                  />
                </label>
                <label>
                  Type
                  <select
                    value={line.kind}
                    onChange={(event) =>
                      patchLine(line.id, {
                        kind: event.target.value as EstimateLineKind,
                      })
                    }
                  >
                    {(Object.keys(KIND_LABELS) as EstimateLineKind[]).map(
                      (kind) => (
                        <option key={kind} value={kind}>
                          {KIND_LABELS[kind]}
                        </option>
                      ),
                    )}
                  </select>
                </label>
                <label>
                  Quantity
                  <input
                    id={fieldId(`lines.${line.id}.quantity`)}
                    inputMode="decimal"
                    value={line.quantity}
                    onChange={(event) =>
                      patchLine(line.id, { quantity: event.target.value })
                    }
                  />
                </label>
                <label>
                  Unit
                  <input
                    id={fieldId(`lines.${line.id}.unit`)}
                    value={line.unit}
                    maxLength={40}
                    onChange={(event) =>
                      patchLine(line.id, { unit: event.target.value })
                    }
                  />
                </label>
                <div>
                  <label>
                    Price per unit ($)
                    <input
                      id={fieldId(`lines.${line.id}.unitPriceMinor`)}
                      inputMode="decimal"
                      value={prices[line.id] ?? ""}
                      aria-invalid={priceBad}
                      aria-describedby={
                        priceBad ? priceError(line.id) : undefined
                      }
                      onChange={(event) => {
                        const text = event.target.value;
                        setPrices({ ...prices, [line.id]: text });
                        patchLine(line.id, {
                          unitPriceMinor: parseEstimateMoneyText(text),
                        });
                      }}
                    />
                  </label>
                  {priceBad && (
                    <small
                      id={priceError(line.id)}
                      className="estimate-field-error"
                    >
                      {describeEstimateMoneyText(prices[line.id] ?? "")}
                    </small>
                  )}
                </div>
                <p className="estimate-line-total">
                  Line total:{" "}
                  <strong>
                    {total === null || total === undefined ? "—" : money(total)}
                  </strong>
                </p>
                <label className="estimate-check">
                  <input
                    id={fieldId(`lines.${line.id}.reimbursable`)}
                    type="checkbox"
                    checked={line.reimbursable}
                    disabled={line.kind === "excluded"}
                    onChange={(event) =>
                      patchLine(line.id, { reimbursable: event.target.checked })
                    }
                  />
                  Counted in the customer total
                </label>
                <label className="estimate-wide">
                  Where the price came from
                  <input
                    id={fieldId(`lines.${line.id}.priceSource`)}
                    value={line.priceSource}
                    maxLength={300}
                    onChange={(event) =>
                      patchLine(line.id, { priceSource: event.target.value })
                    }
                  />
                </label>
                <label>
                  Price applies from
                  <input
                    id={fieldId(`lines.${line.id}.effectiveFrom`)}
                    type="date"
                    value={line.effectiveFrom}
                    onChange={(event) =>
                      patchLine(line.id, { effectiveFrom: event.target.value })
                    }
                  />
                </label>
                <label>
                  Price applies until (optional)
                  <input
                    id={fieldId(`lines.${line.id}.effectiveTo`)}
                    type="date"
                    value={line.effectiveTo}
                    onChange={(event) =>
                      patchLine(line.id, { effectiveTo: event.target.value })
                    }
                  />
                </label>
                {line.kind === "allowance" && (
                  <label className="estimate-wide">
                    What this allowance covers
                    <input
                      id={fieldId(`lines.${line.id}.qualification`)}
                      value={line.qualification}
                      maxLength={500}
                      onChange={(event) =>
                        patchLine(line.id, {
                          qualification: event.target.value,
                        })
                      }
                    />
                  </label>
                )}
                <div className="estimate-line-actions">
                  <Button
                    type="button"
                    disabled={draft.lines.length >= 100}
                    onClick={() => {
                      const copy = { ...line, id: newId("line") };
                      patch((c) => ({
                        ...c,
                        lines: [
                          ...c.lines.slice(0, index + 1),
                          copy,
                          ...c.lines.slice(index + 1),
                        ],
                      }));
                      setPrices({
                        ...prices,
                        [copy.id]: prices[line.id] ?? "",
                      });
                    }}
                  >
                    Duplicate line {index + 1}
                  </Button>
                  <Button
                    type="button"
                    onClick={() =>
                      patch((c) => ({
                        ...c,
                        lines: c.lines.filter((entry) => entry.id !== line.id),
                      }))
                    }
                  >
                    Remove line {index + 1}
                  </Button>
                </div>
              </fieldset>
            );
          })}
          <Button
            type="button"
            disabled={draft.lines.length >= 100}
            onClick={() => {
              const line = emptyEstimateLine(newId("line"));
              patch((c) => ({ ...c, lines: [...c.lines, line] }));
            }}
          >
            Add a cost line
          </Button>
        </fieldset>

        <fieldset className="estimate-section">
          <legend>Builder fee and terms</legend>
          <div className="estimate-grid">
            <label>
              Builder fee type
              <select
                value={draft.fee.kind}
                onChange={(event) => {
                  setFeeRate("");
                  setFeeAmount("");
                  patch((c) => ({
                    ...c,
                    fee:
                      event.target.value === "fixed"
                        ? { kind: "fixed", amountMinor: null }
                        : {
                            kind: "percentage",
                            rateBps: null,
                            basisCategories: [],
                          },
                  }));
                }}
              >
                <option value="percentage">A percentage of costs</option>
                <option value="fixed">A fixed amount</option>
              </select>
            </label>
            {draft.fee.kind === "percentage" ? (
              <div>
                <label>
                  Builder fee percentage
                  <input
                    id={fieldId("fee.rateBps")}
                    inputMode="decimal"
                    value={feeRate}
                    aria-invalid={feeInvalid}
                    aria-describedby={feeInvalid ? "est-fee-error" : undefined}
                    onChange={(event) => {
                      const text = event.target.value;
                      setFeeRate(text);
                      patch((c) =>
                        c.fee.kind === "percentage"
                          ? {
                              ...c,
                              fee: {
                                ...c.fee,
                                rateBps: parseEstimatePercentText(text),
                              },
                            }
                          : c,
                      );
                    }}
                  />
                </label>
                {feeInvalid && (
                  <small id="est-fee-error" className="estimate-field-error">
                    Enter a percentage from 0 to 100 with at most two decimals.
                  </small>
                )}
              </div>
            ) : (
              <div>
                <label>
                  Fixed builder fee ($)
                  <input
                    id={fieldId("fee.amountMinor")}
                    inputMode="decimal"
                    value={feeAmount}
                    aria-invalid={feeInvalid}
                    aria-describedby={feeInvalid ? "est-fee-error" : undefined}
                    onChange={(event) => {
                      const text = event.target.value;
                      setFeeAmount(text);
                      patch((c) =>
                        c.fee.kind === "fixed"
                          ? {
                              ...c,
                              fee: {
                                kind: "fixed",
                                amountMinor: parseEstimateMoneyText(text),
                              },
                            }
                          : c,
                      );
                    }}
                  />
                </label>
                {feeInvalid && (
                  <small id="est-fee-error" className="estimate-field-error">
                    {describeEstimateMoneyText(feeAmount)}
                  </small>
                )}
              </div>
            )}
          </div>
          {draft.fee.kind === "percentage" && (
            <fieldset
              className="estimate-row"
              id={fieldId("fee.basisCategories")}
              tabIndex={-1}
            >
              <legend>The percentage is charged on</legend>
              {(["direct", "allowance"] as const).map((basis) => {
                const fee = draft.fee;
                return (
                  <label className="estimate-check" key={basis}>
                    <input
                      type="checkbox"
                      checked={
                        fee.kind === "percentage" &&
                        fee.basisCategories.includes(basis)
                      }
                      onChange={(event) =>
                        patch((c) =>
                          c.fee.kind === "percentage"
                            ? {
                                ...c,
                                fee: {
                                  ...c.fee,
                                  basisCategories: event.target.checked
                                    ? [...c.fee.basisCategories, basis]
                                    : c.fee.basisCategories.filter(
                                        (entry) => entry !== basis,
                                      ),
                                },
                              }
                            : c,
                        )
                      }
                    />
                    {basis === "direct" ? "Direct costs" : "Allowances"}
                  </label>
                );
              })}
            </fieldset>
          )}
          <div className="estimate-grid">
            <label>
              Fee agreement ID
              <input
                id={fieldId("terms.id")}
                value={draft.terms.id}
                maxLength={100}
                onChange={(event) =>
                  patch((c) => ({
                    ...c,
                    terms: { ...c.terms, id: event.target.value },
                  }))
                }
              />
            </label>
            <label>
              Fee agreement revision
              <input
                id={fieldId("terms.revision")}
                value={draft.terms.revision}
                maxLength={100}
                onChange={(event) =>
                  patch((c) => ({
                    ...c,
                    terms: { ...c.terms, revision: event.target.value },
                  }))
                }
              />
            </label>
            <label className="estimate-wide">
              Where the fee terms are documented
              <input
                id={fieldId("terms.sourceReference")}
                value={draft.terms.sourceReference}
                maxLength={1000}
                onChange={(event) =>
                  patch((c) => ({
                    ...c,
                    terms: { ...c.terms, sourceReference: event.target.value },
                  }))
                }
              />
            </label>
            <label>
              What the customer sees of the price
              <select
                value={draft.terms.disclosure}
                onChange={(event) =>
                  patch((c) => ({
                    ...c,
                    terms: {
                      ...c.terms,
                      disclosure:
                        event.target.value === "summary"
                          ? "summary"
                          : "total-only",
                    },
                  }))
                }
              >
                <option value="total-only">The total only</option>
                <option value="summary">
                  A summary of costs, fee and taxes
                </option>
              </select>
            </label>
            <label>
              Proposal expires on (optional)
              <input
                id={fieldId("expiresAt")}
                type="date"
                value={draft.expiresAt}
                onChange={(event) =>
                  patch((c) => ({ ...c, expiresAt: event.target.value }))
                }
              />
            </label>
          </div>
        </fieldset>

        <fieldset className="estimate-section">
          <legend>What is included and not included</legend>
          {(["inclusions", "exclusions"] as const).map((key) => (
            <div key={key} id={fieldId(key)} tabIndex={-1}>
              <h3>{key === "inclusions" ? "Included" : "Not included"}</h3>
              {draft[key].map((entry, index) => (
                <div className="estimate-entry" key={index}>
                  <label>
                    {key === "inclusions" ? "Inclusion" : "Exclusion"}{" "}
                    {index + 1}
                    <input
                      id={fieldId(`${key}.${index}`)}
                      value={entry}
                      maxLength={500}
                      onChange={(event) =>
                        patch((c) => ({
                          ...c,
                          [key]: c[key].map((value, i) =>
                            i === index ? event.target.value : value,
                          ),
                        }))
                      }
                    />
                  </label>
                  <Button
                    type="button"
                    onClick={() =>
                      patch((c) => ({
                        ...c,
                        [key]: c[key].filter((_, i) => i !== index),
                      }))
                    }
                  >
                    Remove {key === "inclusions" ? "inclusion" : "exclusion"}{" "}
                    {index + 1}
                  </Button>
                </div>
              ))}
              <Button
                type="button"
                disabled={draft[key].length >= 50}
                onClick={() => patch((c) => ({ ...c, [key]: [...c[key], ""] }))}
              >
                {key === "inclusions" ? "Add an inclusion" : "Add an exclusion"}
              </Button>
            </div>
          ))}
        </fieldset>

        <fieldset
          className="estimate-section"
          id={fieldId("materials")}
          tabIndex={-1}
        >
          <legend>Materials</legend>
          <label className="estimate-check">
            <input
              type="checkbox"
              checked={draft.materialsNotApplicable}
              onChange={(event) =>
                patch((c) => ({
                  ...c,
                  materialsNotApplicable: event.target.checked,
                }))
              }
            />
            No product selections apply to this proposal
          </label>
          {draft.materials.map((material, index) => (
            <fieldset className="estimate-line" key={material.id}>
              <legend>Material {index + 1}</legend>
              {(
                [
                  ["name", "Name", 200],
                  ["category", "Category", 100],
                  ["manufacturer", "Manufacturer", 200],
                  ["sku", "SKU", 100],
                  ["description", "Description", 500],
                ] as const
              ).map(([field, label, max]) => (
                <label
                  key={field}
                  className={
                    field === "description" ? "estimate-wide" : undefined
                  }
                >
                  {label}
                  <input
                    id={fieldId(`materials.${material.id}.${field}`)}
                    value={material[field]}
                    maxLength={max}
                    onChange={(event) =>
                      patch((c) => ({
                        ...c,
                        materials: c.materials.map((entry) =>
                          entry.id === material.id
                            ? { ...entry, [field]: event.target.value }
                            : entry,
                        ),
                      }))
                    }
                  />
                </label>
              ))}
              <Button
                type="button"
                onClick={() =>
                  patch((c) => ({
                    ...c,
                    materials: c.materials.filter(
                      (entry) => entry.id !== material.id,
                    ),
                  }))
                }
              >
                Remove material {index + 1}
              </Button>
            </fieldset>
          ))}
          <Button
            type="button"
            disabled={draft.materials.length >= 50}
            onClick={() =>
              patch((c) => ({
                ...c,
                materials: [
                  ...c.materials,
                  {
                    id: newId("mat"),
                    name: "",
                    category: "",
                    manufacturer: "",
                    sku: "",
                    description: "",
                  },
                ],
              }))
            }
          >
            Add a material
          </Button>
        </fieldset>

        <fieldset className="estimate-section">
          <legend>Confirmations</legend>
          <label className="estimate-wide">
            Where the quantities came from
            <input
              id={fieldId("quantitySource")}
              value={draft.quantitySource}
              maxLength={1000}
              onChange={(event) =>
                patch((c) => ({ ...c, quantitySource: event.target.value }))
              }
            />
          </label>
          <p className="estimate-hint">
            Changing something a confirmation covers clears that confirmation,
            and the system records who confirmed it and when.
          </p>
          {ESTIMATE_CONFIRMATIONS.map((key) => (
            <label className="estimate-check" key={key}>
              <input
                id={fieldId(`confirmations.${key}`)}
                type="checkbox"
                checked={draft.confirmations[key]}
                onChange={(event) => {
                  if (event.target.checked) ticked.current.add(key);
                  else ticked.current.delete(key);
                  patch((c) => ({
                    ...c,
                    confirmations: {
                      ...c.confirmations,
                      [key]: event.target.checked,
                    },
                  }));
                }}
              />
              {CONFIRMATION_LABELS[key]}
            </label>
          ))}
        </fieldset>
      </fieldset>

      <section
        className="estimate-summary"
        aria-labelledby="estimate-totals-heading"
      >
        <h3 id="estimate-totals-heading">Totals</h3>
        {breakdown ? (
          <>
            <p className="estimate-hint">
              What the customer is charged, as it will appear in the proposal.
            </p>
            <dl>
              {previewRows.map((row) => (
                <div key={row.label}>
                  <dt>{row.label}</dt>
                  <dd>{money(row.amountMinor)}</dd>
                </div>
              ))}
              <div>
                <dt>{PROPOSAL_TOTAL_LABEL}</dt>
                <dd>
                  <strong>
                    {money(breakdown.estimatedCustomerTotal.amountMinor)}
                  </strong>
                </dd>
              </div>
            </dl>
            {previewNotes.map((note) => (
              <p className="estimate-hint" key={note}>
                {note}
              </p>
            ))}
            <dl>
              <div>
                <dt>Priced but not counted (not charged)</dt>
                <dd>{money(totals.notCountedMinor)}</dd>
              </div>
              <div>
                <dt>Excluded lines (not charged, not shown)</dt>
                <dd>{money(totals.excludedMinor)}</dd>
              </div>
            </dl>
          </>
        ) : (
          <p>Enter a quantity and price on a cost line to see totals.</p>
        )}
        {totals.unpricedLines > 0 && (
          <p className="estimate-hint">
            {totals.unpricedLines} cost line
            {totals.unpricedLines === 1 ? " is" : "s are"} not priced yet and
            left out of these totals.
          </p>
        )}
        {breakdown && !totals.feeCounted && (
          <p className="estimate-hint">
            The builder fee is not complete yet and is shown as {money(0)}.
          </p>
        )}
        {totals.problem && (
          <p className="estimate-field-error" role="alert">
            {totals.problem}
          </p>
        )}
      </section>

      {!readOnly && (
        <section
          className="estimate-checklist"
          aria-labelledby="estimate-missing-heading"
        >
          <h3 id="estimate-missing-heading">
            {missing.length
              ? "Still needed for a contract-ready proposal"
              : "Ready for a contract-ready proposal"}
          </h3>
          {!missing.length ? (
            <p>
              Nothing is missing. Save the estimate, then validate a
              contract-ready proposal.
            </p>
          ) : (
            <ul>
              {missing.map((item) => (
                <li key={item.key}>
                  <span className="estimate-area">
                    {AREA_LABELS[item.area] ?? item.area}
                  </span>{" "}
                  {item.area === "project" ? (
                    <>
                      {item.message}{" "}
                      <a
                        href={`/opportunities/${encodeURIComponent(opportunityId)}`}
                      >
                        Open the opportunity
                      </a>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="estimate-link"
                      onClick={() =>
                        (
                          document.getElementById(fieldId(item.path)) ??
                          document.getElementById("estimate-heading")
                        )?.focus()
                      }
                    >
                      {item.message}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </section>
  );
}
