/** Text helpers shared by search and in-document find. */

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Case-insensitive match ranges of `query` inside `text`, as [start, end)
 * offsets in the original string. Regex offsets never shift, so Unicode
 * content stays on code-unit boundaries of the source text.
 */
export function findRanges(text: string, query: string, limit = Infinity): [number, number][] {
  if (!query) return [];
  const pattern = new RegExp(escapeRegExp(query), 'gi');
  const ranges: [number, number][] = [];
  let match = pattern.exec(text);
  while (match !== null) {
    if (match[0].length === 0) {
      pattern.lastIndex += 1;
    } else {
      ranges.push([match.index, match.index + match[0].length]);
      if (ranges.length >= limit) break;
    }
    match = pattern.exec(text);
  }
  return ranges;
}
