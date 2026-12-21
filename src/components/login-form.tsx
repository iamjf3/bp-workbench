"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { BrandLockup, Icon } from "./ui";
import { initials } from "@/shared/initials";

type Choice = {
  id: string;
  name: string;
  role: "ANALYST" | "MANAGER";
  teamRole: string;
  color: string | null;
};
type Loaded =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "ready"; mode: "choose" | "header"; people: Choice[] };

/**
 * Pick who you are. Single sign-on replaces this screen when the workbench is installed behind
 * it (IDENTITY_MODE=header); until then there is no password.
 */
export function LoginForm() {
  const router = useRouter();
  const [loaded, setLoaded] = useState<Loaded>({ state: "loading" });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let live = true;
    fetch("/api/auth/people", { credentials: "same-origin", cache: "no-store" })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.message || "Unable to load the team list.");
        if (live) setLoaded({ state: "ready", mode: result.mode, people: result.people });
      })
      .catch((cause) => {
        if (live)
          setLoaded({
            state: "error",
            message: cause instanceof Error ? cause.message : "Unable to reach the workspace.",
          });
      });
    return () => {
      live = false;
    };
  }, [attempt]);

  async function choose(person: Choice) {
    setBusy(person.id);
    setError("");
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ userId: person.id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || "Unable to continue. Please try again.");
      router.replace("/");
      router.refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to reach the workspace.");
      setBusy("");
    }
  }

  return (
    <main className="login-layout">
      <section className="login-story">
        <Link className="brand" href="/login" prefetch={false}>
          <BrandLockup />
        </Link>
      </section>
      <section className="login-panel">
        <div className="login-form">
          {loaded.state === "ready" && loaded.mode === "header" ? (
            <>
              <h2>You&apos;re not on the team list yet</h2>
              <p>Ask a workbench manager to add your email.</p>
            </>
          ) : (
            <>
              <h2>Who&apos;s working?</h2>
              {loaded.state === "loading" ? <p role="status">Loading the team…</p> : null}
              {loaded.state === "error" ? (
                <div className="notice error" role="alert">
                  {loaded.message}{" "}
                  <button
                    className="button secondary compact"
                    type="button"
                    onClick={() => {
                      setLoaded({ state: "loading" });
                      setAttempt((value) => value + 1);
                    }}
                  >
                    Try again
                  </button>
                </div>
              ) : null}
              {loaded.state === "ready" && !loaded.people.length ? (
                <div className="notice">
                  No one is on the team list yet. Add the first manager with{" "}
                  <code>npm run users:provision</code>.
                </div>
              ) : null}
              {loaded.state === "ready" && loaded.people.length ? (
                <ul className="person-choices" aria-label="Team members">
                  {loaded.people.map((person) => (
                    <li key={person.id}>
                      <button
                        type="button"
                        className="person-choice"
                        disabled={Boolean(busy)}
                        aria-busy={busy === person.id}
                        onClick={() => void choose(person)}
                      >
                        <span
                          className="avatar"
                          aria-hidden="true"
                          style={{ background: person.color ?? undefined }}
                        >
                          {initials(person.name)}
                        </span>
                        <span className="person-choice-text">
                          <strong>{person.name}</strong>
                          <small>
                            {person.teamRole} · {person.role === "MANAGER" ? "Manager" : "Analyst"}
                          </small>
                        </span>
                        <Icon name="arrow" size={18} />
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
              {error ? (
                <div className="notice error" role="alert">
                  {error}
                </div>
              ) : null}
              <div className="login-help">
                <Icon name="shield" size={18} />
                <span>No password in this version: anyone with the link can pick any name.</span>
              </div>
            </>
          )}
        </div>
      </section>
    </main>
  );
}
