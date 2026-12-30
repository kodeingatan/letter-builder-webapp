export type FlowEntry = Element | "break";

export interface FlowPaginateOptions {
  usableHeight: number;
  /** Page-specific usable height; defaults to `usableHeight`. */
  usableHeightForPage?: (pageIndex: number) => number;
  contentWidth: number;
  fontFamily: string;
  fontSize: string;
  lineHeight: string;
  color: string;
  fontWeight: string;
  letterSpacing: string;
  wordSpacing: string;
}

export interface FlowPaginateResult {
  pages: string[][];
  signature: string;
}

interface NodeMeasurement {
  height: number;
  marginTop: number;
  marginBottom: number;
  extent: number;
}

const FIT_TOLERANCE = 0.75;

function isTable(node: Element): node is HTMLTableElement {
  return node.tagName === "TABLE";
}

function isList(node: Element): node is HTMLTableElement | HTMLUListElement | HTMLOListElement {
  return node.tagName === "UL" || node.tagName === "OL";
}

function directListItems(list: Element): HTMLLIElement[] {
  return Array.from(list.children).filter(
    (child): child is HTMLLIElement => child.tagName === "LI",
  );
}

function removeTrailingBreaks(element: Element): void {
  let last = element.lastChild;
  while (last) {
    if (last.nodeType === Node.TEXT_NODE && !last.textContent?.trim()) {
      const previous = last.previousSibling;
      last.parentNode?.removeChild(last);
      last = previous;
      continue;
    }
    if (last instanceof HTMLBRElement) {
      const previous = last.previousSibling;
      last.parentNode?.removeChild(last);
      last = previous;
      continue;
    }
    break;
  }
}

function fillEmptyParagraph(paragraph: Element): void {
  if (
    paragraph.querySelector(
      "img, table, svg, video, canvas, iframe, input, hr, br",
    )
  ) {
    return;
  }
  const text = (paragraph.textContent ?? "").replace(/ /g, " ").trim();
  if (text) return;
  paragraph.appendChild(paragraph.ownerDocument.createElement("br"));
}

function preserveEmptyParagraphs(root: ParentNode): void {
  if (root instanceof Element && root.matches("p")) fillEmptyParagraph(root);
  root.querySelectorAll("p").forEach(fillEmptyParagraph);
}

function hasRenderableContent(element: Element): boolean {
  if (element.matches("img, table, svg, video, canvas, iframe, input, hr")) return true;
  if (element.querySelector("img, table, svg, video, canvas, iframe, input, hr")) return true;
  return Boolean(element.textContent?.trim());
}

/** Parses rich text HTML into top-level flow entries for pagination. */
export function htmlToFlowEntries(html: string): FlowEntry[] {
  const root = document.createElement("div");
  root.innerHTML = html;
  preserveEmptyParagraphs(root);
  const entries: FlowEntry[] = [];
  for (const node of Array.from(root.childNodes)) {
    if (node instanceof Element) {
      if (
        node.matches(
          "div[data-rte-page-break], hr[data-rte-page-break], [data-page-break]",
        )
      ) {
        entries.push("break");
        continue;
      }
      if (node.tagName === "SCRIPT" || node.tagName === "STYLE") continue;
      entries.push(node.cloneNode(true) as Element);
    } else if (node.textContent?.trim()) {
      const paragraph = document.createElement("p");
      paragraph.textContent = node.textContent;
      entries.push(paragraph);
    }
  }
  return entries;
}

export function extractFlowEntries(
  expanded: Array<{ type: string }>,
  children: Element[],
): FlowEntry[] {
  const entries: FlowEntry[] = [];
  for (let index = 0; index < expanded.length; index += 1) {
    const block = expanded[index];
    const child = children[index];
    if (block.type === "pageBreak") {
      entries.push("break");
      continue;
    }
    if (!child) continue;
    if (block.type === "richtext") {
      const nodes = Array.from(child.childNodes);
      if (nodes.length === 0) continue;
      for (const node of nodes) {
        if (node instanceof Element) {
          if (node.tagName === "SCRIPT" || node.tagName === "STYLE") continue;
          const clone = node.cloneNode(true) as Element;
          preserveEmptyParagraphs(clone);
          entries.push(clone);
        } else if (node.textContent?.trim()) {
          const paragraph = document.createElement("p");
          paragraph.textContent = node.textContent;
          entries.push(paragraph);
        }
      }
      continue;
    }
    const clone = child.cloneNode(true) as Element;
    preserveEmptyParagraphs(clone);
    entries.push(clone);
  }
  return entries;
}

