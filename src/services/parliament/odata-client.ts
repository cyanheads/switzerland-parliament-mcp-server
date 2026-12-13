/**
 * @fileoverview Fixed-origin OData v2 boundary, safe retries, and complete caller-sized pages.
 * @module services/parliament/odata-client
 */

import { z } from '@cyanheads/mcp-ts-core';
import {
  internalError,
  JsonRpcErrorCode,
  McpError,
  serializationError,
  serviceUnavailable,
  validationError,
} from '@cyanheads/mcp-ts-core/errors';
import { fetchWithTimeout, withRetry } from '@cyanheads/mcp-ts-core/utils';
import {
  type Language,
  ODataCountSchema,
  odataInt32,
  odataInt64,
  odataString,
} from './normalization.js';
import { remainingWorkflowMs, type WorkflowContext } from './workflow.js';

/** Verified Parliament OData origin; callers cannot choose a server. */
const PARLIAMENT_ORIGIN = 'https://ws.parlament.ch';

/**
 * Longest URL-encoded query string, without its `?`, that the source serves. Its IIS front end
 * answers a longer one with an HTML 404 page, whatever the path, and counts encoded bytes, so the
 * client refuses a longer request before dispatch as `request_too_long`.
 */
export const MAX_QUERY_STRING_BYTES = 2048;

/** The nested selection retained alongside all scalar fields on long Bulletin queries. */
export const TRANSCRIPT_STATUS_PATH = 'Subjects/Meetings/PublicationStatus';

/** Encoded query-string length without its `?`; percent-encoding leaves it all ASCII, so chars are bytes. */
export function queryStringBytes(url: URL): number {
  return url.search.length - 1;
}

/** Entity sets used by the record-research workflows. */
export type ParliamentEntity =
  | 'Business'
  | 'BusinessType'
  | 'BusinessRole'
  | 'BusinessStatus'
  | 'Objective'
  | 'Resolution'
  | 'Publication'
  | 'External'
  | 'Preconsultation'
  | 'Bill'
  | 'BillLink'
  | 'BillStatus'
  | 'BusinessResponsibility'
  | 'RelatedBusiness'
  | 'SubjectBusiness'
  | 'Subject'
  | 'Transcript'
  | 'Vote'
  | 'Voting'
  | 'Person'
  | 'MemberCouncil'
  | 'MemberCommittee'
  | 'PersonInterest'
  | 'PersonOccupation'
  | 'MemberCouncilHistory'
  | 'MemberCommitteeHistory'
  | 'MemberParlGroup'
  | 'MemberParlGroupHistory'
  | 'MemberParty'
  | 'Council'
  | 'Canton'
  | 'Party'
  | 'ParlGroup'
  | 'Committee'
  | 'Session'
  | 'Tags';

/** Exact composite-key entity URL citing one source record; `key` is a validated OData literal. */
export function odataEntityUrl(entity: ParliamentEntity, key: string, language: Language): string {
  return `${PARLIAMENT_ORIGIN}/odata.svc/${entity}(ID=${key},Language=${odataString(language.toUpperCase())})`;
}

/** Internal typed query options; no caller-authored query expression or URL reaches this API. */
export interface ODataQuery {
  readonly entity: ParliamentEntity;
  readonly expand?: readonly string[];
  readonly filter?: string;
  /** Request a whole-query count unless explicitly disabled for an expensive source predicate. */
  readonly includeCount?: boolean;
  readonly language: Language;
  readonly orderBy: readonly { readonly field: string; readonly direction: 'asc' | 'desc' }[];
  readonly select: readonly string[];
}

/** Verified composite-key lookups use the entity's ID and requested Language. */
export interface ODataEntityQuery {
  readonly entity:
    | 'Business'
    | 'Person'
    | 'Vote'
    | 'Subject'
    | 'Transcript'
    | 'BusinessType'
    | 'Council'
    | 'Canton'
    | 'Party'
    | 'ParlGroup'
    | 'Committee'
    | 'Session';
  readonly expand?: readonly string[];
  readonly id: string;
  readonly language: Language;
  readonly select: readonly string[];
}

/** One caller-sized page; totalCount is absent when upstream supplied no count. */
export interface ODataPage<T> {
  readonly hasMore: boolean;
  readonly items: T[];
  readonly nextOffset?: number;
  readonly totalCount?: number;
}

