import React, { useEffect, useState } from "react";
import { Moon, Sun, Wifi, Cpu } from "lucide-react";
import {
  getConnectionMode,
  subscribeConnectionMode,
  type ApiConnectionMode,
} from "../api/client";
import { useWorkspaceStore } from "../store/workspaceStore";

export const DatumLogo: React.FC<{ compact?: boolean }> = ({ compact }) => (
  <div className="flex items-center gap-2.5">
    <svg
      width={compact ? 26 : 30}
      height={compact ? 26 : 30}
      viewBox="0 0 32 32"
      fill="none"
      className="shrink-0"
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="7" fill="var(--accent)" />
      <path d="M5 16H27" stroke="var(--ink-inverse)" strokeWidth="1.75" strokeLinecap="round" />
      <path
        d="M16 5V27"
        stroke="var(--ink-inverse)"
        strokeWidth="1.25"
        strokeOpacity="0.45"
        strokeLinecap="round"
      />
      <path
        d="M10.5 16L16 9.5L21.5 16L16 22.5L10.5 16Z"
        fill="var(--ink-inverse)"
        fillOpacity="0.18"
        stroke="var(--ink-inverse)"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="16" r="2.2" fill="var(--ink-inverse)" />
    </svg>
    <div className="flex items-baseline gap-2">
      <span
        className={`font-mono font-bold tracking-[0.06em] ${compact ? "text-sm" : "text-[15px]"}`}
        style={{ color: "var(--ink-primary)" }}
      >
        DATUM
      </span>
      {!compact && (
        <span
          className="hidden sm:inline-block rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wider uppercase datum-sev-pass"
        >
          Open Access
        </span>
      )}
    </div>
  </div>
);

export const EngineModeBadge: React.FC = () => {
  const [mode, setMode] = useState<ApiConnectionMode>(getConnectionMode);

  useEffect(() => {
    return subscribeConnectionMode(setMode);
  }, []);

  if (mode === "live") {
    return (
      <span
        title="Connected to live FastAPI structural verification engine"
        className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[11px] font-medium datum-sev-pass"
      >
        <Wifi className="h-3 w-3" />
        <span className="hidden md:inline">Live API</span>
      </span>
    );
  }

  return (
    <span
      title="Running deterministic client engine inside preview sandbox (no backend network access required)"
      className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 font-mono text-[11px] font-medium datum-sev-info"
    >
      <Cpu className="h-3 w-3" />
      <span className="hidden md:inline">Local Engine</span>
    </span>
  );
};

export const ThemeToggleButton: React.FC = () => {
  const { theme, toggleTheme } = useWorkspaceStore();
  return (
    <button
      id="datum-theme-toggle"
      type="button"
      onClick={toggleTheme}
      title={theme === "light" ? "Switch to Graphite Dark mode" : "Switch to Drafting Light mode"}
      aria-label="Toggle color theme"
      className="datum-btn-secondary inline-flex h-8 w-8 items-center justify-center rounded-lg"
    >
      {theme === "light" ? (
        <Moon className="h-3.5 w-3.5" style={{ color: "var(--ink-secondary)" }} />
      ) : (
        <Sun className="h-3.5 w-3.5" style={{ color: "var(--ink-secondary)" }} />
      )}
    </button>
  );
};
