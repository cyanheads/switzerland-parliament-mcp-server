/**
 * @fileoverview Find scoped Bulletin passages or resolve one complete original passage.
 * @module mcp-server/tools/definitions/search-transcripts.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { BusinessIdentifierSchema } from '@/services/parliament/business-model.js';
import { MemberCouncilInputSchema } from '@/services/parliament/member-model.js';
import {
  BulletinSessionIdSchema,
  Int32IdSchema,
  Int64IdSchema,
  IsoDaySchema,
  inclusiveDaySpan,
  LanguageSchema,
  optionalString,
} from '@/services/parliament/normalization.js';
import { ProvenanceSchema, provenance } from '@/services/parliament/provenance.js';
import type { TranscriptLookupUnavailableReason } from '@/services/parliament/transcript-lookup.js';
import {
  SubjectBusinessesSchema,
  TranscriptFiltersSchema,
  TranscriptSchema,
} from '@/services/parliament/transcript-model.js';
import {
  enrichTranscripts,
  getTranscript,
  searchTranscripts,
} from '@/services/parliament/transcript-service.js';
import { withWorkflow } from '@/services/parliament/workflow.js';
import {
  FULL_TEXT_TRANSCRIPT_MAX_PAGE_SIZE,
  PARLIAMENT_MAX_PAGE_SIZE,
  pageLimitSchema,
  resolvePageLimit,
} from '../page-limit.js';
import {
  completeResultBytes,
  fieldTrailer,
  formatParliamentResult,
  isPastEnd,
  joinNotices,
  WHOLE_RESULT_NOTICE_BYTES,
} from '../parliament-format.js';

const OutputSchema = z.object({
  found: z
    .boolean()
    .optional()
    .describe('Exact-ID mode only: whether the selected passage exists.'),
  scopeFound: z
    .boolean()
    .optional()
    .describe(
      'Business searches only: whether the business exists, independently of published subjects or passages.',
    ),
  guidance: z
    .string()
    .optional()
    .describe('How to discover a valid exact passage or missing business identifier.'),
  transcripts: z
    .array(TranscriptSchema)
    .describe(
      'Whole matching passages or zero-or-one exact-ID result, without shortening original fields.',
    ),
  subjectBusinesses: z
    .array(SubjectBusinessesSchema)
    .optional()
    .describe(
      'One entry per distinct subjectId among the delivered passages, in first-appearance order; join passages on subjectId. Absent when no delivered passage has a subject, or when the lookup was unavailable, which a notice reports.',
    ),
  provenance: ProvenanceSchema,
});
type Output = z.infer<typeof OutputSchema>;

const UNAVAILABLE_LOOKUP = {
  rate_limited: 'was rate-limited by Parliament',
  rate_limit_cooldown: 'was deferred during Parliament’s rate-limit cooldown',
  upstream_unavailable: 'failed because Parliament was unavailable or refused the request',
  unexpected_response: 'received an unexpected response from Parliament',
  bound_expired: 'did not finish within its 10-second bound',
} satisfies Record<TranscriptLookupUnavailableReason, string>;

/** A draft warning applies only to the delivered passages. */
function passageNotice(
  transcripts: Output['transcripts'],
  subjectUnavailable: TranscriptLookupUnavailableReason | undefined,
  rollCallUnavailable: TranscriptLookupUnavailableReason | undefined,
): string | undefined {
  return joinNotices(
    transcripts.some((passage) => passage.publicationStatus === 'draft') &&
      'This result includes draft Bulletin material. Recheck publicationStatus before quoting it as final.',
    subjectUnavailable !== undefined &&
      `The debate subject lookup ${UNAVAILABLE_LOOKUP[subjectUnavailable]}, so subjectBusinesses is omitted; the passages are complete. Retry chparl_search_transcripts with the same arguments after a short wait to resolve their businesses.`,
    rollCallUnavailable !== undefined &&
      `The Nationalrat roll-call lookup ${UNAVAILABLE_LOOKUP[rollCallUnavailable]}, so rollCallVoteId is omitted. Retry chparl_search_transcripts with the same arguments after a short wait to resolve the Vote IDs.`,
  );
}

