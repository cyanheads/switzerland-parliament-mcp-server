/**
 * @fileoverview Lazy server configuration parsing and validation for CHPARL_CLAMP_LIMITS.
 * @module tests/config/server-config.test
 */

import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getServerConfig, resetServerConfig } from '@/config/server-config.js';

afterEach(() => {
  vi.unstubAllEnvs();
  resetServerConfig();
});

describe('getServerConfig', () => {
  it.each([
    ['unset', undefined],
    ['empty string', ''],
    ['unsubstituted MCPB placeholder', `\${user_config.CHPARL_CLAMP_LIMITS}`],
    ['true', 'true'],
    ['1', '1'],
    ['yes', 'yes'],
    ['on', 'on'],
    ['enabled', 'enabled'],
  ])('resolves clampLimits to true when CHPARL_CLAMP_LIMITS is %s', (_label, value) => {
    expect(getServerConfig({ CHPARL_CLAMP_LIMITS: value })).toEqual({ clampLimits: true });
  });

  it.each([
    ['false', 'false'],
    ['FALSE', 'FALSE'],
    ['0', '0'],
    ['no', 'no'],
    ['off', 'off'],
    ['disabled', 'disabled'],
  ])('resolves clampLimits to false when CHPARL_CLAMP_LIMITS is %s', (_label, value) => {
    expect(getServerConfig({ CHPARL_CLAMP_LIMITS: value })).toEqual({ clampLimits: false });
  });

  it.each(['maybe', '2', 'clamp'])(
    'throws ConfigurationError naming CHPARL_CLAMP_LIMITS for %j',
    (invalid) => {
      expect(() => getServerConfig({ CHPARL_CLAMP_LIMITS: invalid })).toThrow(
        expect.objectContaining({
          code: JsonRpcErrorCode.ConfigurationError,
          message: expect.stringContaining('CHPARL_CLAMP_LIMITS'),
        }),
      );
    },
  );

  it('caches process.env reads until resetServerConfig clears the cache', () => {
    vi.stubEnv('CHPARL_CLAMP_LIMITS', 'false');
    expect(getServerConfig()).toEqual({ clampLimits: false });

    vi.stubEnv('CHPARL_CLAMP_LIMITS', 'true');
    expect(getServerConfig()).toEqual({ clampLimits: false });

    resetServerConfig();
    expect(getServerConfig()).toEqual({ clampLimits: true });
  });
});
