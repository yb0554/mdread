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

export function decodeAnchorFragment(fragment: string): string {
  const withoutHash = fragment.trim().replace(/^#/, '');
  try {
    return decodeURIComponent(withoutHash);
  } catch {
    return withoutHash;
  }
}

function compactAnchor(value: string): string {
  return decodeAnchorFragment(value)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

export function resolveHeadingId(
  fragment: string,
  headings: readonly { id: string; text: string }[],
): string | null {
  const decoded = decodeAnchorFragment(fragment);
  const exact = headings.find((heading) => heading.id === decoded);
  if (exact) return exact.id;

  const caseInsensitive = headings.find(
    (heading) => heading.id.toLowerCase() === decoded.toLowerCase(),
  );
  if (caseInsensitive) return caseInsensitive.id;

  const compact = compactAnchor(decoded);
  if (!compact) return null;
  return headings.find(
    (heading) => compactAnchor(heading.id) === compact || compactAnchor(heading.text) === compact,
  )?.id ?? null;
}
