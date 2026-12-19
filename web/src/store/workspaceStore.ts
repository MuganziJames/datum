import { create } from "zustand";
import type { AuditIssue, IssueSeverity, ReviewStatus } from "../api/client";

export type WorkspaceTab = "sheet" | "split" | "members" | "rules";
export type DiffFilter = "all" | "regression" | "persistent";
export type ThemeMode = "light" | "dark";

function readInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem("datum-theme");
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // Sandbox storage may be restricted
  }
  return "light";
}

function applyThemeAttribute(theme: ThemeMode) {
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-theme", theme);
  }
  try {
    window.localStorage.setItem("datum-theme", theme);
  } catch {
    // Ignore storage errors in sandboxed iframes
  }
}

interface WorkspaceState {
  theme: ThemeMode;
  activeTab: WorkspaceTab;
  activeDocumentId: string | null;
  activePage: number;
  selectedIssue: AuditIssue | null;
  severityFilter: IssueSeverity | "all";
  statusFilter: ReviewStatus | "all";
  diffFilter: DiffFilter;
  searchQuery: string;
  setTheme: (theme: ThemeMode) => void;
  toggleTheme: () => void;
  setActiveTab: (tab: WorkspaceTab) => void;
  setActiveDocumentId: (id: string | null, page?: number) => void;
  setActivePage: (page: number) => void;
  setSelectedIssue: (issue: AuditIssue | null, followDocument?: boolean) => void;
  setSeverityFilter: (sev: IssueSeverity | "all") => void;
  setStatusFilter: (status: ReviewStatus | "all") => void;
  setDiffFilter: (diff: DiffFilter) => void;
  setSearchQuery: (q: string) => void;
  resetForProject: () => void;
}

const initialTheme = readInitialTheme();
applyThemeAttribute(initialTheme);

export const useWorkspaceStore = create<WorkspaceState>((set) => ({
  theme: initialTheme,
  activeTab: "sheet",
  activeDocumentId: null,
  activePage: 1,
  selectedIssue: null,
  severityFilter: "all",
  statusFilter: "all",
  diffFilter: "all",
  searchQuery: "",

  setTheme: (theme) => {
    applyThemeAttribute(theme);
    set({ theme });
  },

  toggleTheme: () =>
    set((state) => {
      const next: ThemeMode = state.theme === "light" ? "dark" : "light";
      applyThemeAttribute(next);
      return { theme: next };
    }),

  setActiveTab: (activeTab) => set({ activeTab }),

  setActiveDocumentId: (activeDocumentId, page = 1) =>
    set({ activeDocumentId, activePage: page }),

  setActivePage: (activePage) => set({ activePage }),

  setSelectedIssue: (selectedIssue, followDocument = true) =>
    set((state) => ({
      selectedIssue,
      activeDocumentId:
        followDocument && selectedIssue?.evidence[0]?.source.document_id
          ? selectedIssue.evidence[0].source.document_id
          : state.activeDocumentId,
      activePage:
        followDocument && selectedIssue?.evidence[0]?.source.page
          ? selectedIssue.evidence[0].source.page
          : state.activePage,
    })),

  setSeverityFilter: (severityFilter) => set({ severityFilter }),
  setStatusFilter: (statusFilter) => set({ statusFilter }),
  setDiffFilter: (diffFilter) => set({ diffFilter }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),

  resetForProject: () =>
    set({
      activeTab: "sheet",
      activeDocumentId: null,
      activePage: 1,
      selectedIssue: null,
      severityFilter: "all",
      statusFilter: "all",
      diffFilter: "all",
      searchQuery: "",
    }),
}));
