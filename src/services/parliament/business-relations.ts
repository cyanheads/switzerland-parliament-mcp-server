/**
 * @fileoverview Typed procedural business sections with direct filtered OData paging.
 * @module services/parliament/business-relations
 */

import { z } from '@cyanheads/mcp-ts-core';
import { serializationError } from '@cyanheads/mcp-ts-core/errors';
import type { BusinessSectionSchema } from './business-model.js';
import {
  Int64IdSchema,
  type Language,
  odataInt32,
  RawDate,
  RawId,
  RawInt32,
  RawLanguage,
  RawText,
} from './normalization.js';
import { ODataClient, type ODataPage, type ODataQuery, odataEntityUrl } from './odata-client.js';
import type { WorkflowContext } from './workflow.js';

const client = new ODataClient();

/**
 * A debate subject's expanded Subject and its Meeting. A deferred link carries no Language, so it
 * fails validation instead of passing as an unknown meeting.
 */
const RawSubjectExpansionSchema = z.object({
  Language: RawLanguage,
  Meetings: z
    .object({
      Language: RawLanguage,
      Date: RawDate,
      CouncilName: RawText,
      IdSession: RawInt32,
      SessionName: RawText,
    })
    .nullable(),
});

/**
 * Decisions and bill links identify their business only through the expanded Bill.
 * A deferred link carries no Language, so it fails
 * validation instead of passing as an unknown business.
 */
const RawBillExpansionSchema = z.object({
  Language: RawLanguage,
  BusinessNumber: RawId,
  BillNumber: z.number().int(),
});

const RawSectionSchema = z.object({
  ID: z.guid().optional(),
  Language: RawLanguage,
  BusinessNumber: RawInt32,
  BusinessStatusId: RawInt32,
  BusinessStatusName: RawText,
  BusinessStatusDate: RawDate,
  IsMotionInSecondCouncil: z.boolean().nullish(),
  NewKey: RawInt32,
  Modified: RawDate,
  BillNumber: RawInt32,
  BillType: RawInt32,
  BillTypeName: RawText,
  Title: RawText,
  BusinessStatus: RawInt32,
  BusinessStatusText: RawText,
  SubmissionDate: RawDate,
  RelatedBusinessNumber: RawInt32,
  RelatedBusinessShortNumber: RawText,
  RelatedBusinessTitle: RawText,
  RelatedBusinessType: RawInt32,
  RelatedBusinessTypeName: RawText,
  RelatedBusinessTypeAbbreviation: RawText,
  PriorityCode: RawText,
  IdBill: z.guid().nullish(),
  LinkText: RawText,
  LinkType: RawText,
  LinkTypeId: RawInt32,
  LinkUrl: RawText,
  StartDate: RawDate,
  CommitteeNumber: RawInt32,
  CommitteeName: RawText,
  Abbreviation: RawText,
  Abbreviation1: RawText,
  Abbreviation2: RawText,
  PreconsultationDate: RawDate,
  TreatmentCategory: RawText,
  IdSubject: Int64IdSchema.optional(),
  SortOrder: RawInt32,
  PublishedNotes: RawText,
  Subjects: RawSubjectExpansionSchema.nullish(),
  ResolutionNumber: RawInt32,
  ResolutionDate: RawDate,
  ResolutionId: RawInt32,
  ResolutionText: RawText,
  Council: RawInt32,
  CouncilName: RawText,
  CouncilAbbreviation: RawText,
  Category: RawInt32,
  CategoryName: RawText,
  Committee: RawInt32,
  CommitteeAbbreviation1: RawText,
  CommitteeAbbreviation2: RawText,
  Bills: RawBillExpansionSchema.optional(),
  ReferenceType: RawInt32,
  ReferenceTypeName: RawText,
  ReferenceText: RawText,
  PublicationType: RawInt32,
  PublicationTypeName: RawText,
  PublicationTypeAbbreviation: RawText,
  PublicationYear: RawText,
  PublicationVolume: RawText,
  PublicationNumber: RawText,
  PublicationText: RawText,
  PublicationDate: RawDate,
  ReferendumDeadline: RawDate,
  IsOldPublicationFormat: z.boolean().nullish(),
});

