"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import type { ResolvedBlock } from "@/lib/documents/engine";
import type { HeaderFooterConfig, PageConfig } from "@/lib/documents/types";
import { normalizeHeaderFooter } from "@/lib/documents/header-footer";
import {
  HeaderFooterSheetMarks,
  type HeaderFooterRenderInfo,
} from "@/components/editor/header-footer";
import { mmToPx } from "@/components/editor/pagination";
import { DocumentView, paperDimensions } from "./document-view";
import { extractFlowEntries, paginateFlowEntries } from "./flow-paginator";
import { cn } from "@/lib/utils";

const MM_TO_PX = 96 / 25.4;

function isBreakElement(node: ChildNode): boolean {
  return (
    node instanceof Element &&
    node.matches("div[data-rte-page-break], hr[data-rte-page-break], [data-page-break]")
  );
}

/** Splits resolved rich text HTML at manual page-break markers. */
export function splitRichTextPageBreaks(blocks: ResolvedBlock[]): ResolvedBlock[] {
  const result: ResolvedBlock[] = [];
  for (const block of blocks) {
    if (block.type === "pageBreak") {
      result.push(block);
      continue;
    }
    if (block.type !== "richtext") {
      result.push(block);
      continue;
    }
    if (!block.html.includes("data-rte-page-break") && !block.html.includes("data-page-break")) {
      result.push(block);
      continue;
    }
    let segments: Array<string | { break: true }>;
    if (typeof DOMParser === "undefined") {
      segments = [];
      const marker = /<(?:div|hr)\b[^>]*(?:data-rte-page-break|data-page-break)[^>]*>(?:\s*<\/div>)?/gi;
      let cursor = 0;
      let match: RegExpExecArray | null;
      while ((match = marker.exec(block.html))) {
        if (match.index > cursor) segments.push(block.html.slice(cursor, match.index));
        segments.push({ break: true });
        cursor = marker.lastIndex;
      }
      if (cursor < block.html.length) segments.push(block.html.slice(cursor));
    } else {
      const parsed = new DOMParser().parseFromString(`<div>${block.html}</div>`, "text/html");
      const root = parsed.body.firstElementChild;
      if (!root || !root.querySelector("[data-rte-page-break], [data-page-break]")) {
        result.push(block);
        continue;
      }
      segments = [];
      for (const child of Array.from(root.childNodes)) {
        if (isBreakElement(child)) {
          segments.push({ break: true });
        } else if (child instanceof Element) {
          segments.push(child.outerHTML);
        } else if (child.textContent) {
          segments.push(child.textContent);
        }
      }
    }
    let buffer = "";
    const flush = () => {
      const html = buffer.trim();
      buffer = "";
      if (!html) return;
      result.push({ ...block, html });
    };
    for (const segment of segments) {
      if (typeof segment !== "string") {
        flush();
        result.push({ type: "pageBreak" });
      } else {
        buffer += segment;
      }
    }
    flush();
  }
  return result;
}

export interface PaginatedDocumentProps {
  blocks: ResolvedBlock[];
  page: PageConfig;
  className?: string;
  /** Show paper frame and shadow. */
  chrome?: boolean;
  style?: CSSProperties;
  /** Render configured page header/footer marks over each sheet. */
  headerFooter?: HeaderFooterConfig | null;
  headerFooterRenderInfo?: HeaderFooterRenderInfo;
}

/**
 * Read-only paginated document view used by letter previews and print pages.
 * Explicit page breaks and automatic block overflow create separate sheets.
 */
