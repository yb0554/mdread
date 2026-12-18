/** Sidebar search syntax: plain text matches file names, `content:` scans bodies. */

export interface SearchQuery {
  query: string;
  mode: 'filename' | 'content';
}

export function parseSearchQuery(value: string): SearchQuery {
  const match = value.match(/^content:\s*(.*)$/i);
  return match ? { query: match[1], mode: 'content' } : { query: value, mode: 'filename' };
}
