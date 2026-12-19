import React from "react";
import { Moon, Sun } from "lucide-react";
import { useWorkspaceStore } from "../store/workspaceStore";

export const DatumLogo: React.FC<{ compact?: boolean }> = ({ compact }) => (
  <div className="flex items-center gap-2.5">
    <svg
      width={compact ? 28 : 32}
      height={compact ? 28 : 32}
      viewBox="0 0 32 32"
      fill="none"
      className="shrink-0"
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="8" fill="var(--accent)" />
      <path d="M5 16H27" stroke="var(--ink-inverse)" strokeWidth="1.8" strokeLinecap="round" />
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
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="16" r="2.2" fill="var(--ink-inverse)" />
    </svg>
    <div className="leading-tight">
      <div className="flex items-center gap-2">
        <span
          className={`font-mono font-bold tracking-[0.05em] ${compact ? "text-sm" : "text-base"}`}
          style={{ color: "var(--ink-primary)" }}
        >
          DATUM
        </span>
        {!compact && (
          <span
            className="hidden sm:inline-block rounded-md px-2 py-0.5 text-[11px] font-semibold datum-sev-pass"
          >
            Free · No Login
          </span>
        )}
      </div>
      {!compact && (
        <div className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
          Structural Drawing, Calc &amp; Rebar Checker
        </div>
      )}
    </div>
  </div>
);

export const ThemeToggleButton: React.FC = () => {
  const { theme, toggleTheme } = useWorkspaceStore();
  return (
    <button
      id="datum-theme-toggle"
      type="button"
      onClick={toggleTheme}
      title={theme === "light" ? "Switch to Dark mode" : "Switch to Light mode"}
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