const RawSubjectSectionSchema = RawSectionSchema.extend({
  IdSubject: Int64IdSchema,
  BusinessNumber: RawId,
  // Present on every row: null is an unknown meeting, an absent key a dropped expansion.
  Subjects: RawSubjectExpansionSchema.nullable(),
});
const RawGuidSectionSchema = RawSectionSchema.extend({ ID: z.guid() });
// A null, deferred, or dropped bill leaves the row's business unknown.
const RawBillSectionSchema = RawGuidSectionSchema.extend({ Bills: RawBillExpansionSchema });

/**
 * Every field a relationship mapping can emit; absent source values remain unknown. Each row schema
 * below picks exactly the fields its section's `$select` lets the mapping emit: the tool's output
 * parse strips any key a row omits, so a mapped field left out of its pick is lost from both surfaces.
 * Picks list keys in this schema's order because a pick's key order is the order results carry.
 */
const BusinessSectionItemSchema = z.object({
  id: z.string().optional().describe('Published record GUID.'),
  statusId: z.string().optional().describe('Published status code.'),
  statusName: z.string().optional().describe('Published historical status name.'),
  date: z.string().optional().describe('Published status date.'),
  isMotionInSecondCouncil: z.boolean().optional().describe('Published second-council motion flag.'),
  newKey: z.number().int().optional().describe('Published NewKey value.'),
  modifiedAt: z.string().optional().describe('Source modification date.'),
  billNumber: z.number().int().optional().describe('Published bill number within the business.'),
  billTypeId: z.string().optional().describe('Published bill type code.'),
  billTypeName: z.string().optional().describe('Published bill type name.'),
  title: z.string().optional().describe('Published title.'),
  statusText: z.string().optional().describe('Published bill status label.'),
  statusDate: z.string().optional().describe('Published bill status date.'),
  submissionDate: z.string().optional().describe('Published bill submission date.'),
  sourceUrl: z.string().optional().describe('Exact HTTPS source entity URL for a linked bill.'),
  relatedBusinessId: z.string().optional().describe('Related canonical business ID.'),
  shortNumber: z.string().optional().describe('Related business published short number.'),
  typeId: z.string().optional().describe('Related business type code.'),
  typeName: z.string().optional().describe('Related business type name.'),
  typeAbbreviation: z.string().optional().describe('Related business type abbreviation.'),
  priorityCode: z.string().optional().describe('Published relationship priority code.'),
  billId: z.string().optional().describe('Linked bill GUID.'),
  linkText: z.string().optional().describe('Original LinkText, sometimes a URL.'),
  linkType: z.string().optional().describe('Published link category in the metadata language.'),
  linkTypeId: z.string().optional().describe('Published link category code.'),
  url: z.string().optional().describe('Original LinkUrl, which can contain spaces or prose.'),
  startDate: z
    .string()
    .optional()
    .describe('Published start of this link, part of its source key.'),
  resolutionNumber: z
    .number()
    .int()
    .optional()
    .describe('Published resolution number within its bill; bills decided together can share one.'),
  resolutionDate: z.string().optional().describe('Published decision date.'),
  resolutionTypeId: z
    .string()
    .optional()
    .describe(
      'Published code of the decision wording, shared by every row with that wording (36 is adoption in the final vote); not a row identifier, and absent on many rows.',
    ),
  resolutionText: z
    .string()
    .optional()
    .describe('Published decision wording, in the metadata language.'),
  categoryId: z
    .string()
    .optional()
    .describe('Published resolution category code, such as 3 Normal or 8 Deskription.'),
  categoryName: z.string().optional().describe('Published resolution category name.'),
  referenceTypeId: z
    .string()
    .optional()
    .describe(
      'Published reference type code, such as 3 for the final-vote text or 5 for an Official Compilation entry.',
    ),
  referenceTypeName: z
    .string()
    .optional()
    .describe('Published reference type name, in the metadata language.'),
  referenceText: z.string().optional().describe('Published reference text, such as a draft title.'),
  publicationTypeId: z
    .string()
    .optional()
    .describe(
      'Published publication code, such as 1 for the Federal Gazette or 2 for the Official Compilation.',
    ),
  publicationTypeName: z
    .string()
    .optional()
    .describe('Published publication name, in the metadata language.'),
  publicationTypeAbbreviation: z
    .string()
    .optional()
    .describe('Published publication abbreviation, such as BBl in de and FF in fr and it.'),
  publicationYear: z
    .string()
    .optional()
    .describe('Published citation year; some older rows publish the string "null".'),
  publicationVolume: z
    .string()
    .optional()
    .describe('Published volume of an old-format citation, such as II.'),
  publicationNumber: z
    .string()
    .optional()
    .describe(
      'Published citation page, which differs between language editions; some older rows publish the string "null".',
    ),
  publicationText: z.string().optional().describe('Published title of the cited draft or message.'),
  publicationDate: z
    .string()
    .optional()
    .describe(
      'Published publication date; some older rows carry 1900-01-01, and an old-format citation can carry a date years after its citation year.',
    ),
  referendumDeadline: z
    .string()
    .optional()
    .describe(
      'Published referendum deadline; its absence does not show that no referendum applied.',
    ),
  isOldPublicationFormat: z
    .boolean()
    .optional()
    .describe('Published flag for an old-format citation with a volume.'),
  committeeId: z.string().optional().describe('Published committee number.'),
  committeeName: z.string().optional().describe('Published committee name.'),
  committeeAbbreviation: z.string().optional().describe('Published Abbreviation value.'),
  committeeAbbreviation1: z
    .string()
    .optional()
    .describe(
      'Published committee abbreviation, such as RK-N: Abbreviation1 on a preconsultations row, CommitteeAbbreviation1 on a resolutions row.',
    ),
  committeeAbbreviation2: z
    .string()
    .optional()
    .describe(
      'Published second committee abbreviation: Abbreviation2 on a preconsultations row, CommitteeAbbreviation2 on a resolutions row.',
    ),
  preconsultationDate: z.string().optional().describe('Published preconsultation date.'),
  treatmentCategory: z.string().optional().describe('Published treatment category.'),
  subjectId: z.string().optional().describe('Exact Int64 debate-subject ID.'),
  businessId: z
    .string()
    .optional()
    .describe('Canonical business ID for this subject relationship.'),
  sortOrder: z
    .number()
    .int()
    .optional()
    .describe('Published position of this business within the debate subject.'),
  publishedNotes: z.string().optional().describe('Original published subject notes.'),
  meetingDate: z
    .string()
    .optional()
    .describe(
      "Calendar day of the subject's debate meeting as YYYY-MM-DD, as on its transcript passages.",
    ),
  councilId: z
    .string()
    .optional()
    .describe(
      "Published code of the deciding council: 1 Nationalrat, 2 Ständerat, 3 Vereinigte Bundesversammlung; absent on most committee decisions, on Parliament's notes, and on rows continuing the one before.",
    ),
  councilName: z
    .string()
    .optional()
    .describe(
      'Published council name, in the metadata language: the council that held the meeting on a subjects row, the deciding council on a resolutions row; chparl_search_transcripts council accepts the Nationalrat and Ständerat names.',
    ),
  councilAbbreviation: z
    .string()
    .optional()
    .describe('Published council abbreviation, which follows the metadata language.'),
  sessionId: z
    .string()
    .optional()
    .describe(
      "Session ID of the subject's meeting, as on its transcript passages; chparl_search_transcripts accepts it as sessionId.",
    ),
  sessionName: z
    .string()
    .optional()
    .describe('Published session name of the meeting, in the metadata language.'),
});

