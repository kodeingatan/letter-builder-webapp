import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DEFAULT_PAGE, type PageConfig } from "@/lib/documents/types";
import { newId } from "@/lib/documents/blocks";
import { convertDocxToDocument } from "./docx";
import type { ConvertedDocument } from "./types";

export interface DocConvertOptions {
  fileName?: string;
}

interface CommandResult {
  code: number | null;
  stdout: Buffer;
  stderr: string;
}

function runCommand(
  command: string,
  args: string[],
  options: { timeoutMs?: number; env?: Record<string, string> } = {},
): Promise<CommandResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: options.env ? { ...process.env, ...options.env } : process.env,
    });
    const stdout: Buffer[] = [];
    let stderr = "";
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => {
      child.kill();
      finish(() => reject(new Error("Konversi dokumen melebihi batas waktu.")));
    }, options.timeoutMs ?? 90_000);
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => {
      if (stderr.length < 8000) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      finish(() => reject(error));
    });
    child.on("close", (code) => {
      finish(() => resolve({ code, stdout: Buffer.concat(stdout), stderr }));
    });
  });
}

function isMissingCommand(error: unknown): boolean {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

async function convertWithLibreOffice(inputPath: string, dir: string): Promise<Buffer | null> {
  const candidates = ["soffice", "libreoffice"];
  for (const command of candidates) {
    try {
      const result = await runCommand(command, [
        "--headless",
        "--norestore",
        "--convert-to",
        "docx",
        "--outdir",
        dir,
        inputPath,
      ]);
      if (result.code !== 0) continue;
      const outputPath = path.join(dir, `${path.basename(inputPath, path.extname(inputPath))}.docx`);
      try {
        return await fs.readFile(outputPath);
      } catch {
        continue;
      }
    } catch (error) {
      if (isMissingCommand(error)) continue;
      throw error;
    }
  }
  return null;
}

async function convertWithWordCom(inputPath: string, dir: string): Promise<Buffer | null> {
  if (process.platform !== "win32") return null;
  const outputPath = path.join(dir, "word-converted.docx");
  const script = `
$ErrorActionPreference = 'Stop'
$word = $null
try {
  $word = New-Object -ComObject Word.Application
  $word.Visible = $false
  $word.DisplayAlerts = 0
  $doc = $word.Documents.Open($env:DOC_IMPORT_IN, $false, $true)
  try {
    $doc.SaveAs2($env:DOC_IMPORT_OUT, 16)
  } finally {
    $doc.Close($false)
  }
} finally {
  if ($word -ne $null) {
    try { $word.Quit() } catch {}
    [System.Runtime.InteropServices.Marshal]::ReleaseComObject($word) | Out-Null
  }
}
`;
  const shells = ["powershell.exe", "powershell", "pwsh.exe", "pwsh"];
  for (const shell of shells) {
    try {
      const result = await runCommand(
        shell,
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
        {
          timeoutMs: 120_000,
          env: { DOC_IMPORT_IN: inputPath, DOC_IMPORT_OUT: outputPath },
        },
      );
      if (result.code !== 0) continue;
      try {
        return await fs.readFile(outputPath);
      } catch {
        continue;
      }
    } catch (error) {
      if (isMissingCommand(error)) continue;
      throw error;
    }
  }
  return null;
}

async function convertWithAntiword(inputPath: string): Promise<string | null> {
  const candidates: Array<[string, string[]]> = [
    ["antiword", ["-w", "0", inputPath]],
    ["antiword", [inputPath]],
    ["catdoc", ["-d", "utf-8", inputPath]],
  ];
  for (const [command, args] of candidates) {
    try {
      const result = await runCommand(command, args);
      if (result.code === 0 && result.stdout.length > 0) {
        return result.stdout.toString("utf8");
      }
    } catch (error) {
      if (isMissingCommand(error)) continue;
    }
  }
  return null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function plainTextToHtml(text: string): string {
  const normalized = text.replace(/\r\n?/g, "\n").replace(/\f/g, "\n\n");
  const groups = normalized
    .split(/\n{2,}/)
    .map((group) => group.trim())
    .filter(Boolean);
  if (groups.length === 0) return "<p><br></p>";
  return groups
    .map((group) => {
      const lines = group
        .split("\n")
        .map((line) => line.trimEnd())
        .filter((line) => line.trim().length > 0);
      return `<p>${lines.map((line) => escapeHtml(line)).join("<br>")}</p>`;
    })
    .join("");
}

function stripQuotes(value: string): string {
  return value.replace(/^["']|["']$/g, "");
}

function powerPointPlainText(text: string): string {
  return text
    .replace(/\u2022/g, "•")
    .replace(/\u00a0/g, " ")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
}

async function safeTempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "letter-import-doc-"));
}

export async function convertDocToDocument(
  buffer: Buffer,
  options: DocConvertOptions = {},
): Promise<ConvertedDocument> {
  if (buffer.length >= 4 && buffer[0] === 0x50 && buffer[1] === 0x4b) {
    const result = await convertDocxToDocument(buffer, options);
    return { ...result, format: "doc" };
  }

  const dir = await safeTempDir();
  const inputPath = path.join(dir, "input.doc");
  try {
    await fs.writeFile(inputPath, buffer);

    let convertedDocx: Buffer | null = null;
    try {
      convertedDocx = await convertWithLibreOffice(inputPath, dir);
    } catch {
      convertedDocx = null;
    }
    if (!convertedDocx) {
      try {
        convertedDocx = await convertWithWordCom(inputPath, dir);
      } catch {
        convertedDocx = null;
      }
    }

    if (convertedDocx) {
      const result = await convertDocxToDocument(convertedDocx, options);
      return { ...result, format: "doc" };
    }

    let plainText: string | null = null;
    try {
      plainText = await convertWithAntiword(inputPath);
    } catch {
      plainText = null;
    }
    if (plainText === null) {
      throw new Error(
        "File .doc tidak dapat dikonversi. Pasang Microsoft Word atau LibreOffice agar format lama dapat diimpor dengan rapi.",
      );
    }

    const title =
      stripQuotes(options.fileName ?? "")
        .replace(/\.doc$/i, "")
        .replace(/[_-]+/g, " ")
        .trim() || "Dokumen impor";
    const html = plainTextToHtml(powerPointPlainText(plainText));
    const page: PageConfig = {
      ...DEFAULT_PAGE,
      margins: { ...DEFAULT_PAGE.margins },
    };
    const words = html
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;/gi, " ")
      .trim()
      .split(/\s+/)
      .filter(Boolean).length;
    return {
      format: "doc",
      title: title.slice(0, 100),
      content: {
        version: 1,
        blocks: [{ id: newId("blk"), type: "richtext", html }],
      },
      page,
      warnings: [
        "Format .doc lama diimpor sebagai teks polos karena Microsoft Word/LibreOffice tidak tersedia; gambar dan gaya asli tidak terbawa.",
      ],
      stats: { images: 0, words },
    };
  } finally {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}
