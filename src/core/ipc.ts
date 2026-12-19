/** Typed wrappers around the read-only backend commands. */

import { invoke } from '@tauri-apps/api/core';

import type {
  HotkeyStatus,
  LaunchPayload,
  QuickLookStatus,
  DocumentPayload,
  DocumentRef,
  FileEntry,
  SearchResponse,
  StdinDocument,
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
  takeInitialLaunch: () => invoke<LaunchPayload>('take_initial_launch'),
  readClipboardMarkdown: () => invoke<StdinDocument>('read_clipboard_markdown'),
  clipboardHotkeyStatus: () => invoke<HotkeyStatus>('clipboard_hotkey_status'),
  setClipboardHotkey: (enabled: boolean) => invoke<HotkeyStatus>('set_clipboard_hotkey', { enabled }),
  quicklookStatus: () => invoke<QuickLookStatus>('quicklook_status'),
  installQuickLook: () => invoke<QuickLookStatus>('install_quicklook'),
  uninstallQuickLook: () => invoke<QuickLookStatus>('uninstall_quicklook'),
};
