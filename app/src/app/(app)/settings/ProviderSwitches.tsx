"use client";

import { useState } from "react";

type Provider = { key: string; name: string; env: string; local: string; cloud: string };

/**
 * Local vs cloud per pipeline stage. UI-only for now: the real switch is the
 * env var on the worker (see /.env.example). Backend TODO: persist + apply.
 */
export function ProviderSwitches({ providers }: { providers: Provider[] }) {
  const [mode, setMode] = useState<Record<string, "local" | "cloud">>(() => Object.fromEntries(providers.map((p) => [p.key, "local"])));
  return (
    <div>
      {providers.map((p) => {
        const local = mode[p.key] === "local";
        return (
          <div key={p.key} className="row-between" style={{ padding: "10px 0", borderTop: "1px solid var(--line)" }}>
            <span className="stack-sm" style={{ gap: 3 }}>
              <span style={{ fontWeight: 500 }}>{p.name}</span>
              <span className="mono c-muted" style={{ fontSize: 11 }}>{p.env}={local ? "local" : "cloud"}</span>
            </span>
            <span role="radiogroup" aria-label={p.name} style={{ display: "flex", padding: 3, borderRadius: 10, background: "var(--bg)", border: "1px solid var(--line-2)" }}>
              {(["local", "cloud"] as const).map((m) => {
                const on = mode[p.key] === m;
                return (
                  <button key={m} type="button" role="radio" aria-checked={on} onClick={() => setMode((s) => ({ ...s, [p.key]: m }))}
                    style={{ height: 34, padding: "0 12px", borderRadius: 7, border: 0, fontSize: 12, fontWeight: 600,
                      background: on ? (m === "local" ? "var(--accent)" : "var(--violet)") : "transparent",
                      color: on ? "var(--bg)" : "var(--fg-4)" }}>
                    {m === "local" ? p.local : p.cloud}
                  </button>
                );
              })}
            </span>
          </div>
        );
      })}
    </div>
  );
}
