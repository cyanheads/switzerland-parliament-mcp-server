/**
 * @fileoverview Discover Nationalrat roll calls, page member decisions or history, and read complete group totals.
 * @module mcp-server/tools/definitions/get-votes.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  BusinessIdentifierSchema,
  BusinessSummarySchema,
  normalizeBusiness,
} from '@/services/parliament/business-model.js';
import { resolveBusiness } from '@/services/parliament/business-service.js';
import {
  Int32IdSchema,
  LanguageSchema,
  MetadataLanguageSchema,
  optionalString,
} from '@/services/parliament/normalization.js';
import { ProvenanceSchema, provenance } from '@/services/parliament/provenance.js';
import {
  countDecisions,
  DecisionCountsSchema,
  GroupDecisionSchema,
  MemberDecisionSchema,
  VoteCoverageSchema,
  VoteSummarySchema,
} from '@/services/parliament/vote-model.js';
import {
  getGroupDecisions,
  getVote,
  listMemberDecisions,
  listVotes,
} from '@/services/parliament/vote-service.js';
import { withWorkflow } from '@/services/parliament/workflow.js';
import { PARLIAMENT_MAX_PAGE_SIZE, pageLimitSchema, resolvePageLimit } from '../page-limit.js';
import {
  completeResultBytes,
  fieldTrailer,
  formatParliamentResult,
  isPastEnd,
  joinNotices,
  WHOLE_RESULT_NOTICE_BYTES,
} from '../parliament-format.js';

const ModeSchema = z.enum(['votes', 'members', 'groups']);
const FiltersSchema = z
  .object({
    mode: ModeSchema.describe('Selected vote workflow.'),
    language: MetadataLanguageSchema.describe('Selected metadata language.'),
    businessId: z
      .string()
      .optional()
      .describe('Business identifier supplied for vote discovery or member history.'),
    voteId: z.string().optional().describe('Exact selected roll-call identifier.'),
    personNumber: z.string().optional().describe('Exact member filter, when supplied.'),
    groupCode: z.string().optional().describe('Trimmed, uppercase parliamentary group code.'),
    decisionCode: z.int32().optional().describe('Exact published decision code filter.'),
    sessionId: z
      .string()
      .optional()
      .describe('Exact session filter for vote discovery or member history.'),
    limit: z
      .number()
      .int()
      .positive()
      .optional()
      .describe('Effective page size for votes or members.'),
    offset: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe('Starting row offset for a paged mode.'),
  })
  .describe('Normalized mode, identifiers, metadata language, and applicable paging defaults.');

const OutputSchema = z.object({
  found: z
    .boolean()
    .describe(
      'Whether a supplied business or selected vote exists; unkeyed history/session searches succeed with true even when empty.',
    ),
  guidance: z
    .string()
    .optional()
    .describe('Identifier discovery guidance when the parent was not found.'),
  mode: ModeSchema.describe('Vote workflow returned.'),
  coverage: VoteCoverageSchema,
  business: BusinessSummarySchema.optional().describe(
    'Resolved business identity when supplied for vote discovery or member history.',
  ),
  vote: VoteSummarySchema.optional().describe(
    'Resolved roll-call metadata in members or groups mode.',
  ),
  votes: z
    .array(VoteSummarySchema)
    .optional()
    .describe('Roll-call metadata records on this page in votes mode.'),
  members: z
    .array(MemberDecisionSchema)
    .optional()
    .describe('Member decisions on this page in members mode.'),
  decisionCounts: DecisionCountsSchema.optional().describe(
    'Page counts in members mode or complete nonempty vote counts in groups mode.',
  ),
  groups: z
    .array(GroupDecisionSchema)
    .optional()
    .describe('Complete group aggregates; empty when member data is unavailable.'),
  provenance: ProvenanceSchema,
});
type Output = z.infer<typeof OutputSchema>;

const EnrichmentSchema = z.object({
  effectiveFilters: FiltersSchema,
  returnedCount: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('Number of delivered vote, member, or group records.'),
  effectiveLimit: z
    .number()
    .int()
    .positive()
    .optional()
    .describe('Effective page size after mode-specific clamping.'),
  totalCount: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('Exact whole-query count of votes or filtered member rows, when supplied.'),
  nextOffset: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('Original offset plus delivered rows; absent when exhausted.'),
  hasMore: z
    .boolean()
    .optional()
    .describe('Whether more rows remain after the delivered page; false for complete groups.'),
  notice: z
    .string()
    .optional()
    .describe('Combined clamping, empty-result, aggregate-size, or coverage guidance.'),
});

const coverage = { council: 'N' as const, memberRollCallsSince: '2003-winter-session' as const };
const MEMBER_DATA_UNAVAILABLE =
  'Member data is unavailable for this published vote. No complete zero-vote totals can be inferred; use chparl_search_transcripts for published vote announcements.';

function emptyMemberNotice(
  filters: z.infer<typeof FiltersSchema>,
  totalCount: number | undefined,
): string {
  if (isPastEnd(totalCount, filters.offset ?? 0))
    return 'The requested offset is past the last matching member decision. Call chparl_get_votes with mode members, the same filters, and offset zero.';
  if (filters.voteId === undefined)
    return 'No member decisions matched these history filters. This does not establish whether the person or session exists. Use chparl_search_members or chparl_list_reference topic sessions to resolve identifiers.';
  if (filters.groupCode !== undefined || filters.decisionCode !== undefined)
    return 'No member decisions matched these filters. Retry members mode with only voteId and language to check the published roll call.';
  if (filters.personNumber !== undefined)
    return 'No member decisions matched this personNumber. Use chparl_search_members to discover a PersonNumber, or call chparl_get_votes mode members with this voteId without personNumber.';
  return MEMBER_DATA_UNAVAILABLE;
}

/** Read published Nationalrat vote metadata, original member decisions, or complete group counts. */
export const getVotesTool = tool('chparl_get_votes', {
  description:
    'Find Nationalrat roll calls with mode votes and businessId, sessionId, or both. Use mode members with voteId for one paged roll call, or personNumber without voteId for member history optionally filtered by businessId and sessionId. Filter members by decisionCode, and a selected roll call by groupCode as well. Use mode groups with voteId for complete decision counts by parliamentary group. Member roll calls start in the 2003 winter session and exclude Ständerat member votes; an empty result does not prove no vote occurred. Member counts cover only delivered rows; groups mode reads all published member rows before reporting totals. Verbatim decisionTexts accompany code buckets when published. Code meanings include 1 yes, 2 no, 3 abstention, 4 present, 5 did not participate, 6 excused under Art. 57 para. 4, 7 president does not vote, and 8 resigned. Unknown codes and missing decisions are retained. Follow nextOffset with the same mode and filters.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    mode: ModeSchema.default('votes').describe(
      'Workflow: votes (default), members, or complete groups.',
    ),
    businessId: optionalString(BusinessIdentifierSchema).describe(
      'Votes or member history only: canonical eight-digit businessId from chparl_search_business, or a published short number such as 99.1234.',
    ),
    voteId: optionalString(Int32IdSchema).describe(
      'Members or groups only: positive Int32 Vote.ID from votes mode or chparl_search_transcripts rollCallVoteId. A passage’s voteId is its Bulletin registration. Omit for personNumber history. Cannot combine with businessId or sessionId.',
    ),
    personNumber: optionalString(Int32IdSchema).describe(
      'Members only: exact PersonNumber from chparl_search_members, not a group or party identifier.',
    ),
    groupCode: optionalString(z.string().max(20).toUpperCase()).describe(
      'Members with voteId only: case-insensitive parliamentary group code from groups mode, up to 20 characters, such as V, M-E or -. Missing groups have no code.',
    ),
    decisionCode: z
      .int32()
      .optional()
      .describe(
        'Members only: exact decision code on a selected roll call or in member history, including codes outside the known list.',
      ),
    sessionId: optionalString(Int32IdSchema).describe(
      'Votes or member history only: positive Int32 Session.ID from chparl_list_reference topic sessions; combine with businessId to narrow discovery.',
    ),
    language: LanguageSchema.describe(
      'Metadata language: de (default), fr, or it; decision text remains as published.',
    ),
    limit: pageLimitSchema()
      .optional()
      .describe(
        'Paged modes only: votes default 10, members default 25; clamped to 1000 with notice.',
      ),
    offset: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .optional()
      .describe(
        'Paged modes only: starting row offset, default zero; continue using returned nextOffset.',
      ),
  }),
  output: OutputSchema,
  enrichment: EnrichmentSchema.shape,
  enrichmentTrailer: fieldTrailer(EnrichmentSchema.shape),
  errors: [
    {
      reason: 'incompatible_fields',
      code: JsonRpcErrorCode.ValidationError,
      when: 'A required mode identifier is missing, identifiers conflict, or a filter or paging field belongs to another mode.',
      recovery:
        'Use mode votes with businessId, sessionId, or both. Use mode members with voteId for one roll call or personNumber without voteId for history optionally narrowed by businessId/sessionId. Only members accepts decisionCode, and groupCode also requires voteId. Use groups with voteId only and omit paging.',
    },
    {
      reason: 'ambiguous_business_number',
      code: JsonRpcErrorCode.ValidationError,
      thrownBy: 'service',
      when: 'A short business number resolves to multiple canonical businesses.',
      recovery: 'Use chparl_search_business to identify the intended canonical businessId.',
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
    if (
      (input.groupCode !== undefined && (input.mode !== 'members' || input.voteId === undefined)) ||
      (input.decisionCode !== undefined && input.mode !== 'members')
    )
      throw ctx.fail('incompatible_fields');

    if (input.mode === 'votes') {
      if (
        input.voteId !== undefined ||
        input.personNumber !== undefined ||
        (input.businessId === undefined && input.sessionId === undefined)
      )
        throw ctx.fail('incompatible_fields');
    } else {
      if (
        (input.voteId === undefined &&
          (input.mode === 'groups' || input.personNumber === undefined)) ||
        (input.voteId !== undefined &&
          (input.businessId !== undefined || input.sessionId !== undefined)) ||
        (input.mode === 'groups' &&
          (input.businessId !== undefined ||
            input.sessionId !== undefined ||
            input.personNumber !== undefined ||
            input.limit !== undefined ||
            input.offset !== undefined))
      )
        throw ctx.fail('incompatible_fields');
    }

    const resolvedLimit =
      input.mode === 'groups'
        ? undefined
        : resolvePageLimit(
            ctx,
            'chparl_get_votes',
            input.limit,
            PARLIAMENT_MAX_PAGE_SIZE,
            input.mode === 'votes' ? 10 : 25,
          );
    const paging = {
      limit: resolvedLimit?.limit ?? (input.mode === 'votes' ? 10 : 25),
      offset: input.offset ?? 0,
    };
    const filters = FiltersSchema.parse({
      mode: input.mode,
      language: input.language,
      ...(input.businessId !== undefined && { businessId: input.businessId }),
      ...(input.voteId !== undefined && { voteId: input.voteId }),
      ...(input.personNumber !== undefined && { personNumber: input.personNumber }),
      ...(input.groupCode !== undefined && { groupCode: input.groupCode }),
      ...(input.decisionCode !== undefined && { decisionCode: input.decisionCode }),
      ...(input.sessionId !== undefined && { sessionId: input.sessionId }),
      ...(input.mode !== 'groups' && paging),
    });

    return withWorkflow(ctx, async (workflow): Promise<Output> => {
      const base = { mode: input.mode, coverage };
      let business: z.infer<typeof BusinessSummarySchema> | undefined;
      if (input.businessId !== undefined) {
        const raw = await resolveBusiness(input.businessId, input.language, workflow);
        if (!raw) {
          ctx.enrich({
            effectiveFilters: filters,
            ...(resolvedLimit?.notice !== undefined && { notice: resolvedLimit.notice }),
          });
          return {
            ...base,
            found: false,
            guidance:
              'No business matched this identifier. Use chparl_search_business to discover a valid businessId.',
            provenance: provenance(workflow.sources),
          };
        }
        business = normalizeBusiness(raw, input.language);
      }
      if (input.mode === 'votes') {
        const result = await listVotes(
          business?.businessId,
          input.language,
          paging,
          workflow,
          input.sessionId,
        );
        const votes = result.items;
        const notice = joinNotices(
          resolvedLimit?.notice,
          votes.length === 0 &&
            (isPastEnd(result.totalCount, paging.offset)
              ? 'The requested offset is past the last matching vote. Call chparl_get_votes with mode votes, the same filters, and offset zero.'
              : 'No Nationalrat member roll calls matched these filters. Coverage starts in the 2003 winter session and does not include Ständerat member votes; use chparl_search_transcripts for published debate and aggregate vote announcements.'),
        );
        ctx.enrich({
          effectiveFilters: filters,
          returnedCount: votes.length,
          effectiveLimit: paging.limit,
          ...(result.totalCount !== undefined && { totalCount: result.totalCount }),
          hasMore: result.hasMore,
          ...(result.nextOffset !== undefined && { nextOffset: result.nextOffset }),
          ...(notice !== undefined && { notice }),
        });
        return {
          ...base,
          found: true,
          ...(business !== undefined && { business }),
          votes,
          provenance: provenance(workflow.sources),
        };
      }

      const vote =
        input.voteId === undefined
          ? undefined
          : await getVote(input.voteId, input.language, workflow);
      if (input.voteId !== undefined && !vote) {
        ctx.enrich({
          effectiveFilters: filters,
          ...(resolvedLimit?.notice !== undefined && { notice: resolvedLimit.notice }),
        });
        return {
          ...base,
          found: false,
          guidance:
            'No roll call matched this voteId. Use chparl_get_votes with mode votes and a businessId to discover valid vote IDs.',
          provenance: provenance(workflow.sources),
        };
      }
      if (input.mode === 'groups') {
        if (input.voteId === undefined) throw ctx.fail('incompatible_fields');
        const result = await getGroupDecisions(input.voteId, input.language, workflow);
        const output: Output = {
          ...base,
          found: true,
          vote,
          groups: result.items,
          ...(result.decisionCounts !== undefined && { decisionCounts: result.decisionCounts }),
          provenance: provenance(workflow.sources),
        };
        const unavailable = result.items.length === 0 && MEMBER_DATA_UNAVAILABLE;
        const enrichment = {
          effectiveFilters: filters,
          returnedCount: result.items.length,
          hasMore: false,
        };
        const oversized =
          completeResultBytes(output, {
            ...enrichment,
            ...(unavailable && { notice: unavailable }),
          }) >= WHOLE_RESULT_NOTICE_BYTES;
        const notice = joinNotices(
          unavailable,
          oversized &&
            `The complete indivisible group aggregate or its provenance exceeds 24000 bytes. This is the exact chparl_get_votes mode=groups, voteId=${input.voteId}, language=${input.language} result; all groups and counts are retained.`,
        );
        ctx.enrich({ ...enrichment, ...(notice !== undefined && { notice }) });
        return output;
      }

      const result = await listMemberDecisions(
        input.voteId,
        input.language,
        paging,
        workflow,
        input.personNumber,
        {
          ...(business !== undefined && { businessId: business.businessId }),
          ...(input.sessionId !== undefined && { sessionId: input.sessionId }),
          ...(input.groupCode !== undefined && { groupCode: input.groupCode }),
          ...(input.decisionCode !== undefined && { decisionCode: input.decisionCode }),
        },
      );
      const members = result.items;
      const notice = joinNotices(
        resolvedLimit?.notice,
        members.length === 0 && emptyMemberNotice(filters, result.totalCount),
      );
      ctx.enrich({
        effectiveFilters: filters,
        returnedCount: members.length,
        effectiveLimit: paging.limit,
        ...(result.totalCount !== undefined && { totalCount: result.totalCount }),
        hasMore: result.hasMore,
        ...(result.nextOffset !== undefined && { nextOffset: result.nextOffset }),
        ...(notice !== undefined && { notice }),
      });
      return {
        ...base,
        found: true,
        ...(vote !== undefined && { vote }),
        ...(business !== undefined && { business }),
        members,
        decisionCounts: { scope: 'page', counts: countDecisions(members) },
        provenance: provenance(workflow.sources),
      };
    });
  },
  format: formatParliamentResult,
});
