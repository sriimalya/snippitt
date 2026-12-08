"use client";

import React, { useEffect, useState } from "react";
import { useEditor, EditorContent } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import {
  Bold,
  Italic,
  Strikethrough,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  Quote,
  Link2,
  Unlink,
  Undo2,
  Redo2,
  Check,
  X,
} from "lucide-react";

interface RichTextEditorProps {
  value: string;
  onChange: (html: string, plainTextLength: number) => void;
  placeholder?: string;
  disabled?: boolean;
  maxLength?: number;
}

interface ToolbarBtnProps {
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  title: string;
  children: React.ReactNode;
}

const ToolbarBtn = ({
  onClick,
  active,
  disabled,
  title,
  children,
}: ToolbarBtnProps) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    title={title}
    aria-label={title}
    aria-pressed={active}
    className={`p-1.5 rounded-lg transition-colors disabled:opacity-40 ${
      active
        ? "bg-indigo-100 text-indigo-700"
        : "text-gray-600 hover:bg-gray-200/70 hover:text-gray-900"
    }`}
  >
    {children}
  </button>
);

export const RichTextEditor = ({
  value,
  onChange,
  placeholder = "Write about it if you want — thoughts, quotes, context…",
  disabled = false,
  maxLength = 5000,
}: RichTextEditorProps) => {
  const [showLinkInput, setShowLinkInput] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [textLength, setTextLength] = useState(0);

  const editor = useEditor({
    immediatelyRender: false,
    editable: !disabled,
    extensions: [
      StarterKit.configure({
        heading: { levels: [1, 2, 3] },
      }),
      Link.configure({
        openOnClick: false,
        HTMLAttributes: {
          rel: "noopener noreferrer nofollow",
          target: "_blank",
        },
      }),
      Placeholder.configure({
        placeholder,
      }),
    ],
    content: value || "",
    editorProps: {
      attributes: {
        class:
          "rich-text min-h-[140px] max-h-[420px] overflow-y-auto px-4 py-3 outline-none",
      },
    },
    onUpdate: ({ editor: ed }) => {
      const len = ed.getText().length;
      setTextLength(len);
      const html = len === 0 ? "" : ed.getHTML();
      onChange(html, len);
    },
  });

  useEffect(() => {
    if (!editor) return;
    editor.setEditable(!disabled);
  }, [editor, disabled]);

  // Sync external value resets or async data loads (e.g. EditPostForm)
  useEffect(() => {
    if (!editor) return;
    const currentHtml = editor.getText().length === 0 ? "" : editor.getHTML();
    if (value !== currentHtml) {
      editor.commands.setContent(value || "", { emitUpdate: false });
      setTextLength(editor.getText().length);
    }
  }, [editor, value]);

  const applyLink = () => {
    if (!editor) return;
    const trimmed = linkUrl.trim();
    if (!trimmed) {
      editor.chain().focus().unsetLink().run();
      setShowLinkInput(false);
      setLinkUrl("");
      return;
    }
    const normalized = /^https?:\/\//i.test(trimmed) || trimmed.startsWith("mailto:")
      ? trimmed
      : `https://${trimmed}`;
    editor
      .chain()
      .focus()
      .extendMarkRange("link")
      .setLink({ href: normalized })
      .run();
    setShowLinkInput(false);
    setLinkUrl("");
  };

  const openLinkInput = () => {
    if (!editor) return;
    const previousUrl = editor.getAttributes("link").href || "";
    setLinkUrl(previousUrl);
    setShowLinkInput((prev) => !prev);
  };

  const isOverLimit = textLength > maxLength;

  return (
    <div
      className={`rounded-xl border transition-all overflow-hidden ${
        isOverLimit
          ? "border-red-300 bg-white focus-within:ring-2 focus-within:ring-red-100"
          : "border-gray-200 bg-gray-50 focus-within:bg-white focus-within:border-indigo-500 focus-within:ring-2 focus-within:ring-indigo-100"
      }`}
    >
      {/* Formatting Toolbar */}
      <div className="flex flex-wrap items-center gap-0.5 px-2.5 py-2 border-b border-gray-200/80 bg-gray-100/70">
        <ToolbarBtn
          title="Heading 1"
          active={editor?.isActive("heading", { level: 1 })}
          disabled={disabled || !editor}
          onClick={() =>
            editor?.chain().focus().toggleHeading({ level: 1 }).run()
          }
        >
          <Heading1 size={15} />
        </ToolbarBtn>
        <ToolbarBtn
          title="Heading 2"
          active={editor?.isActive("heading", { level: 2 })}
          disabled={disabled || !editor}
          onClick={() =>
            editor?.chain().focus().toggleHeading({ level: 2 }).run()
          }
        >
          <Heading2 size={15} />
        </ToolbarBtn>
        <ToolbarBtn
          title="Heading 3"
          active={editor?.isActive("heading", { level: 3 })}
          disabled={disabled || !editor}
          onClick={() =>
            editor?.chain().focus().toggleHeading({ level: 3 }).run()
          }
        >
          <Heading3 size={15} />
        </ToolbarBtn>

        <span className="w-px h-4 bg-gray-300 mx-1" />

        <ToolbarBtn
          title="Bold"
          active={editor?.isActive("bold")}
          disabled={disabled || !editor}
          onClick={() => editor?.chain().focus().toggleBold().run()}
        >
          <Bold size={15} />
        </ToolbarBtn>
        <ToolbarBtn
          title="Italic"
          active={editor?.isActive("italic")}
          disabled={disabled || !editor}
          onClick={() => editor?.chain().focus().toggleItalic().run()}
        >
          <Italic size={15} />
        </ToolbarBtn>
        <ToolbarBtn
          title="Strikethrough"
          active={editor?.isActive("strike")}
          disabled={disabled || !editor}
          onClick={() => editor?.chain().focus().toggleStrike().run()}
        >
          <Strikethrough size={15} />
        </ToolbarBtn>

        <span className="w-px h-4 bg-gray-300 mx-1" />

        <ToolbarBtn
          title="Bullet list"
          active={editor?.isActive("bulletList")}
          disabled={disabled || !editor}
          onClick={() => editor?.chain().focus().toggleBulletList().run()}
        >
          <List size={15} />
        </ToolbarBtn>
        <ToolbarBtn
          title="Numbered list"
          active={editor?.isActive("orderedList")}
          disabled={disabled || !editor}
          onClick={() => editor?.chain().focus().toggleOrderedList().run()}
        >
          <ListOrdered size={15} />
        </ToolbarBtn>
        <ToolbarBtn
          title="Quote"
          active={editor?.isActive("blockquote")}
          disabled={disabled || !editor}
          onClick={() => editor?.chain().focus().toggleBlockquote().run()}
        >
          <Quote size={15} />
        </ToolbarBtn>

        <span className="w-px h-4 bg-gray-300 mx-1" />

        <ToolbarBtn
          title="Add or edit link"
          active={editor?.isActive("link") || showLinkInput}
          disabled={disabled || !editor}
          onClick={openLinkInput}
        >
          <Link2 size={15} />
        </ToolbarBtn>
        {editor?.isActive("link") && (
          <ToolbarBtn
            title="Remove link"
            disabled={disabled || !editor}
            onClick={() => editor?.chain().focus().unsetLink().run()}
          >
            <Unlink size={15} />
          </ToolbarBtn>
        )}

        <div className="ml-auto flex items-center gap-0.5">
          <ToolbarBtn
            title="Undo"
            disabled={disabled || !editor?.can().undo()}
            onClick={() => editor?.chain().focus().undo().run()}
          >
            <Undo2 size={14} />
          </ToolbarBtn>
          <ToolbarBtn
            title="Redo"
            disabled={disabled || !editor?.can().redo()}
            onClick={() => editor?.chain().focus().redo().run()}
          >
            <Redo2 size={14} />
          </ToolbarBtn>
        </div>
      </div>

      {/* Inline Link Input */}
      {showLinkInput && (
        <div className="flex items-center gap-2 px-3 py-2 bg-indigo-50/70 border-b border-indigo-100">
          <input
            type="url"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                applyLink();
              } else if (e.key === "Escape") {
                setShowLinkInput(false);
              }
            }}
            placeholder="https://example.com"
            className="flex-1 px-2.5 py-1 text-xs bg-white border border-indigo-200 rounded-lg text-gray-800 outline-none focus:border-indigo-500"
            autoFocus
          />
          <button
            type="button"
            onClick={applyLink}
            className="p-1.5 rounded-lg bg-indigo-600 text-white hover:bg-indigo-700"
            title="Apply link"
          >
            <Check size={13} />
          </button>
          <button
            type="button"
            onClick={() => setShowLinkInput(false)}
            className="p-1.5 rounded-lg text-gray-500 hover:bg-gray-200"
            title="Cancel"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Editor Surface */}
      <EditorContent editor={editor} />

      {/* Footer counter */}
      <div className="px-3.5 py-1.5 border-t border-gray-100 bg-white/60 flex items-center justify-between text-[11px]">
        <span className={isOverLimit ? "text-red-600 font-medium" : "text-gray-400"}>
          {isOverLimit
            ? `Exceeds ${maxLength.toLocaleString()} character limit`
            : "Supports headings, lists, quotes & links"}
        </span>
        <span
          className={`tabular-nums ${
            isOverLimit ? "text-red-600 font-semibold" : "text-gray-400"
          }`}
        >
          {textLength}/{maxLength}
        </span>
      </div>
    </div>
  );
};
