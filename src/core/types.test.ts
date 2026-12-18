import { describe, expect, it } from 'vitest';

import { toAppError } from './types';

describe('toAppError', () => {
  it('keeps structured backend errors', () => {
    const error = { code: 'NOT_AUTHORIZED', message: '文档未授权' };
    expect(toAppError(error)).toBe(error);
  });

  it('parses JSON error strings from the native bridge', () => {
    expect(toAppError('{"code":"FILE_TOO_LARGE","message":"太大","byteSize":10}')).toEqual({
      code: 'FILE_TOO_LARGE',
      message: '太大',
      byteSize: 10,
    });
  });

  it('unwraps Error objects and falls back safely', () => {
    expect(toAppError(new Error('boom')).message).toBe('boom');
    expect(toAppError('plain failure')).toEqual({ code: 'IO_ERROR', message: 'plain failure' });
    expect(toAppError(undefined).code).toBe('IO_ERROR');
  });
});
