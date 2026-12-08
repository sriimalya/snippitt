"use client";

import React from "react";

interface RichTextRendererProps {
  content: string | null | undefined;
  className?: string;
}

const HTML_TAG_REGEX = /<\/?(p|h[1-6]|strong|b|em|i|u|s|ul|ol|li|blockquote|code|pre|a|br|hr)\b/i;

/**
 * Renders sanitized rich-text HTML from the post editor, or preserves
 * whitespace-pre-line for legacy plain-text posts.
 */
export const RichTextRenderer = ({
  content,
  className = "",
}: RichTextRendererProps) => {
  if (!content || !content.trim()) return null;

  if (!HTML_TAG_REGEX.test(content)) {
    return (
      <p
        className={`text-sm text-gray-600 leading-relaxed whitespace-pre-line ${className}`}
      >
        {content}
      </p>
    );
  }

  return (
    <div
      className={`rich-text ${className}`}
      dangerouslySetInnerHTML={{ __html: content }}
    />
  );
};
