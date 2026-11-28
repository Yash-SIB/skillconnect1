
"use client";

import { useState, type FormEvent } from "react";
import styles from "./login.module.css";

export function MVPLogin() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      const result = await fetch("/api/mvp/login", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ account: form.get("account"), key: form.get("key") }),
      });
      if (result.ok) { window.location.replace("/workspace"); return; }
      setError(result.status === 429 ? "Too many attempts. Try again in one minute." : "Sign-in failed. Check your access key and use the local gateway.");
    } catch {
      setError("The local gateway is unavailable.");
    } finally {
      setBusy(false);
    }
  }
  return <form method="post" action="/api/mvp/login" className={styles.mvpForm} onSubmit={signIn}>
    <label>Account <input name="account" autoComplete="username" required /></label>
    <label>Access key <input name="key" type="password" autoComplete="current-password" required /></label>
    <button className={styles.provider} disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}

