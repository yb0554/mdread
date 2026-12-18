/** Anchor ids for headings: readable, stable and unique within a document. */

export function slugify(value: string): string {
  const normalized = value.trim().toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  return normalized.replace(/[^\w\u4e00-\u9fff-]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
}

export function uniqueIds(titles: readonly string[]): string[] {
  const used = new Map<string, number>();
  return titles.map((title, index) => {
    const base = slugify(title || `section-${index + 1}`);
    const count = used.get(base) ?? 0;
    used.set(base, count + 1);
    return count === 0 ? base : `${base}-${count + 1}`;
  });
}
