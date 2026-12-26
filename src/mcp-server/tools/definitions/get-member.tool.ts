/**
 * @fileoverview Read parliamentary identity, complete base affiliations, and paged profile sections.
 * @module mcp-server/tools/definitions/get-member.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { internalError, JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  CouncilTermSchema,
  MemberCommitteeHistorySchema,
  MemberCommitteeSchema,
  MemberInterestSchema,
  MemberPersonSchema,
  MemberProfileFiltersSchema,
  MemberSectionSchema,
  MemberSummarySchema,
} from '@/services/parliament/member-model.js';
import { MemberService } from '@/services/parliament/member-service.js';
import { Int32IdSchema, LanguageSchema } from '@/services/parliament/normalization.js';
import type { ODataPage } from '@/services/parliament/odata-client.js';
import { ProvenanceSchema, provenance } from '@/services/parliament/provenance.js';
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

const service = new MemberService();
const MemberOutputSchema = z.object({
  found: z.boolean().describe('Whether a Person matched the requested PersonNumber and language.'),
  guidance: z.string().optional().describe('Discovery guidance when the person is absent.'),
  person: MemberPersonSchema.optional().describe(
    'Resolved parliamentary identity, including its Person.ID.',
  ),
  section: MemberSectionSchema.describe('Profile component returned.'),
  memberships: z
    .array(MemberSummarySchema)
    .optional()
    .describe(
      'Complete base MemberCouncil affiliations in overview; source continuations are drained.',
    ),
  councilTerms: z
    .array(CouncilTermSchema)
    .optional()
    .describe('Delivered complete historical council-term records.'),
  committees: z
    .array(MemberCommitteeSchema)
    .optional()
    .describe(
      'Delivered current committee memberships; past memberships are in section committee_history.',
    ),
  committeeHistory: z
    .array(MemberCommitteeHistorySchema)
    .optional()
    .describe(
      'Delivered committee_history memberships, past and current, oldest first, each with the council recorded for it and its first and last day; a published row can name no committee.',
    ),
  interests: z
    .array(MemberInterestSchema)
    .optional()
    .describe(
      'Declarations published now. Former members’ entries can disappear. Missing paid flags stay unknown and an empty register cannot rule out conflicts of interest.',
    ),
  provenance: ProvenanceSchema,
});
type MemberOutput = z.infer<typeof MemberOutputSchema>;

const EnrichmentSchema = z.object({
  effectiveFilters: MemberProfileFiltersSchema.describe(
    'Normalized profile parameters and defaults for the selected section.',
  ),
  returnedCount: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('Number of profile records returned; omitted for a missing person.'),
  effectiveLimit: z
    .number()
    .int()
    .positive()
    .max(PARLIAMENT_MAX_PAGE_SIZE)
    .optional()
    .describe('Effective page size, present only for relationship sections.'),
  totalCount: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe(
      'Exact section count when supplied upstream, or the fully enumerated overview membership count.',
    ),
  nextOffset: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('Starting offset plus delivered records; absent when exhausted or unpaged.'),
  hasMore: z
    .boolean()
    .optional()
    .describe('Whether section records remain; false for complete overview affiliations.'),
  notice: z
    .string()
    .optional()
    .describe('Combined clamping, size, empty-section, or past-end guidance.'),
});

const EMPTY_SECTION_NOTICE =
  'No records are published for this profile section. Use another chparl_get_member section or chparl_search_members with membership all.';

/** Follow a PersonNumber through independent identity, term, committee, and interest workflows. */
export const getMemberTool = tool('chparl_get_member', {
  description:
    'Read a Swiss Parliament member by PersonNumber. overview returns identity and every base MemberCouncil affiliation without pagination. Select council_terms for historical council terms, committees for current MemberCommittee memberships, committee_history for every published committee membership, past and current, with its first and last day, or interests for declarations in the current register. These sections accept limit and offset. A past committee roster does not date the declarations returned for its members. Missing paid status means unknown, and empty interests do not establish absence of conflicts of interest. Metadata labels remain in the selected language.',
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    personNumber: z
      .preprocess((value) => (typeof value === 'string' ? value.trim() : value), Int32IdSchema)
      .describe(
        'Required positive Int32 PersonNumber as a decimal string; discover with chparl_search_members.',
      ),
    language: LanguageSchema.describe(
      'Metadata language: de (default), fr, or it; uppercase is accepted.',
    ),
    section: MemberSectionSchema.default('overview').describe(
      'overview (default), council_terms, committees, committee_history, or interests (declarations published now).',
    ),
    limit: pageLimitSchema()
      .optional()
      .describe(
        'Relationship sections only: default 20, effective maximum 1000 with notice. Omit for overview.',
      ),
    offset: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .optional()
      .describe(
        'Relationship sections only: default zero; continue with nextOffset. Omit for overview.',
      ),
  }),
  output: MemberOutputSchema,
  enrichment: EnrichmentSchema.shape,
  enrichmentTrailer: fieldTrailer(EnrichmentSchema.shape),
  errors: [
    {
      reason: 'incompatible_fields',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Relationship pagination was supplied for overview.',
      recovery:
        'Select council_terms, committees, committee_history, or interests in chparl_get_member before supplying pagination.',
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
    if (input.section === 'overview' && (input.limit !== undefined || input.offset !== undefined))
      throw ctx.fail('incompatible_fields');
    const resolvedLimit =
      input.section === 'overview'
        ? undefined
        : resolvePageLimit(ctx, 'chparl_get_member', input.limit, PARLIAMENT_MAX_PAGE_SIZE, 20);
    const paging = { limit: resolvedLimit?.limit ?? 20, offset: input.offset ?? 0 };
    const filters = MemberProfileFiltersSchema.parse({
      personNumber: input.personNumber,
      language: input.language,
      section: input.section,
      ...(input.section !== 'overview' && paging),
    });
    return withWorkflow(ctx, async (workflow) => {
      const person = await service.getPerson(filters.personNumber, filters.language, workflow);
      if (!person) {
        ctx.enrich({
          effectiveFilters: filters,
          ...(resolvedLimit?.notice !== undefined && { notice: resolvedLimit.notice }),
        });
        return {
          found: false,
          section: filters.section,
          guidance:
            'No person matched this personNumber. Use chparl_search_members with membership all to discover a valid personNumber.',
          provenance: provenance(workflow.sources),
        };
      }
      if (filters.section === 'overview') {
        const memberships = await service.memberships(
          filters.personNumber,
          filters.language,
          workflow,
        );
        const output = {
          found: true,
          section: filters.section,
          person,
          memberships,
          provenance: provenance(workflow.sources),
        };
        const empty = memberships.length === 0 && EMPTY_SECTION_NOTICE;
        const enrichment = {
          effectiveFilters: filters,
          returnedCount: memberships.length,
          totalCount: memberships.length,
          hasMore: false,
        };
        const oversized =
          completeResultBytes(output, { ...enrichment, ...(empty && { notice: empty }) }) >=
          WHOLE_RESULT_NOTICE_BYTES;
        const notice = joinNotices(
          empty,
          oversized &&
            'This complete unpaged overview exceeds 24000 bytes. All base affiliations are returned whole; use chparl_get_member section council_terms for independently paged historical terms.',
        );
        ctx.enrich({ ...enrichment, ...(notice !== undefined && { notice }) });
        return output;
      }
      const finish = <T>(page: ODataPage<T>, build: (items: T[]) => MemberOutput): MemberOutput => {
        const emptyNotice =
          filters.section === 'interests'
            ? 'No declarations are published for this person in the current register. Entries for former members may disappear. An empty result does not mean the person never declared an interest.'
            : EMPTY_SECTION_NOTICE;
        const notice = joinNotices(
          resolvedLimit?.notice,
          page.items.length === 0 &&
            (isPastEnd(page.totalCount, paging.offset)
              ? `The requested offset is past this profile section. Call chparl_get_member with personNumber=${filters.personNumber}, section=${filters.section}, language=${filters.language}, and offset=0.`
              : emptyNotice),
        );
        ctx.enrich({
          effectiveFilters: filters,
          returnedCount: page.items.length,
          effectiveLimit: paging.limit,
          ...(page.totalCount !== undefined && { totalCount: page.totalCount }),
          ...(page.nextOffset !== undefined && { nextOffset: page.nextOffset }),
          hasMore: page.hasMore,
          ...(notice !== undefined && { notice }),
        });
        return build(page.items);
      };
      const base = () => ({
        found: true,
        person,
        section: filters.section,
        provenance: provenance(workflow.sources),
      });
      switch (filters.section) {
        case 'council_terms':
          return finish(
            await service.councilTerms(filters.personNumber, filters.language, paging, workflow),
            (councilTerms) => ({ ...base(), councilTerms }),
          );
        case 'committees':
          return finish(
            await service.committees(filters.personNumber, filters.language, paging, workflow),
            (committees) => ({ ...base(), committees }),
          );
        case 'committee_history':
          return finish(
            await service.committeeHistory(
              filters.personNumber,
              filters.language,
              paging,
              workflow,
            ),
            (committeeHistory) => ({ ...base(), committeeHistory }),
          );
        case 'interests':
          return finish(
            await service.interests(filters.personNumber, filters.language, paging, workflow),
            (interests) => ({ ...base(), interests }),
          );
        default: {
          const exhaustive: never = filters.section;
          throw internalError(`Unhandled profile section: ${exhaustive}`);
        }
      }
    });
  },
  format: formatParliamentResult,
});
