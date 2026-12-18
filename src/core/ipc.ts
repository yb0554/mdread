/** Typed wrappers around the read-only backend commands. */

import { invoke } from '@tauri-apps/api/core';

import type {
  DocumentPayload,
  DocumentRef,
  FileEntry,
  SearchResponse,
  WorkspaceDescriptor,
  WorkspaceDocument,
} from './types';

export const api = {
  registerWorkspace: (path: string) =>
    invoke<WorkspaceDescriptor>('register_workspace', { path }),
  removeWorkspace: (workspaceId: string) =>
    invoke<void>('remove_workspace', { workspaceId }),
  listDirectory: (workspaceId: string, relativePath: string | null) =>
    invoke<FileEntry[]>('list_directory', { workspaceId, relativePath }),
  listDocuments: (workspaceId: string, limit = 2000) =>
    invoke<WorkspaceDocument[]>('list_documents', { workspaceId, limit }),
  authorizeDocument: (path: string) =>
    invoke<DocumentRef>('authorize_document', { path }),
  releaseDocument: (documentId: string) =>
    invoke<void>('release_document', { documentId }),
  openDocument: (documentRef: DocumentRef, allowLarge = false) =>
    invoke<DocumentPayload>('open_document', { documentRef, allowLarge }),
  revealDocument: (documentRef: DocumentRef) =>
    invoke<void>('reveal_document', { documentRef }),
  watchDocument: (documentRef: DocumentRef) =>
    invoke<{ id: string }>('watch_document', { documentRef }),
  unwatchDocument: (sessionId: string | null) =>
    invoke<void>('unwatch_document', { sessionId }),
  searchWorkspace: (
    workspaceId: string,
    query: string,
    mode: 'filename' | 'content',
    requestId: string,
    limit = 100,
  ) => invoke<SearchResponse>('search_workspace', { workspaceId, query, mode, requestId, limit }),
  cancelSearch: (requestId: string) => invoke<void>('cancel_search', { requestId }),
  takeInitialLaunchPaths: () => invoke<string[]>('take_initial_launch_paths'),
};