/** Any relationship row before the tool's per-section output parse. */
type BusinessSectionItem = z.infer<typeof BusinessSectionItemSchema>;

/** One `statusHistory` row of chparl_get_business. */
export const StatusHistoryRowSchema = BusinessSectionItemSchema.pick({
  id: true,
  statusId: true,
  statusName: true,
  date: true,
  isMotionInSecondCouncil: true,
  newKey: true,
  modifiedAt: true,
}).describe('One published status-history row.');

/** One `bills` row of chparl_get_business. */
export const BillRowSchema = BusinessSectionItemSchema.pick({
  id: true,
  statusId: true,
  modifiedAt: true,
  billNumber: true,
  billTypeId: true,
  billTypeName: true,
  title: true,
  statusText: true,
  statusDate: true,
  submissionDate: true,
  sourceUrl: true,
}).describe('One linked bill row.');

/** Published links, including links on bill zero. */
export const BillLinkRowSchema = BusinessSectionItemSchema.pick({
  id: true,
  modifiedAt: true,
  billNumber: true,
  billId: true,
  linkText: true,
  linkType: true,
  linkTypeId: true,
  url: true,
  startDate: true,
}).describe('One published bill link. The same URL can occur on several bills.');

/** One `relatedBusiness` row of chparl_get_business. */
export const RelatedBusinessRowSchema = BusinessSectionItemSchema.pick({
  id: true,
  modifiedAt: true,
  title: true,
  relatedBusinessId: true,
  shortNumber: true,
  typeId: true,
  typeName: true,
  typeAbbreviation: true,
  priorityCode: true,
}).describe('One related-business row.');

