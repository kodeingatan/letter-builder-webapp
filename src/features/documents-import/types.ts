import type { DocumentContent, PageConfig } from "@/lib/documents/types";

export type ImportFormat = "docx" | "doc" | "pdf";

export interface ConvertedDocument {
  format: ImportFormat;
  title: string;
  content: DocumentContent;
  page: PageConfig;
  warnings: string[];
  stats: {
    images: number;
    words: number;
  };
}

export interface PdfSpanData {
  text: string;
  font: string;
  size: number;
  flags: number;
  color: string;
  bbox: [number, number, number, number];
}

export interface PdfLineData {
  kind: "line";
  bbox: [number, number, number, number];
  baseline?: number;
  spans: PdfSpanData[];
}

export interface PdfImageData {
  kind: "image";
  bbox: [number, number, number, number];
  data: string;
  ext: string;
  width: number;
  height: number;
}

export interface PdfTableData {
  kind: "table";
  bbox: [number, number, number, number];
  rows: string[][];
}

export interface PdfRuleData {
  kind: "rule";
  bbox: [number, number, number, number];
  color?: string;
  thickness?: number;
}

export type PdfBlockData = PdfLineData | PdfImageData | PdfRuleData | PdfTableData;

export interface PdfPageData {
  width: number;
  height: number;
  blocks: PdfBlockData[];
}
