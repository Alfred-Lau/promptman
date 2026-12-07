"use client";

import { Fragment, useMemo } from "react";
import {
  parseReleaseNotes,
  type ReleaseNoteBlock,
  type ReleaseNoteInline,
} from "@/lib/releaseNotesHtml";

function renderInlines(inlines: ReleaseNoteInline[]) {
  return inlines.map((node, index) => {
    switch (node.kind) {
      case "strong":
        return <strong key={index}>{node.text}</strong>;
      case "em":
        return <em key={index}>{node.text}</em>;
      case "code":
        return <code key={index}>{node.text}</code>;
      case "link":
        return (
          <a key={index} href={node.href} target="_blank" rel="noreferrer noopener">
            {node.text}
          </a>
        );
      default:
        // 文本里的 \n 用 <br /> 还原（GitHub 的 notes 常用单换行分段）
        return (
          <Fragment key={index}>
            {node.text.split("\n").map((line, lineIndex, all) => (
              <Fragment key={lineIndex}>
                {line}
                {lineIndex < all.length - 1 ? <br /> : null}
              </Fragment>
            ))}
          </Fragment>
        );
    }
  });
}

function renderBlock(block: ReleaseNoteBlock, index: number) {
  switch (block.kind) {
    case "heading": {
      const Tag = (`h${block.level}` as "h2" | "h3" | "h4");
      return <Tag key={index}>{block.text}</Tag>;
    }
    case "list": {
      const Tag = block.ordered ? "ol" : "ul";
      return (
        <Tag key={index}>
          {block.items.map((item, itemIndex) => (
            <li key={itemIndex}>{renderInlines(item)}</li>
          ))}
        </Tag>
      );
    }
    case "code":
      return (
        <pre key={index}>
          <code>{block.text}</code>
        </pre>
      );
    case "divider":
      return <hr key={index} />;
    default:
      return <p key={index}>{renderInlines(block.inlines)}</p>;
  }
}

type ReleaseNotesViewProps = {
  /** electron-updater 的 releaseNotes，可能是 HTML，也可能是纯文本。 */
  notes: string | null | undefined;
  /** 没有内容时的占位文案。 */
  fallback?: string;
  className?: string;
};

/**
 * 把 releaseNotes 渲染成富文本（标题 / 列表 / 加粗 / 行内代码 / 链接）。
 * 解析走白名单，不使用 dangerouslySetInnerHTML。
 */
export function ReleaseNotesView({ notes, fallback, className }: ReleaseNotesViewProps) {
  const blocks = useMemo(() => parseReleaseNotes(notes), [notes]);

  if (!blocks.length) {
    return fallback ? <p className={className}>{fallback}</p> : null;
  }

  return (
    <div className={className ? `release-notes-rich ${className}` : "release-notes-rich"}>
      {blocks.map(renderBlock)}
    </div>
  );
}