/** One `preconsultations` row of chparl_get_business. */
export const PreconsultationRowSchema = BusinessSectionItemSchema.pick({
  id: true,
  modifiedAt: true,
  billNumber: true,
  billId: true,
  committeeId: true,
  committeeName: true,
  committeeAbbreviation: true,
  committeeAbbreviation1: true,
  committeeAbbreviation2: true,
  preconsultationDate: true,
  treatmentCategory: true,
}).describe('One committee preconsultation row.');

/** One `subjects` row of chparl_get_business. */
export const SubjectRowSchema = BusinessSectionItemSchema.pick({
  modifiedAt: true,
  title: true,
  subjectId: true,
  businessId: true,
  sortOrder: true,
  publishedNotes: true,
  meetingDate: true,
  councilName: true,
  sessionId: true,
  sessionName: true,
}).describe('One debate-subject row with the date, council, and session of its meeting.');

/** One `resolutions` row of chparl_get_business. */
export const ResolutionRowSchema = BusinessSectionItemSchema.pick({
  id: true,
  modifiedAt: true,
  billNumber: true,
  billId: true,
  resolutionNumber: true,
  resolutionDate: true,
  resolutionTypeId: true,
  resolutionText: true,
  categoryId: true,
  categoryName: true,
  committeeId: true,
  committeeName: true,
  committeeAbbreviation1: true,
  committeeAbbreviation2: true,
  councilId: true,
  councilName: true,
  councilAbbreviation: true,
}).describe(
  'One published decision row: a council or committee decision, a note by Parliament, or a row continuing the one before.',
);

/** One `publications` row of chparl_get_business. */
export const PublicationRowSchema = BusinessSectionItemSchema.pick({
  id: true,
  modifiedAt: true,
  billNumber: true,
  billId: true,
  referenceTypeId: true,
  referenceTypeName: true,
  referenceText: true,
  publicationTypeId: true,
  publicationTypeName: true,
  publicationTypeAbbreviation: true,
  publicationYear: true,
  publicationVolume: true,
  publicationNumber: true,
  publicationText: true,
  publicationDate: true,
  referendumDeadline: true,
  isOldPublicationFormat: true,
}).describe('One published Federal Gazette or Official Compilation citation of a bill.');

/** Relationship sections accepted by the direct paged reader. */
export type BusinessRelationshipSection = Exclude<
  z.infer<typeof BusinessSectionSchema>,
  'overview' | 'texts' | 'roles'
>;

