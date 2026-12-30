"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ChangeEvent,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import {
  AlignCenter,
  AlignCenterVertical,
  AlignEndVertical,
  AlignLeft,
  AlignRight,
  AlignStartVertical,
  ArrowDown,
  ArrowUp,
  BoxSelect,
  Check,
  ChevronDown,
  Circle,
  Crop,
  Diamond,
  Eraser,
  Eye,
  EyeOff,
  FileImage,
  FlipHorizontal2,
  FlipVertical2,
  Group,
  Hexagon,
  ImageIcon,
  Layers,
  LayoutGrid,
  Loader2,
  Lock,
  Maximize2,
  Move,
  Palette,
  RefreshCw,
  Replace,
  RotateCcw,
  RotateCw,
  Save,
  Scaling,
  Scissors,
  SlidersHorizontal,
  Sparkles,
  Square,
  SquareDashed,
  Sun,
  Trash2,
  Triangle,
  Ungroup,
  Unlock,
  Wand2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import {
  IMAGE_ARTISTIC_EFFECTS,
  IMAGE_BORDER_STYLES,
  IMAGE_COLOR_EFFECTS,
  IMAGE_FORMATTING_DEFAULTS,
  IMAGE_PICTURE_STYLES,
  IMAGE_WRAP_MODES,
  getSelectedImagePos,
  normalizeImageAttrs,
  readDefaultImageLayout,
  saveDefaultImageLayout,
  type ImageAlign,
  type ImageArtisticEffect,
  type ImageAttrs,
  type ImageBorderStyle,
  type ImageColorEffect,
  type ImagePictureStyle,
  type ImagePosition,
  type ImageShape,
  type ImageValign,
  type ImageWrapMode,
} from "./image-formatting";
import {
  applyArtisticEffect,
  compressImage,
  cropImage,
  estimateDataUrlBytes,
  formatBytes,
  removeBackground,
} from "./image-processing";

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

type PopoverKey =
  | "corrections"
  | "color"
  | "artistic"
  | "compression"
  | "pictureStyles"
  | "position"
  | "wrap"
  | "align"
  | "border";

interface PopoverState {
  key: PopoverKey;
  top: number;
  left: number;
  width: number;
}

interface ImageToolbarPanelProps {
  editor: Editor | null;
  attrs: ImageAttrs;
}

interface LayoutDraft {
  width: number | null;
  height: number | null;
  align: ImageAlign;
  valign: ImageValign;
  wrap: ImageWrapMode;
  wrapSide: "left" | "right";
  wrapDistance: number;
  position: ImagePosition;
}

interface CompressionPreview {
  dataUrl: string;
  width: number;
  height: number;
  bytes: number;
  quality: number;
  maxDimension: number;
  source: string;
}

interface PaneImage {
  pos: number;
  attrs: ImageAttrs;
}

const COLOR_EFFECT_LABELS: Record<ImageColorEffect, string> = {
  none: "Tanpa efek warna",
  grayscale: "Hitam putih",
  sepia: "Sepia",
  cool: "Dingin",
  warm: "Hangat",
  vintage: "Vintage",
  dramatic: "Dramatis",
};

const ARTISTIC_LABELS: Record<ImageArtisticEffect, string> = {
  none: "Tidak ada",
  sketch: "Sketsa Pensil",
  watercolor: "Cat Air",
  mosaic: "Mosaik",
  posterize: "Poster",
};

const PICTURE_STYLE_LABELS: Record<ImagePictureStyle, string> = {
  none: "Tanpa gaya",
  rounded: "Sudut membulat",
  shadow: "Bayangan",
  glow: "Glow",
  reflection: "Refleksi",
  bevel: "Bevel",
  threeD: "3D",
  oval: "Oval",
  circle: "Lingkaran",
  polaroid: "Polaroid",
  frame: "Bingkai",
  outline: "Garis luar",
};

const SHAPE_LABELS: Record<ImageShape, string> = {
  rectangle: "Persegi panjang",
  rounded: "Sudut membulat",
  circle: "Lingkaran",
  oval: "Oval",
  diamond: "Berlian",
  hexagon: "Segi enam",
  triangle: "Segitiga",
};

const WRAP_LABELS: Record<ImageWrapMode, string> = {
  inline: "Sejajar teks",
  square: "Kotak",
  tight: "Rapat",
  through: "Menembus",
  topBottom: "Atas dan bawah",
  behind: "Di belakang teks",
  front: "Di depan teks",
};

const BORDER_STYLE_LABELS: Record<ImageBorderStyle, string> = {
  solid: "Garis penuh",
  dashed: "Putus-putus",
  dotted: "Titik-titik",
  double: "Garis ganda",
};

const POSITION_OPTIONS: Array<{ value: ImagePosition; label: string }> = [
  { value: "top-left", label: "Kiri atas" },
  { value: "top-center", label: "Tengah atas" },
  { value: "top-right", label: "Kanan atas" },
  { value: "middle-left", label: "Kiri tengah" },
  { value: "middle-center", label: "Tengah" },
  { value: "middle-right", label: "Kanan tengah" },
  { value: "bottom-left", label: "Kiri bawah" },
  { value: "bottom-center", label: "Tengah bawah" },
  { value: "bottom-right", label: "Kanan bawah" },
];

const CHECKERBOARD_STYLE: CSSProperties = {
  backgroundImage:
    "linear-gradient(45deg, #f1ede6 25%, transparent 25%), linear-gradient(-45deg, #f1ede6 25%, transparent 25%), linear-gradient(45deg, transparent 75%, #f1ede6 75%), linear-gradient(-45deg, transparent 75%, #f1ede6 75%)",
  backgroundSize: "16px 16px",
  backgroundPosition: "0 0, 0 8px, 8px -8px, -8px 0px",
};

function clampDimension(value: number): number {
  return Math.max(16, Math.min(4000, Math.round(value)));
}

function parseDimension(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const numeric = Number(trimmed);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  return clampDimension(numeric);
}

function pictureStylePreview(style: ImagePictureStyle): CSSProperties {
  const base: CSSProperties = {
    width: 28,
    height: 22,
    display: "block",
    background: "linear-gradient(135deg, #8ec5fc 0%, #a6d8ff 45%, #e0c3fc 100%)",
    borderRadius: 2,
  };
  if (style === "rounded") return { ...base, borderRadius: 7 };
  if (style === "shadow") return { ...base, boxShadow: "0 4px 6px rgba(0,0,0,0.28)" };
  if (style === "glow") return { ...base, boxShadow: "0 0 7px 2px rgba(0,117,222,0.65)" };
  if (style === "reflection") {
    return {
      ...base,
      boxShadow: "0 5px 0 rgba(142,197,252,0.35), 0 9px 0 rgba(224,195,252,0.25)",
    };
  }
  if (style === "bevel") {
    return {
      ...base,
      boxShadow:
        "inset 3px 3px 5px rgba(255,255,255,0.75), inset -3px -3px 5px rgba(0,0,0,0.35)",
    };
  }
  if (style === "threeD") {
    return {
      ...base,
      transform: "perspective(70px) rotateY(-18deg) rotateX(8deg)",
      boxShadow: "5px 5px 8px rgba(0,0,0,0.28)",
    };
  }
  if (style === "oval") return { ...base, height: 18, borderRadius: "50%" };
  if (style === "circle") return { ...base, width: 22, height: 22, borderRadius: "50%" };
  if (style === "polaroid") {
    return {
      ...base,
      width: 26,
      height: 20,
      borderRadius: 0,
      border: "3px solid #ffffff",
      borderBottomWidth: "8px",
      boxShadow: "0 3px 5px rgba(0,0,0,0.22)",
    };
  }
  if (style === "frame") {
    return {
      ...base,
      borderRadius: 0,
      border: "3px solid #ffffff",
      outline: "1px solid rgba(0,0,0,0.25)",
      boxShadow: "0 2px 4px rgba(0,0,0,0.18)",
    };
  }
  if (style === "outline") {
    return { ...base, border: "2px solid #2f2a24", boxShadow: "0 2px 4px rgba(0,0,0,0.18)" };
  }
  return base;
}

function shapeIcon(shape: ImageShape, className: string) {
  if (shape === "circle") return <Circle className={className} />;
  if (shape === "diamond") return <Diamond className={className} />;
  if (shape === "hexagon") return <Hexagon className={className} />;
  if (shape === "triangle") return <Triangle className={className} />;
  return <Square className={className} />;
}