/**
 * Largest `$skip` the source accepts: it parses the option as a signed Int32 and answers a larger
 * value with HTTP 400.
 */
export const MAX_SOURCE_SKIP = 2_147_483_647;

const PagingSchema = z.object({
  limit: z.number().int().positive().max(1000),
  offset: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
});

const QUERY_OPTIONS = new Set([
  '$format',
  '$filter',
  '$select',
  '$expand',
  '$orderby',
  '$top',
  '$skip',
  '$skiptoken',
  '$inlinecount',
]);
const SEMANTIC_OPTIONS = [
  '$format',
  '$filter',
  '$select',
  '$expand',
  '$orderby',
  '$inlinecount',
] as const;
const RETRY_STATUSES = new Set([408, 429, 500, 502, 503, 504]);
const MAX_RETRY_DELAY_MS = 2_000;
const MAX_OPTIONAL_COOLDOWN_MS = 10_000;
const FIELD_PATH = /^[A-Za-z][A-Za-z0-9]*(?:\/[A-Za-z][A-Za-z0-9]*)*$/;

// All clients call the same fixed origin. Only a real HTTP 429 extends the optional cooldown.
let optionalCooldownUntil = 0;

function isRateLimit(error: unknown): error is McpError {
  return error instanceof McpError && error.data?.status === 429;
}

function observeRateLimit(error: McpError): void {
  const header = error.data?.retryAfter;
  let delayMs = MAX_RETRY_DELAY_MS;
  if (typeof header === 'string') {
    if (/^\d+$/.test(header)) {
      delayMs = Number(header) * 1_000;
    } else if (/^(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)/i.test(header)) {
      const dateMs = Date.parse(header);
      if (Number.isFinite(dateMs)) delayMs = Math.max(0, dateMs - Date.now());
    }
  }
  optionalCooldownUntil = Math.max(
    optionalCooldownUntil,
    performance.now() + Math.min(delayMs, MAX_OPTIONAL_COOLDOWN_MS),
  );
}

/**
 * Build only verified service paths and allowlisted options, always constraining metadata language.
 * An offset above `MAX_SOURCE_SKIP` is sent as that skip: no entity set holds that many rows, so the
 * source answers with the empty page and whole-query count that every past-end offset gets.
 */
export function buildODataUrl(query: ODataQuery, limit: number, offset: number): URL {
  PagingSchema.parse({ limit, offset });
  if (query.select.length === 0 || query.orderBy.length === 0) {
    throw internalError('Parliament queries require an explicit projection and stable order.');
  }
  // Only the compact Bulletin projection may select all scalar fields alongside a nested status.
  const compactTranscript =
    query.entity === 'Transcript' &&
    query.select[0] === '*' &&
    query.select[1] === TRANSCRIPT_STATUS_PATH &&
    query.select.length === 2;
  for (const field of [
    ...(compactTranscript ? query.select.slice(1) : query.select),
    ...(query.expand ?? []),
    ...query.orderBy.map((order) => order.field),
  ]) {
    if (!FIELD_PATH.test(field))
      throw internalError('Parliament query contains an invalid field path.');
  }
  const url = new URL(`/odata.svc/${query.entity}`, PARLIAMENT_ORIGIN);
  url.searchParams.set('$format', 'json');
  const languageFilter = `Language eq ${odataString(query.language.toUpperCase())}`;
  url.searchParams.set(
    '$filter',
    query.filter ? `${languageFilter} and (${query.filter})` : languageFilter,
  );
  url.searchParams.set('$select', query.select.join(','));
  if (query.expand?.length) url.searchParams.set('$expand', query.expand.join(','));
  url.searchParams.set(
    '$orderby',
    query.orderBy.map(({ field, direction }) => `${field} ${direction}`).join(','),
  );
  if (query.includeCount !== false) url.searchParams.set('$inlinecount', 'allpages');
  url.searchParams.set('$top', String(limit));
  url.searchParams.set('$skip', String(Math.min(offset, MAX_SOURCE_SKIP)));
  return url;
}

