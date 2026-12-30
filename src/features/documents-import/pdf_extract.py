import base64
import io
import json
import sys


def load_fitz():
    try:
        import pymupdf as fitz
    except Exception:
        import fitz
    return fitz


def clean_text(value):
    if not isinstance(value, str):
        return ""
    return "".join(ch for ch in value if ch == "\n" or ch == "\t" or ord(ch) >= 32)


def color_hex(value):
    try:
        number = int(value)
    except Exception:
        return "#000000"
    return "#%06x" % (number & 0xFFFFFF)


def bbox_list(value):
    return [round(float(item), 2) for item in value]


def inside_any(rect, boxes):
    if not rect or len(rect) < 4:
        return False
    x0, y0, x1, y1 = rect[0], rect[1], rect[2], rect[3]
    cx = (x0 + x1) / 2
    cy = (y0 + y1) / 2
    for bx0, by0, bx1, by1 in boxes:
        if bx0 - 2 <= cx <= bx1 + 2 and by0 - 2 <= cy <= by1 + 2:
            return True
    return False


def extract_tables(page):
    tables = []
    boxes = []
    try:
        try:
            finder = page.find_tables(snap_tolerance=8, join_tolerance=8)
        except TypeError:
            finder = page.find_tables()
        except Exception:
            finder = page.find_tables()
        found = getattr(finder, "tables", []) or []
    except Exception:
        found = []
    for table in found:
        try:
            data = table.extract()
        except Exception:
            continue
        if not data:
            continue
        rows = []
        non_empty = 0
        for row in data:
            cells = []
            for cell in row:
                text = clean_text(cell or "").strip()
                if text:
                    non_empty += 1
                cells.append(text)
            if any(cells):
                rows.append(cells)
        if len(rows) >= 2:
            width = max(len(row) for row in rows)
            keep = [
                index
                for index in range(width)
                if any(row[index] for row in rows if index < len(row))
            ]
            if keep and len(keep) < width:
                rows = [
                    [row[index] if index < len(row) else "" for index in keep]
                    for row in rows
                ]
        if len(rows) < 2 or non_empty < 2:
            continue
        try:
            bbox = bbox_list(table.bbox)
        except Exception:
            continue
        tables.append(
            {
                "kind": "table",
                "bbox": bbox,
                "rows": rows,
            }
        )
        boxes.append(bbox)
    return tables, boxes



def extract_rules(page, table_boxes):
    rules = []
    page_width = float(page.rect.width)
    try:
        drawings = page.get_drawings() or []
    except Exception:
        drawings = []
    for drawing in drawings:
        fill = drawing.get("fill")
        if not fill:
            continue
        if min(float(channel) for channel in fill) > 0.45:
            continue
        bbox = bbox_list(drawing.get("rect", [0, 0, 0, 0]))
        width = bbox[2] - bbox[0]
        height = bbox[3] - bbox[1]
        if width < page_width * 0.4 or height <= 0 or height > 12:
            continue
        if inside_any(bbox, table_boxes):
            continue
        color = "#%02x%02x%02x" % tuple(int(max(0.0, min(1.0, float(c))) * 255) for c in fill[:3])
        rules.append(
            {
                "kind": "rule",
                "bbox": bbox,
                "color": color,
                "thickness": round(height, 2),
            }
        )
    rules.sort(key=lambda item: (item["bbox"][1], item["bbox"][0]))
    merged = []
    for rule in rules:
        if merged:
            last = merged[-1]
            if abs(last["bbox"][1] - rule["bbox"][1]) <= 4 and abs(last["bbox"][2] - rule["bbox"][2]) <= 12:
                last["bbox"] = bbox_list(
                    [
                        min(last["bbox"][0], rule["bbox"][0]),
                        min(last["bbox"][1], rule["bbox"][1]),
                        max(last["bbox"][2], rule["bbox"][2]),
                        max(last["bbox"][3], rule["bbox"][3]),
                    ]
                )
                last["thickness"] = round(max(last["thickness"], rule["thickness"]), 2)
                continue
        merged.append(rule)
    return merged


