// Process-wide accounting port selection. Apex treats QuickBooks as the external
// accounting authority, so a provider is only available when explicitly opted in
// for development or tests; production fails closed with no port at all.
import {
  FakeAccountingAdapter,
  type AccountingPort,
} from "../../../../packages/domain/src/accounting-port";

let fake: FakeAccountingAdapter | null = null;

/**
 * Returns the configured accounting port, or null when no live provider is
 * connected. Never throws: an unexpected environment read must not take the
 * billing routes down.
 */
export function getAccountingPort(): AccountingPort | null {
  try {
    if (process.env.APEX_ACCOUNTING_MODE !== "fake") {
      fake = null;
      return null;
    }
    if (fake === null)
      fake = new FakeAccountingAdapter({
        clock: () => new Date().toISOString(),
      });
    return fake;
  } catch {
    return null;
  }
}
