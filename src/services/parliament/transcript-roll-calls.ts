/**
 * @fileoverview Resolve Bulletin registrations to the Nationalrat Vote entity.
 * @module services/parliament/transcript-roll-calls
 */

import { z } from '@cyanheads/mcp-ts-core';
import { serializationError } from '@cyanheads/mcp-ts-core/errors';
import { Int32IdSchema, type Language, RawId, RawLanguage } from './normalization.js';
import {
  buildODataUrl,
  MAX_QUERY_STRING_BYTES,
  MAX_SOURCE_SKIP,
  ODataClient,
  type ODataQuery,
  queryStringBytes,
} from './odata-client.js';
import { boundedTranscriptLookup, type TranscriptLookup } from './transcript-lookup.js';
import type { WorkflowContext } from './workflow.js';

const RawRollCallSchema = z.object({
  ID: RawId,
  Language: RawLanguage,
  IdSession: RawId,
  RegistrationNumber: RawId,
});
const ROLL_CALL_PAGE_ROWS = 100;
const client = new ODataClient({ shedDuringRateLimit: true });

interface Announcement {
  readonly council?: string | undefined;
  readonly registrationNumber?: number | undefined;
  readonly sessionId?: string | undefined;
  readonly transcriptId: string;
  readonly type?: number | undefined;
}

interface RollCallKey {
  readonly registrationNumber: number;
  readonly sessionId: string;
}

function pairKey(sessionId: string | number, registrationNumber: number): string {
  return `${sessionId}/${registrationNumber}`;
}

/** Resolve only delivered announcements. Map a passage to its Vote ID only on a unique match. */
export async function resolveTranscriptRollCalls(
  passages: readonly Announcement[],
  language: Language,
  workflow: WorkflowContext,
): Promise<TranscriptLookup<ReadonlyMap<string, string>>> {
  const keys = new Map<string, RollCallKey>();
  const passageKeys = new Map<string, string>();
  for (const passage of passages) {
    if (passage.type !== 2 || passage.council !== 'N' || passage.registrationNumber === undefined)
      continue;
    const session = Int32IdSchema.safeParse(passage.sessionId);
    if (!session.success) continue;
    const key = pairKey(session.data, passage.registrationNumber);
    keys.set(key, { sessionId: session.data, registrationNumber: passage.registrationNumber });
    passageKeys.set(passage.transcriptId, key);
  }
  const resolved = new Map<string, string>();
  if (keys.size === 0) return { status: 'resolved', value: resolved };
  return await boundedTranscriptLookup('Bulletin roll-call', workflow, async (lookup) => {
    const pending = [...keys.values()];
    const matches = new Map<string, string | null>();
    for (let start = 0; start < pending.length; ) {
      const batch = nextBatch(pending.slice(start), language);
      await readBatch(batch, language, lookup, matches);
      start += batch.length;
    }
    for (const [passage, key] of passageKeys) {
      const id = matches.get(key);
      if (id != null) resolved.set(passage, id);
    }
    return resolved;
  });
}

function nextBatch(keys: readonly RollCallKey[], language: Language): readonly RollCallKey[] {
  let size = keys.length;
  while (
    size > 1 &&
    queryStringBytes(
      buildODataUrl(
        rollCallQuery(keys.slice(0, size), language),
        ROLL_CALL_PAGE_ROWS,
        MAX_SOURCE_SKIP,
      ),
    ) > MAX_QUERY_STRING_BYTES
  ) {
    size--;
  }
  return keys.slice(0, size);
}

function rollCallQuery(keys: readonly RollCallKey[], language: Language): ODataQuery {
  const bySession = new Map<string, number[]>();
  for (const { sessionId, registrationNumber } of keys) {
    const numbers = bySession.get(sessionId);
    if (numbers) numbers.push(registrationNumber);
    else bySession.set(sessionId, [registrationNumber]);
  }
  return {
    entity: 'Vote',
    language,
    select: ['ID', 'Language', 'IdSession', 'RegistrationNumber'],
    orderBy: [{ field: 'ID', direction: 'asc' }],
    filter: [...bySession]
      .map(
        ([session, numbers]) =>
          `(IdSession eq ${session} and (${numbers.map((n) => `RegistrationNumber eq ${n}`).join(' or ')}))`,
      )
      .join(' or '),
  };
}

/** Read the full candidate set to detect ambiguity even across response pages. */
async function readBatch(
  batch: readonly RollCallKey[],
  language: Language,
  workflow: WorkflowContext,
  matches: Map<string, string | null>,
): Promise<void> {
  const requested = new Set(batch.map((key) => pairKey(key.sessionId, key.registrationNumber)));
  const query = rollCallQuery(batch, language);
  const seen = new Set<number>();
  for (let offset = 0; ; ) {
    const page = await client.collection(
      query,
      RawRollCallSchema,
      { limit: ROLL_CALL_PAGE_ROWS, offset },
      workflow,
    );
    for (const row of page.items) {
      const key = pairKey(row.IdSession, row.RegistrationNumber);
      if (!requested.has(key) || row.Language !== language.toUpperCase() || seen.has(row.ID))
        throw serializationError(
          'Parliament returned an unrequested, duplicated, or other-language roll call.',
        );
      seen.add(row.ID);
      matches.set(key, matches.has(key) ? null : String(row.ID));
    }
    if (page.nextOffset === undefined) break;
    offset = page.nextOffset;
  }
}