export function PaginatedDocument({
  blocks,
  page,
  className,
  chrome = true,
  style,
  headerFooter,
  headerFooterRenderInfo,
}: PaginatedDocumentProps) {
  const measureRef = useRef<HTMLDivElement>(null);
  const expanded = useMemo(() => splitRichTextPageBreaks(blocks), [blocks]);
  const initialBlocks = useMemo(
    () => expanded.filter((block) => block.type !== "pageBreak"),
    [expanded],
  );
  const [pages, setPages] = useState<ResolvedBlock[][]>(() => [initialBlocks]);
  const signatureRef = useRef("");

  useEffect(() => {
    setPages([initialBlocks]);
    signatureRef.current = "";
  }, [initialBlocks]);

  useLayoutEffect(() => {
    const container = measureRef.current;
    if (!container) return;
    let frame = 0;

    const measure = () => {
      const root = container.querySelector(".doc-body > div[lang]") as HTMLElement | null;
      const body = container.querySelector(".doc-body") as HTMLElement | null;
      if (!root || !body) return;
      const children = Array.from(root.children);
      if (children.length !== expanded.length) return;

      const { width: paperWidth, height: paperHeight } = paperDimensions(page);
      const sheetBorderPx = 2;
      const expectedContentPx = Math.max(
        1,
        (paperWidth - page.margins.left - page.margins.right) * MM_TO_PX - sheetBorderPx,
      );
      const bodyRect = body.getBoundingClientRect();
      const rootRect = root.getBoundingClientRect();
      const scale = rootRect.width > 0 ? rootRect.width / expectedContentPx : bodyRect.width / (paperWidth * MM_TO_PX);
      const safeScale = scale > 0.05 ? scale : 1;
      const usableHeight = Math.max(
        20,
        (paperHeight - page.margins.top - page.margins.bottom) * MM_TO_PX - sheetBorderPx - 1,
      );
      const rootStyles = window.getComputedStyle(root);

      const entries = extractFlowEntries(expanded, children);
      const result = paginateFlowEntries(entries, {
        usableHeight,
        contentWidth: rootRect.width / safeScale,
        fontFamily: rootStyles.fontFamily,
        fontSize: rootStyles.fontSize,
        lineHeight: rootStyles.lineHeight,
        color: rootStyles.color,
        fontWeight: rootStyles.fontWeight,
        letterSpacing: rootStyles.letterSpacing,
        wordSpacing: rootStyles.wordSpacing,
      });
      const nextPages: ResolvedBlock[][] = result.pages.map((fragments) =>
        fragments.map((html) => ({ type: "richtext", html })),
      );
      if (nextPages.length === 0) nextPages.push([]);
      if (result.signature !== signatureRef.current) {
        signatureRef.current = result.signature;
        setPages(nextPages);
      }
    };

    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    schedule();
    const observer = new ResizeObserver(schedule);
    const root = container.querySelector(".doc-body > div[lang]");
    if (root) observer.observe(root);
    window.addEventListener("resize", schedule);
    if (document.fonts?.ready) {
      document.fonts.ready.then(schedule).catch(() => {});
    }
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("resize", schedule);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expanded, page]);

  const height = paperDimensions(page).height;
  const renderedPages = pages.length > 0 ? pages : [[]];
  const normalizedHeaderFooter = useMemo(
    () => (headerFooter ? normalizeHeaderFooter(headerFooter) : null),
    [headerFooter],
  );
  const headerFooterGeometry = useMemo(() => {
    const dimensions = paperDimensions(page);
    return {
      top: 0,
      width: mmToPx(dimensions.width),
      height: mmToPx(dimensions.height),
      marginTop: mmToPx(page.margins.top),
      marginRight: mmToPx(page.margins.right),
      marginBottom: mmToPx(page.margins.bottom),
      marginLeft: mmToPx(page.margins.left),
    };
  }, [page]);
  const resolvedHeaderFooterInfo: HeaderFooterRenderInfo = headerFooterRenderInfo ?? {
    totalPages: renderedPages.length,
    info: {
      author: "Administrator",
      fileName: "Documents.docx",
      filePath: "/app/documents",
      title: "Documents",
    },
    styleRef: "Judul bab",
  };

  return (
    <div className={cn("paginated-document flex w-full flex-col items-center gap-4", className)}>
      <div
        ref={measureRef}
        aria-hidden="true"
        className="pointer-events-none absolute left-[-10000px] top-0 w-max opacity-0"
      >
        <DocumentView blocks={expanded} page={page} chrome={false} style={{ minHeight: 0 }} />
      </div>
      {renderedPages.map((pageBlocks, pageIndex) => (
        <DocumentView
          key={`${pageIndex}-${pageBlocks.length}`}
          blocks={pageBlocks}
          page={page}
          chrome={chrome}
          className="paginated-sheet"
          style={{ minHeight: `${height}mm`, ...style }}
          overlay={
            normalizedHeaderFooter ? (
              <HeaderFooterSheetMarks
                config={normalizedHeaderFooter}
                pageIndex={pageIndex}
                pageCount={Math.max(1, renderedPages.length)}
                geometry={headerFooterGeometry}
                renderInfo={resolvedHeaderFooterInfo}
                fontFamily={`'${page.fontFamily}', serif`}
                fontSize={`${Math.max(8, page.fontSize - 2)}pt`}
              />
            ) : undefined
          }
        />
      ))}
    </div>
  );
}
