import highlights from './highlights.json';

export function normalizeUpdaterReleaseNotes(
  notes: unknown,
  version?: string,
  locale = 'zh',
): string | null {
  if (version?.replace(/^v/, '') === highlights.version) {
    return highlights[locale === 'zh' ? 'zh' : 'en']
      .map(([title, body]) => title + ' — ' + body)
      .join('\n\n');
  }
  const raw = Array.isArray(notes)
    ? notes
        .map((item) => (typeof item?.note === 'string' ? item.note : ''))
        .join('\n')
    : notes;
  if (typeof raw !== 'string') return null;
  // GitHub may supply only a comparison link, either in Markdown or in the Atom HTML.
  const text = raw
    .replace(
      /<a\b[^>]*href=["']https?:\/\/github\.com\/[^"']*["'][^>]*>[\s\S]*?<\/a>/gi,
      '',
    )
    .replace(/\[[^\]]*\]\(https?:\/\/github\.com\/[^)]*\)/gi, '')
    .replace(/https?:\/\/github\.com\/[^\s<]*/gi, '')
    .replace(/\**full changelog\**\s*[:：]?\**/gi, '')
    .trim();
  return text
    .replace(/<[^>]*>|https?:\/\/\S+|&nbsp;/gi, '')
    .match(/[\p{L}\p{N}]/u)
    ? text
    : null;
}
