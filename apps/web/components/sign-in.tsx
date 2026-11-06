"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import "./workspace.css";
export function SignIn() {
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const router = useRouter();
  return <section className="sign-in panel"><p className="workspace-eyebrow">APEX OPERATIONS</p><h1>Welcome back.</h1>
    <p>Sign in to your saved customer pipeline.</p>
    <form onSubmit={async event => {
      event.preventDefault(); setPending(true); setError("");
      const data = new FormData(event.currentTarget);
      try {
        const response = await fetch("/api/auth/sign-in/email", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: data.get("email"), password: data.get("password") }) });
        if (!response.ok) { setError(response.status === 429 ? "Too many attempts. Wait a minute and try again." : "Unable to sign in. Check your details or contact your administrator."); return; }
        router.replace("/workspace"); router.refresh();
      } catch { setError("Unable to reach the workspace. Please retry."); }
      finally { setPending(false); }
    }}>
      <label>Email<input name="email" type="email" autoComplete="username" required maxLength={254} /></label>
      <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
      {error && <p role="alert">{error}</p>}<button className="button button-primary" disabled={pending}>{pending ? "Signing in…" : "Sign in"}</button>
    </form><p>Accounts are provided by your administrator.</p><Link className="text-link" href="/">Explore the fictional demo</Link>
  </section>;
}
