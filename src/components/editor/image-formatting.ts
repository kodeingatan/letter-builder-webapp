import { Image as TiptapImage } from "@tiptap/extension-image";
import { mergeAttributes, type Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";

export const IMAGE_BORDER_STYLES = ["solid", "dashed", "dotted", "double"] as const;
export type ImageBorderStyle = (typeof IMAGE_BORDER_STYLES)[number];

export const IMAGE_COLOR_EFFECTS = [
  "none",
  "grayscale",
  "sepia",
  "cool",
  "warm",
  "vintage",
  "dramatic",
] as const;
export type ImageColorEffect = (typeof IMAGE_COLOR_EFFECTS)[number];

export const IMAGE_ARTISTIC_EFFECTS = [
  "none",
  "sketch",
  "watercolor",
  "mosaic",
  "posterize",
] as const;
export type ImageArtisticEffect = (typeof IMAGE_ARTISTIC_EFFECTS)[number];

export const IMAGE_SHAPES = [
  "rectangle",
  "rounded",
  "circle",
  "oval",
  "diamond",
  "hexagon",
  "triangle",
] as const;
export type ImageShape = (typeof IMAGE_SHAPES)[number];

export const IMAGE_PICTURE_STYLES = [
  "none",
  "rounded",
  "shadow",
  "glow",
  "reflection",
  "bevel",
  "threeD",
  "oval",
  "circle",
  "polaroid",
  "frame",
  "outline",
] as const;
export type ImagePictureStyle = (typeof IMAGE_PICTURE_STYLES)[number];

export const IMAGE_WRAP_MODES = [
  "inline",
  "square",
  "tight",
  "through",
  "topBottom",
  "behind",
  "front",
] as const;
export type ImageWrapMode = (typeof IMAGE_WRAP_MODES)[number];

export const IMAGE_POSITIONS = [
  "none",
  "top-left",
  "top-center",
  "top-right",
  "middle-left",
  "middle-center",
  "middle-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
] as const;
export type ImagePosition = (typeof IMAGE_POSITIONS)[number];

export type ImageAlign = "left" | "center" | "right";
export type ImageValign = "top" | "middle" | "bottom";

export interface ImageAttrs {
  src: string;
  alt: string | null;
  title: string | null;
  width: number | null;
  height: number | null;
  align: ImageAlign;
  valign: ImageValign;
  rotate: number;
  flipH: boolean;
  flipV: boolean;
  opacity: number;
  borderWidth: number;
  borderStyle: ImageBorderStyle;
  borderColor: string;
  rounded: boolean;
  shadow: boolean;
  reflection: boolean;
  glow: boolean;
  softEdges: boolean;
  bevel: boolean;
  rotate3d: boolean;
  pictureStyle: ImagePictureStyle;
  shape: ImageShape;
  brightness: number;
  contrast: number;
  saturation: number;
  temperature: number;
  colorEffect: ImageColorEffect;
  sharpness: number;
  artisticEffect: ImageArtisticEffect;
  originalSrc: string | null;
  effectBaseSrc: string | null;
  wrap: ImageWrapMode;
  wrapSide: "left" | "right";
  wrapDistance: number;
  floatHAnchor: string | null;
  floatHOffset: string | null;
  floatVAnchor: string | null;
  floatVOffset: string | null;
  position: ImagePosition;
  zIndex: number;
  hidden: boolean;
  groupId: string | null;
  fixedPosition: boolean;
}

export const IMAGE_FORMATTING_DEFAULTS = {
  width: null as number | null,
  height: null as number | null,
  align: "left" as ImageAlign,
  valign: "top" as ImageValign,
  rotate: 0,
  flipH: false,
  flipV: false,
  opacity: 100,
  borderWidth: 0,
  borderStyle: "solid" as ImageBorderStyle,
  borderColor: "#000000",
  rounded: false,
  shadow: false,
  reflection: false,
  glow: false,
  softEdges: false,
  bevel: false,
  rotate3d: false,
  pictureStyle: "none" as ImagePictureStyle,
  shape: "rectangle" as ImageShape,
  brightness: 100,
  contrast: 100,
  saturation: 100,
  temperature: 0,
  colorEffect: "none" as ImageColorEffect,
  sharpness: 0,
  artisticEffect: "none" as ImageArtisticEffect,
  originalSrc: null as string | null,
  effectBaseSrc: null as string | null,
  wrap: "inline" as ImageWrapMode,
  wrapSide: "left" as "left" | "right",
  wrapDistance: 12,
  floatHAnchor: null as string | null,
  floatHOffset: null as string | null,
  floatVAnchor: null as string | null,
  floatVOffset: null as string | null,
  position: "none" as ImagePosition,
  zIndex: 0,
  hidden: false,
  groupId: null as string | null,
  fixedPosition: false,
};

const LEGACY_BORDER_WIDTH: Record<string, number> = {
  thin: 1,
  medium: 2,
  thick: 4,
};

const DEFAULT_IMAGE_LAYOUT_KEY = "aksara-rte-default-image-layout";

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(max, Math.max(min, Math.round(numeric * 100) / 100));
}

function readEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function readBoolean(value: unknown, fallback = false): boolean {
  if (value === true || value === "true") return true;
  if (value === false || value === "false") return false;
  return fallback;
}

function parsePixelNumber(value: string | null): number | null {
  if (!value) return null;
  const match = /^(\d+(?:\.\d+)?)\s*(px|pt|cm|mm)?$/i.exec(value.trim());
  if (!match) return null;
  const numeric = Number(match[1]);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  const unit = (match[2] ?? "px").toLowerCase();
  const px =
    unit === "pt"
      ? (numeric * 96) / 72
      : unit === "cm"
        ? (numeric * 96) / 2.54
        : unit === "mm"
          ? (numeric * 96) / 25.4
          : numeric;
  return Math.min(4000, Math.max(1, Math.round(px)));
}

function normalizeRotation(value: unknown): number {
  const numeric = Number(value) || 0;
  return Math.round(((numeric % 360) + 360) % 360);
}

function normalizeHexColor(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (/^#[0-9a-f]{6}$/i.test(raw)) return raw.toLowerCase();
  if (/^#[0-9a-f]{3}$/i.test(raw)) {
    const [r, g, b] = raw.slice(1);
    return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
  }
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(raw);
  if (rgb) {
    const toHex = (part: string) =>
      Math.min(255, Math.max(0, Number(part))).toString(16).padStart(2, "0");
    return `#${toHex(rgb[1]!)}${toHex(rgb[2]!)}${toHex(rgb[3]!)}`;
  }
  return "#000000";
}

export function normalizeImageAttrs(raw: Record<string, unknown> | null | undefined): ImageAttrs {
  const attrs = raw ?? {};
  const d = IMAGE_FORMATTING_DEFAULTS;
  return {
    src: String(attrs.src ?? ""),
    alt: attrs.alt == null ? null : String(attrs.alt),
    title: attrs.title == null ? null : String(attrs.title),
    width:
      attrs.width == null || attrs.width === ""
        ? null
        : clampNumber(attrs.width, 1, 4000, 1),
    height:
      attrs.height == null || attrs.height === ""
        ? null
        : clampNumber(attrs.height, 1, 4000, 1),
    align: readEnum(attrs.align, ["left", "center", "right"] as const, d.align),
    valign: readEnum(attrs.valign, ["top", "middle", "bottom"] as const, d.valign),
    rotate: normalizeRotation(attrs.rotate),
    flipH: readBoolean(attrs.flipH),
    flipV: readBoolean(attrs.flipV),
    opacity: clampNumber(attrs.opacity, 10, 100, d.opacity),
    borderWidth: clampNumber(attrs.borderWidth, 0, 40, d.borderWidth),
    borderStyle: readEnum(attrs.borderStyle, IMAGE_BORDER_STYLES, d.borderStyle),
    borderColor:
      typeof attrs.borderColor === "string" && attrs.borderColor
        ? normalizeHexColor(attrs.borderColor)
        : d.borderColor,
    rounded: readBoolean(attrs.rounded),
    shadow: readBoolean(attrs.shadow),
    reflection: readBoolean(attrs.reflection),
    glow: readBoolean(attrs.glow),
    softEdges: readBoolean(attrs.softEdges),
    bevel: readBoolean(attrs.bevel),
    rotate3d: readBoolean(attrs.rotate3d),
    pictureStyle: readEnum(attrs.pictureStyle, IMAGE_PICTURE_STYLES, d.pictureStyle),
    shape: readEnum(attrs.shape, IMAGE_SHAPES, d.shape),
    brightness: clampNumber(attrs.brightness, 0, 200, d.brightness),
    contrast: clampNumber(attrs.contrast, 0, 200, d.contrast),
    saturation: clampNumber(attrs.saturation, 0, 200, d.saturation),
    temperature: clampNumber(attrs.temperature, -100, 100, d.temperature),
    colorEffect: readEnum(attrs.colorEffect, IMAGE_COLOR_EFFECTS, d.colorEffect),
    sharpness: clampNumber(attrs.sharpness, -100, 100, d.sharpness),
    artisticEffect: readEnum(attrs.artisticEffect, IMAGE_ARTISTIC_EFFECTS, d.artisticEffect),
    originalSrc:
      typeof attrs.originalSrc === "string" && attrs.originalSrc ? attrs.originalSrc : null,
    effectBaseSrc:
      typeof attrs.effectBaseSrc === "string" && attrs.effectBaseSrc
        ? attrs.effectBaseSrc
        : null,
    wrap: readEnum(attrs.wrap, IMAGE_WRAP_MODES, d.wrap),
    wrapSide: readEnum(attrs.wrapSide, ["left", "right"] as const, d.wrapSide),
    wrapDistance: clampNumber(attrs.wrapDistance, 0, 80, d.wrapDistance),
    floatHAnchor:
      typeof attrs.floatHAnchor === "string" && attrs.floatHAnchor ? attrs.floatHAnchor : null,
    floatHOffset:
      typeof attrs.floatHOffset === "string" && attrs.floatHOffset ? attrs.floatHOffset : null,
    floatVAnchor:
      typeof attrs.floatVAnchor === "string" && attrs.floatVAnchor ? attrs.floatVAnchor : null,
    floatVOffset:
      typeof attrs.floatVOffset === "string" && attrs.floatVOffset ? attrs.floatVOffset : null,
    position: readEnum(attrs.position, IMAGE_POSITIONS, d.position),
    zIndex: clampNumber(attrs.zIndex, -999, 999, d.zIndex),
    hidden: readBoolean(attrs.hidden),
    groupId: typeof attrs.groupId === "string" && attrs.groupId ? attrs.groupId : null,
    fixedPosition: readBoolean(attrs.fixedPosition),
  };
}

export function buildImageStyle(raw: ImageAttrs): string {
  const attrs = raw;
  const styles: string[] = [
    "display:block",
    "max-width:100%",
    "box-sizing:border-box",
  ];

  let borderRadius = "4px";
  let border: string | null = null;
  let borderBottom: string | null = null;
  let outline: string | null = null;
  let clipPath: string | null = null;
  let maskImage: string | null = null;
  let aspectRatio: string | null = null;
  let objectFit: string | null = null;
  let reflection = false;
  let float: string | null = null;
  let clear: string | null = null;
  let positionRelative = false;
  let zIndex: number | null = null;
  let margin = "6px auto 6px 0";
  const boxShadows: string[] = [];
  const transformParts: string[] = [];
  const filters: string[] = [];

  if (attrs.rounded) borderRadius = "16px";

  if (attrs.shape === "rounded") borderRadius = "14px";
  else if (attrs.shape === "circle") {
    borderRadius = "50%";
    aspectRatio = "1 / 1";
    objectFit = "cover";
  } else if (attrs.shape === "oval") borderRadius = "50%";
  else if (attrs.shape === "diamond") {
    clipPath = "polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)";
  } else if (attrs.shape === "hexagon") {
    clipPath = "polygon(25% 0%, 75% 0%, 100% 50%, 75% 100%, 25% 100%, 0% 50%)";
  } else if (attrs.shape === "triangle") {
    clipPath = "polygon(50% 0%, 100% 100%, 0% 100%)";
  }

  switch (attrs.pictureStyle) {
    case "rounded":
      if (attrs.shape === "rectangle") borderRadius = "14px";
      break;
    case "shadow":
      boxShadows.push("0 6px 16px rgba(0,0,0,0.25)");
      break;
    case "glow":
      boxShadows.push("0 0 14px 4px rgba(0,117,222,0.55)");
      break;
    case "reflection":
      reflection = true;
      break;
    case "bevel":
      boxShadows.push(
        "inset 3px 3px 7px rgba(255,255,255,0.65)",
        "inset -3px -3px 7px rgba(0,0,0,0.35)",
      );
      break;
    case "threeD":
      transformParts.push("perspective(900px) rotateY(-14deg) rotateX(6deg)");
      boxShadows.push("8px 10px 20px rgba(0,0,0,0.25)");
      break;
    case "oval":
      borderRadius = "50%";
      break;
    case "circle":
      borderRadius = "50%";
      aspectRatio = "1 / 1";
      objectFit = "cover";
      break;
    case "polaroid":
      border = "10px solid #ffffff";
      borderBottom = "28px solid #ffffff";
      boxShadows.push("0 6px 18px rgba(0,0,0,0.22)");
      break;
    case "frame":
      border = "6px solid #ffffff";
      outline = "1px solid rgba(0,0,0,0.18)";
      boxShadows.push("0 3px 10px rgba(0,0,0,0.16)");
      break;
    case "outline":
      border = "2px solid #2f2a24";
      boxShadows.push("0 2px 8px rgba(0,0,0,0.18)");
      break;
    default:
      break;
  }

  if (attrs.borderWidth > 0) {
    border = `${attrs.borderWidth}px ${attrs.borderStyle} ${attrs.borderColor}`;
    borderBottom = null;
  }

  if (attrs.shadow) boxShadows.push("0 4px 12px rgba(0,0,0,0.22)");
  if (attrs.glow) boxShadows.push("0 0 14px 4px rgba(0,117,222,0.55)");
  if (attrs.reflection) reflection = true;
  if (attrs.softEdges) {
    maskImage = "radial-gradient(ellipse at center, #000 62%, transparent 100%)";
  }
  if (attrs.bevel) {
    boxShadows.push(
      "inset 3px 3px 7px rgba(255,255,255,0.65)",
      "inset -3px -3px 7px rgba(0,0,0,0.35)",
    );
  }
  if (attrs.rotate3d) transformParts.push("perspective(900px) rotateY(-14deg) rotateX(6deg)");

  if (attrs.width) styles.push(`width:${attrs.width}px`);
  if (attrs.height) styles.push(`height:${attrs.height}px`);
  if (aspectRatio) styles.push(`aspect-ratio:${aspectRatio}`);
  if (objectFit) styles.push(`object-fit:${objectFit}`);

  if (attrs.position !== "none") {
    positionRelative = true;
    switch (attrs.position) {
      case "top-left":
        margin = "0 auto 6px 0";
        break;
      case "top-center":
        margin = "0 auto 6px";
        break;
      case "top-right":
        margin = "0 0 6px auto";
        break;
      case "middle-left":
        float = "left";
        margin = `6px ${attrs.wrapDistance}px 6px 0`;
        break;
      case "middle-center":
        margin = "6px auto";
        break;
      case "middle-right":
        float = "right";
        margin = `6px 0 6px ${attrs.wrapDistance}px`;
        break;
      case "bottom-left":
        margin = "6px auto 0 0";
        break;
      case "bottom-center":
        margin = "6px auto 0";
        break;
      case "bottom-right":
        margin = "6px 0 0 auto";
        break;
      default:
        break;
    }
  } else if (
    attrs.wrap === "square" ||
    attrs.wrap === "tight" ||
    attrs.wrap === "through"
  ) {
    const side = attrs.wrapSide === "right" ? "right" : "left";
    float = side;
    margin =
      side === "left"
        ? `6px ${attrs.wrapDistance}px 6px 0`
        : `6px 0 6px ${attrs.wrapDistance}px`;
  } else if (attrs.wrap === "behind" || attrs.wrap === "front") {
    positionRelative = true;
    zIndex =
      attrs.zIndex !== 0
        ? attrs.zIndex
        : attrs.wrap === "behind"
          ? -1
          : 2;
    margin = attrs.height
      ? `6px auto -${attrs.height + 6}px`
      : "6px auto";
  } else if (attrs.wrap === "topBottom") {
    clear = "both";
    margin =
      attrs.align === "center"
        ? "6px auto"
        : attrs.align === "right"
          ? "6px 0 6px auto"
          : "6px auto 6px 0";
  } else {
    margin =
      attrs.align === "center"
        ? "6px auto"
        : attrs.align === "right"
          ? "6px 0 6px auto"
          : "6px auto 6px 0";
  }

  if (attrs.zIndex !== 0) {
    positionRelative = true;
    zIndex = attrs.zIndex;
  }

  styles.push(`margin:${margin}`);
  if (float) styles.push(`float:${float}`);
  if (clear) styles.push(`clear:${clear}`);
  if (positionRelative) styles.push("position:relative");
  if (zIndex != null) styles.push(`z-index:${zIndex}`);
  styles.push(`border-radius:${borderRadius}`);
  if (border) styles.push(`border:${border}`);
  if (borderBottom) styles.push(`border-bottom:${borderBottom}`);
  if (outline) styles.push(`outline:${outline}`);
  if (clipPath) styles.push(`clip-path:${clipPath}`);
  if (maskImage) {
    styles.push(`-webkit-mask-image:${maskImage}`);
    styles.push(`mask-image:${maskImage}`);
  }
  if (boxShadows.length > 0) styles.push(`box-shadow:${boxShadows.join(", ")}`);
  if (reflection) {
    styles.push("-webkit-box-reflect:below 4px linear-gradient(transparent, rgba(0,0,0,0.35))");
  }
  if (attrs.valign !== "top") styles.push(`vertical-align:${attrs.valign}`);
  if (attrs.opacity !== 100) styles.push(`opacity:${attrs.opacity / 100}`);

  if (attrs.rotate3d || attrs.rotate !== 0 || attrs.flipH || attrs.flipV) {
    if (attrs.rotate !== 0) transformParts.push(`rotate(${attrs.rotate}deg)`);
    if (attrs.flipH || attrs.flipV) {
      transformParts.push(
        `scale(${attrs.flipH ? -1 : 1}, ${attrs.flipV ? -1 : 1})`,
      );
    }
    if (transformParts.length > 0) styles.push(`transform:${transformParts.join(" ")}`);
  }

  switch (attrs.colorEffect) {
    case "grayscale":
      filters.push("grayscale(1)");
      break;
    case "sepia":
      filters.push("sepia(0.85)");
      break;
    case "cool":
      filters.push("sepia(0.25)", "hue-rotate(165deg)", "saturate(1.25)");
      break;
    case "warm":
      filters.push("sepia(0.35)", "saturate(1.3)");
      break;
    case "vintage":
      filters.push("sepia(0.55)", "contrast(0.95)", "brightness(1.05)", "saturate(0.85)");
      break;
    case "dramatic":
      filters.push("contrast(1.35)", "brightness(0.95)", "saturate(1.15)");
      break;
    default:
      break;
  }

  if (attrs.temperature > 0) {
    filters.push(
      `sepia(${(attrs.temperature * 0.004).toFixed(3)})`,
      `saturate(${(1 + attrs.temperature * 0.005).toFixed(3)})`,
    );
  } else if (attrs.temperature < 0) {
    const amount = Math.abs(attrs.temperature);
    filters.push(
      `sepia(${(amount * 0.002).toFixed(3)})`,
      `hue-rotate(${(amount * 1.6).toFixed(1)}deg)`,
      `saturate(${(1 + amount * 0.004).toFixed(3)})`,
    );
  }
  if (attrs.brightness !== 100) filters.push(`brightness(${attrs.brightness}%)`);
  if (attrs.contrast !== 100) filters.push(`contrast(${attrs.contrast}%)`);
  if (attrs.saturation !== 100) filters.push(`saturate(${attrs.saturation}%)`);
  if (attrs.sharpness < 0) {
    filters.push(`blur(${Math.min(5, Math.abs(attrs.sharpness) / 20).toFixed(2)}px)`);
  } else if (attrs.sharpness > 0) {
    const level =
      attrs.sharpness <= 33 ? "low" : attrs.sharpness <= 66 ? "medium" : "strong";
    filters.push(`url(#rte-img-sharpen-${level})`);
  }
  if (filters.length > 0) styles.push(`filter:${filters.join(" ")}`);

  if (attrs.hidden) styles.push("visibility:hidden");

  return styles.join("; ");
}

function readNumberAttr(
  element: HTMLElement,
  name: string,
  min: number,
  max: number,
  fallback: number,
): number {
  const raw = element.getAttribute(name);
  if (raw == null || raw === "") return fallback;
  return clampNumber(raw, min, max, fallback);
}

function readBooleanAttr(element: HTMLElement, name: string): boolean {
  return element.getAttribute(name) === "true";
}

const ResizableImageBase = TiptapImage.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (element) =>
          parsePixelNumber(element.style.width || element.getAttribute("width")),
        renderHTML: () => ({}),
      },
      height: {
        default: null,
        parseHTML: (element) =>
          parsePixelNumber(element.style.height || element.getAttribute("height")),
        renderHTML: () => ({}),
      },
      align: {
        default: IMAGE_FORMATTING_DEFAULTS.align,
        parseHTML: (element) =>
          readEnum(element.getAttribute("data-align"), ["left", "center", "right"] as const, "left"),
        renderHTML: () => ({}),
      },
      valign: {
        default: IMAGE_FORMATTING_DEFAULTS.valign,
        parseHTML: (element) =>
          readEnum(element.getAttribute("data-valign"), ["top", "middle", "bottom"] as const, "top"),
        renderHTML: () => ({}),
      },
      rotate: {
        default: 0,
        parseHTML: (element) => normalizeRotation(element.getAttribute("data-rotate")),
        renderHTML: () => ({}),
      },
      flipH: {
        default: false,
        parseHTML: (element) => readBooleanAttr(element, "data-flip-h"),
        renderHTML: () => ({}),
      },
      flipV: {
        default: false,
        parseHTML: (element) => readBooleanAttr(element, "data-flip-v"),
        renderHTML: () => ({}),
      },
      opacity: {
        default: 100,
        parseHTML: (element) => readNumberAttr(element, "data-opacity", 10, 100, 100),
        renderHTML: () => ({}),
      },
      borderWidth: {
        default: 0,
        parseHTML: (element) => {
          const data = element.getAttribute("data-border-width");
          if (data != null && data !== "") return clampNumber(data, 0, 40, 0);
          const legacy = element.getAttribute("data-border");
          if (legacy && legacy in LEGACY_BORDER_WIDTH) return LEGACY_BORDER_WIDTH[legacy] ?? 0;
          const inline = parseFloat(element.style.borderWidth);
          return Number.isFinite(inline) && inline > 0 ? Math.round(inline) : 0;
        },
        renderHTML: () => ({}),
      },
      borderStyle: {
        default: IMAGE_FORMATTING_DEFAULTS.borderStyle,
        parseHTML: (element) =>
          readEnum(
            element.getAttribute("data-border-style") || element.style.borderStyle,
            IMAGE_BORDER_STYLES,
            "solid",
          ),
        renderHTML: () => ({}),
      },
      borderColor: {
        default: IMAGE_FORMATTING_DEFAULTS.borderColor,
        parseHTML: (element) =>
          normalizeHexColor(
            element.getAttribute("data-border-color") || element.style.borderColor,
          ),
        renderHTML: () => ({}),
      },
      rounded: {
        default: false,
        parseHTML: (element) => readBooleanAttr(element, "data-rounded"),
        renderHTML: () => ({}),
      },
      shadow: {
        default: false,
        parseHTML: (element) => readBooleanAttr(element, "data-shadow"),
        renderHTML: () => ({}),
      },
      reflection: {
        default: false,
        parseHTML: (element) => readBooleanAttr(element, "data-reflection"),
        renderHTML: () => ({}),
      },
      glow: {
        default: false,
        parseHTML: (element) => readBooleanAttr(element, "data-glow"),
        renderHTML: () => ({}),
      },
      softEdges: {
        default: false,
        parseHTML: (element) => readBooleanAttr(element, "data-soft-edges"),
        renderHTML: () => ({}),
      },
      bevel: {
        default: false,
        parseHTML: (element) => readBooleanAttr(element, "data-bevel"),
        renderHTML: () => ({}),
      },
      rotate3d: {
        default: false,
        parseHTML: (element) => readBooleanAttr(element, "data-rotate-3d"),
        renderHTML: () => ({}),
      },
      pictureStyle: {
        default: IMAGE_FORMATTING_DEFAULTS.pictureStyle,
        parseHTML: (element) =>
          readEnum(element.getAttribute("data-picture-style"), IMAGE_PICTURE_STYLES, "none"),
        renderHTML: () => ({}),
      },
      shape: {
        default: IMAGE_FORMATTING_DEFAULTS.shape,
        parseHTML: (element) =>
          readEnum(element.getAttribute("data-shape"), IMAGE_SHAPES, "rectangle"),
        renderHTML: () => ({}),
      },
      brightness: {
        default: 100,
        parseHTML: (element) => readNumberAttr(element, "data-brightness", 0, 200, 100),
        renderHTML: () => ({}),
      },
      contrast: {
        default: 100,
        parseHTML: (element) => readNumberAttr(element, "data-contrast", 0, 200, 100),
        renderHTML: () => ({}),
      },
      saturation: {
        default: 100,
        parseHTML: (element) => readNumberAttr(element, "data-saturation", 0, 200, 100),
        renderHTML: () => ({}),
      },
      temperature: {
        default: 0,
        parseHTML: (element) => readNumberAttr(element, "data-temperature", -100, 100, 0),
        renderHTML: () => ({}),
      },
      colorEffect: {
        default: IMAGE_FORMATTING_DEFAULTS.colorEffect,
        parseHTML: (element) =>
          readEnum(element.getAttribute("data-color-effect"), IMAGE_COLOR_EFFECTS, "none"),
        renderHTML: () => ({}),
      },
      sharpness: {
        default: 0,
        parseHTML: (element) => readNumberAttr(element, "data-sharpness", -100, 100, 0),
        renderHTML: () => ({}),
      },
      artisticEffect: {
        default: IMAGE_FORMATTING_DEFAULTS.artisticEffect,
        parseHTML: (element) =>
          readEnum(element.getAttribute("data-artistic-effect"), IMAGE_ARTISTIC_EFFECTS, "none"),
        renderHTML: () => ({}),
      },
      originalSrc: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-original-src") || null,
        renderHTML: () => ({}),
      },
      effectBaseSrc: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-effect-base-src") || null,
        renderHTML: () => ({}),
      },
      wrap: {
        default: IMAGE_FORMATTING_DEFAULTS.wrap,
        parseHTML: (element) =>
          readEnum(element.getAttribute("data-wrap"), IMAGE_WRAP_MODES, "inline"),
        renderHTML: () => ({}),
      },
      wrapSide: {
        default: "left",
        parseHTML: (element) =>
          readEnum(element.getAttribute("data-wrap-side"), ["left", "right"] as const, "left"),
        renderHTML: () => ({}),
      },
      wrapDistance: {
        default: 12,
        parseHTML: (element) => readNumberAttr(element, "data-wrap-distance", 0, 80, 12),
        renderHTML: () => ({}),
      },
      floatHAnchor: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-float-horz-anchor"),
        renderHTML: () => ({}),
      },
      floatHOffset: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-float-horz-offset"),
        renderHTML: () => ({}),
      },
      floatVAnchor: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-float-vert-anchor"),
        renderHTML: () => ({}),
      },
      floatVOffset: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-float-vert-offset"),
        renderHTML: () => ({}),
      },
      position: {
        default: "none",
        parseHTML: (element) =>
          readEnum(element.getAttribute("data-position"), IMAGE_POSITIONS, "none"),
        renderHTML: () => ({}),
      },
      zIndex: {
        default: 0,
        parseHTML: (element) => readNumberAttr(element, "data-z-index", -999, 999, 0),
        renderHTML: () => ({}),
      },
      hidden: {
        default: false,
        parseHTML: (element) => readBooleanAttr(element, "data-hidden"),
        renderHTML: () => ({}),
      },
      groupId: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-group-id") || null,
        renderHTML: () => ({}),
      },
      fixedPosition: {
        default: false,
        parseHTML: (element) => readBooleanAttr(element, "data-fixed-position"),
        renderHTML: () => ({}),
      },
    };
  },
  renderHTML({ node, HTMLAttributes }) {
    const attrs = normalizeImageAttrs(node.attrs as Record<string, unknown>);
    const originalSrc =
      attrs.originalSrc && attrs.originalSrc !== attrs.src ? attrs.originalSrc : null;
    const effectBaseSrc =
      attrs.effectBaseSrc && attrs.effectBaseSrc !== (attrs.originalSrc ?? attrs.src)
        ? attrs.effectBaseSrc
        : null;
    const data: Record<string, string | null> = {
      style: buildImageStyle(attrs),
      "data-align": attrs.align !== "left" ? attrs.align : null,
      "data-valign": attrs.valign !== "top" ? attrs.valign : null,
      "data-rotate": attrs.rotate !== 0 ? String(attrs.rotate) : null,
      "data-flip-h": attrs.flipH ? "true" : null,
      "data-flip-v": attrs.flipV ? "true" : null,
      "data-opacity": attrs.opacity !== 100 ? String(attrs.opacity) : null,
      "data-border-width": attrs.borderWidth > 0 ? String(attrs.borderWidth) : null,
      "data-border-style": attrs.borderWidth > 0 ? attrs.borderStyle : null,
      "data-border-color": attrs.borderWidth > 0 ? attrs.borderColor : null,
      "data-rounded": attrs.rounded ? "true" : null,
      "data-shadow": attrs.shadow ? "true" : null,
      "data-reflection": attrs.reflection ? "true" : null,
      "data-glow": attrs.glow ? "true" : null,
      "data-soft-edges": attrs.softEdges ? "true" : null,
      "data-bevel": attrs.bevel ? "true" : null,
      "data-rotate-3d": attrs.rotate3d ? "true" : null,
      "data-picture-style": attrs.pictureStyle !== "none" ? attrs.pictureStyle : null,
      "data-shape": attrs.shape !== "rectangle" ? attrs.shape : null,
      "data-brightness": attrs.brightness !== 100 ? String(attrs.brightness) : null,
      "data-contrast": attrs.contrast !== 100 ? String(attrs.contrast) : null,
      "data-saturation": attrs.saturation !== 100 ? String(attrs.saturation) : null,
      "data-temperature": attrs.temperature !== 0 ? String(attrs.temperature) : null,
      "data-color-effect": attrs.colorEffect !== "none" ? attrs.colorEffect : null,
      "data-sharpness": attrs.sharpness !== 0 ? String(attrs.sharpness) : null,
      "data-artistic-effect": attrs.artisticEffect !== "none" ? attrs.artisticEffect : null,
      "data-original-src": originalSrc,
      "data-effect-base-src": effectBaseSrc,
      "data-wrap": attrs.wrap !== "inline" ? attrs.wrap : null,
      "data-wrap-side": attrs.wrapSide !== "left" ? attrs.wrapSide : null,
      "data-wrap-distance": attrs.wrapDistance !== 12 ? String(attrs.wrapDistance) : null,
      "data-float-horz-anchor": attrs.floatHAnchor,
      "data-float-horz-offset": attrs.floatHOffset,
      "data-float-vert-anchor": attrs.floatVAnchor,
      "data-float-vert-offset": attrs.floatVOffset,
      "data-position": attrs.position !== "none" ? attrs.position : null,
      "data-z-index": attrs.zIndex !== 0 ? String(attrs.zIndex) : null,
      "data-hidden": attrs.hidden ? "true" : null,
      "data-group-id": attrs.groupId,
      "data-fixed-position": attrs.fixedPosition ? "true" : null,
    };
    return ["img", mergeAttributes(HTMLAttributes, data)];
  },
});

