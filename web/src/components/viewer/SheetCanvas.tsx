import React, { useEffect, useRef, useState } from "react";
import { Circle, Group, Image as KonvaImage, Layer, Rect, Stage, Text } from "react-konva";
import * as pdfjsLib from "pdfjs-dist";
import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { ZoomIn, ZoomOut, RotateCcw } from "lucide-react";
import { datumApi, type AuditIssue } from "../../api/client";

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface Props {
  documentId: string;
  filename: string;
  issues: AuditIssue[];
  selectedIssue: AuditIssue | null;
  onSelectIssue: (issue: AuditIssue) => void;
  height?: number;
}

const SEV_COLOR: Record<string, string> = {
  critical: "#ef4444",
  warning: "#f59e0b",
  info: "#38bdf8",
};

export const SheetCanvas: React.FC<Props> = ({
  documentId,
  filename,
  issues,
  selectedIssue,
  onSelectIssue,
  height = 560,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [stageWidth, setStageWidth] = useState(720);
  const [pdfImage, setPdfImage] = useState<HTMLCanvasElement | null>(null);
  const [pageSize, setPageSize] = useState({ width: 595, height: 842 });
  const [scale, setScale] = useState(1.1);
  const [pos, setPos] = useState({ x: 24, y: 16 });
  const [renderError, setRenderError] = useState<string | null>(null);

  const isPdf = filename.toLowerCase().endsWith(".pdf");

  useEffect(() => {
    const updateSize = () => {
      if (containerRef.current) {
        setStageWidth(Math.max(360, containerRef.current.clientWidth));
      }
    };
    updateSize();
    window.addEventListener("resize", updateSize);
    return () => window.removeEventListener("resize", updateSize);
  }, []);

  useEffect(() => {
    let cancelled = false;
    setRenderError(null);
    setPdfImage(null);
    if (!isPdf) return;

    const loadPdf = async () => {
      try {
        const url = datumApi.documentFileUrl(documentId);
        const pdf = await pdfjsLib.getDocument(url).promise;
        const page = await pdf.getPage(1);
        const baseViewport = page.getViewport({ scale: 1.0 });
        const renderViewport = page.getViewport({ scale: 2.0 });
        const canvas = document.createElement("canvas");
        canvas.width = renderViewport.width;
        canvas.height = renderViewport.height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return;
        await page.render({ canvasContext: ctx, viewport: renderViewport }).promise;
        if (!cancelled) {
          setPageSize({ width: baseViewport.width, height: baseViewport.height });
          setPdfImage(canvas);
        }
      } catch (err) {
        if (!cancelled) {
          setRenderError(err instanceof Error ? err.message : "Unable to render PDF sheet");
        }
      }
    };
    loadPdf();
    return () => {
      cancelled = true;
    };
  }, [documentId, isPdf]);

  // Filter pins that point to this document with bounding boxes
  const pins = issues.flatMap((issue) =>
    issue.evidence
      .filter((ev) => ev.source.document_id === documentId && ev.source.bbox)
      .map((ev) => ({ issue, ev }))
  );

  if (!isPdf) {
    return (
      <div className="flex h-[520px] flex-col items-center justify-center rounded-xl border border-slate-800 bg-slate-900/50 p-8 text-center">
        <p className="font-mono text-sm text-slate-300">{filename}</p>
        <p className="mt-2 max-w-md text-xs text-slate-400">
          Tabular schedule / CAD / BIM asset parsed into the canonical Building Graph. Select any
          issue in the right panel to inspect extracted row/cell evidence.
        </p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="relative overflow-hidden rounded-xl border border-slate-800 bg-slate-900"
    >
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-950/90 px-3 py-2">
        <span className="truncate font-mono text-xs text-slate-300">{filename}</span>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setScale((s) => Math.min(3, +(s + 0.2).toFixed(2)))}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            title="Zoom in"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            onClick={() => setScale((s) => Math.max(0.5, +(s - 0.2).toFixed(2)))}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            title="Zoom out"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <button
            onClick={() => {
              setScale(1.1);
              setPos({ x: 24, y: 16 });
            }}
            className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
            title="Reset view"
          >
            <RotateCcw className="h-4 w-4" />
          </button>
          <span className="ml-1 font-mono text-[11px] text-slate-500">
            {Math.round(scale * 100)}%
          </span>
        </div>
      </div>

      {renderError ? (
        <div className="p-6 text-xs text-rose-400">{renderError}</div>
      ) : (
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
            setScale((s) => Math.max(0.4, Math.min(3.5, s * factor)));
          }}
          className="cursor-grab bg-slate-950 active:cursor-grabbing"
        >
          <Layer>
            {pdfImage && (
              <KonvaImage
                image={pdfImage}
                width={pageSize.width}
                height={pageSize.height}
                shadowColor="black"
                shadowBlur={16}
                shadowOpacity={0.4}
              />
            )}

            {pins.map(({ issue, ev }, idx) => {
              const b = ev.source.bbox!;
              const color = SEV_COLOR[issue.severity] ?? "#38bdf8";
              const isSelected = selectedIssue?.issue_id === issue.issue_id;
              return (
                <Group
                  key={`${issue.issue_id}-${idx}`}
                  onClick={() => onSelectIssue(issue)}
                  onTap={() => onSelectIssue(issue)}
                >
                  <Rect
                    x={b.x0 - 3}
                    y={b.y0 - 3}
                    width={Math.max(18, b.x1 - b.x0 + 6)}
                    height={Math.max(14, b.y1 - b.y0 + 6)}
                    stroke={color}
                    strokeWidth={isSelected ? 2.5 : 1.5}
                    fill={color}
                    opacity={isSelected ? 0.25 : 0.12}
                    cornerRadius={3}
                  />
                  <Circle x={b.x0 - 8} y={b.y0 + 5} radius={isSelected ? 7 : 5.5} fill={color} />
                  <Text
                    x={b.x0 - 11}
                    y={b.y0 + 1}
                    text={issue.severity[0].toUpperCase()}
                    fontSize={8}
                    fontStyle="bold"
                    fill="#ffffff"
                  />
                </Group>
              );
            })}
          </Layer>
        </Stage>
      )}
    </div>
  );
};