function ToolButton({
  title,
  active,
  disabled,
  onClick,
  children,
  className,
  ariaLabel,
}: {
  title: string;
  active?: boolean;
  disabled?: boolean;
  onClick?: (event: ReactMouseEvent<HTMLButtonElement>) => void;
  children: ReactNode;
  className?: string;
  ariaLabel?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={ariaLabel ?? title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        "flex h-7 select-none items-center justify-center gap-1 rounded-[4px] px-1.5 text-[11px] text-muted transition-colors hover:bg-warm hover:text-ink disabled:pointer-events-none disabled:opacity-40",
        active && "bg-[#e6f2fc] text-[#005bab] hover:bg-[#d9ecfb] hover:text-[#005bab]",
        className,
      )}
    >
      {children}
    </button>
  );
}

function PopoverButton({
  active,
  disabled,
  onClick,
  children,
  className,
}: {
  active?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  children: ReactNode;
  className?: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        "flex items-center gap-1.5 rounded-[4px] px-2 py-1.5 text-left text-[11.5px] text-ink transition-colors hover:bg-warm disabled:pointer-events-none disabled:opacity-45",
        active && "bg-[#e6f2fc] text-[#005bab]",
        className,
      )}
    >
      {children}
    </button>
  );
}

function RibbonGroup({ children }: { children: ReactNode }) {
  return (
    <>
      <div className="flex flex-wrap items-center gap-0.5">{children}</div>
      <span className="mx-0.5 h-5 w-px shrink-0 bg-line last:hidden" aria-hidden="true" />
    </>
  );
}

function SliderRow({
  label,
  value,
  min,
  max,
  step = 1,
  suffix,
  disabled,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-[11px] text-muted">
      <span className="flex items-center justify-between gap-2">
        <span>{label}</span>
        <span className="tabular-nums text-ink">
          {value}
          {suffix ?? ""}
        </span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.target.value))}
        className="h-4 w-full accent-[#0075de] disabled:opacity-40"
      />
    </label>
  );
}

function SegmentedButtons<T extends string>({
  value,
  options,
  onChange,
  columns = 2,
}: {
  value: T;
  options: Array<{ value: T; label: string; icon?: ReactNode }>;
  onChange: (value: T) => void;
  columns?: number;
}) {
  return (
    <div
      className="grid gap-1"
      style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onChange(option.value)}
          className={cn(
            "flex min-h-[28px] items-center justify-center gap-1 rounded-[4px] border border-line px-1.5 py-1 text-[11px] text-muted transition-colors hover:bg-warm hover:text-ink",
            value === option.value && "border-[#9fcaf0] bg-[#e6f2fc] text-[#005bab]",
          )}
        >
          {option.icon}
          <span className="truncate">{option.label}</span>
        </button>
      ))}
    </div>
  );
}

