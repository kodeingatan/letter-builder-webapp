"use client";

import { useEffect, type ReactNode } from "react";
import { EditorContent, useEditor, useEditorState } from "@tiptap/react";
import type { Editor } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Placeholder } from "@tiptap/extensions";
import { TextAlign } from "@tiptap/extension-text-align";
import { Highlight } from "@tiptap/extension-highlight";
import { TextStyle } from "@tiptap/extension-text-style";
import { Color } from "@tiptap/extension-color";
import {
  AlignCenter,
  AlignJustify,
  AlignLeft,
  AlignRight,
  Bold,
  Code,
  Eraser,
  Highlighter,
  Italic,
  Link as LinkIcon,
  List,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  Strikethrough,
  Underline,
  Undo2,
  Unlink,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface RichTextEditorProps {
  value: string;
  onChange: (html: string) => void;
  className?: string;
  placeholder?: string;
  readOnly?: boolean;
  ariaLabel?: string;
}

const HIGHLIGHT_COLOR = "#fef08a";

const CONTENT_CLASS = [
  "min-h-[8rem] max-h-[50vh] overflow-y-auto px-3 py-2 text-[13px] leading-relaxed outline-none",
  "[&_p]:my-1",
  "[&_h1]:my-2 [&_h1]:text-lg [&_h1]:font-semibold [&_h1]:leading-tight",
  "[&_h2]:my-2 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:leading-tight",
  "[&_h3]:my-1.5 [&_h3]:text-[14px] [&_h3]:font-semibold [&_h3]:leading-tight",
  "[&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-5",
  "[&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-5",
  "[&_li]:my-0.5",
  "[&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:border-line-strong [&_blockquote]:pl-3 [&_blockquote]:text-muted",
  "[&_code]:rounded [&_code]:bg-warm [&_code]:px-1 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[12px]",
  "[&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-[6px] [&_pre]:bg-ink [&_pre]:p-3 [&_pre]:text-[12px] [&_pre]:text-canvas [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_pre_code]:text-canvas",
  "[&_a]:text-brand [&_a]:underline",
  "[&_hr]:my-3 [&_hr]:border-line",
  "[&_mark]:rounded [&_mark]:px-0.5 [&_mark]:text-ink",
  "[&_.is-editor-empty:first-child::before]:pointer-events-none [&_.is-editor-empty:first-child::before]:float-left [&_.is-editor-empty:first-child::before]:h-0 [&_.is-editor-empty:first-child::before]:text-faint [&_.is-editor-empty:first-child::before]:content-[attr(data-placeholder)]",
].join(" ");

function ToolButton({
  active,
  disabled,
  onClick,
  title,
  children,
}: {
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  title: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-pressed={active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
      className={cn(
        "flex h-7 min-w-7 items-center justify-center rounded-[4px] px-1.5 text-muted transition-colors",
        active ? "bg-brand/10 text-brand" : "hover:bg-warm hover:text-ink",
        disabled && "pointer-events-none opacity-40",
      )}
    >
      {children}
    </button>
  );
}

function ToolbarDivider() {
  return <span className="mx-0.5 h-5 w-px shrink-0 bg-line" aria-hidden="true" />;
}

function normalizeHexColor(value: unknown): string {
  const color = String(value ?? "");
  return /^#[0-9a-f]{6}$/i.test(color) ? color : "#000000";
}

/**
 * Rich text editor built on Tiptap. Stores HTML content and keeps it in sync
 * with the `value` prop, so it can be used both for new records and editing.
 */
export function RichTextEditor({
  value,
  onChange,
  className,
  placeholder,
  readOnly,
  ariaLabel,
}: RichTextEditorProps) {
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
        link: {
          openOnClick: false,
          autolink: true,
          defaultProtocol: "https",
          HTMLAttributes: {
            rel: "noopener noreferrer nofollow",
            target: "_blank",
          },
        },
      }),
      TextStyle,
      Color,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Placeholder.configure({ placeholder: placeholder ?? "Tulis konten..." }),
    ],
    content: value,
    editable: !readOnly,
    immediatelyRender: false,
    editorProps: {
      attributes: {
        class: CONTENT_CLASS,
        role: "textbox",
        "aria-multiline": "true",
        ...(ariaLabel ? { "aria-label": ariaLabel } : {}),
      },
    },
    onUpdate: ({ editor: current }) => {
      onChange(current.isEmpty ? "" : current.getHTML());
    },
  });

  const state = useEditorState({
    editor,
    selector: ({ editor: current }) => {
      if (!current) return null;
      const rawColor = current.getAttributes("textStyle").color;
      return {
        bold: current.isActive("bold"),
        italic: current.isActive("italic"),
        underline: current.isActive("underline"),
        strike: current.isActive("strike"),
        code: current.isActive("code"),
        codeBlock: current.isActive("codeBlock"),
        blockquote: current.isActive("blockquote"),
        bulletList: current.isActive("bulletList"),
        orderedList: current.isActive("orderedList"),
        link: current.isActive("link"),
        highlight: current.isActive("highlight"),
        block: current.isActive("heading", { level: 1 })
          ? "h1"
          : current.isActive("heading", { level: 2 })
            ? "h2"
            : current.isActive("heading", { level: 3 })
              ? "h3"
              : "p",
        align: current.isActive({ textAlign: "center" })
          ? "center"
          : current.isActive({ textAlign: "right" })
            ? "right"
            : current.isActive({ textAlign: "justify" })
              ? "justify"
              : "left",
        color: normalizeHexColor(rawColor),
        canUndo: current.can().undo(),
        canRedo: current.can().redo(),
      };
    },
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!readOnly);
  }, [editor, readOnly]);

  // Keep external value changes (e.g. reopening the edit dialog) in sync
  // without clobbering the content while the user is typing.
  useEffect(() => {
    if (!editor) return;
    const current = editor.getHTML();
    if (current === value) return;
    if (editor.isEmpty && (value === "" || value === "<p></p>")) return;
    editor.commands.setContent(value, { emitUpdate: false });
  }, [editor, value]);

  const setLink = () => {
    if (!editor) return;
    const previous = (editor.getAttributes("link").href as string | undefined) ?? "";
    const input = window.prompt("Masukkan URL tautan:", previous || "https://");
    if (input === null) return;
    const url = input.trim();
    if (!url) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href: url }).run();
  };

  const setHeading = (block: string) => {
    if (!editor) return;
    const level = block === "h1" ? 1 : block === "h2" ? 2 : block === "h3" ? 3 : null;
    const chain = editor.chain().focus();
    if (level === null) chain.setParagraph().run();
    else chain.setHeading({ level }).run();
  };

  const setAlign = (align: "left" | "center" | "right" | "justify") => {
    if (!editor) return;
    editor.chain().focus().setTextAlign(align).run();
  };

  return (
    <div
      className={cn(
        "relative flex flex-col overflow-hidden rounded-[6px] border border-line bg-canvas transition-[border-color,box-shadow] duration-100 focus-within:border-brand focus-within:ring-2 focus-within:ring-brand/15",
        readOnly && "cursor-default bg-warm",
        className,
      )}
    >
      {!readOnly ? (
        <div
          role="toolbar"
          aria-label="Format teks"
          className="flex flex-wrap items-center gap-0.5 border-b border-line bg-warm/40 p-1.5"
        >
          <select
            aria-label="Format blok"
            title="Format blok"
            value={state?.block ?? "p"}
            disabled={!editor}
            onChange={(event) => setHeading(event.target.value)}
            className="h-7 rounded-[4px] border border-line bg-canvas px-1.5 text-[11px] text-ink outline-none focus:border-brand disabled:opacity-40"
          >
            <option value="p">Paragraf</option>
            <option value="h1">Judul 1</option>
            <option value="h2">Judul 2</option>
            <option value="h3">Judul 3</option>
          </select>

          <ToolbarDivider />

          <ToolButton
            title="Tebal"
            active={state?.bold}
            disabled={!editor}
            onClick={() => editor?.chain().focus().toggleBold().run()}
          >
            <Bold className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton
            title="Miring"
            active={state?.italic}
            disabled={!editor}
            onClick={() => editor?.chain().focus().toggleItalic().run()}
          >
            <Italic className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton
            title="Garis bawah"
            active={state?.underline}
            disabled={!editor}
            onClick={() => editor?.chain().focus().toggleUnderline().run()}
          >
            <Underline className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton
            title="Coret"
            active={state?.strike}
            disabled={!editor}
            onClick={() => editor?.chain().focus().toggleStrike().run()}
          >
            <Strikethrough className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton
            title="Kode inline"
            active={state?.code}
            disabled={!editor}
            onClick={() => editor?.chain().focus().toggleCode().run()}
          >
            <Code className="h-3.5 w-3.5" />
          </ToolButton>

          <ToolbarDivider />

          <ToolButton
            title="Rata kiri"
            active={state?.align === "left"}
            disabled={!editor}
            onClick={() => setAlign("left")}
          >
            <AlignLeft className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton
            title="Rata tengah"
            active={state?.align === "center"}
            disabled={!editor}
            onClick={() => setAlign("center")}
          >
            <AlignCenter className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton
            title="Rata kanan"
            active={state?.align === "right"}
            disabled={!editor}
            onClick={() => setAlign("right")}
          >
            <AlignRight className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton
            title="Rata kiri-kanan"
            active={state?.align === "justify"}
            disabled={!editor}
            onClick={() => setAlign("justify")}
          >
            <AlignJustify className="h-3.5 w-3.5" />
          </ToolButton>

          <ToolbarDivider />

          <ToolButton
            title="List tak berurut"
            active={state?.bulletList}
            disabled={!editor}
            onClick={() => editor?.chain().focus().toggleBulletList().run()}
          >
            <List className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton
            title="List berurut"
            active={state?.orderedList}
            disabled={!editor}
            onClick={() => editor?.chain().focus().toggleOrderedList().run()}
          >
            <ListOrdered className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton
            title="Kutipan"
            active={state?.blockquote}
            disabled={!editor}
            onClick={() => editor?.chain().focus().toggleBlockquote().run()}
          >
            <Quote className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton
            title="Blok kode"
            active={state?.codeBlock}
            disabled={!editor}
            onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
          >
            <Code className="h-3.5 w-3.5" />
          </ToolButton>

          <ToolbarDivider />

          <ToolButton
            title="Sorot teks"
            active={state?.highlight}
            disabled={!editor}
            onClick={() =>
              editor
                ?.chain()
                .focus()
                .toggleHighlight({ color: HIGHLIGHT_COLOR })
                .run()
            }
          >
            <Highlighter className="h-3.5 w-3.5" />
          </ToolButton>
          <label
            title="Warna teks"
            className="relative flex h-7 w-7 cursor-pointer items-center justify-center rounded-[4px] text-muted transition-colors hover:bg-warm hover:text-ink"
          >
            <span className="pointer-events-none flex flex-col items-center text-[11px] font-semibold leading-none">
              A
              <span
                className="mt-0.5 h-1 w-3 rounded-sm"
                style={{ backgroundColor: state?.color ?? "#000000" }}
              />
            </span>
            <input
              type="color"
              aria-label="Warna teks"
              title="Warna teks"
              disabled={!editor}
              value={state?.color ?? "#000000"}
              onChange={(event) =>
                editor?.chain().focus().setColor(event.target.value).run()
              }
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-default"
            />
          </label>
          <ToolButton
            title="Hapus format"
            disabled={!editor}
            onClick={() =>
              editor?.chain().focus().unsetAllMarks().clearNodes().run()
            }
          >
            <Eraser className="h-3.5 w-3.5" />
          </ToolButton>

          <ToolbarDivider />

          <ToolButton
            title="Tautan"
            active={state?.link}
            disabled={!editor}
            onClick={setLink}
          >
            <LinkIcon className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton
            title="Hapus tautan"
            disabled={!editor || !state?.link}
            onClick={() =>
              editor?.chain().focus().extendMarkRange("link").unsetLink().run()
            }
          >
            <Unlink className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton
            title="Garis pemisah"
            disabled={!editor}
            onClick={() => editor?.chain().focus().setHorizontalRule().run()}
          >
            <Minus className="h-3.5 w-3.5" />
          </ToolButton>

          <ToolbarDivider />

          <ToolButton
            title="Urungkan"
            disabled={!editor || !state?.canUndo}
            onClick={() => editor?.chain().focus().undo().run()}
          >
            <Undo2 className="h-3.5 w-3.5" />
          </ToolButton>
          <ToolButton
            title="Ulangi"
            disabled={!editor || !state?.canRedo}
            onClick={() => editor?.chain().focus().redo().run()}
          >
            <Redo2 className="h-3.5 w-3.5" />
          </ToolButton>
        </div>
      ) : null}

      <EditorContent editor={editor} />
    </div>
  );
}
