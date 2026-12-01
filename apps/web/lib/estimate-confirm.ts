// Which confirmations a person ticked, as opposed to which are merely on in the form.
// The server stamps a confirmation only when a save names it, so the builder keeps an
// explicit set of keys ticked by hand and sends those that are still on. Pure and
// framework-free so the rules can be tested.
import {
  ESTIMATE_CONFIRMATIONS,
  type EstimateConfirmationKey,
} from "../../../packages/domain/src/estimate-draft";

type Confirmations = Record<EstimateConfirmationKey, boolean>;

export const CONFIRMATION_NAMES: Record<EstimateConfirmationKey, string> = {
  measurements: "measurements",
  quantities: "quantities",
  prices: "prices",
  terms: "fee terms",
  materials: "materials",
};

/** The ticked keys that are still on in the content being saved (in a stable order). */
export function confirmToSend(
  ticked: ReadonlySet<EstimateConfirmationKey>,
  current: Confirmations,
): EstimateConfirmationKey[] {
  return ESTIMATE_CONFIRMATIONS.filter(
    (key) => ticked.has(key) && current[key],
  );
}

/** After a successful save: forget only the keys that save sent. */
export function dropSent(
  ticked: Set<EstimateConfirmationKey>,
  sent: readonly EstimateConfirmationKey[],
) {
  for (const key of sent) ticked.delete(key);
}

/** Ticks that were on in what was sent but are off in the stored copy. */
export function lostTicks(
  sent: Confirmations,
  stored: Confirmations,
): EstimateConfirmationKey[] {
  return ESTIMATE_CONFIRMATIONS.filter((key) => sent[key] && !stored[key]);
}

export function lostTicksMessage(lost: readonly EstimateConfirmationKey[]) {
  const names = lost.map((key) => CONFIRMATION_NAMES[key]).join(" and ");
  return `The server did not keep the ${names} confirmation${lost.length > 1 ? "s" : ""}, so nothing was generated. The form now shows the saved copy; check it and confirm again.`;
}

export function untickAll(): Confirmations {
  return {
    measurements: false,
    quantities: false,
    prices: false,
    terms: false,
    materials: false,
  };
}

/**
 * Restored edits keep only the ticks the saved copy already had: a tick nobody saved is
 * never claimed on someone's behalf after a session ended.
 */
export function untickUnsaved(
  restored: Confirmations,
  saved: Confirmations,
): Confirmations {
  return {
    measurements: restored.measurements && saved.measurements,
    quantities: restored.quantities && saved.quantities,
    prices: restored.prices && saved.prices,
    terms: restored.terms && saved.terms,
    materials: restored.materials && saved.materials,
  };
}
