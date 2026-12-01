"use client";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";
import type { Snapshot } from "../lib/operations";
import { clearAllSavedDrafts } from "../lib/estimate-drafts";
import { Button, EmptyState } from "./ui";
import "./operations.css";
import { readJsonBody } from "../lib/read-json";

type OperationsContext = {
  data: Snapshot | null;
  loading: boolean;
  error: string;
  refresh: () => Promise<void>;
  clearSession: () => void;
  mutate: (
    path: string,
    method: string,
    value: unknown,
  ) => Promise<{ id?: string }>;
};
const Context = createContext<OperationsContext | null>(null);
export function useOperations() {
  const context = useContext(Context);
  if (!context) throw new Error("Operations provider missing");
  return context;
}
export function OperationsProvider({ children }: { children: ReactNode }) {
  const [data, setData] = useState<Snapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const generation = useRef(0);
  const channel = useRef<BroadcastChannel | null>(null);
  const clearLocalSession = useCallback(() => {
    ++generation.current;
    setData(null);
    setError("Sign in to your workspace.");
    setLoading(false);
  }, []);
  const clearSession = () => {
    clearLocalSession();
    // A successful sign-out can settle after navigation has unmounted this provider.
    const notificationChannel =
      channel.current ?? new BroadcastChannel("apex-operations");
    notificationChannel.postMessage("signed-out");
    if (notificationChannel !== channel.current) notificationChannel.close();
  };
  const refresh = useCallback(async () => {
    const request = ++generation.current;
    try {
      const response = await fetch("/api/operations", { cache: "no-store" });
      if (request !== generation.current) return;
      if (response.status === 401 || response.status === 403) {
        setData(null);
        setError(
          response.status === 401
            ? "Sign in to your workspace."
            : "Workspace access denied.",
        );
        return;
      }
      const result = await readJsonBody(response);
      if (request !== generation.current) return;
      if (!response.ok) {
        setError(result?.error || "Workspace unavailable.");
      } else {
        setData(result);
        setError("");
      }
    } catch {
      if (request === generation.current) {
        setError("Unable to connect. Check your connection and retry.");
      }
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
    channel.current = new BroadcastChannel("apex-operations");
    channel.current.onmessage = (event) => {
      if (event.data === "signed-out") {
        // Kept estimate edits belong to the session that just ended.
        clearAllSavedDrafts();
        clearLocalSession();
      } else void refresh();
    };
    const onFocus = () => void refresh();
    window.addEventListener("focus", onFocus);
    return () => {
      channel.current?.close();
      channel.current = null;
      // Intentional: invalidate in-flight refreshes using the latest counter value.
      // eslint-disable-next-line react-hooks/exhaustive-deps
      ++generation.current;
      window.removeEventListener("focus", onFocus);
    };
  }, [refresh, clearLocalSession]);
  const mutate = async (path: string, method: string, value: unknown) => {
    const response = await fetch(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(value),
    });
    const result = await readJsonBody(response);
    if (!response.ok)
      throw new Error(result.error || "Unable to save. Please retry.");
    await refresh();
    channel.current?.postMessage("changed");
    return result;
  };
  return (
    <Context.Provider
      value={{ data, loading, error, refresh, mutate, clearSession }}
    >
      {children}
    </Context.Provider>
  );
}
export function WorkspaceGate({ children }: { children: ReactNode }) {
  const { data, loading, error, refresh } = useOperations();
  if (loading) return <p role="status">Loading workspace…</p>;
  if (!data) return <Login error={error} onSuccess={refresh} />;
  return (
    <>
      {error && (
        <div
          className="panel operations-section workspace-refresh-error"
          role="alert"
        >
          <p>Showing last loaded data. {error}</p>
          <Button onClick={() => void refresh()}>
            Retry workspace refresh
          </Button>
        </div>
      )}
      {children}
    </>
  );
}
function Login({
  error,
  onSuccess,
}: {
  error: string;
  onSuccess: () => Promise<void>;
}) {
  const [message, setMessage] = useState("");
  const [pending, setPending] = useState(false);
  const [secondFactor, setSecondFactor] = useState<"totp" | "backup" | null>(
    null,
  );
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setMessage("");
    try {
      const response = await fetch(
        secondFactor
          ? `/api/auth/two-factor/verify-${secondFactor === "totp" ? "totp" : "backup-code"}`
          : "/api/auth/sign-in/email",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            secondFactor
              ? { code: String(form.get("code") ?? "").trim() }
              : { email: form.get("email"), password: form.get("password") },
          ),
        },
      );
      const result = await readJsonBody(response).catch(() => ({}));
      if (!response.ok) {
        // The challenge is gone (expired, used up or rate limited): only a fresh
        // password sign-in can start a new one, so do not leave the user stuck here.
        if (
          secondFactor &&
          (response.status === 429 ||
            result.code === "INVALID_TWO_FACTOR_COOKIE" ||
            result.code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE")
        ) {
          setSecondFactor(null);
          setMessage(
            response.status === 429
              ? "Too many attempts. Wait a minute, then enter your password again."
              : "Your sign-in expired. Enter your password again.",
          );
          return;
        }
        throw new Error(
          response.status === 429
            ? "Too many attempts. Wait a minute and try again."
            : result.message || "Sign in failed.",
        );
      }
      // Password accepted but a second factor is still required: no session exists yet.
      if (!secondFactor && result.twoFactorRedirect) {
        setSecondFactor("totp");
        return;
      }
      await onSuccess();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Sign in failed.");
    } finally {
      setPending(false);
    }
  }
  return (
    <section className="panel login-panel">
      <h1>Welcome to APEX</h1>
      <p>Sign in to manage your projects and daily work.</p>
      <p role="status">{error}</p>
      <form onSubmit={submit} className="operation-form">
        {secondFactor ? (
          <label>
            {secondFactor === "totp" ? "Authentication code" : "Backup code"}
            <small>
              {secondFactor === "totp"
                ? "Enter the 6-digit code from your authenticator app."
                : "Enter one of your unused backup codes. Each works once."}
            </small>
            <input
              key={secondFactor}
              name="code"
              type="text"
              inputMode={secondFactor === "totp" ? "numeric" : "text"}
              autoComplete="one-time-code"
              autoFocus
              required
            />
          </label>
        ) : (
          <>
            <label>
              Email
              <input
                name="email"
                type="email"
                autoComplete="username"
                autoFocus={Boolean(message)}
                required
              />
            </label>
            <label>
              Password
              <input
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
            </label>
          </>
        )}
        {message && <p role="alert">{message}</p>}
        <Button variant="primary" disabled={pending}>
          {pending
            ? "Signing in…"
            : secondFactor
              ? "Verify and sign in"
              : "Sign in"}
        </Button>
        {secondFactor && (
          <>
            <Button
              type="button"
              onClick={() => {
                setMessage("");
                setSecondFactor(secondFactor === "totp" ? "backup" : "totp");
              }}
            >
              {secondFactor === "totp"
                ? "Use a backup code"
                : "Use an authentication code"}
            </Button>
            <Button
              type="button"
              onClick={() => {
                setMessage("");
                setSecondFactor(null);
              }}
            >
              Back to sign in
            </Button>
          </>
        )}
      </form>
      <EmptyState
        kind="locked"
        title="Private workspace"
        description="Accounts and workspace access are provisioned by your administrator. A database connection and authentication configuration are required."
      />
      <Button onClick={() => void onSuccess()}>Retry connection</Button>
    </section>
  );
}
