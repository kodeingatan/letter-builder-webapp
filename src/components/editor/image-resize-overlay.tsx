"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import { getSelectedImagePos } from "./image-formatting";

interface ResizeRect {
  left: number;
  top: number;
  width: number;
  height: number;
  layoutWidth: number;
  layoutHeight: number;
}

const RESIZE_HANDLES = [
  { id: "nw", left: "0%", top: "0%", cursor: "nwse-resize", label: "kiri atas" },
  { id: "n", left: "50%", top: "0%", cursor: "ns-resize", label: "atas" },
  { id: "ne", left: "100%", top: "0%", cursor: "nesw-resize", label: "kanan atas" },
  { id: "e", left: "100%", top: "50%", cursor: "ew-resize", label: "kanan" },
  { id: "se", left: "100%", top: "100%", cursor: "nwse-resize", label: "kanan bawah" },
  { id: "s", left: "50%", top: "100%", cursor: "ns-resize", label: "bawah" },
  { id: "sw", left: "0%", top: "100%", cursor: "nesw-resize", label: "kiri bawah" },
  { id: "w", left: "0%", top: "50%", cursor: "ew-resize", label: "kiri" },
] as const;

const MIN_IMAGE_SIZE = 24;
const MAX_IMAGE_SIZE = 4000;

function findImageElement(editor: Editor): HTMLImageElement | null {
  const pos = getSelectedImagePos(editor);
  if (pos == null) return null;
  const dom = editor.view.nodeDOM(pos);
  if (dom instanceof HTMLImageElement) return dom;
  if (dom instanceof HTMLElement) return dom.querySelector("img");
  return null;
}

