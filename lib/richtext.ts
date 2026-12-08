import sanitizeHtml from "sanitize-html";
import { stripHtmlToText } from "./richtext-utils";

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    "p",
    "br",
    "strong",
    "b",
    "em",
    "i",
    "u",
    "s",
    "h1",
    "h2",
    "h3",
    "blockquote",
    "ul",
    "ol",
    "li",
    "code",
    "pre",
    "a",
    "hr",
  ],
  allowedAttributes: {
    a: ["href", "target", "rel"],
  },
  allowedSchemes: ["http", "https", "mailto"],
  transformTags: {
    a: sanitizeHtml.simpleTransform("a", {
      target: "_blank",
      rel: "noopener noreferrer nofollow",
    }),
  },
};

/**
 * Sanitizes rich-text HTML server-side before storing or rendering.
 * Returns "" if the content has no visible text (e.g. "<p></p>").
 */
export function sanitizeRichText(input: string | null | undefined): string {
  if (!input) return "";
  const cleaned = sanitizeHtml(input, SANITIZE_OPTIONS).trim();
  if (!stripHtmlToText(cleaned)) return "";
  return cleaned;
}
