/**
 * @fileoverview Server-specific runtime configuration parsed lazily from environment variables.
 * @module config/server-config
 */

import { z } from '@cyanheads/mcp-ts-core';
import { parseEnvConfig } from '@cyanheads/mcp-ts-core/config';

const ServerConfigSchema = z.object({
  clampLimits: z
    .stringbool()
    .default(true)
    .describe('Clamp over-cap limit values to the per-call ceiling instead of rejecting them.'),
});

/** Validated server-specific runtime configuration. */
export type ServerConfig = z.infer<typeof ServerConfigSchema>;

const ENV_MAP = {
  clampLimits: 'CHPARL_CLAMP_LIMITS',
} as const;

let cachedConfig: ServerConfig | undefined;

/**
 * Parse and cache server configuration on first read. Pass `env` to parse an explicit map
 * without touching the module cache.
 *
 * @throws {McpError} With `ConfigurationError` naming `CHPARL_CLAMP_LIMITS` when invalid.
 */
export function getServerConfig(env?: Record<string, string | undefined>): ServerConfig {
  if (env !== undefined) return parseEnvConfig(ServerConfigSchema, ENV_MAP, env);
  cachedConfig ??= parseEnvConfig(ServerConfigSchema, ENV_MAP);
  return cachedConfig;
}

/** Clear the cached server configuration so the next read re-parses `process.env`. */
export function resetServerConfig(): void {
  cachedConfig = undefined;
}