export function ImageResizeOverlay({ editor }: { editor: Editor }) {
  const [rect, setRect] = useState<ResizeRect | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  const measure = useCallback(() => {
    const image = findImageElement(editor);
    if (!image || !image.isConnected) {
      setRect((current) => (current === null ? current : null));
      return;
    }
    const box = image.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) {
      setRect((current) => (current === null ? current : null));
      return;
    }
    const next: ResizeRect = {
      left: box.left,
      top: box.top,
      width: box.width,
      height: box.height,
      layoutWidth: image.offsetWidth || Math.round(box.width),
      layoutHeight: image.offsetHeight || Math.round(box.height),
    };
    setRect((current) => {
      if (
        current &&
        Math.abs(current.left - next.left) < 0.5 &&
        Math.abs(current.top - next.top) < 0.5 &&
        Math.abs(current.width - next.width) < 0.5 &&
        Math.abs(current.height - next.height) < 0.5 &&
        current.layoutWidth === next.layoutWidth &&
        current.layoutHeight === next.layoutHeight
      ) {
        return current;
      }
      return next;
    });
  }, [editor]);

  useEffect(() => {
    measure();
    const initialFrame = requestAnimationFrame(measure);
    let raf = 0;
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") schedule();
    };
    editor.on("selectionUpdate", schedule);
    editor.on("transaction", schedule);
    editor.on("focus", schedule);
    editor.on("blur", schedule);
    document.addEventListener("scroll", schedule, true);
    window.addEventListener("resize", schedule);
    document.addEventListener("keydown", onKeyDown);
    const observer = new ResizeObserver(schedule);
    observer.observe(editor.view.dom);
    return () => {
      cancelAnimationFrame(initialFrame);
      cancelAnimationFrame(raf);
      editor.off("selectionUpdate", schedule);
      editor.off("transaction", schedule);
      editor.off("focus", schedule);
      editor.off("blur", schedule);
      document.removeEventListener("scroll", schedule, true);
      window.removeEventListener("resize", schedule);
      document.removeEventListener("keydown", onKeyDown);
      observer.disconnect();
    };
  }, [editor, measure]);

  useEffect(
    () => () => {
      dragCleanupRef.current?.();
      dragCleanupRef.current = null;
    },
    [],
  );

  const startDrag = (handleId: string, event: ReactMouseEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    if (!editor.isEditable) return;

    const pos = getSelectedImagePos(editor);
    if (pos == null) return;
    const node = editor.state.doc.nodeAt(pos);
    if (!node || node.type.name !== "image") return;
    const dom = editor.view.nodeDOM(pos);
    const image =
      dom instanceof HTMLImageElement
        ? dom
        : dom instanceof HTMLElement
          ? dom.querySelector("img")
          : null;
    if (!image) return;

    const box = image.getBoundingClientRect();
    let startWidth = image.offsetWidth;
    let startHeight = image.offsetHeight;
    if (!startWidth || !startHeight) {
      const naturalRatio =
        image.naturalWidth > 0 && image.naturalHeight > 0
          ? image.naturalWidth / image.naturalHeight
          : 1;
      startWidth = Number(node.attrs.width) || image.naturalWidth || 200;
      startHeight = Number(node.attrs.height) || Math.round(startWidth / naturalRatio) || 200;
    }
    const ratio = startWidth / Math.max(1, startHeight);
    const stage = editor.view.dom.closest<HTMLElement>(".rte-page-stage");
    const stageScale =
      stage && stage.offsetWidth > 0 ? stage.getBoundingClientRect().width / stage.offsetWidth : 0;
    const scaleX = stageScale > 0 ? stageScale : box.width / Math.max(1, startWidth);
    const scaleY = stageScale > 0 ? stageScale : box.height / Math.max(1, startHeight);
    const signX = handleId.includes("e") ? 1 : handleId.includes("w") ? -1 : 0;
    const signY = handleId.includes("s") ? 1 : handleId.includes("n") ? -1 : 0;
    const startX = event.clientX;
    const startY = event.clientY;
    const originalWidthStyle = image.style.width;
    const originalHeightStyle = image.style.height;
    const originalUserSelect = document.body.style.userSelect;
    const originalCursor = document.body.style.cursor;
    const cursor =
      signX && signY
        ? signX === signY
          ? "nwse-resize"
          : "nesw-resize"
        : signX
          ? "ew-resize"
          : "ns-resize";
    document.body.style.userSelect = "none";
    document.body.style.cursor = cursor;

    let latestWidth = Math.round(startWidth);
    let latestHeight = Math.round(startHeight);
    let finished = false;

    const updateOverlay = () => {
      const nextBox = image.getBoundingClientRect();
      setRect({
        left: nextBox.left,
        top: nextBox.top,
        width: nextBox.width,
        height: nextBox.height,
        layoutWidth: image.offsetWidth || Math.round(nextBox.width),
        layoutHeight: image.offsetHeight || Math.round(nextBox.height),
      });
    };

    const cleanup = () => {
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("blur", onCancel);
      document.body.style.userSelect = originalUserSelect;
      document.body.style.cursor = originalCursor;
      dragCleanupRef.current = null;
    };

    const restoreOriginal = () => {
      image.style.width = originalWidthStyle;
      image.style.height = originalHeightStyle;
    };

    const onMove = (moveEvent: MouseEvent) => {
      moveEvent.preventDefault();
      const dx = (moveEvent.clientX - startX) / (scaleX || 1);
      const dy = (moveEvent.clientY - startY) / (scaleY || 1);
      let nextWidth: number;
      if (signX && signY) {
        const widthByX = startWidth + signX * dx;
        const widthByY = (startHeight + signY * dy) * ratio;
        nextWidth =
          Math.abs(dx / startWidth) >= Math.abs(dy / startHeight) ? widthByX : widthByY;
      } else if (signX) {
        nextWidth = startWidth + signX * dx;
      } else {
        nextWidth = (startHeight + signY * dy) * ratio;
      }
      let width = Math.min(MAX_IMAGE_SIZE, Math.max(MIN_IMAGE_SIZE, nextWidth));
      let height = width / ratio;
      if (height > MAX_IMAGE_SIZE) {
        height = MAX_IMAGE_SIZE;
        width = height * ratio;
      }
      if (height < MIN_IMAGE_SIZE) {
        height = MIN_IMAGE_SIZE;
        width = height * ratio;
      }
      latestWidth = Math.round(width);
      latestHeight = Math.round(height);
      image.style.width = `${latestWidth}px`;
      image.style.height = `${latestHeight}px`;
      updateOverlay();
    };

    const onMouseUp = () => {
      if (finished) return;
      finished = true;
      cleanup();
      const changed =
        latestWidth !== Math.round(startWidth) || latestHeight !== Math.round(startHeight);
      if (!changed) {
        restoreOriginal();
        updateOverlay();
        return;
      }
      const currentNode = editor.state.doc.nodeAt(pos);
      if (!currentNode || currentNode.type.name !== "image") {
        restoreOriginal();
        updateOverlay();
        return;
      }
      const tr = editor.state.tr.setNodeMarkup(pos, undefined, {
        ...currentNode.attrs,
        width: latestWidth,
        height: latestHeight,
      });
      editor.view.dispatch(tr);
      requestAnimationFrame(measure);
    };

    const onCancel = () => {
      if (finished) return;
      finished = true;
      cleanup();
      restoreOriginal();
      updateOverlay();
    };

    const onKeyDown = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === "Escape") {
        keyEvent.preventDefault();
        onCancel();
      }
    };

    dragCleanupRef.current = onCancel;
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("blur", onCancel);
  };

  if (!rect || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="pointer-events-none fixed select-none"
      style={{
        left: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
        zIndex: 9000,
      }}
      data-image-resize-overlay="true"
    >
      <div className="absolute inset-0 border border-brand/80" aria-hidden="true" />
      {RESIZE_HANDLES.map((handle) => (
        <div
          key={handle.id}
          role="presentation"
          title={`Tarik untuk mengubah ukuran gambar (${handle.label})`}
          data-image-resize-handle={handle.id}
          onMouseDown={(event) => startDrag(handle.id, event)}
          className="pointer-events-auto absolute h-2.5 w-2.5 rounded-[2px] border border-brand bg-white shadow-[0_1px_3px_rgba(0,0,0,0.25)] transition-colors hover:bg-brand"
          style={{
            left: handle.left,
            top: handle.top,
            transform: "translate(-50%, -50%)",
            cursor: handle.cursor,
          }}
        />
      ))}
      <div className="pointer-events-none absolute left-1/2 top-full mt-1.5 -translate-x-1/2 whitespace-nowrap rounded-[4px] border border-line bg-canvas/95 px-1.5 py-0.5 text-[10px] font-medium text-ink shadow-float">
        {rect.layoutWidth} × {rect.layoutHeight} px
      </div>
    </div>,
    document.body,
  );
}