type Definition = {
  entity: ODataQuery['entity'];
  /**
   * Path to the business number the section filters on. Absent means a top-level `BusinessNumber`,
   * selected beside Language. Decisions and bill links reach it through their Bills navigation.
   */
  businessNumberPath?: 'Bills/BusinessNumber';
  expand?: ODataQuery['expand'];
  fields: readonly string[];
  orderBy: ODataQuery['orderBy'];
};
const definitions: Record<BusinessRelationshipSection, Definition> = {
  status_history: {
    entity: 'BusinessStatus',
    fields: [
      'ID',
      'BusinessStatusId',
      'BusinessStatusName',
      'BusinessStatusDate',
      'IsMotionInSecondCouncil',
      'NewKey',
      'Modified',
    ],
    orderBy: [
      { field: 'BusinessStatusDate', direction: 'asc' },
      { field: 'ID', direction: 'asc' },
    ],
  },
  bills: {
    entity: 'Bill',
    fields: [
      'ID',
      'BillNumber',
      'BillType',
      'BillTypeName',
      'Title',
      'BusinessStatus',
      'BusinessStatusText',
      'BusinessStatusDate',
      'SubmissionDate',
      'Modified',
    ],
    orderBy: [
      { field: 'BillNumber', direction: 'asc' },
      { field: 'ID', direction: 'asc' },
    ],
  },
  bill_links: {
    entity: 'BillLink',
    businessNumberPath: 'Bills/BusinessNumber',
    expand: ['Bills'],
    fields: [
      'ID',
      'IdBill',
      'LinkText',
      'LinkType',
      'LinkTypeId',
      'LinkUrl',
      'StartDate',
      'Modified',
      'Bills/Language',
      'Bills/BusinessNumber',
      'Bills/BillNumber',
    ],
    orderBy: [
      { field: 'Bills/BillNumber', direction: 'asc' },
      { field: 'StartDate', direction: 'asc' },
      { field: 'ID', direction: 'asc' },
    ],
  },
  related_business: {
    entity: 'RelatedBusiness',
    fields: [
      'ID',
      'RelatedBusinessNumber',
      'RelatedBusinessShortNumber',
      'RelatedBusinessTitle',
      'RelatedBusinessType',
      'RelatedBusinessTypeName',
      'RelatedBusinessTypeAbbreviation',
      'PriorityCode',
      'Modified',
    ],
    orderBy: [
      { field: 'RelatedBusinessNumber', direction: 'asc' },
      { field: 'ID', direction: 'asc' },
    ],
  },
  preconsultations: {
    entity: 'Preconsultation',
    fields: [
      'ID',
      'IdBill',
      'BillNumber',
      'CommitteeNumber',
      'CommitteeName',
      'Abbreviation',
      'Abbreviation1',
      'Abbreviation2',
      'PreconsultationDate',
      'TreatmentCategory',
      'Modified',
    ],
    orderBy: [
      { field: 'PreconsultationDate', direction: 'asc' },
      { field: 'ID', direction: 'asc' },
    ],
  },
  subjects: {
    entity: 'SubjectBusiness',
    // Each row's one Subject and its one Meeting ride the same request; a projection that omits an
    // expansion's fields drops the expansion from the response.
    expand: ['Subjects/Meetings'],
    fields: [
      'IdSubject',
      'Title',
      'SortOrder',
      'PublishedNotes',
      'Modified',
      'Subjects/Language',
      'Subjects/Meetings/Language',
      'Subjects/Meetings/Date',
      'Subjects/Meetings/CouncilName',
      'Subjects/Meetings/IdSession',
      'Subjects/Meetings/SessionName',
    ],
    orderBy: [{ field: 'IdSubject', direction: 'asc' }],
  },
  resolutions: {
    entity: 'Resolution',
    businessNumberPath: 'Bills/BusinessNumber',
    // One counted request reads the decisions on every bill of the business.
    expand: ['Bills'],
    fields: [
      'ID',
      'IdBill',
      'ResolutionNumber',
      'ResolutionDate',
      'ResolutionId',
      'ResolutionText',
      'Council',
      'CouncilName',
      'CouncilAbbreviation',
      'Category',
      'CategoryName',
      'Committee',
      'CommitteeName',
      'CommitteeAbbreviation1',
      'CommitteeAbbreviation2',
      'Modified',
      'Bills/Language',
      'Bills/BusinessNumber',
      'Bills/BillNumber',
    ],
    // Bill before resolution number groups each day's rows by bill and keeps a continuation row
    // next to the row it continues.
    orderBy: [
      { field: 'ResolutionDate', direction: 'asc' },
      { field: 'Bills/BillNumber', direction: 'asc' },
      { field: 'ResolutionNumber', direction: 'asc' },
      { field: 'ID', direction: 'asc' },
    ],
  },
  publications: {
    entity: 'Objective',
    fields: [
      'ID',
      'IdBill',
      'BillNumber',
      'ReferenceType',
      'ReferenceTypeName',
      'ReferenceText',
      'PublicationType',
      'PublicationTypeName',
      'PublicationTypeAbbreviation',
      'PublicationYear',
      'PublicationVolume',
      'PublicationNumber',
      'PublicationText',
      'PublicationDate',
      'ReferendumDeadline',
      'IsOldPublicationFormat',
      'Modified',
    ],
    orderBy: [
      { field: 'PublicationDate', direction: 'asc' },
      { field: 'BillNumber', direction: 'asc' },
      { field: 'ID', direction: 'asc' },
    ],
  },
};

/**
 * Page the chosen section directly; deferred or partial navigation collections are never used. The
 * subjects section expands the Subject and Meeting, decisions and links the Bill, in the same request.
 */
