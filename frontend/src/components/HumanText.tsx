import React from "react";
import { parseInlineMarkdown, prepareInlineMarkdown } from "@/lib/humanText";

export function HumanText({
  text,
  className = "",
}: {
  text: string | null | undefined;
  className?: string;
}) {
  const tokens = parseInlineMarkdown(prepareInlineMarkdown(text));
  return (
    <span className={className}>
      {tokens.map((token, index) => {
        if (token.type === "strong") {
          return (
            <strong key={index} className="font-semibold">
              {token.text}
            </strong>
          );
        }
        if (token.type === "code") {
          return (
            <code key={index} className="font-mono text-[0.92em] break-words">
              {token.text}
            </code>
          );
        }
        if (token.type === "link") {
          return (
            <a
              key={index}
              href={token.href}
              target="_blank"
              rel="noopener noreferrer"
              className="underline underline-offset-2"
            >
              {token.text}
            </a>
          );
        }
        return <React.Fragment key={index}>{token.text}</React.Fragment>;
      })}
    </span>
  );
}