const EnrichmentSchema = z.object({
  effectiveFilters: TranscriptFiltersSchema,
  returnedCount: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('Passages actually delivered on a search page; absent in exact-ID mode.'),
  effectiveLimit: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Search page size after metadata or full-text clamping.'),
  totalCount: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe(
      'Exact whole-scope passage count when supplied; absent when a business does not exist.',
    ),
  nextOffset: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('Original offset plus actually delivered passages, when more remain.'),
  hasMore: z
    .boolean()
    .optional()
    .describe('Whether passages remain after the delivered search page; absent in exact-ID mode.'),
  notice: z
    .string()
    .optional()
    .describe(
      'Combined draft, clamp, empty-result, past-end, unavailable-lookup, or oversized exact-passage guidance.',
    ),
});

/** Read original debate text in both councils through exact passage or bounded search scopes. */
export const searchTranscriptsTool = tool('chparl_search_transcripts', {
  description:
    'Find Amtliches Bulletin passages by business, debate subject, speaker, session, council, passage type, or inclusive meeting dates. Supply at least a business, subject, speaker, session, or date bound. Scope text substring queries with businessId, subjectId, sessionId, or a closed date range of at most 31 calendar days. Check publicationStatus before quoting a passage. modifiedAt is the passage modification time, not the meeting’s publication date. Searches return metadata by default, with match previews for visible text-query matches. includeText returns whole original passages, and an exact transcriptId defaults to full text. Metadata language never translates the speaker text; missing LanguageOfText remains unknown. Business searches cover every associated subject up to 20; a business with more is searched when council, a sessionId without leading zeroes, or date bounds leave at most 20 of its subjects, and otherwise requires selecting subjectId through chparl_get_business section subjects. subjectBusinesses lists the businesses published for each delivered subjectId; pass a subjectBusinesses[].businesses[].businessId to chparl_get_business or chparl_get_votes. Pass a Nationalrat announcement’s rollCallVoteId as voteId to chparl_get_votes. The passage’s original voteId is a Bulletin registration. Searches run in debate order, oldest first: meeting day, sitting, debate subject, then speaking order (sortOrder) within the subject. Follow nextOffset with unchanged filters.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    language: LanguageSchema.describe(
      'Metadata language: de (default), fr, or it; original passage text stays in its published language.',
    ),
    businessId: optionalString(BusinessIdentifierSchema).describe(
      'Canonical eight-digit businessId from chparl_search_business or published short number; incompatible with subjectId and transcriptId.',
    ),
    subjectId: optionalString(Int64IdSchema).describe(
      'Positive Int64 debate IdSubject string; incompatible with businessId and transcriptId.',
    ),
    transcriptId: optionalString(Int64IdSchema).describe(
      'Exact positive Int64 transcriptId from a previous chparl_search_transcripts result; only language and includeText may accompany it.',
    ),
    personNumber: optionalString(Int32IdSchema).describe(
      'Exact speaker PersonNumber from chparl_search_members.',
    ),
    sessionId: optionalString(BulletinSessionIdSchema).describe(
      'Exact decimal session code from a Bulletin passage or chparl_list_reference topic sessions. Preserve leading zeroes.',
    ),
    council: MemberCouncilInputSchema.describe(
      'N (NR, CN) or S (SR, CE, CS). German, French, and Italian council names and Staenderat also work. Case-insensitive.',
    ),
    type: z
      .number()
      .int()
      .min(1)
      .max(32_767)
      .optional()
      .describe(
        'Passage type code: 1 speech, 2 vote announcement, 3 heading or procedural note. Narrows a search; like council, it does not satisfy the scope requirement. Types 2 and 3 carry no speaker, so with personNumber they match nothing.',
      ),
    dateFrom: optionalString(IsoDaySchema).describe(
      'Inclusive meeting-day lower bound, YYYY-MM-DD.',
    ),
    dateTo: optionalString(IsoDaySchema).describe('Inclusive meeting-day upper bound, YYYY-MM-DD.'),
    query: optionalString(z.string()).describe(
      'One original-text substring. Scope by businessId, subjectId, sessionId, or both dates spanning at most 31 inclusive calendar days. Metadata results show a preview when the substring matches visible text.',
    ),
    includeText: z
      .boolean()
      .optional()
      .describe(
        'Return whole original text and references; defaults true for transcriptId and false for searches. Explicit false always wins.',
      ),
    limit: pageLimitSchema()
      .optional()
      .describe(
        'Search page request: metadata default 20/max 1000, full text default 3/max 300; clamped with notice. Incompatible with transcriptId.',
      ),
    offset: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .optional()
      .describe(
        'Search starting row offset, default zero; use returned nextOffset. Incompatible with transcriptId.',
      ),
  }),
  output: OutputSchema,
  enrichment: EnrichmentSchema.shape,
  enrichmentTrailer: fieldTrailer(EnrichmentSchema.shape),
  errors: [
    {
      reason: 'search_scope_required',
      code: JsonRpcErrorCode.ValidationError,
      when: 'No business, subject, speaker, session, date bound, or exact passage identifies the search.',
      recovery:
        'Use chparl_list_reference with topic sessions, then supply sessionId to chparl_search_transcripts.',
    },
    {
      reason: 'text_scope_required',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A text query lacks a business, subject, session, or closed date range of at most 31 days.',
      recovery:
        'Supply businessId, subjectId, sessionId, or both dates spanning at most 31 days. Use chparl_list_reference topic sessions to find a sessionId.',
    },
    {
      reason: 'business_scope_too_broad',
      code: JsonRpcErrorCode.ValidationError,
      thrownBy: 'service',
      when: 'A business has more than 20 associated debate subjects after any council, canonical meeting sessionId, or date narrowing.',
      recovery:
        'Narrow chparl_search_transcripts by council, a sessionId without leading zeroes, or a narrower date range. Otherwise page chparl_get_business with section subjects, then call chparl_search_transcripts with one subjectId.',
    },
    {
      reason: 'incompatible_fields',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Business and subject are combined, an exact passage ID is combined with a search filter such as type, or with paging, or dateFrom is after dateTo.',
      recovery:
        'For an exact passage, keep only transcriptId, language, and includeText; for searches, omit transcriptId, choose at most one of businessId and subjectId, and use ascending date bounds.',
    },
    {
      reason: 'ambiguous_business_number',
      code: JsonRpcErrorCode.ValidationError,
      thrownBy: 'service',
      when: 'A short business number resolves to multiple canonical businesses.',
      recovery: 'Use chparl_search_business to identify the intended canonical businessId.',
    },
    {
      reason: 'request_too_long',
      code: JsonRpcErrorCode.ValidationError,
      thrownBy: 'service',
      when: 'The text filters make the URL-encoded Parliament request longer than its 2048-byte query-string limit.',
      recovery: 'Shorten the text filters and retry this tool.',
    },
    {
      reason: 'upstream_rate_limited',
      code: JsonRpcErrorCode.RateLimited,
      retryable: true,
      thrownBy: 'service',
      when: 'Parliament returned HTTP 429.',
      recovery:
        'Wait for the supplied retry delay, then retry this tool; use chparl_list_reference with topic coverage to review source limits.',
    },
  ],
  handler(input, ctx) {
    if (input.businessId !== undefined && input.subjectId !== undefined)
      throw ctx.fail('incompatible_fields');
    if (
      input.transcriptId !== undefined &&
      [
        input.businessId,
        input.subjectId,
        input.personNumber,
        input.sessionId,
        input.council,
        input.type,
        input.dateFrom,
        input.dateTo,
        input.query,
        input.limit,
        input.offset,
      ].some((value) => value !== undefined)
    )
      throw ctx.fail('incompatible_fields');
    if (input.dateFrom !== undefined && input.dateTo !== undefined && input.dateFrom > input.dateTo)
      throw ctx.fail('incompatible_fields', 'dateFrom must be on or before dateTo.', {
        recovery: {
          hint: 'Use an ascending calendar-day range, then retry chparl_search_transcripts.',
        },
      });
    if (
      input.query !== undefined &&
      input.businessId === undefined &&
      input.subjectId === undefined &&
      input.sessionId === undefined
    ) {
      const days =
        input.dateFrom !== undefined && input.dateTo !== undefined
          ? inclusiveDaySpan(input.dateFrom, input.dateTo)
          : undefined;
      if (days === undefined || days > 31) throw ctx.fail('text_scope_required');
    }
    if (
      [
        input.businessId,
        input.subjectId,
        input.personNumber,
        input.sessionId,
        input.dateFrom,
        input.dateTo,
        input.transcriptId,
      ].every((value) => value === undefined)
    )
      throw ctx.fail('search_scope_required');

    const exact = input.transcriptId !== undefined;
    const includeText = input.includeText ?? exact;
    const resolvedLimit = exact
      ? undefined
      : resolvePageLimit(
          ctx,
          'chparl_search_transcripts',
          input.limit,
          includeText ? FULL_TEXT_TRANSCRIPT_MAX_PAGE_SIZE : PARLIAMENT_MAX_PAGE_SIZE,
          includeText ? 3 : 20,
        );
    const paging = {
      limit: resolvedLimit?.limit ?? (includeText ? 3 : 20),
      offset: input.offset ?? 0,
    };
    const filters = TranscriptFiltersSchema.parse({
      ...input,
      includeText,
      ...(exact ? {} : paging),
    });

    return withWorkflow(ctx, async (workflow): Promise<Output> => {
      if (input.transcriptId !== undefined) {
        const passage = await getTranscript(
          input.transcriptId,
          input.language,
          includeText,
          workflow,
        );
        const { transcripts, subjectBusinesses, subjectUnavailable, rollCallUnavailable } =
          await enrichTranscripts(passage ? [passage] : [], input.language, workflow);
        const output: Output = {
          found: passage !== undefined,
          transcripts,
          ...(subjectBusinesses && { subjectBusinesses }),
          ...(!passage && {
            guidance:
              'No Bulletin passage matched this transcriptId. Use chparl_search_transcripts with a subjectId, businessId, or sessionId to discover a valid passage.',
          }),
          provenance: provenance(workflow.sources),
        };
        const guidance = passageNotice(transcripts, subjectUnavailable, rollCallUnavailable);
        const oversized =
          completeResultBytes(output, {
            effectiveFilters: filters,
            ...(guidance !== undefined && { notice: guidance }),
          }) >= WHOLE_RESULT_NOTICE_BYTES;
        const notice = joinNotices(
          oversized &&
            `This indivisible passage, its enrichment, or its provenance exceeds 24000 bytes and is returned whole. Retrieve it with chparl_search_transcripts arguments ${JSON.stringify({ transcriptId: input.transcriptId, language: input.language, includeText })}.`,
          guidance,
        );
        ctx.enrich({ effectiveFilters: filters, ...(notice !== undefined && { notice }) });
        return output;
      }

      const { items, ...result } = await searchTranscripts(filters, paging, workflow);
      const { transcripts, subjectBusinesses, subjectUnavailable, rollCallUnavailable } =
        await enrichTranscripts(items, filters.language, workflow);
      const hasMore = transcripts.length > 0 && result.hasMore;
      const notice = joinNotices(
        resolvedLimit?.notice,
        transcripts.length === 0 &&
          result.scopeFound !== false &&
          (result.noSubjects
            ? 'This business has no published debate subjects. Use another chparl_get_business section or chparl_search_transcripts with a session or speaker filter.'
            : isPastEnd(result.totalCount, paging.offset)
              ? 'The requested offset is past the last matching passage. Retry chparl_search_transcripts with the same filters and offset:0.'
              : 'No Bulletin passages matched these filters. Use chparl_get_business with section subjects, or chparl_list_reference with topic sessions, then retry chparl_search_transcripts.'),
        passageNotice(transcripts, subjectUnavailable, rollCallUnavailable),
      );
      ctx.enrich({
        effectiveFilters: filters,
        returnedCount: transcripts.length,
        effectiveLimit: paging.limit,
        ...(result.totalCount !== undefined && { totalCount: result.totalCount }),
        hasMore,
        ...(hasMore && { nextOffset: paging.offset + transcripts.length }),
        ...(notice !== undefined && { notice }),
      });
      return {
        transcripts,
        ...(subjectBusinesses && { subjectBusinesses }),
        ...(result.scopeFound !== undefined && { scopeFound: result.scopeFound }),
        ...(result.scopeFound === false && {
          guidance:
            'No business matched this identifier. Use chparl_search_business to discover a valid businessId.',
        }),
        provenance: provenance(workflow.sources),
      };
    });
  },
  format: formatParliamentResult,
});