export async function listBusinessSection(
  businessId: string,
  section: BusinessRelationshipSection,
  language: Language,
  paging: { limit: number; offset: number },
  workflow: WorkflowContext,
): Promise<ODataPage<BusinessSectionItem>> {
  const definition = definitions[section];
  const schema: z.ZodType<z.infer<typeof RawSectionSchema>> =
    section === 'subjects'
      ? RawSubjectSectionSchema
      : definition.businessNumberPath === 'Bills/BusinessNumber'
        ? RawBillSectionSchema
        : RawGuidSectionSchema;
  const page = await client.collection(
    {
      entity: definition.entity,
      language,
      filter: `${definition.businessNumberPath ?? 'BusinessNumber'} eq ${odataInt32(businessId)}`,
      select: [
        'Language',
        ...(definition.businessNumberPath === undefined ? ['BusinessNumber'] : []),
        ...definition.fields,
      ],
      ...(definition.expand && { expand: definition.expand }),
      orderBy: definition.orderBy,
    },
    schema,
    paging,
    workflow,
  );
  const sourceLanguage = language.toUpperCase();
  return {
    ...page,
    items: page.items.map((raw) => {
      const meeting = raw.Subjects?.Meetings;
      const bill = raw.Bills;
      if (
        raw.Language !== sourceLanguage ||
        (raw.BusinessNumber != null && String(raw.BusinessNumber) !== businessId) ||
        (bill !== undefined &&
          (bill.Language !== sourceLanguage || String(bill.BusinessNumber) !== businessId)) ||
        (raw.Subjects != null && raw.Subjects.Language !== sourceLanguage) ||
        (meeting != null && meeting.Language !== sourceLanguage)
      )
        throw serializationError('Parliament returned a mismatched business relationship.');
      return {
        ...(raw.ID !== undefined && { id: raw.ID }),
        ...(raw.Modified != null && { modifiedAt: raw.Modified }),
        ...(raw.BusinessStatusId != null && { statusId: String(raw.BusinessStatusId) }),
        ...(raw.BusinessStatusName != null && { statusName: raw.BusinessStatusName }),
        ...(section === 'status_history' &&
          raw.BusinessStatusDate != null && { date: raw.BusinessStatusDate }),
        ...(raw.IsMotionInSecondCouncil != null && {
          isMotionInSecondCouncil: raw.IsMotionInSecondCouncil,
        }),
        ...(raw.NewKey != null && { newKey: raw.NewKey }),
        ...(raw.BillNumber != null && { billNumber: raw.BillNumber }),
        ...(bill !== undefined && { billNumber: bill.BillNumber }),
        ...(raw.BillType != null && { billTypeId: String(raw.BillType) }),
        ...(raw.BillTypeName != null && { billTypeName: raw.BillTypeName }),
        ...(raw.Title != null && { title: raw.Title }),
        ...(raw.BusinessStatus != null && { statusId: String(raw.BusinessStatus) }),
        ...(raw.BusinessStatusText != null && { statusText: raw.BusinessStatusText }),
        ...(section === 'bills' &&
          raw.BusinessStatusDate != null && { statusDate: raw.BusinessStatusDate }),
        ...(raw.SubmissionDate != null && { submissionDate: raw.SubmissionDate }),
        ...(section === 'bills' &&
          raw.ID !== undefined && {
            sourceUrl: `${odataEntityUrl('Bill', `guid'${raw.ID}'`, language)}?$format=json`,
          }),
        ...(raw.RelatedBusinessNumber != null && {
          relatedBusinessId: String(raw.RelatedBusinessNumber),
        }),
        ...(raw.RelatedBusinessShortNumber != null && {
          shortNumber: raw.RelatedBusinessShortNumber,
        }),
        ...(raw.RelatedBusinessTitle != null && { title: raw.RelatedBusinessTitle }),
        ...(raw.RelatedBusinessType != null && { typeId: String(raw.RelatedBusinessType) }),
        ...(raw.RelatedBusinessTypeName != null && { typeName: raw.RelatedBusinessTypeName }),
        ...(raw.RelatedBusinessTypeAbbreviation != null && {
          typeAbbreviation: raw.RelatedBusinessTypeAbbreviation,
        }),
        ...(raw.PriorityCode != null && { priorityCode: raw.PriorityCode }),
        ...(raw.IdBill != null && { billId: raw.IdBill }),
        ...(raw.LinkText != null && { linkText: raw.LinkText }),
        ...(raw.LinkType != null && { linkType: raw.LinkType }),
        ...(raw.LinkTypeId != null && { linkTypeId: String(raw.LinkTypeId) }),
        ...(raw.LinkUrl != null && { url: raw.LinkUrl }),
        ...(raw.StartDate != null && { startDate: raw.StartDate }),
        ...(raw.ResolutionNumber != null && { resolutionNumber: raw.ResolutionNumber }),
        ...(raw.ResolutionDate != null && { resolutionDate: raw.ResolutionDate }),
        ...(raw.ResolutionId != null && { resolutionTypeId: String(raw.ResolutionId) }),
        ...(raw.ResolutionText != null && { resolutionText: raw.ResolutionText }),
        ...(raw.Category != null && { categoryId: String(raw.Category) }),
        ...(raw.CategoryName != null && { categoryName: raw.CategoryName }),
        ...(raw.ReferenceType != null && { referenceTypeId: String(raw.ReferenceType) }),
        ...(raw.ReferenceTypeName != null && { referenceTypeName: raw.ReferenceTypeName }),
        ...(raw.ReferenceText != null && { referenceText: raw.ReferenceText }),
        ...(raw.PublicationType != null && { publicationTypeId: String(raw.PublicationType) }),
        ...(raw.PublicationTypeName != null && { publicationTypeName: raw.PublicationTypeName }),
        ...(raw.PublicationTypeAbbreviation != null && {
          publicationTypeAbbreviation: raw.PublicationTypeAbbreviation,
        }),
        // Year and page stay strings as published, including the source's literal "null".
        ...(raw.PublicationYear != null && { publicationYear: raw.PublicationYear }),
        ...(raw.PublicationVolume != null && { publicationVolume: raw.PublicationVolume }),
        ...(raw.PublicationNumber != null && { publicationNumber: raw.PublicationNumber }),
        ...(raw.PublicationText != null && { publicationText: raw.PublicationText }),
        ...(raw.PublicationDate != null && { publicationDate: raw.PublicationDate }),
        ...(raw.ReferendumDeadline != null && { referendumDeadline: raw.ReferendumDeadline }),
        ...(raw.IsOldPublicationFormat != null && {
          isOldPublicationFormat: raw.IsOldPublicationFormat,
        }),
        ...(raw.CommitteeNumber != null && { committeeId: String(raw.CommitteeNumber) }),
        ...(raw.Committee != null && { committeeId: String(raw.Committee) }),
        ...(raw.CommitteeName != null && { committeeName: raw.CommitteeName }),
        ...(raw.Abbreviation != null && { committeeAbbreviation: raw.Abbreviation }),
        ...(raw.Abbreviation1 != null && { committeeAbbreviation1: raw.Abbreviation1 }),
        ...(raw.CommitteeAbbreviation1 != null && {
          committeeAbbreviation1: raw.CommitteeAbbreviation1,
        }),
        ...(raw.Abbreviation2 != null && { committeeAbbreviation2: raw.Abbreviation2 }),
        ...(raw.CommitteeAbbreviation2 != null && {
          committeeAbbreviation2: raw.CommitteeAbbreviation2,
        }),
        ...(raw.PreconsultationDate != null && { preconsultationDate: raw.PreconsultationDate }),
        ...(raw.TreatmentCategory != null && { treatmentCategory: raw.TreatmentCategory }),
        ...(raw.IdSubject !== undefined && { subjectId: raw.IdSubject, businessId }),
        ...(raw.SortOrder != null && { sortOrder: raw.SortOrder }),
        ...(raw.PublishedNotes != null && { publishedNotes: raw.PublishedNotes }),
        // The normalized DateTime's own calendar day; no timezone is applied.
        ...(meeting?.Date != null && { meetingDate: meeting.Date.slice(0, 10) }),
        ...(raw.Council != null && { councilId: String(raw.Council) }),
        ...(raw.CouncilName != null && { councilName: raw.CouncilName }),
        ...(raw.CouncilAbbreviation != null && { councilAbbreviation: raw.CouncilAbbreviation }),
        ...(meeting?.CouncilName != null && { councilName: meeting.CouncilName }),
        ...(meeting?.IdSession != null && { sessionId: String(meeting.IdSession) }),
        ...(meeting?.SessionName != null && { sessionName: meeting.SessionName }),
      };
    }),
  };
}