export function paginateFlowEntries(
  entries: FlowEntry[],
  options: FlowPaginateOptions,
): FlowPaginateResult {
  const scratch = document.createElement("div");
  scratch.className = "doc-body";
  scratch.style.cssText = [
    "position:absolute",
    "left:-10000px",
    "top:0",
    "visibility:hidden",
    "pointer-events:none",
    "padding:0",
    "border:0",
    "margin:0",
    `width:${options.contentWidth}px`,
    `font-family:${options.fontFamily}`,
    `font-size:${options.fontSize}`,
    `line-height:${options.lineHeight}`,
    `font-weight:${options.fontWeight}`,
    `letter-spacing:${options.letterSpacing}`,
    `word-spacing:${options.wordSpacing}`,
    `color:${options.color}`,
  ].join(";");
  document.body.appendChild(scratch);

  const mountClone = (node: Element, container?: Element): Element => {
    scratch.replaceChildren();
    const wrapper = document.createElement("div");
    wrapper.className = "doc-richtext rte-content";
    const clone = node.cloneNode(true) as Element;
    if (container) {
      const holder = container.cloneNode(false) as Element;
      holder.appendChild(clone);
      wrapper.appendChild(holder);
    } else {
      wrapper.appendChild(clone);
    }
    scratch.appendChild(wrapper);
    return clone;
  };

  const measureElement = (element: Element): NodeMeasurement => {
    const rect = element.getBoundingClientRect();
    const styles = window.getComputedStyle(element);
    const marginTop = parseFloat(styles.marginTop) || 0;
    const marginBottom = parseFloat(styles.marginBottom) || 0;
    const height = rect.height;
    return { height, marginTop, marginBottom, extent: height + marginTop + marginBottom };
  };

  const isFloatingImage = (node: Element): boolean => {
    if (node.tagName !== "IMG") return false;
    const wrap = node.getAttribute("data-wrap");
    if (wrap === "square" || wrap === "tight" || wrap === "through") return true;
    const floatStyle = (node.getAttribute("style") ?? "").toLowerCase();
    return /(?:^|;)\s*float\s*:\s*(?:left|right)/.test(floatStyle);
  };

  const measureNode = (node: Element): NodeMeasurement => {
    if (isFloatingImage(node)) {
      return { height: 0, marginTop: 0, marginBottom: 0, extent: 0 };
    }
    const clone = mountClone(node);
    return measureElement(clone);
  };

  const splitTextElement = (
    node: Element,
    maxHeight: number,
    container?: Element,
  ): { head: Element; tail: Element } | null => {
    if (maxHeight <= 0) return null;
    const clone = mountClone(node, container);
    const rect = clone.getBoundingClientRect();
    const limit = rect.top + maxHeight + FIT_TOLERANCE;
    const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    let splitText: Text | null = null;
    let splitOffset = 0;
    let current = walker.nextNode();

    while (current) {
      const text = current as Text;
      const length = text.data.length;
      if (length > 0) {
        range.setStart(text, length - 1);
        range.setEnd(text, length);
        const lastBottom = range.getBoundingClientRect().bottom;
        if (lastBottom > limit) {
          range.setStart(text, 0);
          range.setEnd(text, 1);
          if (range.getBoundingClientRect().bottom > limit) {
            splitText = text;
            splitOffset = 0;
            break;
          }
          let low = 1;
          let high = length - 1;
          let answer = length;
          while (low <= high) {
            const middle = (low + high) >> 1;
            range.setStart(text, middle);
            range.setEnd(text, middle + 1);
            if (range.getBoundingClientRect().bottom > limit) {
              answer = middle;
              high = middle - 1;
            } else {
              low = middle + 1;
            }
          }
          splitText = text;
          splitOffset = answer;
          break;
        }
      }
      current = walker.nextNode();
    }

    if (!splitText || splitOffset >= splitText.data.length) return null;

    const headRange = document.createRange();
    headRange.setStart(clone, 0);
    headRange.setEnd(splitText, splitOffset);
    const headFragment = headRange.cloneContents();

    const tailRange = document.createRange();
    tailRange.setStart(splitText, splitOffset);
    tailRange.setEnd(clone, clone.childNodes.length);
    const tailFragment = tailRange.cloneContents();

    const head = clone.cloneNode(false) as Element;
    head.appendChild(headFragment);
    removeTrailingBreaks(head);
    if (!hasRenderableContent(head)) return null;

    const tail = clone.cloneNode(false) as Element;
    tail.appendChild(tailFragment);
    if (!hasRenderableContent(tail)) return null;

    return { head, tail };
  };

  const splitTable = (
    table: HTMLTableElement,
    maxHeight: number,
    allowOverflow: boolean,
  ): { head: Element; tail: Element } | null => {
    const mounted = mountClone(table) as HTMLTableElement;
    const rows = Array.from(mounted.rows);
    if (rows.length <= 1) return null;

    let headerCount = mounted.tHead ? mounted.tHead.rows.length : 0;
    if (headerCount === 0 && rows.length > 1) {
      const first = rows[0];
      if (first && Array.from(first.cells).some((cell) => cell.tagName === "TH")) {
        headerCount = 1;
      }
    }
    const dataCount = rows.length - headerCount;
    if (dataCount <= 1) return null;

    const heights = rows.map((row) => row.getBoundingClientRect().height);
    const tableHeight = mounted.getBoundingClientRect().height;
    const rowsHeight = heights.reduce((total, value) => total + value, 0);
    const overhead = Math.max(0, tableHeight - rowsHeight);
    const headerHeight = heights
      .slice(0, headerCount)
      .reduce((total, value) => total + value, 0);

    let consumed = overhead + headerHeight;
    let fit = 0;
    for (let index = headerCount; index < rows.length; index += 1) {
      const height = heights[index] ?? 0;
      if (consumed + height > maxHeight + FIT_TOLERANCE) break;
      consumed += height;
      fit += 1;
    }
    if (fit === 0) {
      if (!allowOverflow) return null;
      fit = 1;
    }
    if (fit >= dataCount) return null;

    const firstDataEnd = headerCount + fit;
    const keepHead = new Set<number>();
    for (let index = 0; index < headerCount; index += 1) keepHead.add(index);
    for (let index = headerCount; index < firstDataEnd; index += 1) keepHead.add(index);

    const buildTable = (keep: Set<number>): HTMLTableElement => {
      const clone = table.cloneNode(true) as HTMLTableElement;
      const cloneRows = Array.from(clone.rows);
      cloneRows.forEach((row, index) => {
        if (!keep.has(index)) row.remove();
      });
      return clone;
    };

    const keepTail = new Set<number>();
    for (let index = 0; index < headerCount; index += 1) keepTail.add(index);
    for (let index = firstDataEnd; index < rows.length; index += 1) keepTail.add(index);

    const head = buildTable(keepHead);
    const tail = buildTable(keepTail);
    return { head, tail };
  };

  const splitList = (
    list: Element,
    maxHeight: number,
    allowOverflow: boolean,
  ): { head: Element; tail: Element } | null => {
    const mounted = mountClone(list) as HTMLUListElement | HTMLOListElement;
    const items = directListItems(mounted);
    if (items.length === 0) return null;

    const listHeight = mounted.getBoundingClientRect().height;
    const heights = items.map((item) => item.getBoundingClientRect().height);
    const itemsHeight = heights.reduce((total, value) => total + value, 0);
    const overhead = Math.max(0, listHeight - itemsHeight);
    const ordered = list.tagName === "OL";
    const parsedStart = ordered ? Number.parseInt(list.getAttribute("start") ?? "1", 10) : 1;
    const start = Number.isFinite(parsedStart) ? parsedStart : 1;

    let consumed = overhead;
    let fit = 0;
    for (let index = 0; index < items.length; index += 1) {
      const height = heights[index] ?? 0;
      if (consumed + height > maxHeight + FIT_TOLERANCE) break;
      consumed += height;
      fit += 1;
    }

    if (fit === 0) {
      const firstItem = items[0];
      if (!firstItem) return null;
      const splitItem = splitTextElement(
        firstItem,
        maxHeight - overhead,
        list,
      );
      if (!splitItem) {
        if (!allowOverflow) return null;
        if (items.length <= 1) return null;
        const head = list.cloneNode(true) as Element;
        const headItems = directListItems(head);
        headItems.slice(1).forEach((item) => item.remove());
        const tail = list.cloneNode(true) as Element;
        const tailItems = directListItems(tail);
        tailItems.slice(0, 1).forEach((item) => item.remove());
        if (ordered) tail.setAttribute("start", String(start + 1));
        return { head, tail };
      }
      const head = list.cloneNode(true) as Element;
      const headItems = directListItems(head);
      headItems.slice(1).forEach((item) => item.remove());
      headItems[0]?.replaceWith(splitItem.head);

      const tail = list.cloneNode(true) as Element;
      const tailItems = directListItems(tail);
      tailItems[0]?.replaceWith(splitItem.tail);
      if (ordered) tail.setAttribute("start", String(start));
      return { head, tail };
    }

    if (fit >= items.length) return null;

    const head = list.cloneNode(true) as Element;
    directListItems(head)
      .slice(fit)
      .forEach((item) => item.remove());

    const tail = list.cloneNode(true) as Element;
    directListItems(tail)
      .slice(0, fit)
      .forEach((item) => item.remove());
    if (ordered) tail.setAttribute("start", String(start + fit));
    return { head, tail };
  };

  const splitNode = (
    node: Element,
    maxHeight: number,
    allowOverflow: boolean,
  ): { head: Element; tail: Element } | null => {
    if (isTable(node)) return splitTable(node, maxHeight, allowOverflow);
    if (isList(node)) return splitList(node, maxHeight, allowOverflow);
    return splitTextElement(node, maxHeight);
  };

  // Drop manual breaks and blank paragraphs at the very end, so a break at the
  // end of the document cannot print an extra empty page.
  const trimmed = entries.slice();
  while (trimmed.length > 0) {
    const last = trimmed[trimmed.length - 1];
    if (last === "break" || (last && !hasRenderableContent(last))) trimmed.pop();
    else break;
  }

  const pages: string[][] = [[]];
  let consumed = 0;
  let lastMarginBottom = 0;
  const current = () => pages[pages.length - 1];
  const pageHeight = (pageIndex: number) =>
    options.usableHeightForPage?.(pageIndex) ?? options.usableHeight;
  const startPage = () => {
    pages.push([]);
    consumed = 0;
    lastMarginBottom = 0;
  };

  try {
    for (const entry of trimmed) {
      if (entry === "break") {
        if (current().length > 0) startPage();
        continue;
      }
      const queue: Element[] = [entry];
      while (queue.length > 0) {
        const node = queue.shift();
        if (!node) continue;
        const measurement = measureNode(node);
        const blank = current().length === 0;
        const collapsedTop = Math.max(0, measurement.marginTop - lastMarginBottom);
        const added = measurement.height + measurement.marginBottom + collapsedTop;
        const available = pageHeight(pages.length - 1) - consumed;

        if (added <= available + FIT_TOLERANCE) {
          current().push(node.outerHTML);
          consumed += added;
          lastMarginBottom = measurement.marginBottom;
          continue;
        }

        const canSplit = isTable(node) || isList(node) || Boolean(node.textContent?.trim());
        if (canSplit) {
          const topSpace = blank ? measurement.marginTop : collapsedTop;
          const budget = available - topSpace - measurement.marginBottom;
          const split = blank
            ? splitNode(node, pageHeight(pages.length - 1) - measurement.marginTop - measurement.marginBottom, true)
            : splitNode(node, budget, false);
          if (split) {
            const headClone = mountClone(split.head);
            const headMeasurement = measureElement(headClone);
            current().push(split.head.outerHTML);
            const headTop = Math.max(0, headMeasurement.marginTop - lastMarginBottom);
            consumed += headMeasurement.height + headMeasurement.marginBottom + headTop;
            lastMarginBottom = headMeasurement.marginBottom;
            if (split.tail instanceof HTMLElement && !split.tail.style.marginTop) {
              split.tail.style.marginTop = "0px";
            }
            queue.unshift(split.tail);
            startPage();
            continue;
          }
        }

        if (!blank) {
          startPage();
          queue.unshift(node);
          continue;
        }

        current().push(node.outerHTML);
        consumed += added;
        lastMarginBottom = measurement.marginBottom;
      }
    }
  } finally {
    scratch.remove();
  }

  // A manual break at the end of the document leaves empty pages; drop them.
  while (pages.length > 1 && pages[pages.length - 1]?.length === 0) {
    pages.pop();
  }
  if (pages.length === 0) pages.push([]);

  let hash = 0;
  for (const page of pages) {
    for (const html of page) {
      for (let index = 0; index < html.length; index += 1) {
        hash = (hash * 31 + html.charCodeAt(index)) | 0;
      }
    }
  }
  return {
    pages,
    signature: `${pages.length}:${pages.map((page) => page.length).join(",")}:${hash}`,
  };
}
