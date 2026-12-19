import type { DocumentRef } from './types';

function normalizedRelativePath(path: string): string {
  return path
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/\/+/g, '/')
    .replace(/\/$/, '');
}

/** Stable identity for both standalone documents and workspace documents. */
export function sameDocumentRef(
  left: DocumentRef | null | undefined,
  right: DocumentRef | null | undefined,
): boolean {
  if (!left || !right) return false;
  if (left.documentId || right.documentId) {
    return Boolean(left.documentId && right.documentId && left.documentId === right.documentId);
  }
  if (!left.workspaceId || left.workspaceId !== right.workspaceId) return false;
  if (left.relativePath == null || right.relativePath == null) return false;
  return normalizedRelativePath(left.relativePath) === normalizedRelativePath(right.relativePath);
}
