/** macOS Quick Look App Extension installation and status. */

import { api } from '../core/ipc';
import type { QuickLookStatus } from '../core/types';

export const isMacPlatform = /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

let current: QuickLookStatus = {
  supported: isMacPlatform,
  installed: false,
  path: null,
  message: '',
};

export async function initQuickLook(): Promise<QuickLookStatus> {
  if (!isMacPlatform) return current;
  try {
    current = await api.quicklookStatus();
  } catch (error) {
    current = {
      supported: false,
      installed: false,
      path: null,
      message: String(error),
    };
  }
  return current;
}

export function quickLookStatus(): QuickLookStatus {
  return current;
}

export async function toggleQuickLook(): Promise<QuickLookStatus> {
  current = current.installed
    ? await api.uninstallQuickLook()
    : await api.installQuickLook();
  return current;
}
