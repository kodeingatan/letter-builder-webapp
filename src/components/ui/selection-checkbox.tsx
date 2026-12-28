"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { Check, Minus } from "lucide-react";
import { cn } from "@/lib/utils";

export function SelectionCheckbox({
  checked,
  indeterminate = false,
  disabled = false,
  onChange,
  ariaLabel,
  title,
  label,
  className,
}: {
  checked: boolean;
  indeterminate?: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel: string;
  title?: string;
  label?: ReactNode;
  className?: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (inputRef.current) inputRef.current.indeterminate = indeterminate && !checked;
  }, [indeterminate, checked]);

  const active = checked || indeterminate;

  return (
    <label
      className={cn(
        "group/select-checkbox inline-flex select-none items-center gap-2",
        disabled ? "cursor-not-allowed" : "cursor-pointer",
        className,
      )}
      title={title}
      onClick={(event) => event.stopPropagation()}
    >
      <input
        ref={inputRef}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        onChange={(event) => onChange(event.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        className={cn(
          "flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border text-white transition-[background-color,border-color,box-shadow,transform] duration-150",
          "peer-focus-visible:ring-2 peer-focus-visible:ring-brand/30 peer-focus-visible:ring-offset-1",
          active
            ? "border-brand bg-brand shadow-[0_1px_2px_rgba(0,117,222,0.25)]"
            : "border-line-strong bg-canvas shadow-[inset_0_1px_1px_rgba(0,0,0,0.04)]",
          !disabled && !active && "group-hover/select-checkbox:border-brand/70 group-hover/select-checkbox:bg-brand-soft/50",
          !disabled && active && "group-hover/select-checkbox:border-brand-strong group-hover/select-checkbox:bg-brand-strong",
          disabled ? "opacity-40" : "active:scale-95",
        )}
      >
        {indeterminate && !checked ? (
          <Minus className="h-3 w-3 stroke-[2.75]" />
        ) : (
          <Check
            className={cn(
              "h-3 w-3 stroke-[2.75] transition-transform duration-150",
              checked ? "scale-100" : "scale-50 opacity-0",
            )}
          />
        )}
      </span>
      {label ? (
        <span className={cn("min-w-0 leading-none", disabled && "opacity-55")}>{label}</span>
      ) : null}
    </label>
  );
}