def extract_text(page, table_boxes, fitz):
    lines = []
    flags = fitz.TEXTFLAGS_DICT & ~fitz.TEXT_PRESERVE_LIGATURES
    data = page.get_text("dict", sort=True, flags=flags)
    for block in data.get("blocks", []):
        if block.get("type") != 0:
            continue
        for line in block.get("lines", []):
            bbox = bbox_list(line.get("bbox", [0, 0, 0, 0]))
            if inside_any(bbox, table_boxes):
                continue
            spans = []
            baseline = None
            for span in line.get("spans", []):
                text = clean_text(span.get("text", ""))
                if not text or not text.strip():
                    continue
                origin = span.get("origin") or [0, 0]
                if baseline is None:
                    baseline = float(origin[1])
                spans.append(
                    {
                        "text": text,
                        "font": str(span.get("font") or ""),
                        "size": round(float(span.get("size") or 0), 2),
                        "flags": int(span.get("flags") or 0),
                        "color": color_hex(span.get("color", 0)),
                        "bbox": bbox_list(span.get("bbox", bbox)),
                    }
                )
            if not spans:
                continue
            lines.append(
                {
                    "kind": "line",
                    "bbox": bbox,
                    "baseline": round(float(baseline if baseline is not None else bbox[3]), 2),
                    "spans": spans,
                }
            )
    return lines


def extract_images(page, doc, table_boxes, fitz):
    images = []
    infos = []
    try:
        infos = page.get_image_info(xrefs=True) or []
    except Exception:
        infos = []
    for info in infos:
        bbox = bbox_list(info.get("bbox", [0, 0, 0, 0]))
        if bbox[2] - bbox[0] < 6 or bbox[3] - bbox[1] < 6:
            continue
        if inside_any(bbox, table_boxes):
            continue
        xref = int(info.get("xref") or 0)
        if xref <= 0:
            continue
        try:
            extracted = doc.extract_image(xref)
        except Exception:
            continue
        if not extracted:
            continue
        raw = extracted.get("image")
        ext = str(extracted.get("ext") or "png").lower()
        if not raw:
            continue
        smask = int(extracted.get("smask") or 0)
        if smask > 0:
            try:
                from PIL import Image
                base = fitz.Pixmap(doc, xref)
                if base.alpha:
                    base = fitz.Pixmap(base, 0)
                if base.n != 3:
                    base = fitz.Pixmap(fitz.csRGB, base)
                mask = fitz.Pixmap(doc, smask)
                if mask.n != 1:
                    mask = fitz.Pixmap(fitz.csGRAY, mask)
                alpha = Image.frombytes("L", (mask.width, mask.height), mask.samples)
                mode = "RGB" if base.n == 3 else "L"
                image = Image.frombytes(mode, (base.width, base.height), base.samples).convert("RGB")
                image.putalpha(alpha)
                buffer = io.BytesIO()
                image.save(buffer, format="PNG")
                raw = buffer.getvalue()
                ext = "png"
                extracted["width"] = base.width
                extracted["height"] = base.height
            except Exception:
                pass
        if ext not in ("png", "jpg", "jpeg", "gif", "webp", "bmp"):
            try:
                pixmap = fitz.Pixmap(doc, xref)
                if pixmap.n > 4:
                    pixmap = fitz.Pixmap(fitz.csRGB, pixmap)
                raw = pixmap.tobytes("png")
                ext = "png"
            except Exception:
                continue
        if len(raw) < 48:
            continue
        images.append(
            {
                "kind": "image",
                "bbox": bbox,
                "data": base64.b64encode(raw).decode("ascii"),
                "ext": ext,
                "width": int(extracted.get("width") or info.get("width") or 0),
                "height": int(extracted.get("height") or info.get("height") or 0),
            }
        )
    return images


def main():
    fitz = load_fitz()
    raw = sys.stdin.buffer.read()
    if not raw:
        raise ValueError("empty input")
    doc = fitz.open(stream=raw, filetype="pdf")
    pages = []
    for page in doc:
        rect = page.rect
        tables, table_boxes = extract_tables(page)
        lines = extract_text(page, table_boxes, fitz)
        images = extract_images(page, doc, table_boxes, fitz)
        rules = extract_rules(page, table_boxes)
        blocks = lines + images + rules + tables
        blocks.sort(key=lambda item: (round(item["bbox"][1], 1), round(item["bbox"][0], 1)))
        pages.append(
            {
                "width": round(float(rect.width), 2),
                "height": round(float(rect.height), 2),
                "blocks": blocks,
            }
        )
    metadata = doc.metadata or {}
    doc.close()
    payload = json.dumps(
        {
            "pages": pages,
            "title": clean_text(str(metadata.get("title") or "")).strip(),
        },
        ensure_ascii=False,
    )
    sys.stdout.buffer.write(payload.encode("utf-8"))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        sys.stderr.write(str(exc))
        sys.exit(1)
