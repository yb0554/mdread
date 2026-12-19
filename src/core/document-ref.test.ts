import { describe, expect, it } from 'vitest';

import { sameDocumentRef } from './document-ref';

describe('sameDocumentRef', () => {
  it('matches standalone documents by their stable id', () => {
    expect(sameDocumentRef({ documentId: 'doc-1' }, { documentId: 'doc-1' })).toBe(true);
    expect(sameDocumentRef({ documentId: 'doc-1' }, { documentId: 'doc-2' })).toBe(false);
  });

  it('matches workspace documents without requiring a document id', () => {
    expect(sameDocumentRef(
      { workspaceId: 'workspace-1', relativePath: 'docs/guide.md' },
      { workspaceId: 'workspace-1', relativePath: './docs\\guide.md' },
    )).toBe(true);
    expect(sameDocumentRef(
      { workspaceId: 'workspace-1', relativePath: 'docs/guide.md' },
      { workspaceId: 'workspace-1', relativePath: 'docs/other.md' },
    )).toBe(false);
  });

  it('does not match incomplete or differently scoped references', () => {
    expect(sameDocumentRef({ workspaceId: 'workspace-1' }, { workspaceId: 'workspace-1' })).toBe(false);
    expect(sameDocumentRef(
      { workspaceId: 'workspace-1', relativePath: 'guide.md' },
      { workspaceId: 'workspace-2', relativePath: 'guide.md' },
    )).toBe(false);
    expect(sameDocumentRef({ documentId: 'doc-1' }, { workspaceId: 'workspace-1' })).toBe(false);
  });
});
