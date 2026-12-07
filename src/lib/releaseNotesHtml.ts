/**
 * 将 electron-updater 的 releaseNotes 解析为可渲染的富文本块。
 *
 * GitHub provider 从 atom feed 取到的 releaseNotes 是一段 HTML
 * （`<h2>新增能力</h2><ul><li><strong>…</strong></li></ul>`），
 * 直接塞进文本节点就会把标签原样显示出来，所以这里做一次白名单解析：
 * 只保留标题 / 段落 / 列表 / 代码 / 分隔线 / 少量行内样式，
 * 链接只接受 http(s)，其余标签一律退化为纯文本内容，不产生任何 HTML 注入面。
 */

export type ReleaseNoteInline =
  | { kind: "text"; text: string }
  | { kind: "strong"; text: string }
  | { kind: "em"; text: string }
  | { kind: "code"; text: string }
  | { kind: "link"; text: string; href: string };

export type ReleaseNoteBlock =
  | { kind: "heading"; level: 2 | 3 | 4; text: string }
  | { kind: "paragraph"; inlines: ReleaseNoteInline[] }
  | { kind: "list"; ordered: boolean; items: ReleaseNoteInline[][] }
  | { kind: "code"; text: string }
  | { kind: "divider" };

const SAFE_HREF = /^https?:\/\//i;
const HAS_HTML_TAG = /<[a-z][\s\S]*>/i;
/** 裸 URL（GitHub notes 里的 "Full Changelog: https://…" 就是这种）。 */
const BARE_URL = /(https?:\/\/[^\s<>()\u3000-\u303f\uff00-\uffef]+)/g;
const TRAILING_PUNCT = /[.,;:!?'"]+$/;

function normalizeText(value: string): string {
  return value.replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n");
}

/** 合并相邻纯文本节点，去掉首尾空白节点。 */
function mergeInlines(nodes: ReleaseNoteInline[]): ReleaseNoteInline[] {
  const merged: ReleaseNoteInline[] = [];
  for (const node of nodes) {
    if (node.kind === "text") {
      const prev = merged[merged.length - 1];
      if (prev && prev.kind === "text") {
        prev.text += node.text;
        continue;
      }
    }
    merged.push({ ...node });
  }
  while (merged.length) {
    const first = merged[0];
    if (first.kind === "text") {
      first.text = first.text.replace(/^[ \t\n]+/, "");
      if (!first.text) merged.shift();
      else break;
    } else break;
  }
  while (merged.length) {
    const last = merged[merged.length - 1];
    if (last.kind === "text") {
      last.text = last.text.replace(/[ \t\n]+$/, "");
      if (!last.text) merged.pop();
      else break;
    } else break;
  }
  return merged;
}

/** 把一段纯文本压入结果，顺带把裸 URL 提升成可点击链接。 */
function pushText(out: ReleaseNoteInline[], text: string): void {
  if (!text) return;
  if (!/https?:\/\//i.test(text)) {
    out.push({ kind: "text", text });
    return;
  }
  const parts = text.split(BARE_URL);
  parts.forEach((segment, index) => {
    if (!segment) return;
    if (index % 2 === 1) {
      const href = segment.replace(TRAILING_PUNCT, "");
      const tail = segment.slice(href.length);
      if (href) out.push({ kind: "link", text: href, href });
      if (tail) out.push({ kind: "text", text: tail });
      return;
    }
    out.push({ kind: "text", text: segment });
  });
}

function parseInlines(node: Node): ReleaseNoteInline[] {
  const out: ReleaseNoteInline[] = [];
  node.childNodes.forEach((child) => {
    if (child.nodeType === Node.TEXT_NODE) {
      pushText(out, normalizeText(child.textContent ?? ""));
      return;
    }
    if (child.nodeType !== Node.ELEMENT_NODE) return;

    const el = child as HTMLElement;
    const tag = el.tagName.toLowerCase();
    const inner = (): string => normalizeText(el.textContent ?? "");

    switch (tag) {
      case "strong":
      case "b":
        out.push({ kind: "strong", text: inner() });
        break;
      case "em":
      case "i":
        out.push({ kind: "em", text: inner() });
        break;
      case "code":
      case "kbd":
      case "samp":
        out.push({ kind: "code", text: inner() });
        break;
      case "a": {
        const href = (el.getAttribute("href") ?? "").trim();
        if (SAFE_HREF.test(href)) {
          out.push({ kind: "link", text: inner() || href, href });
        } else {
          out.push({ kind: "text", text: inner() });
        }
        break;
      }
      case "br":
        out.push({ kind: "text", text: "\n" });
        break;
      default:
        out.push(...parseInlines(el));
    }
  });
  return mergeInlines(out);
}

function toHeadingLevel(tag: string): 2 | 3 | 4 {
  const n = Number(tag.slice(1));
  if (n <= 2) return 2;
  if (n === 3) return 3;
  return 4;
}

function parseHtmlBlocks(html: string): ReleaseNoteBlock[] {
  const doc = new DOMParser().parseFromString(`<div id="root">${html}</div>`, "text/html");
  const root = doc.getElementById("root");
  if (!root) return [];

  const blocks: ReleaseNoteBlock[] = [];
  let pending: ReleaseNoteInline[] = [];

  const flushPending = () => {
    const inlines = mergeInlines(pending);
    if (inlines.length) blocks.push({ kind: "paragraph", inlines });
    pending = [];
  };

  root.childNodes.forEach((node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = normalizeText(node.textContent ?? "");
      if (text.trim()) pending.push({ kind: "text", text });
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;

    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (/^h[1-6]$/.test(tag)) {
      flushPending();
      const text = normalizeText(el.textContent ?? "").trim();
      if (text) blocks.push({ kind: "heading", level: toHeadingLevel(tag), text });
      return;
    }
    if (tag === "ul" || tag === "ol") {
      flushPending();
      const items = Array.from(el.querySelectorAll(":scope > li")).map((li) => parseInlines(li));
      const cleaned = items.filter((item) => item.length > 0);
      if (cleaned.length) blocks.push({ kind: "list", ordered: tag === "ol", items: cleaned });
      return;
    }
    if (tag === "pre") {
      flushPending();
      const text = (el.textContent ?? "").replace(/\n+$/, "");
      if (text.trim()) blocks.push({ kind: "code", text });
      return;
    }
    if (tag === "hr") {
      flushPending();
      blocks.push({ kind: "divider" });
      return;
    }
    if (tag === "br") {
      flushPending();
      return;
    }
    if (tag === "p" || tag === "div" || tag === "section" || tag === "blockquote") {
      flushPending();
      const nested = el.querySelector("ul, ol, pre, h1, h2, h3, h4, h5, h6, hr");
      if (nested) {
        // 容器里还套着块级元素：递归拆分，避免把整段吞成一行
        blocks.push(...parseHtmlBlocks(el.innerHTML));
        return;
      }
      const inlines = parseInlines(el);
      if (inlines.length) blocks.push({ kind: "paragraph", inlines });
      return;
    }

    pending.push(...parseInlines(el));
  });

  flushPending();
  return blocks;
}

/** 纯文本 / markdown 兜底：按空行分段，逐行保留。 */
function parsePlainBlocks(text: string): ReleaseNoteBlock[] {
  const blocks: ReleaseNoteBlock[] = [];
  const normalized = text.replace(/\r\n?/g, "\n");
  const chunks = normalized.split(/\n{2,}/);
  for (const chunk of chunks) {
    const lines = chunk.split("\n");
    const items: ReleaseNoteInline[][] = [];
    const paragraphs: string[] = [];
    for (const line of lines) {
      const bullet = line.match(/^\s*[-*]\s+(.*)$/);
      if (bullet) items.push([{ kind: "text", text: bullet[1] }]);
      else if (line.trim()) paragraphs.push(line.trim());
    }
    if (paragraphs.length) {
      const inlines: ReleaseNoteInline[] = [];
      paragraphs.forEach((line, lineIndex) => {
        if (lineIndex > 0) inlines.push({ kind: "text", text: "\n" });
        pushText(inlines, line);
      });
      blocks.push({ kind: "paragraph", inlines });
    }
    if (items.length) blocks.push({ kind: "list", ordered: false, items });
  }
  return blocks;
}

/**
 * 解析 releaseNotes。输入可能来自 GitHub atom feed（HTML），
 * 也可能是手写的纯文本，两条路径都收敛到同一套块结构。
 */
export function parseReleaseNotes(input: string | null | undefined): ReleaseNoteBlock[] {
  if (!input) return [];
  const text = input.trim();
  if (!text) return [];

  const looksLikeHtml = HAS_HTML_TAG.test(text);
  if (!looksLikeHtml) return parsePlainBlocks(text);

  if (typeof DOMParser === "undefined") {
    // SSR / 非浏览器环境：退化为纯文本，至少不会把标签直接吐到界面上
    return parsePlainBlocks(text.replace(/<[^>]+>/g, ""));
  }
  return parseHtmlBlocks(text);
}
