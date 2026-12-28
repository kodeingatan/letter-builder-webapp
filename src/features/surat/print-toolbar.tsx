"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ArrowLeft, Printer } from "lucide-react";

export function PrintToolbar({
  title,
  subtitle,
  backHref,
  autoPrint = false,
}: {
  title: string;
  subtitle?: string;
  backHref: string;
  autoPrint?: boolean;
}) {
  useEffect(() => {
    if (!autoPrint) return;
    let cancelled = false;
    let timer = 0;
    const trigger = () => {
      if (cancelled) return;
      timer = window.setTimeout(() => {
        if (!cancelled) window.print();
      }, 700);
    };
    if (document.fonts?.ready) {
      document.fonts.ready.then(trigger).catch(trigger);
    } else {
      trigger();
    }
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [autoPrint]);

  return (
    <div className="no-print sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b border-line bg-canvas/95 px-4 py-2 backdrop-blur">
      <Link
        href={backHref}
        className="inline-flex h-8 items-center gap-1.5 rounded-[5px] border border-line px-2 text-[12.5px] font-medium text-muted transition-colors hover:bg-warm hover:text-ink"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        Kembali
      </Link>
      <div className="min-w-0">
        <p className="truncate text-[12.5px] font-semibold text-ink">{title}</p>
        {subtitle ? <p className="truncate text-[10.5px] text-faint">{subtitle}</p> : null}
      </div>
      <button
        type="button"
        onClick={() => window.print()}
        className="ml-auto inline-flex h-8 items-center gap-1.5 rounded-[5px] bg-brand px-3 text-[12.5px] font-medium text-white transition-colors hover:bg-brand-strong"
      >
        <Printer className="h-3.5 w-3.5" />
        Cetak / Simpan PDF
      </button>
    </div>
  );
}