export const ResizableImage = ResizableImageBase;

export function readDefaultImageLayout(): Record<string, unknown> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(DEFAULT_IMAGE_LAYOUT_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return {};
    const result: Record<string, unknown> = {};
    if (
      typeof parsed.width === "number" &&
      Number.isFinite(parsed.width) &&
      parsed.width > 0
    ) {
      result.width = clampNumber(parsed.width, 16, 4000, 16);
    }
    if (
      typeof parsed.height === "number" &&
      Number.isFinite(parsed.height) &&
      parsed.height > 0
    ) {
      result.height = clampNumber(parsed.height, 16, 4000, 16);
    }
    if (typeof parsed.align === "string") {
      result.align = readEnum(parsed.align, ["left", "center", "right"] as const, "left");
    }
    if (typeof parsed.wrap === "string") {
      result.wrap = readEnum(parsed.wrap, IMAGE_WRAP_MODES, "inline");
    }
    if (typeof parsed.wrapSide === "string") {
      result.wrapSide = readEnum(parsed.wrapSide, ["left", "right"] as const, "left");
    }
    if (typeof parsed.wrapDistance === "number") {
      result.wrapDistance = clampNumber(parsed.wrapDistance, 0, 80, 12);
    }
    if (typeof parsed.position === "string") {
      result.position = readEnum(parsed.position, IMAGE_POSITIONS, "none");
    }
    if (typeof parsed.valign === "string") {
      result.valign = readEnum(parsed.valign, ["top", "middle", "bottom"] as const, "top");
    }
    return result;
  } catch {
    return {};
  }
}

export function saveDefaultImageLayout(layout: {
  width: number | null;
  height: number | null;
  align: ImageAlign;
  valign: ImageValign;
  wrap: ImageWrapMode;
  wrapSide: "left" | "right";
  wrapDistance: number;
  position: ImagePosition;
}): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DEFAULT_IMAGE_LAYOUT_KEY, JSON.stringify(layout));
  } catch {
    // ignore storage failures
  }
}

export function getSelectedImagePos(editor: Editor): number | null {
  const selection = editor.state.selection;
  if (selection instanceof NodeSelection && selection.node.type.name === "image") {
    return selection.from;
  }
  let found: number | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== "image") return true;
    if (selection.from >= pos && selection.from <= pos + node.nodeSize) {
      found = pos;
      return false;
    }
    return true;
  });
  return found;
}