function PopoverTitle({ children }: { children: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2 text-[12px] font-semibold text-ink">
      {children}
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 py-1 text-[11.5px] text-ink">
      <span>{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="h-3.5 w-3.5 accent-[#0075de]"
      />
    </label>
  );
}

export function ImageToolbarPanel({ editor, attrs }: ImageToolbarPanelProps) {
  const [popover, setPopover] = useState<PopoverState | null>(null);
  const [status, setStatus] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const [widthDraft, setWidthDraft] = useState(attrs.width != null ? String(attrs.width) : "");
  const [heightDraft, setHeightDraft] = useState(attrs.height != null ? String(attrs.height) : "");
  const [lockAspect, setLockAspect] = useState(true);
  const [aspectRatio, setAspectRatio] = useState<number | null>(null);

  const [bgOpen, setBgOpen] = useState(false);
  const [bgMode, setBgMode] = useState<"auto" | "color">("auto");
  const [bgTolerance, setBgTolerance] = useState(18);
  const [bgColor, setBgColor] = useState("#ffffff");

  const [cropOpen, setCropOpen] = useState(false);
  const [cropTop, setCropTop] = useState(0);
  const [cropRight, setCropRight] = useState(0);
  const [cropBottom, setCropBottom] = useState(0);
  const [cropLeft, setCropLeft] = useState(0);

  const [layoutOpen, setLayoutOpen] = useState(false);
  const [layoutDraft, setLayoutDraft] = useState<LayoutDraft>({
    width: IMAGE_FORMATTING_DEFAULTS.width,
    height: IMAGE_FORMATTING_DEFAULTS.height,
    align: IMAGE_FORMATTING_DEFAULTS.align,
    valign: IMAGE_FORMATTING_DEFAULTS.valign,
    wrap: IMAGE_FORMATTING_DEFAULTS.wrap,
    wrapSide: IMAGE_FORMATTING_DEFAULTS.wrapSide,
    wrapDistance: IMAGE_FORMATTING_DEFAULTS.wrapDistance,
    position: IMAGE_FORMATTING_DEFAULTS.position,
  });

  const [paneOpen, setPaneOpen] = useState(false);
  const [paneItems, setPaneItems] = useState<PaneImage[]>([]);

  const [compressQuality, setCompressQuality] = useState(80);
  const [compressMax, setCompressMax] = useState(1600);
  const [compressPreview, setCompressPreview] = useState<CompressionPreview | null>(null);
  const [compressBusy, setCompressBusy] = useState(false);

  useEffect(() => {
    setWidthDraft(attrs.width != null ? String(attrs.width) : "");
    setHeightDraft(attrs.height != null ? String(attrs.height) : "");
  }, [attrs.width, attrs.height]);

  useEffect(() => {
    let cancelled = false;
    setAspectRatio(null);
    if (!attrs.src) return;
    const image = new Image();
    image.onload = () => {
      if (cancelled) return;
      if (image.naturalWidth > 0 && image.naturalHeight > 0) {
        setAspectRatio(image.naturalWidth / image.naturalHeight);
      }
    };
    image.src = attrs.src;
    return () => {
      cancelled = true;
    };
  }, [attrs.src]);

  useEffect(() => {
    if (!status) return;
    const timer = window.setTimeout(() => setStatus(null), 4500);
    return () => window.clearTimeout(timer);
  }, [status]);

  useEffect(() => {
    if (!popover) return;
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (popoverRef.current?.contains(target)) return;
      if (triggerRef.current?.contains(target)) return;
      setPopover(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPopover(null);
    };
    const onScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && popoverRef.current?.contains(target)) return;
      setPopover(null);
    };
    const onResize = () => setPopover(null);
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", onResize);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", onResize);
    };
  }, [popover]);

  const buildLayoutDraft = useCallback((): LayoutDraft => {
    const saved = readDefaultImageLayout();
    const hasSaved = Object.keys(saved).length > 0;
    const merged = normalizeImageAttrs(
      hasSaved
        ? ({ ...IMAGE_FORMATTING_DEFAULTS, ...saved } as Record<string, unknown>)
        : ({ ...attrs, ...saved } as Record<string, unknown>),
    );
    return {
      width: merged.width,
      height: merged.height,
      align: merged.align,
      valign: merged.valign,
      wrap: merged.wrap,
      wrapSide: merged.wrapSide,
      wrapDistance: merged.wrapDistance,
      position: merged.position,
    };
  }, [attrs]);

  useEffect(() => {
    if (layoutOpen) setLayoutDraft(buildLayoutDraft());
  }, [layoutOpen, buildLayoutDraft]);

  const collectImages = useCallback((): PaneImage[] => {
    if (!editor) return [];
    const result: PaneImage[] = [];
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name !== "image") return true;
      result.push({
        pos,
        attrs: normalizeImageAttrs(node.attrs as Record<string, unknown>),
      });
      return true;
    });
    return result;
  }, [editor]);

  const refreshPane = useCallback(() => {
    setPaneItems(collectImages());
  }, [collectImages]);

  useEffect(() => {
    if (!paneOpen || !editor) return;
    refreshPane();
    const handler = () => refreshPane();
    editor.on("transaction", handler);
    return () => {
      editor.off("transaction", handler);
    };
  }, [paneOpen, editor, refreshPane]);

  useEffect(() => {
    if (popover?.key !== "compression" || !attrs.src) return;
    let cancelled = false;
    setCompressBusy(true);
    setCompressPreview(null);
    const timer = window.setTimeout(() => {
      void compressImage(attrs.src, {
        quality: compressQuality / 100,
        maxDimension: compressMax,
      })
        .then((result) => {
          if (cancelled) return;
          setCompressPreview({
            dataUrl: result.dataUrl,
            width: result.width,
            height: result.height,
            bytes: estimateDataUrlBytes(result.dataUrl),
            quality: compressQuality,
            maxDimension: compressMax,
            source: attrs.src,
          });
        })
        .catch((error: unknown) => {
          if (cancelled) return;
          setCompressPreview(null);
          setStatus({
            tone: "error",
            text: error instanceof Error ? error.message : "Gagal menghitung perkiraan kompresi.",
          });
        })
        .finally(() => {
          if (!cancelled) setCompressBusy(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [popover?.key, attrs.src, compressQuality, compressMax]);

  const patchImage = useCallback(
    (patch: Partial<ImageAttrs>, options?: { propagateGroup?: boolean }) => {
      if (!editor) return;
      const tr = editor.state.tr;
      const positions: number[] = [];
      if (options?.propagateGroup && attrs.groupId) {
        editor.state.doc.descendants((node, pos) => {
          if (node.type.name === "image" && node.attrs.groupId === attrs.groupId) {
            positions.push(pos);
          }
          return true;
        });
      } else {
        const pos = getSelectedImagePos(editor);
        if (pos != null) positions.push(pos);
      }
      for (const pos of positions) {
        const node = editor.state.doc.nodeAt(pos);
        if (!node || node.type.name !== "image") continue;
        tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...patch });
      }
      if (tr.docChanged) editor.view.dispatch(tr);
    },
    [editor, attrs.groupId],
  );

  const updateStyle = useCallback(
    (patch: Partial<ImageAttrs>) => patchImage(patch, { propagateGroup: true }),
    [patchImage],
  );

  const applyPatchAtPos = useCallback(
    (pos: number, patch: Partial<ImageAttrs>, expectedSrc?: string): boolean => {
      if (!editor) return false;
      const node = editor.state.doc.nodeAt(pos);
      if (!node || node.type.name !== "image") return false;
      if (expectedSrc !== undefined && node.attrs.src !== expectedSrc) return false;
      const tr = editor.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, ...patch });
      editor.view.dispatch(tr);
      return true;
    },
    [editor],
  );

  const runAsync = async (label: string, task: () => Promise<void>) => {
    setBusy(label);
    setStatus(null);
    try {
      await task();
    } catch (error) {
      setStatus({
        tone: "error",
        text: error instanceof Error ? error.message : "Terjadi kesalahan saat memproses gambar.",
      });
    } finally {
      setBusy(null);
    }
  };

  const openPopover = (key: PopoverKey, event: ReactMouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    if (popover?.key === key) {
      setPopover(null);
      return;
    }
    setStatus(null);
    const rect = event.currentTarget.getBoundingClientRect();
    const width = key === "compression" || key === "pictureStyles" ? 336 : 320;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const top = rect.bottom + 6;
    triggerRef.current = event.currentTarget;
    setPopover({ key, top, left, width });
  };

  const closePopover = () => setPopover(null);

  const onWidthChange = (value: string) => {
    setWidthDraft(value);
    if (!lockAspect || !aspectRatio) return;
    const numeric = Number(value);
    if (!value.trim() || !Number.isFinite(numeric) || numeric <= 0) return;
    setHeightDraft(String(clampDimension(numeric / aspectRatio)));
  };

  const onHeightChange = (value: string) => {
    setHeightDraft(value);
    if (!lockAspect || !aspectRatio) return;
    const numeric = Number(value);
    if (!value.trim() || !Number.isFinite(numeric) || numeric <= 0) return;
    setWidthDraft(String(clampDimension(numeric * aspectRatio)));
  };

  const applySize = () => {
    if (!editor) return;
    const width = parseDimension(widthDraft);
    const height = parseDimension(heightDraft);
    if (width === (attrs.width ?? null) && height === (attrs.height ?? null)) return;
    patchImage({ width, height });
  };

  const hasPendingSize = (): boolean => {
    const currentWidth = attrs.width != null ? String(attrs.width) : "";
    const currentHeight = attrs.height != null ? String(attrs.height) : "";
    return widthDraft.trim() !== currentWidth || heightDraft.trim() !== currentHeight;
  };

  const resetSize = () => {
    setWidthDraft("");
    setHeightDraft("");
    patchImage({ width: null, height: null });
  };

  const setAlt = () => {
    if (!editor) return;
    const previous = String(attrs.alt ?? "");
    const input = window.prompt("Masukkan teks alternatif gambar:", previous);
    if (input === null) return;
    patchImage({ alt: input.trim() || null });
  };

  const resetPicture = () => {
    const d = IMAGE_FORMATTING_DEFAULTS;
    patchImage({
      src: attrs.originalSrc ?? attrs.src,
      originalSrc: null,
      effectBaseSrc: null,
      artisticEffect: "none",
      width: null,
      height: null,
      align: d.align,
      valign: d.valign,
      rotate: d.rotate,
      flipH: d.flipH,
      flipV: d.flipV,
      opacity: d.opacity,
      borderWidth: d.borderWidth,
      borderStyle: d.borderStyle,
      borderColor: d.borderColor,
      rounded: d.rounded,
      shadow: d.shadow,
      reflection: d.reflection,
      glow: d.glow,
      softEdges: d.softEdges,
      bevel: d.bevel,
      rotate3d: d.rotate3d,
      pictureStyle: d.pictureStyle,
      shape: d.shape,
      brightness: d.brightness,
      contrast: d.contrast,
      saturation: d.saturation,
      temperature: d.temperature,
      colorEffect: d.colorEffect,
      sharpness: d.sharpness,
      wrap: d.wrap,
      wrapSide: d.wrapSide,
      wrapDistance: d.wrapDistance,
      position: d.position,
      zIndex: d.zIndex,
      hidden: false,
      fixedPosition: d.fixedPosition,
    });
    setPopover(null);
    setStatus({ tone: "success", text: "Format gambar direset." });
  };

  const rotateBy = (delta: number) => {
    patchImage(
      { rotate: (((attrs.rotate + delta) % 360) + 360) % 360 },
      { propagateGroup: true },
    );
  };

  const onReplaceFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !editor) return;
    if (!file.type.startsWith("image/")) {
      setStatus({ tone: "error", text: "File harus berupa gambar." });
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setStatus({ tone: "error", text: "Ukuran gambar maksimal 2 MB." });
      return;
    }
    const pos = getSelectedImagePos(editor);
    if (pos == null) return;
    const sourceSrc = attrs.src;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") return;
      const ok = applyPatchAtPos(
        pos,
        {
          src: reader.result,
          originalSrc: reader.result,
          effectBaseSrc: null,
          artisticEffect: "none",
        },
        sourceSrc,
      );
      if (!ok) {
        setStatus({ tone: "error", text: "Gambar berubah saat file dibaca." });
        return;
      }
      setStatus({ tone: "success", text: "Gambar berhasil diganti." });
    };
    reader.onerror = () => setStatus({ tone: "error", text: "File gambar gagal dibaca." });
    reader.readAsDataURL(file);
  };

  const handleArtistic = (effect: ImageArtisticEffect) => {
    if (!editor) return;
    const pos = getSelectedImagePos(editor);
    if (pos == null) return;
    const sourceSrc = attrs.src;
    if (effect === "none") {
      const base = attrs.effectBaseSrc ?? attrs.originalSrc ?? attrs.src;
      if (!applyPatchAtPos(pos, { src: base, artisticEffect: "none" }, sourceSrc)) {
        setStatus({ tone: "error", text: "Gambar berubah saat memproses efek." });
        return;
      }
      closePopover();
      return;
    }
    const base = attrs.effectBaseSrc ?? attrs.originalSrc ?? attrs.src;
    void runAsync(`artistic-${effect}`, async () => {
      const result = await applyArtisticEffect(base, effect);
      const ok = applyPatchAtPos(
        pos,
        {
          src: result,
          originalSrc: attrs.originalSrc ?? sourceSrc,
          effectBaseSrc: base,
          artisticEffect: effect,
        },
        sourceSrc,
      );
      if (!ok) throw new Error("Gambar berubah saat memproses efek.");
      closePopover();
      setStatus({
        tone: "success",
        text: `Efek ${ARTISTIC_LABELS[effect]} diterapkan.`,
      });
    });
  };

  const handleRemoveBackground = () => {
    if (!editor) return;
    const pos = getSelectedImagePos(editor);
    if (pos == null) return;
    const sourceSrc = attrs.src;
    void runAsync("background", async () => {
      const result = await removeBackground(sourceSrc, {
        mode: bgMode,
        tolerance: bgTolerance,
        color: bgColor,
      });
      const ok = applyPatchAtPos(
        pos,
        {
          src: result,
          originalSrc: attrs.originalSrc ?? sourceSrc,
          effectBaseSrc: result,
          artisticEffect: "none",
        },
        sourceSrc,
      );
      if (!ok) throw new Error("Gambar berubah saat memproses latar belakang.");
      setBgOpen(false);
      setStatus({ tone: "success", text: "Latar belakang gambar dihapus." });
    });
  };

  const handleCrop = () => {
    if (!editor) return;
    const pos = getSelectedImagePos(editor);
    if (pos == null) return;
    const sourceSrc = attrs.src;
    void runAsync("crop", async () => {
      const result = await cropImage(sourceSrc, {
        top: cropTop,
        right: cropRight,
        bottom: cropBottom,
        left: cropLeft,
      });
      const ok = applyPatchAtPos(
        pos,
        {
          src: result,
          originalSrc: attrs.originalSrc ?? sourceSrc,
          effectBaseSrc: result,
          artisticEffect: "none",
          width: null,
          height: null,
        },
        sourceSrc,
      );
      if (!ok) throw new Error("Gambar berubah saat dipotong.");
      setCropOpen(false);
      setCropTop(0);
      setCropRight(0);
      setCropBottom(0);
      setCropLeft(0);
      setStatus({ tone: "success", text: "Gambar berhasil dipotong." });
    });
  };

  const handleCompress = () => {
    if (!editor) return;
    const pos = getSelectedImagePos(editor);
    if (pos == null) return;
    const sourceSrc = attrs.src;
    void runAsync("compress", async () => {
      const cached =
        compressPreview &&
        compressPreview.source === sourceSrc &&
        compressPreview.quality === compressQuality &&
        compressPreview.maxDimension === compressMax
          ? compressPreview
          : null;
      const result =
        cached ??
        (await compressImage(sourceSrc, {
          quality: compressQuality / 100,
          maxDimension: compressMax,
        }));
      const dataUrl = cached ? cached.dataUrl : result.dataUrl;
      const ok = applyPatchAtPos(
        pos,
        {
          src: dataUrl,
          originalSrc: attrs.originalSrc ?? sourceSrc,
          effectBaseSrc: dataUrl,
          artisticEffect: "none",
        },
        sourceSrc,
      );
      if (!ok) throw new Error("Gambar berubah saat dikompres.");
      closePopover();
      setStatus({
        tone: "success",
        text: `Gambar dikompres menjadi ${formatBytes(estimateDataUrlBytes(dataUrl))}.`,
      });
    });
  };

  const collectAll = () => collectImages();

  const moveLayer = (direction: "front" | "back" | "forward" | "backward") => {
    const items = collectAll();
    const currentPos = editor ? getSelectedImagePos(editor) : null;
    const current = items.find((item) => item.pos === currentPos);
    if (!current) return;
    const zValues = items.map((item) => item.attrs.zIndex);
    let next = current.attrs.zIndex;
    if (direction === "front") next = Math.max(...zValues) + 1;
    else if (direction === "back") next = Math.min(...zValues) - 1;
    else if (direction === "forward") next = current.attrs.zIndex + 1;
    else next = current.attrs.zIndex - 1;
    next = Math.max(-999, Math.min(999, next));
    patchImage({ zIndex: next });
  };

  const toggleGroup = () => {
    if (!editor) return;
    if (attrs.groupId) {
      const items = collectAll().filter((item) => item.attrs.groupId === attrs.groupId);
      const tr = editor.state.tr;
      for (const item of items) {
        const node = editor.state.doc.nodeAt(item.pos);
        if (!node || node.type.name !== "image") continue;
        tr.setNodeMarkup(item.pos, undefined, { ...node.attrs, groupId: null });
      }
      if (tr.docChanged) editor.view.dispatch(tr);
      return;
    }
    const items = collectAll();
    const currentPos = getSelectedImagePos(editor);
    const index = items.findIndex((item) => item.pos === currentPos);
    if (index < 0) return;
    const other = items[index + 1] ?? items[index - 1];
    if (!other) {
      setStatus({ tone: "error", text: "Tidak ada gambar lain untuk dikelompokkan." });
      return;
    }
    const groupId = `img-${Date.now().toString(36)}`;
    const tr = editor.state.tr;
    for (const pos of [items[index]!.pos, other.pos]) {
      const node = editor.state.doc.nodeAt(pos);
      if (!node || node.type.name !== "image") continue;
      tr.setNodeMarkup(pos, undefined, { ...node.attrs, groupId });
    }
    if (tr.docChanged) editor.view.dispatch(tr);
  };

  const selectPaneImage = (pos: number) => {
    if (!editor) return;
    const selection = NodeSelection.create(editor.state.doc, pos);
    editor.view.dispatch(editor.state.tr.setSelection(selection));
    editor.commands.focus();
  };

  const togglePaneHidden = (item: PaneImage) => {
    applyPatchAtPos(item.pos, { hidden: !item.attrs.hidden });
  };

  const nudgePaneLayer = (item: PaneImage, delta: number) => {
    const next = Math.max(-999, Math.min(999, item.attrs.zIndex + delta));
    applyPatchAtPos(item.pos, { zIndex: next });
  };

  const openLayoutDialog = () => {
    setLayoutDraft(buildLayoutDraft());
    setLayoutOpen(true);
  };

  const saveLayoutDefault = () => {
    saveDefaultImageLayout(layoutDraft);
    setLayoutOpen(false);
    setStatus({
      tone: "success",
      text: "Tata letak default gambar disimpan untuk gambar baru.",
    });
  };

  const applyLayoutToCurrent = () => {
    patchImage(layoutDraft);
    setLayoutOpen(false);
  };

  const shapeOptions = (Object.keys(SHAPE_LABELS) as ImageShape[]).map((shape) => ({
    value: shape,
    label: SHAPE_LABELS[shape],
    icon: shapeIcon(shape, "h-3.5 w-3.5"),
  }));

  let popoverContent: ReactNode = null;
  if (popover?.key === "corrections") {
    popoverContent = (
      <>
        <PopoverTitle>
          <span className="flex items-center gap-1.5">
            <Sun className="h-3.5 w-3.5" />
            Koreksi Gambar
          </span>
        </PopoverTitle>
        <div className="space-y-2.5">
          <SliderRow
            label="Kecerahan"
            value={attrs.brightness}
            min={0}
            max={200}
            suffix="%"
            onChange={(value) => updateStyle({ brightness: value })}
          />
          <SliderRow
            label="Kontras"
            value={attrs.contrast}
            min={0}
            max={200}
            suffix="%"
            onChange={(value) => updateStyle({ contrast: value })}
          />
          <SliderRow
            label="Ketajaman"
            value={attrs.sharpness}
            min={-100}
            max={100}
            step={5}
            onChange={(value) => updateStyle({ sharpness: value })}
          />
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => updateStyle({ brightness: 100, contrast: 100, sharpness: 0 })}
            className="flex w-full items-center justify-center gap-1.5 rounded-[4px] border border-line px-2 py-1.5 text-[11px] text-ink transition-colors hover:bg-warm"
          >
            <Eraser className="h-3.5 w-3.5" />
            Reset koreksi
          </button>
        </div>
      </>
    );
  } else if (popover?.key === "color") {
    popoverContent = (
      <>
        <PopoverTitle>
          <span className="flex items-center gap-1.5">
            <Palette className="h-3.5 w-3.5" />
            Warna Gambar
          </span>
        </PopoverTitle>
        <div className="space-y-2.5">
          <SegmentedButtons
            value={attrs.colorEffect}
            options={IMAGE_COLOR_EFFECTS.map((value) => ({
              value,
              label: COLOR_EFFECT_LABELS[value],
            }))}
            onChange={(value) => updateStyle({ colorEffect: value })}
            columns={2}
          />
          <SliderRow
            label="Saturasi"
            value={attrs.saturation}
            min={0}
            max={200}
            suffix="%"
            onChange={(value) => updateStyle({ saturation: value })}
          />
          <SliderRow
            label="Suhu Warna"
            value={attrs.temperature}
            min={-100}
            max={100}
            onChange={(value) => updateStyle({ temperature: value })}
          />
          <button
            type="button"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() =>
              updateStyle({ colorEffect: "none", saturation: 100, temperature: 0 })
            }
            className="flex w-full items-center justify-center gap-1.5 rounded-[4px] border border-line px-2 py-1.5 text-[11px] text-ink transition-colors hover:bg-warm"
          >
            <Eraser className="h-3.5 w-3.5" />
            Reset warna
          </button>
        </div>
      </>
    );
  } else if (popover?.key === "artistic") {
    popoverContent = (
      <>
        <PopoverTitle>
          <span className="flex items-center gap-1.5">
            <Wand2 className="h-3.5 w-3.5" />
            Efek Artistik
          </span>
        </PopoverTitle>
        <div className="grid grid-cols-2 gap-1.5">
          {IMAGE_ARTISTIC_EFFECTS.map((effect) => {
            const active = attrs.artisticEffect === effect;
            const loading = busy === `artistic-${effect}`;
            return (
              <button
                key={effect}
                type="button"
                disabled={Boolean(busy)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => handleArtistic(effect)}
                className={cn(
                  "flex h-[52px] flex-col items-center justify-center gap-1 rounded-[5px] border border-line px-2 text-[11px] text-muted transition-colors hover:bg-warm hover:text-ink disabled:pointer-events-none disabled:opacity-50",
                  active && "border-[#9fcaf0] bg-[#e6f2fc] text-[#005bab]",
                )}
              >
                {loading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : effect === "none" ? (
                  <SquareDashed className="h-4 w-4" />
                ) : (
                  <Sparkles className="h-4 w-4" />
                )}
                <span>{ARTISTIC_LABELS[effect]}</span>
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-[10.5px] leading-relaxed text-faint">
          Efek artistik diolah menjadi gambar baru. Gunakan Reset Picture untuk kembali ke gambar
          asli.
        </p>
      </>
    );
  } else if (popover?.key === "compression") {
    popoverContent = (
      <>
        <PopoverTitle>
          <span className="flex items-center gap-1.5">
            <Scaling className="h-3.5 w-3.5" />
            Compress Pictures
          </span>
          {compressBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin text-muted" /> : null}
        </PopoverTitle>
        <div className="space-y-2.5">
          <SliderRow
            label="Kualitas"
            value={compressQuality}
            min={30}
            max={100}
            step={5}
            suffix="%"
            onChange={setCompressQuality}
          />
          <label className="flex flex-col gap-1 text-[11px] text-muted">
            <span>Resolusi maksimum</span>
            <select
              value={compressMax}
              onChange={(event) => setCompressMax(Number(event.target.value))}
              className="h-8 rounded-[4px] border border-line bg-canvas px-2 text-[11.5px] text-ink outline-none focus:border-brand"
            >
              <option value={800}>800 px</option>
              <option value={1200}>1200 px</option>
              <option value={1600}>1600 px</option>
              <option value={2000}>2000 px</option>
            </select>
          </label>
          <div className="rounded-[5px] border border-line bg-warm/60 p-2">
            {compressBusy ? (
              <div className="flex items-center gap-2 text-[11px] text-muted">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Menghitung perkiraan ukuran...
              </div>
            ) : compressPreview ? (
              <div className="flex items-center gap-2">
                <div className="h-16 w-20 shrink-0 overflow-hidden rounded-[3px] border border-line bg-canvas p-0.5">
                  <img
                    src={compressPreview.dataUrl}
                    alt="Pratinjau kompresi"
                    className="h-full w-full object-contain"
                  />
                </div>
                <div className="space-y-0.5 text-[10.5px] text-muted">
                  <div className="font-medium text-ink">
                    Perkiraan: {formatBytes(compressPreview.bytes)}
                  </div>
                  <div>
                    {compressPreview.width} × {compressPreview.height} px
                  </div>
                  <div>JPEG kualitas {compressPreview.quality}%</div>
                </div>
              </div>
            ) : (
              <div className="text-[11px] text-muted">Pratinjau belum tersedia.</div>
            )}
          </div>
          <div className="flex justify-end gap-1.5">
            <Button variant="secondary" size="xs" onClick={closePopover}>
              Batal
            </Button>
            <Button
              variant="primary"
              size="xs"
              loading={busy === "compress"}
              disabled={compressBusy || Boolean(busy)}
              onClick={handleCompress}
            >
              Terapkan
            </Button>
          </div>
        </div>
      </>
    );
  } else if (popover?.key === "position") {
    popoverContent = (
      <>
        <PopoverTitle>
          <span className="flex items-center gap-1.5">
            <Move className="h-3.5 w-3.5" />
            Posisi Gambar
          </span>
        </PopoverTitle>
        <div className="grid grid-cols-3 gap-1">
          {POSITION_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                patchImage({ position: option.value });
                closePopover();
              }}
              className={cn(
                "flex h-9 items-center justify-center rounded-[4px] border border-line px-1 text-center text-[10px] text-muted transition-colors hover:bg-warm hover:text-ink",
                attrs.position === option.value &&
                  "border-[#9fcaf0] bg-[#e6f2fc] text-[#005bab]",
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            patchImage({ position: "none" });
            closePopover();
          }}
          className={cn(
            "mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-[4px] border border-line px-2 py-1.5 text-[11px] text-ink transition-colors hover:bg-warm",
            attrs.position === "none" && "border-[#9fcaf0] bg-[#e6f2fc] text-[#005bab]",
          )}
        >
          <SquareDashed className="h-3.5 w-3.5" />
          Posisi alir biasa
        </button>
      </>
    );
  } else if (popover?.key === "wrap") {
    popoverContent = (
      <>
        <PopoverTitle>
          <span className="flex items-center gap-1.5">
            <Layers className="h-3.5 w-3.5" />
            Wrap Text
          </span>
        </PopoverTitle>
        <div className="space-y-1">
          {IMAGE_WRAP_MODES.map((mode) => (
            <PopoverButton
              key={mode}
              active={attrs.wrap === mode}
              onClick={() => updateStyle({ wrap: mode, position: "none" })}
              className="w-full"
            >
              {attrs.wrap === mode ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <span className="h-3.5 w-3.5" />
              )}
              {WRAP_LABELS[mode]}
            </PopoverButton>
          ))}
        </div>
        <div className="mt-2 border-t border-line pt-2">
          <div className="mb-1.5 text-[11px] text-muted">Sisi pembungkusan</div>
          <SegmentedButtons
            value={attrs.wrapSide}
            options={[
              { value: "left", label: "Kiri" },
              { value: "right", label: "Kanan" },
            ]}
            onChange={(value) => updateStyle({ wrapSide: value })}
          />
          <div className="mt-2">
            <SliderRow
              label="Jarak dari teks"
              value={attrs.wrapDistance}
              min={0}
              max={80}
              suffix=" px"
              onChange={(value) => updateStyle({ wrapDistance: value })}
            />
          </div>
        </div>
      </>
    );
  } else if (popover?.key === "align") {
    popoverContent = (
      <>
        <PopoverTitle>
          <span className="flex items-center gap-1.5">
            <AlignCenter className="h-3.5 w-3.5" />
            Align
          </span>
        </PopoverTitle>
        <div className="space-y-2">
          <div>
            <div className="mb-1 text-[11px] text-muted">Horizontal</div>
            <div className="flex gap-1">
              <ToolButton
                title="Kiri"
                active={attrs.align === "left"}
                onClick={() => patchImage({ align: "left" })}
                className="flex-1"
              >
                <AlignLeft className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Tengah"
                active={attrs.align === "center"}
                onClick={() => patchImage({ align: "center" })}
                className="flex-1"
              >
                <AlignCenter className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Kanan"
                active={attrs.align === "right"}
                onClick={() => patchImage({ align: "right" })}
                className="flex-1"
              >
                <AlignRight className="h-3.5 w-3.5" />
              </ToolButton>
            </div>
          </div>
          <div>
            <div className="mb-1 text-[11px] text-muted">Vertikal</div>
            <div className="flex gap-1">
              <ToolButton
                title="Atas"
                active={attrs.valign === "top"}
                onClick={() => patchImage({ valign: "top" })}
                className="flex-1"
              >
                <AlignStartVertical className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Tengah"
                active={attrs.valign === "middle"}
                onClick={() => patchImage({ valign: "middle" })}
                className="flex-1"
              >
                <AlignCenterVertical className="h-3.5 w-3.5" />
              </ToolButton>
              <ToolButton
                title="Bawah"
                active={attrs.valign === "bottom"}
                onClick={() => patchImage({ valign: "bottom" })}
                className="flex-1"
              >
                <AlignEndVertical className="h-3.5 w-3.5" />
              </ToolButton>
            </div>
          </div>
        </div>
      </>
    );
  } else if (popover?.key === "pictureStyles") {
    popoverContent = (
      <>
        <PopoverTitle>
          <span className="flex items-center gap-1.5">
            <LayoutGrid className="h-3.5 w-3.5" />
            Picture Styles
          </span>
        </PopoverTitle>
        <div className="grid grid-cols-3 gap-1.5">
          {IMAGE_PICTURE_STYLES.map((style) => {
            const active = attrs.pictureStyle === style;
            return (
              <button
                key={style}
                type="button"
                title={PICTURE_STYLE_LABELS[style]}
                aria-label={PICTURE_STYLE_LABELS[style]}
                aria-pressed={active}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => updateStyle({ pictureStyle: style })}
                className={cn(
                  "flex h-[58px] flex-col items-center justify-center gap-1.5 rounded-[5px] border border-line px-1 text-[10px] leading-none text-muted transition-colors hover:bg-warm hover:text-ink",
                  active && "border-[#9fcaf0] bg-[#e6f2fc] text-[#005bab]",
                )}
              >
                <span className="flex h-[24px] w-[34px] items-center justify-center">
                  {style === "none" ? (
                    <SquareDashed className="h-4 w-4 text-muted" />
                  ) : (
                    <span style={pictureStylePreview(style)} />
                  )}
                </span>
                <span className="max-w-full truncate">{PICTURE_STYLE_LABELS[style]}</span>
              </button>
            );
          })}
        </div>
      </>
    );
  } else if (popover?.key === "border") {
    popoverContent = (
      <>
        <PopoverTitle>
          <span className="flex items-center gap-1.5">
            <SquareDashed className="h-3.5 w-3.5" />
            Bingkai & Efek
          </span>
        </PopoverTitle>
        <div className="space-y-2.5">
          <SliderRow
            label="Ketebalan bingkai"
            value={attrs.borderWidth}
            min={0}
            max={20}
            suffix=" px"
            onChange={(value) => updateStyle({ borderWidth: value })}
          />
          <SliderRow
            label="Transparansi"
            value={attrs.opacity}
            min={10}
            max={100}
            step={5}
            suffix="%"
            onChange={(value) => updateStyle({ opacity: value })}
          />
          <div className="grid grid-cols-2 gap-2">
            <label className="flex flex-col gap-1 text-[11px] text-muted">
              <span>Gaya garis</span>
              <select
                value={attrs.borderStyle}
                onChange={(event) =>
                  updateStyle({ borderStyle: event.target.value as ImageBorderStyle })
                }
                className="h-8 rounded-[4px] border border-line bg-canvas px-2 text-[11.5px] text-ink outline-none focus:border-brand"
              >
                {IMAGE_BORDER_STYLES.map((style) => (
                  <option key={style} value={style}>
                    {BORDER_STYLE_LABELS[style]}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-muted">
              <span>Warna bingkai</span>
              <input
                type="color"
                value={attrs.borderColor}
                onChange={(event) => updateStyle({ borderColor: event.target.value })}
                className="h-8 w-full cursor-pointer rounded-[4px] border border-line bg-canvas p-0.5"
              />
            </label>
          </div>
          <div className="border-t border-line pt-2">
            <div className="mb-1.5 text-[11px] text-muted">Bentuk gambar</div>
            <SegmentedButtons
              value={attrs.shape}
              options={shapeOptions}
              onChange={(shape) => updateStyle({ shape })}
              columns={2}
            />
          </div>
          <div className="border-t border-line pt-1.5">
            <ToggleRow
              label="Bayangan"
              checked={attrs.shadow}
              onChange={(checked) => updateStyle({ shadow: checked })}
            />
            <ToggleRow
              label="Refleksi"
              checked={attrs.reflection}
              onChange={(checked) => updateStyle({ reflection: checked })}
            />
            <ToggleRow
              label="Glow"
              checked={attrs.glow}
              onChange={(checked) => updateStyle({ glow: checked })}
            />
            <ToggleRow
              label="Soft Edges"
              checked={attrs.softEdges}
              onChange={(checked) => updateStyle({ softEdges: checked })}
            />
            <ToggleRow
              label="Bevel"
              checked={attrs.bevel}
              onChange={(checked) => updateStyle({ bevel: checked })}
            />
            <ToggleRow
              label="Rotasi 3D"
              checked={attrs.rotate3d}
              onChange={(checked) => updateStyle({ rotate3d: checked })}
            />
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div
        id="rte-panel-image"
        role="tabpanel"
        aria-labelledby="rte-tab-image"
        className="border-b border-line bg-canvas"
        onMouseDownCapture={(event) => {
          if (
            hasPendingSize() &&
            (event.target as HTMLElement).closest("button")
          ) {
            applySize();
          }
        }}
      >
        <div className="relative flex flex-wrap items-center gap-1 border-b border-line bg-canvas p-2">
          <RibbonGroup>
            <ToolButton
              title="Remove Background"
              disabled={!editor || Boolean(busy)}
              onClick={() => {
                setStatus(null);
                setBgOpen(true);
              }}
            >
              <Scissors className="h-3.5 w-3.5" />
              <span>Remove Background</span>
            </ToolButton>
            <ToolButton
              title="Corrections"
              active={popover?.key === "corrections"}
              disabled={!editor}
              onClick={(event) => openPopover("corrections", event)}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Corrections</span>
              <ChevronDown className="h-3 w-3" />
            </ToolButton>
            <ToolButton
              title="Color"
              active={popover?.key === "color"}
              disabled={!editor}
              onClick={(event) => openPopover("color", event)}
            >
              <Palette className="h-3.5 w-3.5" />
              <span>Color</span>
              <ChevronDown className="h-3 w-3" />
            </ToolButton>
            <ToolButton
              title="Artistic Effects"
              active={popover?.key === "artistic"}
              disabled={!editor || Boolean(busy)}
              onClick={(event) => openPopover("artistic", event)}
            >
              {busy?.startsWith("artistic-") ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>Artistic Effects</span>
              <ChevronDown className="h-3 w-3" />
            </ToolButton>
            <ToolButton
              title="Compress Pictures"
              active={popover?.key === "compression"}
              disabled={!editor}
              onClick={(event) => openPopover("compression", event)}
            >
              <Scaling className="h-3.5 w-3.5" />
              <span>Compress Pictures</span>
            </ToolButton>
            <label
              title="Change Picture"
              className="flex h-7 cursor-pointer select-none items-center justify-center gap-1 rounded-[4px] px-1.5 text-[11px] text-muted transition-colors hover:bg-warm hover:text-ink"
            >
              <Replace className="h-3.5 w-3.5" />
              <span>Change Picture</span>
              <input
                type="file"
                accept="image/*"
                disabled={!editor}
                className="sr-only"
                onChange={onReplaceFile}
              />
            </label>
            <ToolButton
              title="Reset Picture"
              disabled={!editor || Boolean(busy)}
              onClick={resetPicture}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Reset Picture</span>
            </ToolButton>
            <ToolButton title="Teks alternatif" disabled={!editor} onClick={setAlt}>
              <FileImage className="h-3.5 w-3.5" />
              <span>Alt</span>
            </ToolButton>
          </RibbonGroup>

          <RibbonGroup>
            <ToolButton
              title="Picture Styles"
              active={popover?.key === "pictureStyles"}
              disabled={!editor}
              onClick={(event) => openPopover("pictureStyles", event)}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </ToolButton>
            <ToolButton
              title="Bingkai & efek gambar"
              active={popover?.key === "border"}
              disabled={!editor}
              onClick={(event) => openPopover("border", event)}
            >
              <Square className="h-3.5 w-3.5" />
            </ToolButton>
          </RibbonGroup>

          <RibbonGroup>
            <ToolButton
              title="Position"
              active={popover?.key === "position"}
              disabled={!editor}
              onClick={(event) => openPopover("position", event)}
            >
              <Move className="h-3.5 w-3.5" />
              <span>Position</span>
              <ChevronDown className="h-3 w-3" />
            </ToolButton>
            <ToolButton
              title="Wrap Text"
              active={popover?.key === "wrap"}
              disabled={!editor}
              onClick={(event) => openPopover("wrap", event)}
            >
              <BoxSelect className="h-3.5 w-3.5" />
              <span>Wrap Text</span>
              <ChevronDown className="h-3 w-3" />
            </ToolButton>
            <ToolButton
              title="Bring Forward"
              disabled={!editor}
              onClick={() => moveLayer("forward")}
            >
              <ArrowUp className="h-3.5 w-3.5" />
            </ToolButton>
            <ToolButton
              title="Send Backward"
              disabled={!editor}
              onClick={() => moveLayer("backward")}
            >
              <ArrowDown className="h-3.5 w-3.5" />
            </ToolButton>
            <ToolButton
              title="Bring to Front"
              disabled={!editor}
              onClick={() => moveLayer("front")}
            >
              <span className="text-[10px]">Ke Depan</span>
            </ToolButton>
            <ToolButton
              title="Send to Back"
              disabled={!editor}
              onClick={() => moveLayer("back")}
            >
              <span className="text-[10px]">Ke Belakang</span>
            </ToolButton>
            <ToolButton
              title="Selection Pane"
              disabled={!editor}
              onClick={() => setPaneOpen(true)}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>Selection Pane</span>
            </ToolButton>
            <ToolButton
              title="Align"
              active={popover?.key === "align"}
              disabled={!editor}
              onClick={(event) => openPopover("align", event)}
            >
              <AlignCenter className="h-3.5 w-3.5" />
              <span>Align</span>
              <ChevronDown className="h-3 w-3" />
            </ToolButton>
            <ToolButton
              title={attrs.groupId ? "Ungroup" : "Group"}
              active={Boolean(attrs.groupId)}
              disabled={!editor}
              onClick={toggleGroup}
            >
              {attrs.groupId ? (
                <Ungroup className="h-3.5 w-3.5" />
              ) : (
                <Group className="h-3.5 w-3.5" />
              )}
              <span>{attrs.groupId ? "Ungroup" : "Group"}</span>
            </ToolButton>
            <ToolButton title="Rotate Left" disabled={!editor} onClick={() => rotateBy(-90)}>
              <RotateCcw className="h-3.5 w-3.5" />
            </ToolButton>
            <ToolButton title="Rotate Right" disabled={!editor} onClick={() => rotateBy(90)}>
              <RotateCw className="h-3.5 w-3.5" />
            </ToolButton>
            <ToolButton
              title="Flip Horizontal"
              active={attrs.flipH}
              disabled={!editor}
              onClick={() => updateStyle({ flipH: !attrs.flipH })}
            >
              <FlipHorizontal2 className="h-3.5 w-3.5" />
            </ToolButton>
            <ToolButton
              title="Flip Vertical"
              active={attrs.flipV}
              disabled={!editor}
              onClick={() => updateStyle({ flipV: !attrs.flipV })}
            >
              <FlipVertical2 className="h-3.5 w-3.5" />
            </ToolButton>
            <ToolButton title="Default Layout" disabled={!editor} onClick={openLayoutDialog}>
              <LayoutGrid className="h-3.5 w-3.5" />
              <span>Default</span>
            </ToolButton>
          </RibbonGroup>

          <RibbonGroup>
            <ToolButton
              title="Crop"
              disabled={!editor || Boolean(busy)}
              onClick={() => {
                setStatus(null);
                setCropOpen(true);
              }}
            >
              <Crop className="h-3.5 w-3.5" />
              <span>Crop</span>
            </ToolButton>
            <div className="flex items-center gap-0.5">
              <input
                type="number"
                aria-label="Lebar gambar"
                title="Lebar gambar (px)"
                min={16}
                max={4000}
                placeholder="Lebar"
                value={widthDraft}
                disabled={!editor}
                onChange={(event) => onWidthChange(event.target.value)}
                onBlur={applySize}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    applySize();
                  }
                }}
                className="h-7 w-[4.5rem] rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand disabled:opacity-40"
              />
              <span className="text-[10px] text-faint">×</span>
              <input
                type="number"
                aria-label="Tinggi gambar"
                title="Tinggi gambar (px)"
                min={16}
                max={4000}
                placeholder="Tinggi"
                value={heightDraft}
                disabled={!editor}
                onChange={(event) => onHeightChange(event.target.value)}
                onBlur={applySize}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    applySize();
                  }
                }}
                className="h-7 w-[4.5rem] rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand disabled:opacity-40"
              />
              <ToolButton
                title={lockAspect ? "Rasio aspek terkunci" : "Rasio aspek tidak terkunci"}
                active={lockAspect}
                disabled={!editor}
                onClick={() => setLockAspect((value) => !value)}
              >
                {lockAspect ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
              </ToolButton>
            </div>
            <ToolButton title="Reset ukuran gambar" disabled={!editor} onClick={resetSize}>
              <Maximize2 className="h-3.5 w-3.5" />
              <span>Reset Ukuran</span>
            </ToolButton>
            <span className="px-1 text-[10px] text-muted">
              {attrs.width ?? "auto"} × {attrs.height ?? "auto"} px
            </span>
          </RibbonGroup>
        </div>

        {status ? (
          <div
            role={status.tone === "error" ? "alert" : "status"}
            className={cn(
              "mx-2 mb-2 rounded-[4px] px-2 py-1 text-[11px]",
              status.tone === "error"
                ? "bg-[#fdecea] text-[#a52b23]"
                : "bg-[#e8f7ee] text-[#166534]",
            )}
          >
            {status.text}
          </div>
        ) : null}
      </div>

      {popover && typeof document !== "undefined"
        ? createPortal(
            <div
              ref={popoverRef}
              style={{
                position: "fixed",
                top: popover.top,
                left: popover.left,
                width: popover.width,
                maxHeight: Math.max(180, window.innerHeight - popover.top - 8),
                overflowY: "auto",
              }}
              className="z-[80] rounded-[8px] border border-line bg-canvas p-3 shadow-[0_12px_32px_rgba(31,26,20,0.18)]"
            >
              {status?.tone === "error" ? (
                <div
                  role="alert"
                  className="mb-2 rounded-[4px] bg-[#fdecea] px-2 py-1.5 text-[11px] text-[#a52b23]"
                >
                  {status.text}
                </div>
              ) : null}
              {popoverContent}
            </div>,
            document.body,
          )
        : null}

      <Dialog
        open={bgOpen}
        onClose={() => {
          if (!busy) setBgOpen(false);
        }}
        title="Remove Background"
        description="Hapus latar belakang gambar secara otomatis atau berdasarkan warna tertentu."
        size="md"
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={Boolean(busy)}
              onClick={() => setBgOpen(false)}
            >
              Batal
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={busy === "background"}
              disabled={Boolean(busy)}
              onClick={handleRemoveBackground}
            >
              Hapus Latar
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {status?.tone === "error" ? (
            <div
              role="alert"
              className="rounded-[4px] bg-[#fdecea] px-2 py-1.5 text-[11px] text-[#a52b23]"
            >
              {status.text}
            </div>
          ) : null}
          <div
            className="flex h-52 items-center justify-center overflow-hidden rounded-[6px] border border-line p-2"
            style={CHECKERBOARD_STYLE}
          >
            <img
              src={attrs.src}
              alt={attrs.alt ?? "Pratinjau remove background"}
              className="max-h-full max-w-full object-contain"
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setBgMode("auto")}
              className={cn(
                "rounded-[5px] border border-line px-3 py-2 text-left text-[11.5px] transition-colors hover:bg-warm",
                bgMode === "auto" && "border-[#9fcaf0] bg-[#e6f2fc] text-[#005bab]",
              )}
            >
              <div className="font-medium">Otomatis</div>
              <div className="text-[10.5px] text-muted">Deteksi area terang dari tepi gambar</div>
            </button>
            <button
              type="button"
              onClick={() => setBgMode("color")}
              className={cn(
                "rounded-[5px] border border-line px-3 py-2 text-left text-[11.5px] transition-colors hover:bg-warm",
                bgMode === "color" && "border-[#9fcaf0] bg-[#e6f2fc] text-[#005bab]",
              )}
            >
              <div className="font-medium">Warna tertentu</div>
              <div className="text-[10.5px] text-muted">Hapus warna yang dipilih saja</div>
            </button>
          </div>
          <SliderRow
            label="Toleransi warna"
            value={bgTolerance}
            min={0}
            max={100}
            suffix="%"
            onChange={setBgTolerance}
          />
          {bgMode === "color" ? (
            <label className="flex items-center justify-between gap-3 text-[11.5px] text-ink">
              <span>Warna yang dihapus</span>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={bgColor}
                  onChange={(event) => setBgColor(event.target.value)}
                  className="h-8 w-12 cursor-pointer rounded-[4px] border border-line bg-canvas p-0.5"
                />
                <span className="font-mono text-[11px] text-muted">{bgColor}</span>
              </div>
            </label>
          ) : null}
          <p className="text-[11px] leading-relaxed text-muted">
            Hasil diproses sebagai PNG transparan. Gambar asli tetap tersimpan untuk Reset
            Picture.
          </p>
        </div>
      </Dialog>

      <Dialog
        open={cropOpen}
        onClose={() => {
          if (!busy) setCropOpen(false);
        }}
        title="Crop Gambar"
        description="Geser batas potong untuk membuang bagian gambar yang tidak diinginkan."
        size="md"
        footer={
          <>
            <Button
              variant="secondary"
              size="sm"
              disabled={Boolean(busy)}
              onClick={() => setCropOpen(false)}
            >
              Batal
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={busy === "crop"}
              disabled={Boolean(busy)}
              onClick={handleCrop}
            >
              Terapkan Crop
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {status?.tone === "error" ? (
            <div
              role="alert"
              className="rounded-[4px] bg-[#fdecea] px-2 py-1.5 text-[11px] text-[#a52b23]"
            >
              {status.text}
            </div>
          ) : null}
          <div
            className="flex h-56 items-center justify-center overflow-hidden rounded-[6px] border border-line p-2"
            style={CHECKERBOARD_STYLE}
          >
            <img
              src={attrs.src}
              alt={attrs.alt ?? "Pratinjau crop"}
              className="max-h-full max-w-full object-contain"
              style={{
                clipPath: `inset(${cropTop}% ${cropRight}% ${cropBottom}% ${cropLeft}%)`,
              }}
            />
          </div>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2">
            <SliderRow
              label="Atas"
              value={cropTop}
              min={0}
              max={45}
              suffix="%"
              onChange={setCropTop}
            />
            <SliderRow
              label="Bawah"
              value={cropBottom}
              min={0}
              max={45}
              suffix="%"
              onChange={setCropBottom}
            />
            <SliderRow
              label="Kiri"
              value={cropLeft}
              min={0}
              max={45}
              suffix="%"
              onChange={setCropLeft}
            />
            <SliderRow
              label="Kanan"
              value={cropRight}
              min={0}
              max={45}
              suffix="%"
              onChange={setCropRight}
            />
          </div>
          <p className="text-[11px] text-muted">
            Area yang tersisa: {100 - cropLeft - cropRight}% lebar ×{" "}
            {100 - cropTop - cropBottom}% tinggi.
          </p>
        </div>
      </Dialog>

      <Dialog
        open={layoutOpen}
        onClose={() => setLayoutOpen(false)}
        title="Tata Letak Default Gambar"
        description="Atur ukuran dan posisi default yang dipakai saat gambar baru disisipkan."
        size="md"
        footer={
          <>
            <Button variant="secondary" size="sm" onClick={() => setLayoutOpen(false)}>
              Batal
            </Button>
            <Button variant="secondary" size="sm" onClick={applyLayoutToCurrent}>
              Terapkan ke Gambar Ini
            </Button>
            <Button variant="primary" size="sm" onClick={saveLayoutDefault}>
              <Save className="h-3.5 w-3.5" />
              Simpan Default
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[11.5px] text-muted">
              <span>Lebar default (px)</span>
              <input
                type="number"
                min={16}
                max={4000}
                placeholder="Otomatis"
                value={layoutDraft.width ?? ""}
                onChange={(event) =>
                  setLayoutDraft((draft) => ({
                    ...draft,
                    width: parseDimension(event.target.value),
                  }))
                }
                className="h-8 rounded-[4px] border border-line bg-canvas px-2 text-[12px] text-ink outline-none focus:border-brand"
              />
            </label>
            <label className="flex flex-col gap-1 text-[11.5px] text-muted">
              <span>Tinggi default (px)</span>
              <input
                type="number"
                min={16}
                max={4000}
                placeholder="Otomatis"
                value={layoutDraft.height ?? ""}
                onChange={(event) =>
                  setLayoutDraft((draft) => ({
                    ...draft,
                    height: parseDimension(event.target.value),
                  }))
                }
                className="h-8 rounded-[4px] border border-line bg-canvas px-2 text-[12px] text-ink outline-none focus:border-brand"
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[11.5px] text-muted">
              <span>Perataan horizontal</span>
              <select
                value={layoutDraft.align}
                onChange={(event) =>
                  setLayoutDraft((draft) => ({
                    ...draft,
                    align: event.target.value as ImageAlign,
                  }))
                }
                className="h-8 rounded-[4px] border border-line bg-canvas px-2 text-[12px] text-ink outline-none focus:border-brand"
              >
                <option value="left">Kiri</option>
                <option value="center">Tengah</option>
                <option value="right">Kanan</option>
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[11.5px] text-muted">
              <span>Perataan vertikal</span>
              <select
                value={layoutDraft.valign}
                onChange={(event) =>
                  setLayoutDraft((draft) => ({
                    ...draft,
                    valign: event.target.value as ImageValign,
                  }))
                }
                className="h-8 rounded-[4px] border border-line bg-canvas px-2 text-[12px] text-ink outline-none focus:border-brand"
              >
                <option value="top">Atas</option>
                <option value="middle">Tengah</option>
                <option value="bottom">Bawah</option>
              </select>
            </label>
          </div>
          <label className="flex flex-col gap-1 text-[11.5px] text-muted">
            <span>Posisi default</span>
            <select
              value={layoutDraft.position}
              onChange={(event) =>
                setLayoutDraft((draft) => ({
                  ...draft,
                  position: event.target.value as ImagePosition,
                }))
              }
              className="h-8 rounded-[4px] border border-line bg-canvas px-2 text-[12px] text-ink outline-none focus:border-brand"
            >
              <option value="none">Alir biasa (tidak diposisikan)</option>
              {POSITION_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[11.5px] text-muted">
            <span>Wrap text default</span>
            <select
              value={layoutDraft.wrap}
              onChange={(event) =>
                setLayoutDraft((draft) => ({
                  ...draft,
                  wrap: event.target.value as ImageWrapMode,
                }))
              }
              className="h-8 rounded-[4px] border border-line bg-canvas px-2 text-[12px] text-ink outline-none focus:border-brand"
            >
              {IMAGE_WRAP_MODES.map((mode) => (
                <option key={mode} value={mode}>
                  {WRAP_LABELS[mode]}
                </option>
              ))}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-[11.5px] text-muted">
              <span>Sisi wrap default</span>
              <select
                value={layoutDraft.wrapSide}
                onChange={(event) =>
                  setLayoutDraft((draft) => ({
                    ...draft,
                    wrapSide: event.target.value as "left" | "right",
                  }))
                }
                className="h-8 rounded-[4px] border border-line bg-canvas px-2 text-[12px] text-ink outline-none focus:border-brand"
              >
                <option value="left">Kiri</option>
                <option value="right">Kanan</option>
              </select>
            </label>
            <div className="flex items-end">
              <div className="w-full">
                <SliderRow
                  label="Jarak wrap"
                  value={layoutDraft.wrapDistance}
                  min={0}
                  max={80}
                  suffix=" px"
                  onChange={(value) =>
                    setLayoutDraft((draft) => ({ ...draft, wrapDistance: value }))
                  }
                />
              </div>
            </div>
          </div>
          <p className="text-[11px] leading-relaxed text-muted">
            Default disimpan di browser ini dan hanya memengaruhi gambar yang disisipkan
            berikutnya.
          </p>
        </div>
      </Dialog>

      <Dialog
        open={paneOpen}
        onClose={() => setPaneOpen(false)}
        title="Selection Pane"
        description="Daftar semua gambar pada dokumen. Klik gambar untuk memilih, atau sembunyikan."
        size="md"
        footer={
          <Button variant="secondary" size="sm" onClick={() => setPaneOpen(false)}>
            Tutup
          </Button>
        }
      >
        {paneItems.length === 0 ? (
          <div className="py-6 text-center text-[12px] text-muted">
            Belum ada gambar di dokumen ini.
          </div>
        ) : (
          <div className="space-y-1">
            {paneItems.map((item, index) => {
              const selected =
                editor != null && getSelectedImagePos(editor) === item.pos;
              return (
                <div
                  key={`${item.pos}-${index}`}
                  className={cn(
                    "flex items-center gap-2 rounded-[5px] border border-line px-2 py-1.5",
                    selected && "border-[#9fcaf0] bg-[#e6f2fc]",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => selectPaneImage(item.pos)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    <span className="flex h-9 w-11 shrink-0 items-center justify-center overflow-hidden rounded-[3px] border border-line bg-warm/50 p-0.5">
                      <img
                        src={item.attrs.src}
                        alt={item.attrs.alt ?? ""}
                        className="max-h-full max-w-full object-contain"
                      />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-[11.5px] text-ink">
                        {item.attrs.alt?.trim() || `Gambar ${index + 1}`}
                      </span>
                      <span className="flex flex-wrap items-center gap-1 text-[10px] text-muted">
                        {item.attrs.artisticEffect !== "none" ? (
                          <span>{ARTISTIC_LABELS[item.attrs.artisticEffect]}</span>
                        ) : null}
                        {item.attrs.pictureStyle !== "none" ? (
                          <span>{PICTURE_STYLE_LABELS[item.attrs.pictureStyle]}</span>
                        ) : null}
                        {item.attrs.groupId ? (
                          <span className="inline-flex items-center gap-0.5">
                            <Group className="h-2.5 w-2.5" />
                            Grup
                          </span>
                        ) : null}
                        {item.attrs.hidden ? <span>Tersembunyi</span> : null}
                      </span>
                    </span>
                  </button>
                  <ToolButton
                    title="Naikkan lapisan"
                    onClick={() => nudgePaneLayer(item, 1)}
                  >
                    <ArrowUp className="h-3.5 w-3.5" />
                  </ToolButton>
                  <ToolButton
                    title="Turunkan lapisan"
                    onClick={() => nudgePaneLayer(item, -1)}
                  >
                    <ArrowDown className="h-3.5 w-3.5" />
                  </ToolButton>
                  <ToolButton
                    title={item.attrs.hidden ? "Tampilkan gambar" : "Sembunyikan gambar"}
                    onClick={() => togglePaneHidden(item)}
                  >
                    {item.attrs.hidden ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </ToolButton>
                  <ToolButton
                    title="Pilih gambar"
                    active={selected}
                    onClick={() => selectPaneImage(item.pos)}
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                  </ToolButton>
                  <ToolButton
                    title="Hapus gambar"
                    onClick={() => {
                      if (!editor) return;
                      const tr = editor.state.tr.delete(item.pos, item.pos + 1);
                      editor.view.dispatch(tr);
                    }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </ToolButton>
                </div>
              );
            })}
          </div>
        )}
      </Dialog>
    </>
  );
}
