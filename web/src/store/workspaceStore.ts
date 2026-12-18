import { create } from "zustand";
import type { AuditIssue, IssueSeverity } from "../api/client";

export type WorkspaceTab = "sheet" | "split" | "members" | "rules";

interface WorkspaceState {
  activeTab: WorkspaceTab;
  activeDocumentId: string | null;
  selectedIssue: AuditIssue | null;
  severityFilter: IssueSeverity | "all";
  searchQuery: string;
  setActiveTab: (tab: WorkspaceTab) => void;
  setActiveDocumentId: (id: string | null) => void;
  setSelectedIssue: (issue: AuditIssue | null) => void;
  setSeverityFilter: (sev: IssueSeverity | "all") => void;
  setSearchQuery: (q: string) => void;
}

export const useWorkspaceStore = create<WorkspaceState>((set) => ({
  activeTab: "sheet",
  activeDocumentId: null,
  selectedIssue: null,
  severityFilter: "all",
  searchQuery: "",
  setActiveTab: (activeTab) => set({ activeTab }),
  setActiveDocumentId: (activeDocumentId) => set({ activeDocumentId }),
  setSelectedIssue: (selectedIssue) =>
    set((state) => ({
      selectedIssue,
      activeDocumentId:
        selectedIssue?.evidence[0]?.source.document_id ?? state.activeDocumentId,
    })),
  setSeverityFilter: (severityFilter) => set({ severityFilter }),
  setSearchQuery: (searchQuery) => set({ searchQuery }),
}));
