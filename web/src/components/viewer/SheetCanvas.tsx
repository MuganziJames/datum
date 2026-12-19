import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Circle,
  Group,
  Image as KonvaImage,
  Layer,
  Line,
  Rect,
  Stage,
  Text,
} from "react-konva";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import {
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  Maximize2,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  datumApi,
  type AuditIssue,
  type BuildingGraph,
  type DocumentTextSpan,
} from "../../api/client";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface Props {
  documentId: string;
  filename: string;
  graph?: BuildingGraph;
  issues: AuditIssue[];
  selectedIssue: AuditIssue | null;
  onSelectIssue: (issue: AuditIssue) => void;
  page?: number;
  onPageChange?: (page: number) => void;
  height?: number;
}

const SEV_COLOR: Record<string, string> = {
  critical: "#c5283d",
  warning: "#b45309",
  info: "#0369a1",
};

const A4_WIDTH = 595;
const A4_HEIGHT = 842;

export const SheetCanvas: React.FC<Props> = ({
  documentId,
  filename,
  graph,
  issues,
  selectedIssue,
  onSelectIssue,
  page = 1,
  onPageChange,
  height = 560,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [stageWidth, setStageWidth] = useState(760);
  const [pdfImage, setPdfImage] = useState<HTMLCanvasElement | null>(null);
  const [vectorSpans, setVectorSpans] = useState<DocumentTextSpan[]>([]);
  const [pageCount, setPageCount] = useState(1);
  const [currentPage, setCurrentPage] = useState(page);
  const [pageSize, setPageSize] = useState({ width: A4_WIDTH, height: A4_HEIGHT });
  const [scale, setScale] = useState(1.05);
  const [pos, setPos] = useState({ x: 32, y: 16 });
  const [renderMode, setRenderMode] = useState<"loading" | "pdf" | "vector">("loading");

  const isPdf = filename.toLowerCase().endsWith(".pdf");

  useEffect(() => {
    setCurrentPage(page);
  }, [page, documentId]);

  useEffect(() => {
    const updateSize = () => {
      if (containerRef.current) {
        setStageWidth(Math.max(320, containerRef.current.clientWidth));
      }
    };
    updateSize();
    const ro = new ResizeObserver(updateSize);
    if (containerRef.current) ro.observe(containerRef.current);
    return () => ro.disconnect();
  }, []);

  const fitToWidth = (docW: number, containerW: number) => {
    const targetScale = Math.max(0.55, Math.min(1.5, (containerW - 48) / docW));
    const offsetX = Math.max(16, (containerW - docW * targetScale) / 2);
    setScale(Number(targetScale.toFixed(2)));
    setPos({ x: offsetX, y: 16 });
  };

  useEffect(() => {
    let cancelled = false;
    setPdfImage(null);
    setVectorSpans([]);
    if (!isPdf) return;

    setRenderMode("loading");

    const loadSheet = async () => {
      // Load extracted spans in parallel so we always have crisp vector blueprint fallback
      const spansRes = await datumApi.getDocumentSpans(documentId).catch(() => null);
      if (!cancelled && spansRes) {
        setPageCount(Math.max(1, spansRes.page_count));
        const pageKey = String(currentPage);
        setVectorSpans(spansRes.page_spans[pageKey] ?? spansRes.page_spans["1"] ?? []);
      }

      try {
        const bytes = await datumApi.getDocumentPdfBytes(documentId);
        if (!bytes) throw new Error("No binary PDF available");
        const pdf = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
        const safePage = Math.max(1, Math.min(currentPage, pdf.numPages));
        const pdfPage = await pdf.getPage(safePage);
        const baseViewport = pdfPage.getViewport({ scale: 1.0 });
        const renderViewport = pdfPage.getViewport({ scale: 2.0 });
        const canvas = document.createElement("canvas");
        canvas.width = renderViewport.width;
        canvas.height = renderViewport.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) throw new Error("Canvas context unavailable");
        await pdfPage.render({ canvasContext: ctx, viewport: renderViewport }).promise;
        if (!cancelled) {
          setPageCount(pdf.numPages);
          setPageSize({ width: baseViewport.width, height: baseViewport.height });
          setPdfImage(canvas);
          setRenderMode("pdf");
          fitToWidth(baseViewport.width, containerRef.current?.clientWidth ?? stageWidth);
        }
      } catch {
        // Fallback seamlessly to crisp Konva vector blueprint sheet using extracted spans
        if (!cancelled) {
          setPageSize({ width: A4_WIDTH, height: A4_HEIGHT });
          setRenderMode("vector");
          fitToWidth(A4_WIDTH, containerRef.current?.clientWidth ?? stageWidth);
        }
      }
    };

    loadSheet();
    return () => {
      cancelled = true;
    };
  }, [documentId, isPdf, currentPage]);

  // Pins for this document and page
  const pins = useMemo(() => {
    const raw = issues.flatMap((issue) =>
      issue.evidence
        .filter(
          (ev) =>
            ev.source.document_id === documentId &&
            ev.source.bbox &&
            ev.source.page === currentPage
        )
        .map((ev) => ({ issue, ev }))
    );
    // Offset overlapping pins on identical rows cleanly
    const rowCounts = new Map<string, number>();
    return raw.map((item) => {
      const b = item.ev.source.bbox!;
      const key = `${Math.round(b.x0 / 10)}:${Math.round(b.y0 / 10)}`;
      const stackIdx = rowCounts.get(key) ?? 0;
      rowCounts.set(key, stackIdx + 1);
      return { ...item, stackIdx };
    });
  }, [issues, documentId, currentPage]);

  // Auto-pan to the selected issue's pin on this sheet
  useEffect(() => {
    if (!isPdf || !selectedIssue) return;
    const match = pins.find((p) => p.issue.issue_id === selectedIssue.issue_id);
    if (!match?.ev.source.bbox) return;
    const b = match.ev.source.bbox;
    const cx = (b.x0 + b.x1) / 2;
    const cy = (b.y0 + b.y1) / 2;
    const targetScale = Math.max(scale, 1.12);
    setScale(Number(targetScale.toFixed(2)));
    setPos({
      x: Math.min(40, Math.max(stageWidth - pageSize.width * targetScale - 40, stageWidth / 2 - cx * targetScale)),
      y: Math.min(32, Math.max(height - pageSize.height * targetScale - 32, height / 2 - cy * targetScale)),
    });
  }, [selectedIssue?.issue_id, documentId, currentPage]);

  const changePage = (next: number) => {
    const clamped = Math.max(1, Math.min(pageCount, next));
    setCurrentPage(clamped);
    onPageChange?.(clamped);
  };

  // Interactive Schedule / Spreadsheet / CAD / BIM view for non-PDF documents
  if (!isPdf) {
    const memberRows = graph
      ? Object.values(graph.members).flatMap((m) =>
          m.assertions
            .filter((a) => a.source.document_id === documentId)
            .map((a) => ({
              member: m,
              assertion: a,
              relatedIssues: issues.filter(
                (i) =>
                  i.member_id === m.member_id ||
                  i.evidence.some((ev) => ev.source.document_id === documentId && i.member_id === m.member_id)
              ),
            }))
        )
      : [];

    return (
      <div className="datum-surface flex flex-col overflow-hidden rounded-xl" style={{ minHeight: height }}>
        <div
          className="flex items-center justify-between px-4 py-2.5"
          style={{
            backgroundColor: "var(--bg-inset)",
            borderBottom: "1px solid var(--border-subtle)",
          }}
        >
          <div className="flex items-center gap-2">
            <FileSpreadsheet className="h-4 w-4" style={{ color: "var(--pass)" }} />
            <span className="font-mono text-xs font-semibold" style={{ color: "var(--ink-primary)" }}>
              {filename}
            </span>
          </div>
          <span className="font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
            {memberRows.length} extracted schedule rows
          </span>
        </div>

        <div className="flex-1 overflow-auto">
          {memberRows.length > 0 ? (
            <table className="w-full text-left text-xs">
              <thead
                style={{
                  backgroundColor: "var(--bg-inset)",
                  borderBottom: "1px solid var(--border-subtle)",
                  color: "var(--ink-muted)",
                }}
              >
                <tr className="font-mono text-[10px] uppercase tracking-wider">
                  <th className="px-3.5 py-2.5">Ref</th>
                  <th className="px-3.5 py-2.5">Member</th>
                  <th className="px-3.5 py-2.5">Storey</th>
                  <th className="px-3.5 py-2.5">Section (mm)</th>
                  <th className="px-3.5 py-2.5">Reinforcement</th>
                  <th className="px-3.5 py-2.5">Concrete / Cover</th>
                  <th className="px-3.5 py-2.5">Findings</th>
                </tr>
              </thead>
              <tbody className="divide-y" style={{ borderColor: "var(--border-subtle)" }}>
                {memberRows.map(({ member, assertion, relatedIssues }) => {
                  const isHighlighted =
                    selectedIssue &&
                    (selectedIssue.member_id === member.member_id ||
                      selectedIssue.evidence.some((e) => e.source.document_id === documentId && selectedIssue.member_id === member.member_id));
                  const g = assertion.geometry;
                  const section =
                    g.width_mm && g.depth_mm
                      ? `${g.width_mm}×${g.depth_mm}`
                      : g.thickness_mm
                        ? `t=${g.thickness_mm}`
                        : "—";
                  const rebarParts = [
                    ...(assertion.reinforcement.top_bars ?? []).map((b) => `T:${b.raw_text}`),
                    ...(assertion.reinforcement.bottom_bars ?? []).map((b) => `B:${b.raw_text}`),
                    ...(assertion.reinforcement.vertical_bars ?? []).map((b) => `V:${b.raw_text}`),
                    assertion.reinforcement.links ? `L:${assertion.reinforcement.links.raw_text}` : "",
                  ].filter(Boolean);

                  return (
                    <tr
                      key={assertion.assertion_id}
                      onClick={() => {
                        if (relatedIssues[0]) onSelectIssue(relatedIssues[0]);
                      }}
                      className="cursor-pointer transition"
                      style={{
                        backgroundColor: isHighlighted ? "var(--accent-soft)" : "transparent",
                        borderColor: "var(--border-subtle)",
                      }}
                    >
                      <td className="px-3.5 py-2.5 font-mono text-[11px]" style={{ color: "var(--ink-muted)" }}>
                        {assertion.source.sheet_ref ?? `p.${assertion.source.page}`}
                      </td>
                      <td className="px-3.5 py-2.5">
                        <span className="font-mono font-semibold" style={{ color: "var(--accent)" }}>
                          {member.member_id}
                        </span>
                        {assertion.raw_member_label !== member.member_id && (
                          <span className="ml-1.5 font-mono text-[10px]" style={{ color: "var(--ink-muted)" }}>
                            ({assertion.raw_member_label})
                          </span>
                        )}
                      </td>
                      <td className="px-3.5 py-2.5 font-mono" style={{ color: "var(--ink-secondary)" }}>
                        {member.storey ?? "—"}
                      </td>
                      <td className="px-3.5 py-2.5 font-mono tabular-nums" style={{ color: "var(--ink-primary)" }}>
                        {section}
                      </td>
                      <td className="px-3.5 py-2.5 font-mono text-[11px]" style={{ color: "var(--ink-secondary)" }}>
                        {rebarParts.length ? rebarParts.join(" · ") : "—"}
                      </td>
                      <td className="px-3.5 py-2.5 font-mono tabular-nums" style={{ color: "var(--ink-secondary)" }}>
                        {assertion.material.concrete_grade ?? "—"}
                        {g.cover_mm ? ` · c=${g.cover_mm}mm` : ""}
                      </td>
                      <td className="px-3.5 py-2.5">
                        {relatedIssues.length > 0 ? (
                          <div className="flex flex-wrap gap-1">
                            {relatedIssues.slice(0, 3).map((iss) => (
                              <button
                                key={iss.issue_id}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onSelectIssue(iss);
                                }}
                                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                                  iss.severity === "critical"
                                    ? "datum-sev-critical"
                                    : iss.severity === "warning"
                                      ? "datum-sev-warning"
                                      : "datum-sev-info"
                                }`}
                              >
                                {iss.rule_id}
                              </button>
                            ))}
                          </div>
                        ) : (
                          <span className="datum-sev-pass rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold">
                            OK
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : (
            <div className="flex h-full min-h-[380px] flex-col items-center justify-center p-8 text-center">
              <p className="font-mono text-sm font-semibold" style={{ color: "var(--ink-primary)" }}>
                {filename}
              </p>
              <p className="mt-1.5 max-w-md text-xs" style={{ color: "var(--ink-muted)" }}>
                Parsed into the canonical Building Graph. Select any issue on the right to inspect
                extracted source evidence.
              </p>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div ref={containerRef} className="datum-surface relative overflow-hidden rounded-xl">
      {/* Precision Sheet Control Bar */}
      <div
        className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2"
        style={{
          backgroundColor: "var(--bg-inset)",
          borderBottom: "1px solid var(--border-subtle)",
        }}
      >
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="truncate font-mono text-xs font-semibold"
            style={{ color: "var(--ink-primary)" }}
          >
            {filename}
          </span>
          <span
            className="rounded px-1.5 py-0.5 font-mono text-[10px] tabular-nums"
            style={{
              backgroundColor: "var(--bg-surface)",
              border: "1px solid var(--border-subtle)",
              color: "var(--ink-muted)",
            }}
          >
            {pins.length} {pins.length === 1 ? "pin" : "pins"}
          </span>
          {renderMode === "vector" && (
            <span className="datum-sev-info rounded px-1.5 py-0.5 font-mono text-[10px]">
              Vector Blueprint
            </span>
          )}
        </div>

        <div className="flex items-center gap-1">
          {pageCount > 1 && (
            <div
              className="mr-1.5 flex items-center gap-0.5 rounded-md px-1 py-0.5"
              style={{
                backgroundColor: "var(--bg-surface)",
                border: "1px solid var(--border-subtle)",
              }}
            >
              <button
                type="button"
                disabled={currentPage <= 1}
                onClick={() => changePage(currentPage - 1)}
                className="rounded p-0.5 disabled:opacity-35"
                style={{ color: "var(--ink-secondary)" }}
                title="Previous page"
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </button>
              <span
                className="px-1 font-mono text-[11px] tabular-nums"
                style={{ color: "var(--ink-secondary)" }}
              >
                {currentPage}/{pageCount}
              </span>
              <button
                type="button"
                disabled={currentPage >= pageCount}
                onClick={() => changePage(currentPage + 1)}
                className="rounded p-0.5 disabled:opacity-35"
                style={{ color: "var(--ink-secondary)" }}
                title="Next page"
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setScale((s) => Math.min(3, +(s + 0.18).toFixed(2)))}
            className="rounded p-1.5 transition hover:bg-black/5 dark:hover:bg-white/5"
            style={{ color: "var(--ink-secondary)" }}
            title="Zoom in"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setScale((s) => Math.max(0.45, +(s - 0.18).toFixed(2)))}
            className="rounded p-1.5 transition hover:bg-black/5 dark:hover:bg-white/5"
            style={{ color: "var(--ink-secondary)" }}
            title="Zoom out"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => fitToWidth(pageSize.width, stageWidth)}
            className="rounded p-1.5 transition hover:bg-black/5 dark:hover:bg-white/5"
            style={{ color: "var(--ink-secondary)" }}
            title="Fit sheet width"
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setScale(1.05);
              setPos({ x: 24, y: 16 });
            }}
            className="rounded p-1.5 transition hover:bg-black/5 dark:hover:bg-white/5"
            style={{ color: "var(--ink-secondary)" }}
            title="Reset zoom"
          >
            <RotateCcw className="h-3.5 w-3.5" />
          </button>
          <span
            className="ml-1 w-10 text-right font-mono text-[11px] tabular-nums"
            style={{ color: "var(--ink-muted)" }}
          >
            {Math.round(scale * 100)}%
          </span>
        </div>
      </div>

      {/* Drafting Mat + Konva Canvas */}
      <div style={{ backgroundColor: "var(--bg-subtle)" }}>
        <Stage
          width={stageWidth}
          height={height}
          scaleX={scale}
          scaleY={scale}
          x={pos.x}
          y={pos.y}
          draggable
          onDragEnd={(e) => setPos({ x: e.target.x(), y: e.target.y() })}
          onWheel={(e) => {
            e.evt.preventDefault();
            const factor = e.evt.deltaY > 0 ? 0.92 : 1.08;
            setScale((s) => Number(Math.max(0.4, Math.min(3.2, s * factor)).toFixed(2)));
          }}
          className="cursor-grab active:cursor-grabbing"
        >
          <Layer>
            {/* Rendered PDF raster layer */}
            {pdfImage && (
              <KonvaImage
                image={pdfImage}
                width={pageSize.width}
                height={pageSize.height}
                shadowColor="rgba(15, 23, 42, 0.35)"
                shadowBlur={18}
                shadowOffsetY={4}
              />
            )}

            {/* Vector Blueprint fallback layer (when PDF worker is unavailable in restricted sandbox) */}
            {!pdfImage && renderMode === "vector" && (
              <Group>
                <Rect
                  x={0}
                  y={0}
                  width={pageSize.width}
                  height={pageSize.height}
                  fill="#ffffff"
                  shadowColor="rgba(15, 23, 42, 0.32)"
                  shadowBlur={18}
                  shadowOffsetY={4}
                />
                {/* Technical drawing border */}
                <Rect
                  x={24}
                  y={24}
                  width={pageSize.width - 48}
                  height={pageSize.height - 48}
                  stroke="#334155"
                  strokeWidth={1.1}
                />
                <Line
                  points={[24, 84, pageSize.width - 24, 84]}
                  stroke="#334155"
                  strokeWidth={0.9}
                />
                {/* Structural reference grids */}
                {[90, 240, 390, 520].map((gx) => (
                  <Line
                    key={`gx-${gx}`}
                    points={[gx, 96, gx, pageSize.height - 64]}
                    stroke="#e2e8f0"
                    strokeWidth={0.8}
                    dash={[5, 4]}
                  />
                ))}
                {[160, 340, 520, 680].map((gy) => (
                  <Line
                    key={`gy-${gy}`}
                    points={[36, gy, pageSize.width - 36, gy]}
                    stroke="#e2e8f0"
                    strokeWidth={0.8}
                    dash={[5, 4]}
                  />
                ))}
                {/* Exact extracted text spans positioned at real PDF coordinates */}
                {vectorSpans.map((sp, i) => {
                  const spanWidth = Math.max(80, pageSize.width - sp.bbox[0] - 34);
                  const isTitle = i === 0;
                  const isSub = i === 1;
                  return (
                    <Text
                      key={i}
                      x={sp.bbox[0]}
                      y={sp.bbox[1]}
                      width={spanWidth}
                      ellipsis
                      wrap="none"
                      text={sp.text}
                      fontSize={isTitle ? 12.5 : isSub ? 9.5 : 8.5}
                      fontStyle={isTitle ? "bold" : "normal"}
                      fontFamily="Helvetica, Arial, -apple-system, sans-serif"
                      fill={isTitle ? "#0f172a" : "#1e293b"}
                    />
                  );
                })}
                {/* Title block footer */}
                <Line
                  points={[24, pageSize.height - 52, pageSize.width - 24, pageSize.height - 52]}
                  stroke="#94a3b8"
                  strokeWidth={0.75}
                />
                <Text
                  x={36}
                  y={pageSize.height - 42}
                  text={`DATUM VECTOR SHEET · ${filename} · PAGE ${currentPage}/${pageCount}`}
                  fontSize={8}
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  fill="#64748b"
                />
              </Group>
            )}

            {/* Redline Issue Pins & Highlight Boxes */}
            {pins.map(({ issue, ev, stackIdx }, idx) => {
              const b = ev.source.bbox!;
              const color = SEV_COLOR[issue.severity] ?? "#0369a1";
              const isSelected = selectedIssue?.issue_id === issue.issue_id;
              const boxWidth = Math.min(pageSize.width - b.x0 - 28, Math.max(24, b.x1 - b.x0 + 8));
              const pinX = stackIdx === 0 ? Math.max(14, b.x0 - 11) : b.x0 + boxWidth - 6 - (stackIdx - 1) * 13;
              const pinY = stackIdx === 0 ? b.y0 + 6 : b.y0 - 4;
              return (
                <Group
                  key={`${issue.issue_id}-${idx}`}
                  onClick={() => onSelectIssue(issue)}
                  onTap={() => onSelectIssue(issue)}
                >
                  <Rect
                    x={b.x0 - 4}
                    y={b.y0 - 3}
                    width={boxWidth}
                    height={Math.max(15, b.y1 - b.y0 + 6)}
                    stroke={color}
                    strokeWidth={isSelected ? 2.2 : 1.15}
                    fill={color}
                    opacity={isSelected ? 0.2 : 0.07}
                    cornerRadius={3}
                  />
                  {isSelected && (
                    <Circle
                      x={pinX}
                      y={pinY}
                      radius={10}
                      stroke={color}
                      strokeWidth={1.6}
                      opacity={0.5}
                    />
                  )}
                  <Circle
                    x={pinX}
                    y={pinY}
                    radius={isSelected ? 6.8 : 5.2}
                    fill={color}
                    stroke="#ffffff"
                    strokeWidth={1.2}
                  />
                  <Text
                    x={pinX - 2.8}
                    y={pinY - 3.8}
                    text={issue.severity[0].toUpperCase()}
                    fontSize={7.2}
                    fontStyle="bold"
                    fill="#ffffff"
                  />
                  {isSelected && issue.member_id && (
                    <Group x={Math.min(pageSize.width - 66, b.x0 + boxWidth - 42)} y={b.y0 - 19}>
                      <Rect
                        width={Math.max(38, issue.member_id.length * 7 + 12)}
                        height={15}
                        fill={color}
                        cornerRadius={3}
                      />
                      <Text
                        x={6}
                        y={3.5}
                        text={issue.member_id}
                        fontSize={8.5}
                        fontStyle="bold"
                        fontFamily="ui-monospace, SFMono-Regular, monospace"
                        fill="#ffffff"
                      />
                    </Group>
                  )}
                </Group>
              );
            })}
          </Layer>
        </Stage>
      </div>
    </div>
  );
};
