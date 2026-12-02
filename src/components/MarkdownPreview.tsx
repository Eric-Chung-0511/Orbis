import type { ReactNode } from "react";

interface MarkdownPreviewProps {
  readonly content: string;
  readonly emptyMessage: string;
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g);
  return parts.map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={index} className="font-semibold text-slate-100">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
      return (
        <code
          key={index}
          className="rounded bg-slate-800 px-1 py-0.5 font-mono text-xs text-sky-300"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
      return (
        <em key={index} className="italic text-slate-200">
          {part.slice(1, -1)}
        </em>
      );
    }
    return part;
  });
}

/**
 * Pure presentational Markdown preview without dangerouslySetInnerHTML.
 */
export function MarkdownPreview({ content, emptyMessage }: MarkdownPreviewProps) {
  const trimmed = content.trim();
  if (!trimmed) {
    return <p className="text-sm italic text-slate-500">{emptyMessage}</p>;
  }

  const lines = trimmed.split(/\r?\n/);
  return (
    <div className="space-y-2 text-sm leading-relaxed text-slate-300">
      {lines.map((line, index) => {
        const clean = line.trim();
        if (!clean) {
          return <div key={index} className="h-1" />;
        }
        if (clean.startsWith("### ")) {
          return (
            <h4 key={index} className="text-sm font-semibold text-slate-100">
              {renderInlineMarkdown(clean.slice(4))}
            </h4>
          );
        }
        if (clean.startsWith("## ")) {
          return (
            <h3 key={index} className="text-base font-semibold text-slate-100">
              {renderInlineMarkdown(clean.slice(3))}
            </h3>
          );
        }
        if (clean.startsWith("# ")) {
          return (
            <h2 key={index} className="text-lg font-semibold text-slate-100">
              {renderInlineMarkdown(clean.slice(2))}
            </h2>
          );
        }
        if (clean.startsWith("- ") || clean.startsWith("* ")) {
          return (
            <div key={index} className="flex gap-2 pl-1">
              <span className="text-emerald-400">•</span>
              <span>{renderInlineMarkdown(clean.slice(2))}</span>
            </div>
          );
        }
        return <p key={index}>{renderInlineMarkdown(clean)}</p>;
      })}
    </div>
  );
}
