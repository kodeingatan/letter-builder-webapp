"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./button";

const SIZES = {
  sm: "max-w-[420px]",
  md: "max-w-[520px]",
  lg: "max-w-[680px]",
  xl: "max-w-[840px]",
} as const;

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  size?: keyof typeof SIZES;
  className?: string;
  hideClose?: boolean;
  fullscreen?: boolean;
  headerActions?: ReactNode;
}

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
  className,
  hideClose,
  fullscreen = false,
  headerActions,
}: DialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    // Only take focus when nothing inside the dialog already has it. Without
    // this guard the timer would steal focus from an autoFocus field, and any
    // parent re-render (e.g. typing) would re-run the effect and blur the input.
    const timer = window.setTimeout(() => {
      const panel = panelRef.current;
      if (panel && !panel.contains(document.activeElement)) panel.focus();
    }, 20);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      window.clearTimeout(timer);
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  return createPortal(
    <div
      className={cn(
        "fixed inset-0 z-50 flex justify-center",
        fullscreen
          ? "items-stretch overflow-hidden p-0"
          : "items-start overflow-y-auto p-4 sm:items-center sm:p-6",
      )}
    >
      <button
        type="button"
        aria-label="Tutup dialog"
        onClick={onClose}
        className="fixed inset-0 cursor-default bg-black/25 backdrop-blur-[1.5px] animate-fade"
        tabIndex={-1}
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        tabIndex={-1}
        className={cn(
          "relative z-10 w-full border border-line bg-canvas shadow-[var(--shadow-deep)] animate-in focus:outline-none",
          fullscreen
            ? "flex h-full max-w-none flex-col rounded-none border-0 shadow-none"
            : cn("rounded-[12px]", SIZES[size]),
          className,
        )}
      >
        <div
          className={cn(
            "flex items-start justify-between gap-4 px-5",
            fullscreen ? "shrink-0 border-b border-line py-3" : "pt-4",
          )}
        >
          <div className="min-w-0">
            <h2 id={titleId} className="text-[15px] font-semibold tracking-[-0.01em] text-ink">
              {title}
            </h2>
            {description ? (
              <p id={descriptionId} className="mt-1 text-[12.5px] leading-relaxed text-muted">
                {description}
              </p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {headerActions}
            {hideClose ? null : (
              <button
                type="button"
                onClick={onClose}
                aria-label="Tutup"
                className="-mr-1 rounded-[4px] p-1 text-faint transition-colors hover:bg-warm hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
        {children ? (
          <div
            className={cn(
              "px-5 py-4",
              fullscreen ? "min-h-0 flex-1 overflow-y-auto" : undefined,
            )}
          >
            {children}
          </div>
        ) : null}
        {footer ? (
          <div
            className={cn(
              "flex flex-wrap items-center justify-end gap-2 border-t border-line px-5 py-3",
              fullscreen ? "shrink-0" : undefined,
            )}
          >
            {footer}
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = "Konfirmasi",
  cancelLabel = "Batal",
  destructive,
  loading,
  onConfirm,
  onClose,
}: ConfirmDialogProps) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </Button>
          <Button
            variant={destructive ? "danger" : "primary"}
            onClick={onConfirm}
            loading={loading}
          >
            {confirmLabel}
          </Button>
        </>
      }
    />
  );
}
