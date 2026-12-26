/**
 * @fileoverview Read one Swiss parliamentary business, original text, or procedural collection.
 * @module mcp-server/tools/definitions/get-business.tool
 */

import { tool, z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import {
  BusinessIdentifierSchema,
  BusinessOverviewSchema,
  BusinessSectionSchema,
  BusinessTextFieldSchema,
  normalizeBusiness,
} from '@/services/parliament/business-model.js';
import {
  BillLinkRowSchema,
  BillRowSchema,
  listBusinessSection,
  PreconsultationRowSchema,
  PublicationRowSchema,
  RelatedBusinessRowSchema,
  ResolutionRowSchema,
  StatusHistoryRowSchema,
  SubjectRowSchema,
} from '@/services/parliament/business-relations.js';
import { BusinessRoleRowSchema, listBusinessRoles } from '@/services/parliament/business-roles.js';
import { businessOverview, resolveBusiness } from '@/services/parliament/business-service.js';
import {
  BusinessTextDocumentSchema,
  businessTextChunk,
  businessTextDocument,
} from '@/services/parliament/business-text.js';
import { LanguageSchema, MetadataLanguageSchema } from '@/services/parliament/normalization.js';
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

const MAX_TEXT_LENGTH = 1_000_000;

const EffectiveFiltersSchema = z
  .object({
    businessId: z
      .string()
      .describe('Normalized canonical ID or exact published short number supplied.'),
    language: MetadataLanguageSchema.describe('Requested metadata language.'),
    section: BusinessSectionSchema.describe('Selected readable unit.'),
    textFields: z
      .array(BusinessTextFieldSchema.describe('Selected original text field.'))
      .optional()
      .describe('Explicit text selection; absent means automatic full or outline disclosure.'),
    textOffset: z
      .int()
      .nonnegative()
      .optional()
      .describe('Requested UTF-8 start before code-point alignment.'),
    textLength: z
      .int()
      .positive()
      .max(MAX_TEXT_LENGTH)
      .optional()
      .describe('Effective UTF-8 byte window after clamping.'),
    limit: z
      .number()
      .int()
      .positive()
      .max(PARLIAMENT_MAX_PAGE_SIZE)
      .optional()
      .describe('Effective row limit, present only for relationships.'),
    offset: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe('Starting row offset, present only for relationships.'),
  })
  .describe('Effective business identifier, section, selectors, and paging defaults.');

const EnrichmentSchema = z.object({
  effectiveFilters: EffectiveFiltersSchema,
  returnedCount: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe(
      'Complete relationship rows delivered; absent for overview, texts, or missing business.',
    ),
  effectiveLimit: z
    .number()
    .int()
    .positive()
    .max(PARLIAMENT_MAX_PAGE_SIZE)
    .optional()
    .describe('Effective relationship limit after clamping.'),
  totalCount: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('Whole selected relationship count when supplied by the source.'),
  nextOffset: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('Original offset plus delivered rows when more remain.'),
  hasMore: z
    .boolean()
    .optional()
    .describe('Whether selected relationship rows remain; absent for non-collection results.'),
  notice: z.string().optional().describe('Combined clamping, empty-section, or past-end guidance.'),
});

/** Read independently addressable business sections without implying relationship completeness. */
export const getBusinessTool = tool('chparl_get_business', {
  description:
    "Read a Swiss parliamentary business by canonical eight-digit businessId or exact published short number. Choose overview for metadata and available text sizes; texts for original published text, automatically outlined when several fields exceed the disclosure budget; or status_history, bills, bill_links, related_business, preconsultations, subjects, resolutions, publications, or roles for independently paged relationships. roles lists each published role, including authors and co-signatories, with the recorded actor and the member's group at submission when unambiguous. resolutions lists the recorded decisions of each council and committee on every bill, with Parliament's procedural notes, as published; publications lists the Federal Gazette and Official Compilation citations of drafts, opinions, and adopted texts, with referendum deadlines: each citation belongs to the requested language edition, and no text is returned. bill_links returns Parliament's committee and referendum links by bill, without fetching documents or results. In texts, textFields returns complete fields unless textOffset or textLength requests a UTF-8 chunk of one field. Each chunk re-reads the field from Parliament. Prefer a large textLength for a full walk and follow nextTextOffset. HTML tags may split. limit and offset apply only to relationships. Use subjects to narrow chparl_search_transcripts: each debate subject carries its meeting date, council, and session, so pick the subjectId to search; source text and HTML remain unchanged.",
  annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: true },
  input: z.object({
    businessId: BusinessIdentifierSchema.describe(
      'Canonical eight-digit businessId from chparl_search_business, or an exact published short number such as 99.1234.',
    ),
    language: LanguageSchema.describe(
      'Metadata and business-text variant: de (default), fr, or it.',
    ),
    section: BusinessSectionSchema.default('overview').describe(
      'Readable section, default overview; every section but overview and texts is a paged relationship.',
    ),
    textFields: z
      .preprocess(
        (value) => (Array.isArray(value) && value.length === 0 ? undefined : value),
        z.array(BusinessTextFieldSchema.describe('Original text field to retrieve.')).optional(),
      )
      .describe('Texts only: named original fields; empty array means unset.'),
    textOffset: z
      .int()
      .nonnegative()
      .optional()
      .describe(
        'Texts with one named field only. UTF-8 byte offset, default zero in chunk mode. Advances to the next code point if inside one.',
      ),
    textLength: z
      .int()
      .positive()
      .optional()
      .describe(
        'Texts with one named field only. UTF-8 byte window, default 24000, clamped to 1000000. A chunk can end early after > or exceed the window to return one code point.',
      ),
    limit: pageLimitSchema()
      .optional()
      .describe('Relationships only: requested page size, default 20, clamped to 1000.'),
    offset: z
      .number()
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .optional()
      .describe(
        'Relationships only: source row offset, default zero; continue with returned nextOffset.',
      ),
  }),
  output: z.object({
    found: z.boolean().describe('Whether the requested business metadata row exists.'),
    guidance: z.string().optional().describe('Discovery guidance when the business is missing.'),
    business: BusinessOverviewSchema.optional().describe(
      'Business summary on every found result, with extra metadata on overview.',
    ),
    section: BusinessSectionSchema.describe('Selected section.'),
    textDocument: BusinessTextDocumentSchema.optional().describe(
      'Original selected texts, automatic field outline or a single-field chunk.',
    ),
    statusHistory: z
      .array(StatusHistoryRowSchema)
      .optional()
      .describe('Published status history page.'),
    bills: z
      .array(BillRowSchema)
      .optional()
      .describe('Linked bill page; no enacted-law content is inferred.'),
    billLinks: z
      .array(BillLinkRowSchema)
      .optional()
      .describe(
        'Published links ordered by bill number, start date and ID. Includes bill zero and repeated URLs.',
      ),
    relatedBusiness: z
      .array(RelatedBusinessRowSchema)
      .optional()
      .describe('Related business page.'),
    preconsultations: z
      .array(PreconsultationRowSchema)
      .optional()
      .describe('Published committee preconsultation page.'),
    subjects: z
      .array(SubjectRowSchema)
      .optional()
      .describe(
        'Debate subjects with the date, council, and session of each meeting; pass a subjectId to chparl_search_transcripts.',
      ),
    resolutions: z
      .array(ResolutionRowSchema)
      .optional()
      .describe(
        "Council and committee decisions on every bill of the business, in date, billNumber, and resolutionNumber order; Parliament's notes and rows continuing the one before stay as published. billNumber matches the bills rows and a roll call's billNumber.",
      ),
    publications: z
      .array(PublicationRowSchema)
      .optional()
      .describe(
        'Federal Gazette and Official Compilation citations for every bill of the business, in publicationDate and billNumber order; each citation is valid only in its language edition, and Official Compilation coverage is partial.',
      ),
    roles: z
      .array(BusinessRoleRowSchema)
      .optional()
      .describe(
        'Published roles in role code and row GUID order, with source actor identities and historical member groups at submission when known.',
      ),
    provenance: ProvenanceSchema,
  }),
  enrichment: EnrichmentSchema.shape,
  enrichmentTrailer: fieldTrailer(EnrichmentSchema.shape),
  errors: [
    {
      reason: 'ambiguous_business_number',
      code: JsonRpcErrorCode.ValidationError,
      thrownBy: 'service',
      when: 'An exact short number resolves to multiple canonical business IDs.',
      recovery: 'Use chparl_search_business to identify the intended canonical businessId.',
    },
    {
      reason: 'incompatible_fields',
      code: JsonRpcErrorCode.ValidationError,
      when: 'Text selectors or paging are used in another section, or a byte range lacks exactly one selected field.',
      recovery:
        'Call chparl_get_business with section texts for textFields and exactly one entry when using textOffset or textLength, or select a relationship section for paging.',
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
    const relationship = input.section !== 'overview' && input.section !== 'texts';
    const wantsChunk = input.textOffset !== undefined || input.textLength !== undefined;
    const field = input.textFields?.length === 1 ? input.textFields[0] : undefined;
    if (
      (wantsChunk && field === undefined) ||
      (input.textFields !== undefined && input.section !== 'texts') ||
      (!relationship && (input.limit !== undefined || input.offset !== undefined))
    )
      throw ctx.fail('incompatible_fields');
    const resolvedLimit = relationship
      ? resolvePageLimit(ctx, 'chparl_get_business', input.limit, PARLIAMENT_MAX_PAGE_SIZE, 20)
      : undefined;
    const range = wantsChunk
      ? {
          textOffset: input.textOffset ?? 0,
          textLength: Math.min(input.textLength ?? 24_000, MAX_TEXT_LENGTH),
        }
      : undefined;
    const clamped =
      input.textLength !== undefined && input.textLength > MAX_TEXT_LENGTH
        ? `Requested textLength ${input.textLength} was clamped to ${MAX_TEXT_LENGTH}.`
        : undefined;
    const paging = { limit: resolvedLimit?.limit ?? 20, offset: input.offset ?? 0 };
    const filters = EffectiveFiltersSchema.parse({
      businessId: input.businessId,
      language: input.language,
      section: input.section,
      ...(input.textFields !== undefined && { textFields: input.textFields }),
      ...range,
      ...(relationship && paging),
    });
    const initialNotice = joinNotices(clamped, resolvedLimit?.notice);
    const enrichment = {
      effectiveFilters: filters,
      ...(initialNotice !== undefined && { notice: initialNotice }),
    };
    return withWorkflow(ctx, async (workflow) => {
      const projection = relationship ? 'summary' : 'detail';
      const raw = await resolveBusiness(
        input.businessId,
        input.language,
        workflow,
        range && field !== undefined ? field : projection,
      );
      if (!raw) {
        ctx.enrich(enrichment);
        return {
          found: false,
          section: input.section,
          guidance:
            'No business matched this identifier. Use chparl_search_business to discover a businessId, or chparl_list_reference with topic identifiers.',
          provenance: provenance(workflow.sources),
        };
      }
      if (input.section === 'overview') {
        ctx.enrich(enrichment);
        return {
          found: true,
          section: input.section,
          business: businessOverview(raw, input.language),
          provenance: provenance(workflow.sources),
        };
      }
      const business = normalizeBusiness(raw, input.language);
      if (input.section === 'texts') {
        const output = {
          found: true,
          section: input.section,
          business,
          textDocument:
            range && field !== undefined
              ? businessTextChunk(raw, field, range)
              : businessTextDocument(raw, input.textFields),
          provenance: provenance(workflow.sources),
        };
        if (!range && completeResultBytes(output, enrichment) >= WHOLE_RESULT_NOTICE_BYTES) {
          const populated = BusinessTextFieldSchema.options.filter(
            (name) => output.textDocument[name] !== undefined,
          );
          if (!input.textFields?.length && populated.length > 1) {
            output.textDocument = businessTextDocument(raw, 'outline');
          } else if (populated.length === 1) {
            output.textDocument.notice = `This selection reached 24000 bytes and is returned whole. For a chunk call chparl_get_business with the same businessId and language, section:texts, textFields:["${populated[0]}"], textOffset:0 and textLength in UTF-8 bytes.`;
          } else {
            output.textDocument.notice =
              'This complete text selection exceeds 24000 bytes and is returned whole. Call chparl_get_business with the same businessId and language, section:texts, and textFields to select individual original fields; no field is shortened.';
          }
        }
        ctx.enrich(enrichment);
        return output;
      }
      const result =
        input.section === 'roles'
          ? await listBusinessRoles(business, input.language, paging, workflow)
          : await listBusinessSection(
              business.businessId,
              input.section,
              input.language,
              paging,
              workflow,
            );
      const key = {
        status_history: 'statusHistory',
        bills: 'bills',
        bill_links: 'billLinks',
        related_business: 'relatedBusiness',
        preconsultations: 'preconsultations',
        subjects: 'subjects',
        resolutions: 'resolutions',
        publications: 'publications',
        roles: 'roles',
      }[input.section];
      const notice = joinNotices(
        resolvedLimit?.notice,
        result.items.length === 0 &&
          (isPastEnd(result.totalCount, paging.offset)
            ? `This offset is past the last relationship record. Call chparl_get_business with businessId:${business.businessId}, section:${input.section}, language:${input.language}, offset:0.`
            : 'This business has no published records in this section. Use another chparl_get_business section or chparl_search_transcripts for its debate.'),
      );
      ctx.enrich({
        effectiveFilters: filters,
        returnedCount: result.items.length,
        effectiveLimit: paging.limit,
        ...(result.totalCount !== undefined && { totalCount: result.totalCount }),
        ...(result.nextOffset !== undefined && { nextOffset: result.nextOffset }),
        hasMore: result.hasMore,
        ...(notice !== undefined && { notice }),
      });
      return {
        found: true,
        section: input.section,
        business,
        [key]: result.items,
        provenance: provenance(workflow.sources),
      };
    });
  },
  format: formatParliamentResult,
});