/** Validate a server-provided continuation without interpreting its opaque skiptoken. */
function validateContinuation(
  value: string,
  original: URL,
  remaining: number,
  deliveredOffset: number,
): URL {
  const candidate = URL.parse(value);
  const expectedPath = original.pathname.replace(/^\/odata\.svc\//, '/');
  if (
    candidate?.protocol !== 'https:' ||
    candidate.origin !== PARLIAMENT_ORIGIN ||
    candidate.username ||
    candidate.password ||
    candidate.hash ||
    !/^\/(?:odata|OData)\.svc\//.test(candidate.pathname) ||
    candidate.pathname.replace(/^\/(?:odata|OData)\.svc\//, '/') !== expectedPath
  ) {
    throw serializationError('Parliament returned an unsafe or mismatched continuation.');
  }
  for (const key of candidate.searchParams.keys()) {
    if (!QUERY_OPTIONS.has(key) || candidate.searchParams.getAll(key).length !== 1) {
      throw serializationError('Parliament returned an unsupported continuation query.');
    }
  }
  for (const key of SEMANTIC_OPTIONS) {
    if (candidate.searchParams.get(key) !== original.searchParams.get(key)) {
      throw serializationError('Parliament continuation changed the requested query semantics.');
    }
  }
  const top = candidate.searchParams.get('$top');
  if (
    top !== null &&
    (!/^\d+$/.test(top) ||
      !Number.isSafeInteger(Number(top)) ||
      Number(top) < 1 ||
      Number(top) > Number(original.searchParams.get('$top')))
  ) {
    throw serializationError('Parliament returned an invalid continuation page size.');
  }
  const skip = candidate.searchParams.get('$skip');
  const token = candidate.searchParams.get('$skiptoken');
  if (
    skip !== null &&
    (!/^\d+$/.test(skip) || !Number.isSafeInteger(Number(skip)) || Number(skip) < 0)
  ) {
    throw serializationError('Parliament returned an invalid continuation offset.');
  }
  if (token === '' || (token === null && (skip === null || Number(skip) !== deliveredOffset))) {
    throw serializationError('Parliament continuation did not advance to the next source page.');
  }
  if (
    token !== null &&
    skip !== null &&
    Number(skip) !== deliveredOffset &&
    Number(skip) !== Number(original.searchParams.get('$skip'))
  ) {
    throw serializationError('Parliament continuation changed the requested starting offset.');
  }
  // The caller page may end before the source continuation; keep every token byte intact.
  candidate.searchParams.set(
    '$top',
    String(Math.min(remaining, top === null ? remaining : Number(top))),
  );
  return candidate;
}

function safeHttpFailure(error: unknown, entity: ParliamentEntity): unknown {
  if (!(error instanceof McpError)) return error;
  const status = error.data?.status;
  if (typeof status === 'number') {
    const code =
      status === 429
        ? JsonRpcErrorCode.RateLimited
        : status === 401 || status === 403
          ? JsonRpcErrorCode.ServiceUnavailable
          : status === 408 || status === 504
            ? JsonRpcErrorCode.Timeout
            : status >= 500
              ? JsonRpcErrorCode.ServiceUnavailable
              : JsonRpcErrorCode.InternalError;
    return new McpError(
      code,
      `Parliament ${entity} request failed with HTTP ${status}.`,
      {
        status,
        endpoint: entity,
        retryable: RETRY_STATUSES.has(status),
        ...(status === 429 && { reason: 'upstream_rate_limited' }),
        ...(typeof error.data?.retryAfter === 'string' && { retryAfter: error.data.retryAfter }),
      },
      { cause: error },
    );
  }
  if (error.data?.errorSource === 'FetchNetworkErrorWrapper') {
    const cause = error.cause;
    const networkCode = cause instanceof Error && 'code' in cause ? cause.code : undefined;
    const retryable =
      cause instanceof TypeError ||
      (typeof networkCode === 'string' &&
        /^(?:E[A-Z]+|ConnectionRefused|ConnectionReset|SocketClosed)$/.test(networkCode));
    return new McpError(
      retryable ? JsonRpcErrorCode.ServiceUnavailable : JsonRpcErrorCode.InternalError,
      `Parliament ${entity} could not be reached.`,
      { endpoint: entity, retryable },
      { cause: error },
    );
  }
  return error;
}

function isTransient(error: unknown): boolean {
  return (
    error instanceof McpError &&
    (error.data?.retryable === true || error.data?.errorSource === 'FetchTimeout')
  );
}

function continuationIdentity(url: URL): string {
  const identity = new URL(url);
  identity.pathname = identity.pathname.replace(/^\/OData\.svc\//, '/odata.svc/');
  identity.searchParams.delete('$top');
  identity.searchParams.sort();
  return identity.href;
}

/** A typed network seam; validates complete bodies and never returns raw .NET error payloads. */
export class ODataClient {
  readonly #shedDuringRateLimit: boolean;

  /** Optional reads can yield capacity to required reads after any client receives a 429. */
  constructor({ shedDuringRateLimit = false } = {}) {
    this.#shedDuringRateLimit = shedDuringRateLimit;
  }

  #read<T>(
    url: URL,
    entity: ParliamentEntity,
    schema: z.ZodType<T>,
    workflow: WorkflowContext,
    expectedStatuses: number[] = [],
  ): Promise<T> {
    // Checked on every dispatch, before the retry ladder.
    const bytes = queryStringBytes(url);
    if (bytes > MAX_QUERY_STRING_BYTES)
      throw validationError(
        `The text filters make the Parliament request ${bytes} bytes after URL encoding; the service accepts at most ${MAX_QUERY_STRING_BYTES}.`,
        { reason: 'request_too_long' },
      );
    const deadlineMs = remainingWorkflowMs(workflow);
    return withRetry(
      async (attempt) => {
        remainingWorkflowMs(workflow);
        if (this.#shedDuringRateLimit && performance.now() < optionalCooldownUntil) {
          throw new McpError(
            JsonRpcErrorCode.RateLimited,
            'Parliament is in a rate-limit cooldown.',
            {
              reason: 'optional_lookup_rate_limit_cooldown',
            },
          );
        }
        let response: Response;
        try {
          response = await fetchWithTimeout(
            url,
            Math.min(30_000, attempt.remainingMs, remainingWorkflowMs(workflow)),
            workflow.request,
            {
              signal: attempt.signal,
              errorBodyLimit: 0,
              redirect: 'manual',
              headers: { Accept: 'application/json' },
              expectedStatuses,
            },
          );
        } catch (error) {
          if (isRateLimit(error)) observeRateLimit(error);
          remainingWorkflowMs(workflow);
          throw safeHttpFailure(error, entity);
        }
        let text: string;
        try {
          text = await response.text();
        } catch (error) {
          remainingWorkflowMs(workflow);
          // fetchWithTimeout reports a body that fails mid-stream as its network-error wrapper.
          if (error instanceof McpError && error.data?.errorSource === 'FetchNetworkErrorWrapper') {
            throw serviceUnavailable(
              `Parliament ${entity} response stream failed.`,
              { endpoint: entity, retryable: true },
              { cause: error },
            );
          }
          throw error;
        }
        const retrievedAt = new Date().toISOString();
        remainingWorkflowMs(workflow);
        if (/^\s*<(?:!doctype\s+html|html\b)/i.test(text)) {
          throw serviceUnavailable(`Parliament ${entity} returned an HTML gateway response.`, {
            endpoint: entity,
            retryable: true,
          });
        }
        let payload: unknown;
        try {
          payload = JSON.parse(text);
        } catch (error) {
          throw serializationError(
            `Parliament ${entity} returned malformed complete JSON.`,
            { endpoint: entity },
            { cause: error },
          );
        }
        const result = schema.safeParse(payload);
        if (!result.success) {
          throw serializationError(
            `Parliament ${entity} response did not match its documented fields.`,
            { endpoint: entity },
          );
        }
        remainingWorkflowMs(workflow);
        workflow.sources.push({ url: url.href, retrievedAt });
        return result.data;
      },
      {
        operation: `Parliament.${entity}`,
        context: workflow.request,
        signal: workflow.signal,
        deadlineMs,
        maxRetries: 1,
        baseDelayMs: 500,
        maxDelayMs: MAX_RETRY_DELAY_MS,
        isTransient: (error) =>
          isTransient(error) && !(this.#shedDuringRateLimit && isRateLimit(error)),
      },
    );
  }

  /** Read a verified composite-key entity; a keyed 404 or explicit null is a missing entity. */
  async entity<T>(
    query: ODataEntityQuery,
    schema: z.ZodType<T>,
    workflow: WorkflowContext,
  ): Promise<T | undefined> {
    const url = buildODataUrl({ ...query, orderBy: [{ field: 'ID', direction: 'asc' }] }, 1, 0);
    const id =
      query.entity === 'Subject' || query.entity === 'Transcript'
        ? odataInt64(query.id)
        : odataInt32(query.id);
    url.pathname = `/odata.svc/${query.entity}(ID=${id},Language=${odataString(query.language.toUpperCase())})`;
    for (const key of ['$filter', '$orderby', '$top', '$skip', '$inlinecount'])
      url.searchParams.delete(key);
    try {
      const result = await this.#read(
        url,
        query.entity,
        z.object({ d: schema.nullable() }),
        workflow,
        [404],
      );
      return result.d ?? undefined;
    } catch (error) {
      remainingWorkflowMs(workflow);
      if (error instanceof McpError && error.data?.status === 404) {
        workflow.sources.push({ url: url.href, retrievedAt: new Date().toISOString() });
        return undefined;
      }
      throw error;
    }
  }

  /** Fill a page through source continuations and count-backed offsets, advancing by delivered rows. */
  async collection<T>(
    query: ODataQuery,
    schema: z.ZodType<T>,
    paging: { limit: number; offset: number },
    workflow: WorkflowContext,
  ): Promise<ODataPage<T>> {
    const { limit, offset } = PagingSchema.parse(paging);
    const envelope = z.object({
      d: z.union([
        z.array(schema),
        z.object({
          results: z.array(schema),
          __count: ODataCountSchema.optional(),
          __next: z.string().optional(),
        }),
      ]),
    });
    const initial = buildODataUrl(query, limit, offset);
    let url = initial;
    const visited = new Set<string>();
    const visitedTokens = new Set<string>();
    const items: T[] = [];
    let totalCount: number | undefined;
    let hasMore = false;
    for (;;) {
      const identity = continuationIdentity(url);
      if (visited.has(identity))
        throw serializationError('Parliament returned a cyclic continuation.');
      visited.add(identity);
      const token = url.searchParams.get('$skiptoken');
      if (token !== null) visitedTokens.add(token);
      const payload = await this.#read(url, query.entity, envelope, workflow);
      const data = payload.d;
      const rows = Array.isArray(data) ? data : data.results;
      const count = Array.isArray(data) ? undefined : data.__count;
      const next = Array.isArray(data) ? undefined : data.__next;
      if (count !== undefined) {
        if (totalCount !== undefined && totalCount !== count)
          throw serializationError(
            'Parliament count changed while reading the page. Retry the query.',
          );
        totalCount = count;
      }
      if (rows.length > limit - items.length)
        throw serializationError('Parliament exceeded the requested page size.');
      items.push(...rows);
      // From the caller's offset, never the capped `$skip`, so the guards see the real position.
      const nextOffset = offset + items.length;
      if (!Number.isSafeInteger(nextOffset))
        throw serializationError('Parliament continuation exceeds the safe offset range.');
      if (totalCount !== undefined && rows.length > 0 && nextOffset > totalCount)
        throw serializationError('Parliament returned rows beyond the advertised total.');
      if (
        rows.length === 0 &&
        (next !== undefined || (totalCount !== undefined && nextOffset < totalCount))
      ) {
        throw serializationError('Parliament source pagination stopped making progress.');
      }
      hasMore =
        next !== undefined ||
        (totalCount !== undefined
          ? nextOffset < totalCount
          : rows.length === Number(url.searchParams.get('$top')));
      // Validate even a link that lies beyond this caller page; never claim it is usable otherwise.
      const continuation =
        next === undefined
          ? undefined
          : validateContinuation(next, initial, Math.max(1, limit - items.length), nextOffset);
      if (continuation) {
        const nextToken = continuation.searchParams.get('$skiptoken');
        if (
          visited.has(continuationIdentity(continuation)) ||
          (nextToken !== null && visitedTokens.has(nextToken))
        ) {
          throw serializationError('Parliament returned a cyclic continuation.');
        }
      }
      if (items.length === limit || !hasMore || rows.length === 0) break;
      url = continuation ?? buildODataUrl(query, limit - items.length, nextOffset);
    }
    remainingWorkflowMs(workflow);
    return {
      items,
      hasMore,
      ...(totalCount !== undefined && { totalCount }),
      ...(hasMore && { nextOffset: offset + items.length }),
    };
  }
}
