/**
 * @fileoverview Business retrieval sections, text disclosure, and public recovery contracts.
 * @module tests/mcp-server/tools/business-detail.test
 */

import { z } from '@cyanheads/mcp-ts-core';
import { JsonRpcErrorCode } from '@cyanheads/mcp-ts-core/errors';
import { createMockContext, runToolContract } from '@cyanheads/mcp-ts-core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetServerConfig } from '@/config/server-config.js';
import { getBusinessTool } from '@/mcp-server/tools/definitions/get-business.tool.js';
import { listBusinessSection } from '@/services/parliament/business-relations.js';
import { withWorkflow } from '@/services/parliament/workflow.js';
import { businessRow, businessSummary, expectBusinessParity } from '../../helpers/business.js';
import {
  inputSchemaProperties,
  parliamentHttp,
  resultBytes,
  textContent,
  validationErrorSurfaces,
} from '../../helpers/parliament.js';

let http: ReturnType<typeof parliamentHttp>;
beforeEach(() => {
  resetServerConfig();
  http = parliamentHttp(() => {
    throw new Error('Unexpected Parliament request.');
  });
});
afterEach(() => {
  http.restore();
  vi.unstubAllEnvs();
  resetServerConfig();
});

function serveBusiness(row: unknown) {
  http.reset();
  http.route({ match: () => true, respond: () => Response.json({ d: row }) });
}

const guid = '00000000-0000-4000-8000-000000000001';
const modified = '1970-01-01T00:00:01.000';
/** The expanded Subject and Meeting of a SubjectBusiness row, as `$expand=Subjects/Meetings` returns them. */
const subjectMeeting = {
  Language: 'DE',
  Meetings: {
    Language: 'DE',
    Date: '/Date(1576627200000)/',
    CouncilName: 'Ständerat',
    IdSession: 5101,
    SessionName: 'Wintersession 2019',
  },
};
const businessNumberFilter = "Language eq 'DE' and (BusinessNumber eq 20991234)";
const relationCases = [
  {
    section: 'status_history',
    entity: 'BusinessStatus',
    key: 'statusHistory',
    filter: businessNumberFilter,
    select:
      'Language,BusinessNumber,ID,BusinessStatusId,BusinessStatusName,BusinessStatusDate,IsMotionInSecondCouncil,NewKey,Modified',
    order: 'BusinessStatusDate asc,ID asc',
    expand: null,
    row: {
      ID: guid,
      BusinessStatusId: 9999,
      BusinessStatusName: '',
      BusinessStatusDate: '/Date(0)/',
      IsMotionInSecondCouncil: false,
      NewKey: 0,
      Modified: '/Date(1000)/',
    },
    expected: {
      id: guid,
      statusId: '9999',
      statusName: '',
      date: '1970-01-01T00:00:00.000',
      isMotionInSecondCouncil: false,
      newKey: 0,
      modifiedAt: modified,
    },
  },
  {
    section: 'bills',
    entity: 'Bill',
    key: 'bills',
    filter: businessNumberFilter,
    select:
      'Language,BusinessNumber,ID,BillNumber,BillType,BillTypeName,Title,BusinessStatus,BusinessStatusText,BusinessStatusDate,SubmissionDate,Modified',
    order: 'BillNumber asc,ID asc',
    expand: null,
    row: {
      ID: guid,
      BillNumber: 1,
      BillType: 3,
      BillTypeName: 'Synthetic bill',
      Title: 'Bill [one]',
      BusinessStatus: 7,
      BusinessStatusText: 'Published',
      BusinessStatusDate: '/Date(0)/',
      SubmissionDate: '/Date(0)/',
      Modified: '/Date(1000)/',
    },
    expected: {
      id: guid,
      billNumber: 1,
      billTypeId: '3',
      billTypeName: 'Synthetic bill',
      title: 'Bill [one]',
      statusId: '7',
      statusText: 'Published',
      statusDate: '1970-01-01T00:00:00.000',
      submissionDate: '1970-01-01T00:00:00.000',
      modifiedAt: modified,
      sourceUrl: `https://ws.parlament.ch/odata.svc/Bill(ID=guid'${guid}',Language='DE')?$format=json`,
    },
  },
  {
    section: 'related_business',
    entity: 'RelatedBusiness',
    key: 'relatedBusiness',
    filter: businessNumberFilter,
    select:
      'Language,BusinessNumber,ID,RelatedBusinessNumber,RelatedBusinessShortNumber,RelatedBusinessTitle,RelatedBusinessType,RelatedBusinessTypeName,RelatedBusinessTypeAbbreviation,PriorityCode,Modified',
    order: 'RelatedBusinessNumber asc,ID asc',
    expand: null,
    row: {
      ID: guid,
      RelatedBusinessNumber: 20991235,
      RelatedBusinessShortNumber: '99.1235',
      RelatedBusinessTitle: 'Related *item*',
      RelatedBusinessType: 4,
      RelatedBusinessTypeName: 'Type',
      RelatedBusinessTypeAbbreviation: 'T.',
      PriorityCode: 'A',
      Modified: '/Date(1000)/',
    },
    expected: {
      id: guid,
      relatedBusinessId: '20991235',
      shortNumber: '99.1235',
      title: 'Related *item*',
      typeId: '4',
      typeName: 'Type',
      typeAbbreviation: 'T.',
      priorityCode: 'A',
      modifiedAt: modified,
    },
  },
  {
    section: 'preconsultations',
    entity: 'Preconsultation',
    key: 'preconsultations',
    filter: businessNumberFilter,
    select:
      'Language,BusinessNumber,ID,IdBill,BillNumber,CommitteeNumber,CommitteeName,Abbreviation,Abbreviation1,Abbreviation2,PreconsultationDate,TreatmentCategory,Modified',
    order: 'PreconsultationDate asc,ID asc',
    expand: null,
    row: {
      ID: guid,
      IdBill: guid,
      BillNumber: 2,
      CommitteeNumber: 7,
      CommitteeName: 'Commission',
      Abbreviation: '',
      Abbreviation1: 'C1',
      Abbreviation2: 'C2',
      PreconsultationDate: '/Date(0)/',
      TreatmentCategory: 'A',
      Modified: '/Date(1000)/',
    },
    expected: {
      id: guid,
      billId: guid,
      billNumber: 2,
      committeeId: '7',
      committeeName: 'Commission',
      committeeAbbreviation: '',
      committeeAbbreviation1: 'C1',
      committeeAbbreviation2: 'C2',
      preconsultationDate: '1970-01-01T00:00:00.000',
      treatmentCategory: 'A',
      modifiedAt: modified,
    },
  },
  {
    section: 'subjects',
    entity: 'SubjectBusiness',
    key: 'subjects',
    filter: businessNumberFilter,
    select:
      'Language,BusinessNumber,IdSubject,Title,SortOrder,PublishedNotes,Modified,Subjects/Language,Subjects/Meetings/Language,Subjects/Meetings/Date,Subjects/Meetings/CouncilName,Subjects/Meetings/IdSession,Subjects/Meetings/SessionName',
    order: 'IdSubject asc',
    expand: 'Subjects/Meetings',
    row: {
      IdSubject: '9007199254740993',
      Title: 'Débat',
      SortOrder: 0,
      PublishedNotes: '<p>Notes\r\n```</p>',
      Modified: '/Date(1000)/',
      Subjects: subjectMeeting,
    },
    expected: {
      subjectId: '9007199254740993',
      businessId: '20991234',
      title: 'Débat',
      sortOrder: 0,
      publishedNotes: '<p>Notes\r\n```</p>',
      modifiedAt: modified,
      meetingDate: '2019-12-18',
      councilName: 'Ständerat',
      sessionId: '5101',
      sessionName: 'Wintersession 2019',
    },
  },
  {
    section: 'resolutions',
    entity: 'Resolution',
    key: 'resolutions',
    // Resolution has no BusinessNumber; it filters and joins through its one Bills navigation.
    filter: "Language eq 'DE' and (Bills/BusinessNumber eq 20991234)",
    select:
      'Language,ID,IdBill,ResolutionNumber,ResolutionDate,ResolutionId,ResolutionText,Council,CouncilName,CouncilAbbreviation,Category,CategoryName,Committee,CommitteeName,CommitteeAbbreviation1,CommitteeAbbreviation2,Modified,Bills/Language,Bills/BusinessNumber,Bills/BillNumber',
    order: 'ResolutionDate asc,Bills/BillNumber asc,ResolutionNumber asc,ID asc',
    expand: 'Bills',
    row: {
      ID: guid,
      IdBill: guid,
      ResolutionNumber: 3,
      ResolutionDate: '/Date(1608249600000)/',
      ResolutionId: 36,
      ResolutionText: 'Annahme in der Schlussabstimmung',
      Council: 2,
      CouncilName: 'Ständerat',
      CouncilAbbreviation: 'SR',
      Category: 3,
      CategoryName: 'Normal',
      Committee: 25,
      CommitteeName: 'Kommission [R] *S*',
      CommitteeAbbreviation1: 'RK-S',
      CommitteeAbbreviation2: '',
      Modified: '/Date(1000)/',
      Bills: { Language: 'DE', BusinessNumber: 20991234, BillNumber: 1 },
    },
    expected: {
      id: guid,
      modifiedAt: modified,
      billNumber: 1,
      billId: guid,
      resolutionNumber: 3,
      resolutionDate: '2020-12-18T00:00:00.000',
      resolutionTypeId: '36',
      resolutionText: 'Annahme in der Schlussabstimmung',
      categoryId: '3',
      categoryName: 'Normal',
      committeeId: '25',
      committeeName: 'Kommission [R] *S*',
      committeeAbbreviation1: 'RK-S',
      committeeAbbreviation2: '',
      councilId: '2',
      councilName: 'Ständerat',
      councilAbbreviation: 'SR',
    },
  },
  {
    section: 'bill_links',
    entity: 'BillLink',
    key: 'billLinks',
    filter: "Language eq 'DE' and (Bills/BusinessNumber eq 20991234)",
    select:
      'Language,ID,IdBill,LinkText,LinkType,LinkTypeId,LinkUrl,StartDate,Modified,Bills/Language,Bills/BusinessNumber,Bills/BillNumber',
    order: 'Bills/BillNumber asc,StartDate asc,ID asc',
    expand: 'Bills',
    row: {
      ID: guid,
      IdBill: guid,
      LinkText: 'Gutachten [BJ]',
      LinkType: 'Kommissionsunterlagen',
      LinkTypeId: 1,
      LinkUrl: 'https://example.test/link',
      StartDate: '/Date(123)/',
      Modified: '/Date(1000)/',
      Bills: { Language: 'DE', BusinessNumber: 20991234, BillNumber: 0 },
    },
    expected: {
      id: guid,
      billId: guid,
      billNumber: 0,
      linkText: 'Gutachten [BJ]',
      linkType: 'Kommissionsunterlagen',
      linkTypeId: '1',
      url: 'https://example.test/link',
      startDate: '1970-01-01T00:00:00.123',
      modifiedAt: modified,
    },
  },
  {
    section: 'publications',
    entity: 'Objective',
    key: 'publications',
    filter: businessNumberFilter,
    select:
      'Language,BusinessNumber,ID,IdBill,BillNumber,ReferenceType,ReferenceTypeName,ReferenceText,PublicationType,PublicationTypeName,PublicationTypeAbbreviation,PublicationYear,PublicationVolume,PublicationNumber,PublicationText,PublicationDate,ReferendumDeadline,IsOldPublicationFormat,Modified',
    order: 'PublicationDate asc,BillNumber asc,ID asc',
    expand: null,
    row: {
      ID: guid,
      IdBill: guid,
      BillNumber: 1,
      ReferenceType: 3,
      ReferenceTypeName: 'Schlussabstimmungstext',
      ReferenceText: '',
      PublicationType: 1,
      PublicationTypeName: 'Bundesblatt',
      PublicationTypeAbbreviation: 'BBl',
      PublicationYear: '2020',
      PublicationVolume: 'III',
      PublicationNumber: '9913',
      PublicationText: 'Zivilgesetzbuch (Ehe für alle) <i>[x]</i>',
      PublicationDate: '/Date(1609372800000)/',
      ReferendumDeadline: '/Date(1618012800000)/',
      IsOldPublicationFormat: false,
      Modified: '/Date(1000)/',
    },
    expected: {
      id: guid,
      modifiedAt: modified,
      billNumber: 1,
      billId: guid,
      referenceTypeId: '3',
      referenceTypeName: 'Schlussabstimmungstext',
      referenceText: '',
      publicationTypeId: '1',
      publicationTypeName: 'Bundesblatt',
      publicationTypeAbbreviation: 'BBl',
      publicationYear: '2020',
      publicationVolume: 'III',
      publicationNumber: '9913',
      publicationText: 'Zivilgesetzbuch (Ehe für alle) <i>[x]</i>',
      publicationDate: '2020-12-31T00:00:00.000',
      referendumDeadline: '2021-04-10T00:00:00.000',
      isOldPublicationFormat: false,
    },
  },
] as const;

/** The long source field each section's 100-row walk fills, and the row field it maps to. */
const longFields = {
  status_history: ['BusinessStatusName', 'statusName'],
  bills: ['Title', 'title'],
  related_business: ['RelatedBusinessTitle', 'title'],
  preconsultations: ['CommitteeName', 'committeeName'],
  subjects: ['Title', 'title'],
  resolutions: ['ResolutionText', 'resolutionText'],
  bill_links: ['LinkText', 'linkText'],
  publications: ['PublicationText', 'publicationText'],
} as const;

/** Decisions and links carry their business only on Bills. */
function sourceRow(section: string, row: object): Record<string, unknown> {
  return {
    ...row,
    Language: 'DE',
    ...(section !== 'resolutions' && section !== 'bill_links' && { BusinessNumber: 20991234 }),
  };
}

/** A non-null value of its source type for every property a relationship query can select. */
const selectableValues: Record<string, unknown> = {
  ID: guid,
  Language: 'DE',
  BusinessNumber: 20991234,
  BusinessStatusId: 1,
  BusinessStatusName: 'S',
  BusinessStatusDate: '/Date(0)/',
  IsMotionInSecondCouncil: true,
  NewKey: 1,
  Modified: '/Date(1000)/',
  BillNumber: 1,
  BillType: 1,
  BillTypeName: 'T',
  Title: 'T',
  BusinessStatus: 1,
  BusinessStatusText: 'T',
  SubmissionDate: '/Date(0)/',
  RelatedBusinessNumber: 20991235,
  RelatedBusinessShortNumber: '99.1235',
  RelatedBusinessTitle: 'T',
  RelatedBusinessType: 1,
  RelatedBusinessTypeName: 'T',
  RelatedBusinessTypeAbbreviation: 'T',
  PriorityCode: 'A',
  IdBill: guid,
  CommitteeNumber: 1,
  CommitteeName: 'C',
  Abbreviation: 'A',
  Abbreviation1: 'A1',
  Abbreviation2: 'A2',
  PreconsultationDate: '/Date(0)/',
  TreatmentCategory: 'A',
  IdSubject: '1',
  SortOrder: 0,
  PublishedNotes: 'N',
  'Subjects/Language': 'DE',
  'Subjects/Meetings/Language': 'DE',
  'Subjects/Meetings/Date': '/Date(0)/',
  'Subjects/Meetings/CouncilName': 'C',
  'Subjects/Meetings/IdSession': 1,
  'Subjects/Meetings/SessionName': 'S',
  ResolutionNumber: 1,
  ResolutionDate: '/Date(0)/',
  ResolutionId: 1,
  ResolutionText: 'R',
  Council: 1,
  CouncilName: 'C',
  CouncilAbbreviation: 'C',
  Category: 1,
  CategoryName: 'C',
  Committee: 1,
  CommitteeAbbreviation1: 'C1',
  CommitteeAbbreviation2: 'C2',
  'Bills/Language': 'DE',
  'Bills/BusinessNumber': 20991234,
  'Bills/BillNumber': 0,
  LinkText: 'L',
  LinkType: 'T',
  LinkTypeId: 0,
  LinkUrl: 'https://example.test/link',
  StartDate: '/Date(0)/',
  ReferenceType: 1,
  ReferenceTypeName: 'R',
  ReferenceText: 'R',
  PublicationType: 1,
  PublicationTypeName: 'P',
  PublicationTypeAbbreviation: 'P',
  PublicationYear: '2000',
  PublicationVolume: 'I',
  PublicationNumber: '1',
  PublicationText: 'P',
  PublicationDate: '/Date(0)/',
  ReferendumDeadline: '/Date(0)/',
  IsOldPublicationFormat: true,
};

/** Build the source row a `$select` list describes, nesting each navigation path's value. */
function selectedRow(select: readonly string[]): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  for (const field of select) {
    if (!Object.hasOwn(selectableValues, field))
      throw new Error(`No synthetic value for selected property ${field}.`);
    const path = field.split('/');
    let target = row;
    for (const segment of path.slice(0, -1)) {
      target[segment] ??= {};
      target = target[segment] as Record<string, unknown>;
    }
    target[path.at(-1) ?? field] = selectableValues[field];
  }
  return row;
}

const AdvertisedRowsSchema = z.object({
  items: z.object({
    type: z.literal('object'),
    properties: z.record(z.string(), z.unknown()),
    additionalProperties: z.literal(false),
  }),
});

describe('chparl_get_business', () => {
  it('keeps a selected empty string distinct from an absent text field', async () => {
    serveBusiness({ ...businessRow, Proceedings: '', Description: null });
    const result = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'texts',
      textFields: ['proceedings', 'description'],
    });
    expect(result.structuredContent).toMatchObject({
      textDocument: {
        kind: 'full',
        proceedings: '',
        unavailableTextFields: ['description'],
        references: [],
      },
    });
    expectBusinessParity(result);
  });

  it('discloses every overview field and byte availability without implicit relationships or large text', async () => {
    serveBusiness({
      ...businessRow,
      ResponsibleDepartment: 1,
      ResponsibleDepartmentName: 'Department',
      ResponsibleDepartmentAbbreviation: 'D',
      FederalCouncilProposal: 0,
      FederalCouncilProposalDate: '/Date(0)/',
      FirstCouncil1: 1,
      FirstCouncil1Name: 'First',
      FirstCouncil2: 2,
      FirstCouncil2Name: 'Second',
      Tags: 'A;B',
      TagNames: 'α;β',
      Category: '',
      Description: 'é界',
      InitialSituation: '',
      Proceedings: null,
    });
    const result = await runToolContract(getBusinessTool, {
      businessId: ' 20991234 ',
      textFields: [],
    });
    expect(result.isError).not.toBe(true);
    expect(result.structuredContent).toMatchObject({
      found: true,
      section: 'overview',
      business: {
        ...businessSummary,
        responsibleDepartmentId: '1',
        responsibleDepartmentName: 'Department',
        responsibleDepartmentAbbreviation: 'D',
        federalCouncilProposalId: '0',
        federalCouncilProposalDate: '1970-01-01T00:00:00.000',
        firstCouncil1Id: '1',
        firstCouncil1Name: 'First',
        firstCouncil2Id: '2',
        firstCouncil2Name: 'Second',
        tags: 'A;B',
        tagNames: 'α;β',
        category: '',
      },
      effectiveFilters: { businessId: '20991234', language: 'de', section: 'overview' },
    });
    const output = getBusinessTool.output.parse(result.structuredContent);
    expect(output.business?.availableTextFields).toEqual([
      { name: 'description', sizeBytes: 5 },
      { name: 'initialSituation', sizeBytes: 0 },
      { name: 'proceedings' },
      { name: 'draftText' },
      { name: 'submittedText' },
      { name: 'reasonText' },
      { name: 'documentationText' },
      { name: 'motionText' },
      { name: 'federalCouncilResponseText' },
      { name: 'federalCouncilProposalText' },
    ]);
    expect(result.structuredContent).not.toHaveProperty('returnedCount');
    expect(result.structuredContent).not.toHaveProperty('textDocument');
    expect(http.calls).toHaveLength(1);
    expect(decodeURIComponent(new URL(http.calls[0]?.request.url ?? '').pathname)).toBe(
      "/odata.svc/Business(ID=20991234,Language='DE')",
    );
    expectBusinessParity(result);
  });

  it('retains a sparse found record without invented metadata or text values', async () => {
    serveBusiness({ ID: 20991234, Language: 'FR', Title: null, Description: null });
    const result = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      language: 'FR',
      section: 'texts',
    });
    expect(result.structuredContent).toMatchObject({
      found: true,
      business: { businessId: '20991234', metadataLanguage: 'fr' },
      textDocument: { kind: 'full', references: [] },
    });
    expect(getBusinessTool.output.parse(result.structuredContent).business).not.toHaveProperty(
      'title',
    );
    expect(result.structuredContent).not.toHaveProperty('hasMore');
    expectBusinessParity(result);
  });

  it.each(relationCases)(
    'maps every $section field and its independent query',
    async ({ section, entity, key, filter, select, order, expand, row, expected }) => {
      http.reset();
      http.route({
        match: () => true,
        respond: (request) =>
          Response.json(
            new URL(request.url).pathname.includes('Business(')
              ? { d: businessRow }
              : { d: { results: [sourceRow(section, row)], __count: '4' } },
          ),
      });
      const result = await runToolContract(getBusinessTool, {
        businessId: '20991234',
        section,
        limit: 1,
        offset: 2,
      });
      expect(result.isError).not.toBe(true);
      expect(result.structuredContent).toMatchObject({
        found: true,
        business: businessSummary,
        [key]: [expected],
        effectiveFilters: { businessId: '20991234', section, limit: 1, offset: 2, language: 'de' },
        returnedCount: 1,
        totalCount: 4,
        nextOffset: 3,
        hasMore: true,
      });
      const url = new URL(http.calls[1]?.request.url ?? '');
      expect(url.pathname).toBe(`/odata.svc/${entity}`);
      expect(url.searchParams.get('$filter')).toBe(filter);
      expect(url.searchParams.get('$select')).toBe(select);
      expect(url.searchParams.get('$orderby')).toBe(order);
      expect(url.searchParams.get('$expand')).toBe(expand);
      expect(url.searchParams.get('$inlinecount')).toBe('allpages');
      expect(url.searchParams.get('$top')).toBe('1');
      expect(url.searchParams.get('$skip')).toBe('2');
      // The business read plus one section request; meeting context adds no request.
      expect(http.calls).toHaveLength(2);
      expect(new URL(http.calls[0]?.request.url ?? '').searchParams.get('$select')).not.toContain(
        'Description',
      );
      expectBusinessParity(result);
    },
  );

  it.each(relationCases)(
    'advertises exactly the $key row fields its section mapping can emit',
    async ({ section, key, expected }) => {
      // The source returns every property the section selects, so the mapping emits all it can.
      http.reset();
      http.route({
        match: () => true,
        respond: (request) => {
          const select = new URL(request.url).searchParams.get('$select')?.split(',') ?? [];
          return Response.json({ d: { results: [selectedRow(select)], __count: '1' } });
        },
      });
      const page = await withWorkflow(createMockContext(), (workflow) =>
        listBusinessSection('20991234', section, 'de', { limit: 1, offset: 0 }, workflow),
      );
      const emitted = Object.keys(page.items[0] ?? {}).sort();
      expect(emitted).toEqual(Object.keys(expected).sort());
      const advertised = AdvertisedRowsSchema.parse(
        z.toJSONSchema(getBusinessTool.output, { io: 'output', target: 'draft-2020-12' })
          .properties?.[key],
      );
      expect(Object.keys(advertised.items.properties).sort()).toEqual(emitted);
    },
  );

  // A pick's key order is the order the output parse emits on both surfaces; 0.1.2 used the superset's.
  it.each([
    [
      'statusHistory',
      ['id', 'statusId', 'statusName', 'date', 'isMotionInSecondCouncil', 'newKey', 'modifiedAt'],
    ],
    [
      'bills',
      [
        'id',
        'statusId',
        'modifiedAt',
        'billNumber',
        'billTypeId',
        'billTypeName',
        'title',
        'statusText',
        'statusDate',
        'submissionDate',
        'sourceUrl',
      ],
    ],
    [
      'relatedBusiness',
      [
        'id',
        'modifiedAt',
        'title',
        'relatedBusinessId',
        'shortNumber',
        'typeId',
        'typeName',
        'typeAbbreviation',
        'priorityCode',
      ],
    ],
    [
      'preconsultations',
      [
        'id',
        'modifiedAt',
        'billNumber',
        'billId',
        'committeeId',
        'committeeName',
        'committeeAbbreviation',
        'committeeAbbreviation1',
        'committeeAbbreviation2',
        'preconsultationDate',
        'treatmentCategory',
      ],
    ],
    [
      'subjects',
      [
        'modifiedAt',
        'title',
        'subjectId',
        'businessId',
        'sortOrder',
        'publishedNotes',
        'meetingDate',
        'councilName',
        'sessionId',
        'sessionName',
      ],
    ],
  ] as const)('keeps the 0.1.2 field order of %s rows', (key, order) => {
    const advertised = AdvertisedRowsSchema.parse(
      z.toJSONSchema(getBusinessTool.output, { io: 'output', target: 'draft-2020-12' })
        .properties?.[key],
    );
    expect(Object.keys(advertised.items.properties)).toEqual(order);
  });

  it.each([
    [
      'resolutions',
      [
        'id',
        'modifiedAt',
        'billNumber',
        'billId',
        'resolutionNumber',
        'resolutionDate',
        'resolutionTypeId',
        'resolutionText',
        'categoryId',
        'categoryName',
        'committeeId',
        'committeeName',
        'committeeAbbreviation1',
        'committeeAbbreviation2',
        'councilId',
        'councilName',
        'councilAbbreviation',
      ],
    ],
    [
      'publications',
      [
        'id',
        'modifiedAt',
        'billNumber',
        'billId',
        'referenceTypeId',
        'referenceTypeName',
        'referenceText',
        'publicationTypeId',
        'publicationTypeName',
        'publicationTypeAbbreviation',
        'publicationYear',
        'publicationVolume',
        'publicationNumber',
        'publicationText',
        'publicationDate',
        'referendumDeadline',
        'isOldPublicationFormat',
      ],
    ],
  ] as const)('advertises %s row fields in the shared row field order', async (key, order) => {
    const advertised = AdvertisedRowsSchema.parse(
      z.toJSONSchema(getBusinessTool.output, { io: 'output', target: 'draft-2020-12' })
        .properties?.[key],
    );
    expect(Object.keys(advertised.items.properties)).toEqual(order);
    // content[] renders the parsed row in the same order; these keys are also the section names.
    const testCase = relationCases.find((item) => item.section === key);
    http.reset();
    http.route({
      match: () => true,
      respond: (request) =>
        Response.json(
          new URL(request.url).pathname.includes('Business(')
            ? { d: businessRow }
            : { d: { results: [sourceRow(key, testCase?.row ?? {})], __count: '1' } },
        ),
    });
    const result = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: key,
    });
    const text = textContent(result);
    const positions = order.map((field) => text.indexOf(`**${key}\\[0\\].${field}:**`));
    expect(positions.every((position) => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  function serveSubject(language: string, subjects?: unknown) {
    http.reset();
    http.route({
      match: () => true,
      respond: (request) =>
        Response.json(
          new URL(request.url).pathname.includes('Business(')
            ? { d: { ...businessRow, Language: language } }
            : {
                d: {
                  results: [
                    {
                      IdSubject: '48155',
                      BusinessNumber: 20991234,
                      Language: language,
                      Title: 'OR. Aktienrecht',
                      SortOrder: 1,
                      PublishedNotes: 'Differenzen - Divergences\n',
                      ...(subjects !== undefined && { Subjects: subjects }),
                    },
                  ],
                  __count: '1',
                },
              },
        ),
    });
  }

  it.each([
    {
      name: 'French meeting labels',
      language: 'fr',
      subjects: {
        Language: 'FR',
        Meetings: {
          Language: 'FR',
          Date: '/Date(1576627200000)/',
          CouncilName: 'Conseil des Etats',
          IdSession: 5101,
          SessionName: "Session d'hiver 2019",
        },
      },
      meeting: {
        meetingDate: '2019-12-18',
        councilName: 'Conseil des Etats',
        sessionId: '5101',
        sessionName: "Session d'hiver 2019",
      },
    },
    {
      name: 'the local day of an explicit-offset meeting date',
      language: 'de',
      subjects: {
        Language: 'DE',
        Meetings: { ...subjectMeeting.Meetings, Date: '/Date(1576710000000+0060)/' },
      },
      meeting: {
        meetingDate: '2019-12-19',
        councilName: 'Ständerat',
        sessionId: '5101',
        sessionName: 'Wintersession 2019',
      },
    },
    {
      name: 'a sparse meeting',
      language: 'de',
      subjects: {
        Language: 'DE',
        Meetings: {
          Language: 'DE',
          Date: null,
          CouncilName: 'Nationalrat',
          IdSession: null,
          SessionName: null,
        },
      },
      meeting: { councilName: 'Nationalrat' },
    },
    {
      name: 'a null meeting',
      language: 'de',
      subjects: { Language: 'DE', Meetings: null },
      meeting: {},
    },
    { name: 'a null subject', language: 'de', subjects: null, meeting: {} },
  ] as const)(
    'maps the subject meeting context of $name',
    async ({ language, subjects, meeting }) => {
      serveSubject(language.toUpperCase(), subjects);
      const result = await runToolContract(getBusinessTool, {
        businessId: '20991234',
        section: 'subjects',
        language,
      });
      expect(result.isError).not.toBe(true);
      expect(getBusinessTool.output.parse(result.structuredContent).subjects).toEqual([
        {
          subjectId: '48155',
          businessId: '20991234',
          title: 'OR. Aktienrecht',
          sortOrder: 1,
          publishedNotes: 'Differenzen - Divergences\n',
          ...meeting,
        },
      ]);
      expectBusinessParity(result);
    },
  );

  it.each([
    {
      name: 'a deferred subject',
      subjects: {
        __deferred: {
          uri: "https://ws.parlament.ch/odata.svc/SubjectBusiness(BusinessNumber=20991234,IdSubject=48155L,Language='DE')/Subjects",
        },
      },
    },
    {
      name: 'a deferred meeting',
      subjects: {
        Language: 'DE',
        Meetings: {
          __deferred: {
            uri: "https://ws.parlament.ch/odata.svc/Subject(ID=48155L,Language='DE')/Meetings",
          },
        },
      },
    },
    { name: 'a subject in another language', subjects: { ...subjectMeeting, Language: 'FR' } },
    {
      name: 'a meeting in another language',
      subjects: { Language: 'DE', Meetings: { ...subjectMeeting.Meetings, Language: 'FR' } },
    },
    { name: 'a missing expansion', subjects: undefined },
    { name: 'a subject without its Meetings key', subjects: { Language: 'DE' } },
  ])('rejects $name as a serialization error', async ({ subjects }) => {
    serveSubject('DE', subjects);
    const result = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'subjects',
    });
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.SerializationError },
    });
    expect(result.structuredContent).not.toHaveProperty('subjects');
    expect(http.calls).toHaveLength(2);
  });

  function serveSectionRows(rows: readonly object[]) {
    http.reset();
    http.route({
      match: () => true,
      respond: (request) =>
        Response.json(
          new URL(request.url).pathname.includes('Business(')
            ? { d: businessRow }
            : { d: { results: rows, __count: String(rows.length) } },
        ),
    });
  }

  const rowId = (index: number) => `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;
  const resolutionBill = (billNumber: number) => ({
    Language: 'DE',
    BusinessNumber: 20991234,
    BillNumber: billNumber,
  });
  /** Every selected Resolution property, null unless the row publishes it. */
  const resolutionSource = (fields: Record<string, unknown>) => ({
    ID: rowId(1),
    Language: 'DE',
    IdBill: guid,
    ResolutionNumber: 1,
    ResolutionDate: '/Date(1561075200000)/',
    ResolutionId: null,
    ResolutionText: null,
    Council: null,
    CouncilName: null,
    CouncilAbbreviation: null,
    Category: 3,
    CategoryName: 'Normal',
    Committee: null,
    CommitteeName: null,
    CommitteeAbbreviation1: null,
    CommitteeAbbreviation2: null,
    Modified: '/Date(1000)/',
    Bills: resolutionBill(1),
    ...fields,
  });

  it('keeps sparse committee, continuation, and textless resolutions as published on both surfaces', async () => {
    serveSectionRows([
      resolutionSource({
        ResolutionDate: '/Date(1424390400000)/',
        ResolutionId: 16,
        ResolutionText: 'Folge geben (Erstrat)',
        Committee: 12,
        CommitteeName: 'Kommission für Rechtsfragen Nationalrat',
        CommitteeAbbreviation1: 'RK-N',
        Bills: resolutionBill(0),
      }),
      resolutionSource({
        ID: rowId(2),
        ResolutionText: 'Fristverlängerung',
        Council: 1,
        CouncilName: 'Nationalrat',
        CouncilAbbreviation: 'NR',
      }),
      // Continues the row before it: same bill and day, no council, committee, or wording code.
      resolutionSource({
        ID: rowId(3),
        ResolutionNumber: 2,
        ResolutionText: 'Bis zur Sommersession 2021.',
      }),
      resolutionSource({
        ID: rowId(4),
        ResolutionNumber: 3,
        Council: 3,
        CouncilName: 'Vereinigte Bundesversammlung',
        CouncilAbbreviation: 'VBV',
        Category: 4,
        CategoryName: 'Ergänzung',
        Modified: null,
      }),
    ]);
    const result = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'resolutions',
    });
    expect(result.isError).not.toBe(true);
    expect(getBusinessTool.output.parse(result.structuredContent).resolutions).toEqual([
      {
        id: rowId(1),
        modifiedAt: modified,
        billNumber: 0,
        billId: guid,
        resolutionNumber: 1,
        resolutionDate: '2015-02-20T00:00:00.000',
        resolutionTypeId: '16',
        resolutionText: 'Folge geben (Erstrat)',
        categoryId: '3',
        categoryName: 'Normal',
        committeeId: '12',
        committeeName: 'Kommission für Rechtsfragen Nationalrat',
        committeeAbbreviation1: 'RK-N',
      },
      {
        id: rowId(2),
        modifiedAt: modified,
        billNumber: 1,
        billId: guid,
        resolutionNumber: 1,
        resolutionDate: '2019-06-21T00:00:00.000',
        resolutionText: 'Fristverlängerung',
        categoryId: '3',
        categoryName: 'Normal',
        councilId: '1',
        councilName: 'Nationalrat',
        councilAbbreviation: 'NR',
      },
      {
        id: rowId(3),
        modifiedAt: modified,
        billNumber: 1,
        billId: guid,
        resolutionNumber: 2,
        resolutionDate: '2019-06-21T00:00:00.000',
        resolutionText: 'Bis zur Sommersession 2021.',
        categoryId: '3',
        categoryName: 'Normal',
      },
      {
        id: rowId(4),
        billNumber: 1,
        billId: guid,
        resolutionNumber: 3,
        resolutionDate: '2019-06-21T00:00:00.000',
        categoryId: '4',
        categoryName: 'Ergänzung',
        councilId: '3',
        councilName: 'Vereinigte Bundesversammlung',
        councilAbbreviation: 'VBV',
      },
    ]);
    const text = textContent(result);
    expect(text).toContain('**resolutions\\[0\\].billNumber:** 0');
    expect(text).toContain('**resolutions\\[2\\].resolutionText:** Bis zur Sommersession 2021.');
    for (const absent of [
      'resolutions\\[0\\].councilId',
      'resolutions\\[0\\].committeeAbbreviation2',
      'resolutions\\[1\\].resolutionTypeId',
      'resolutions\\[1\\].committeeId',
      'resolutions\\[2\\].councilName',
      'resolutions\\[2\\].committeeName',
      'resolutions\\[2\\].resolutionTypeId',
      'resolutions\\[3\\].resolutionText',
      'resolutions\\[3\\].modifiedAt',
    ])
      expect(text).not.toContain(absent);
    expectBusinessParity(result);
  });

  /** Every selected Objective property, null unless the row publishes it. */
  const objectiveSource = (fields: Record<string, unknown>) => ({
    ID: rowId(1),
    Language: 'DE',
    BusinessNumber: 20991234,
    IdBill: guid,
    BillNumber: 0,
    ReferenceType: 6,
    ReferenceTypeName: 'Bericht',
    ReferenceText: null,
    PublicationType: 1,
    PublicationTypeName: 'Bundesblatt',
    PublicationTypeAbbreviation: 'BBl',
    PublicationYear: null,
    PublicationVolume: null,
    PublicationNumber: null,
    PublicationText: null,
    PublicationDate: '/Date(1724198400000)/',
    ReferendumDeadline: null,
    IsOldPublicationFormat: false,
    Modified: '/Date(1000)/',
    ...fields,
  });

  it('keeps placeholder, old-format, AS, and unpublished citations as published on both surfaces', async () => {
    serveSectionRows([
      // The source's own placeholders: the string "null" and 1900-01-01.
      objectiveSource({
        PublicationYear: 'null',
        PublicationNumber: 'null',
        PublicationDate: '/Date(-2208988800000)/',
      }),
      // An old-format citation dated decades after its volume year.
      objectiveSource({
        ID: rowId(2),
        BillNumber: 1,
        ReferenceType: 3,
        ReferenceTypeName: 'Schlussabstimmungstext',
        PublicationYear: '1991',
        PublicationVolume: 'III',
        PublicationNumber: '1584',
        PublicationDate: '/Date(1395360000000)/',
        ReferendumDeadline: '/Date(695260800000)/',
        IsOldPublicationFormat: true,
      }),
      objectiveSource({
        ID: rowId(3),
        BillNumber: 1,
        ReferenceType: 5,
        ReferenceTypeName: 'Amtliche Sammlung',
        PublicationType: 2,
        PublicationTypeName: 'Amtliche Sammlung',
        PublicationTypeAbbreviation: 'AS',
        PublicationYear: '2002',
        PublicationNumber: '3371',
      }),
      objectiveSource({
        ID: rowId(4),
        BillNumber: 2,
        ReferenceType: 1,
        ReferenceTypeName: 'Beratungsgegenstand / Entwurf',
        ReferenceText: 'Entwurf 2',
        PublicationText: 'Entwurf 2',
        Modified: null,
      }),
    ]);
    const result = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'publications',
    });
    expect(result.isError).not.toBe(true);
    const base = { modifiedAt: modified, billId: guid, publicationTypeId: '1' };
    const gazette = { publicationTypeName: 'Bundesblatt', publicationTypeAbbreviation: 'BBl' };
    expect(getBusinessTool.output.parse(result.structuredContent).publications).toEqual([
      {
        id: rowId(1),
        ...base,
        billNumber: 0,
        referenceTypeId: '6',
        referenceTypeName: 'Bericht',
        ...gazette,
        publicationYear: 'null',
        publicationNumber: 'null',
        publicationDate: '1900-01-01T00:00:00.000',
        isOldPublicationFormat: false,
      },
      {
        id: rowId(2),
        ...base,
        billNumber: 1,
        referenceTypeId: '3',
        referenceTypeName: 'Schlussabstimmungstext',
        ...gazette,
        publicationYear: '1991',
        publicationVolume: 'III',
        publicationNumber: '1584',
        publicationDate: '2014-03-21T00:00:00.000',
        referendumDeadline: '1992-01-13T00:00:00.000',
        isOldPublicationFormat: true,
      },
      {
        id: rowId(3),
        ...base,
        billNumber: 1,
        referenceTypeId: '5',
        referenceTypeName: 'Amtliche Sammlung',
        publicationTypeId: '2',
        publicationTypeName: 'Amtliche Sammlung',
        publicationTypeAbbreviation: 'AS',
        publicationYear: '2002',
        publicationNumber: '3371',
        publicationDate: '2024-08-21T00:00:00.000',
        isOldPublicationFormat: false,
      },
      {
        id: rowId(4),
        billId: guid,
        billNumber: 2,
        referenceTypeId: '1',
        referenceTypeName: 'Beratungsgegenstand / Entwurf',
        referenceText: 'Entwurf 2',
        publicationTypeId: '1',
        ...gazette,
        publicationText: 'Entwurf 2',
        publicationDate: '2024-08-21T00:00:00.000',
        isOldPublicationFormat: false,
      },
    ]);
    const text = textContent(result);
    expect(text).toContain('**publications\\[0\\].publicationYear:** null');
    expect(text).toContain('**publications\\[0\\].publicationDate:** 1900-01-01T00:00:00.000');
    expect(text).toContain('**publications\\[0\\].isOldPublicationFormat:** false');
    expect(text).toContain('**publications\\[1\\].isOldPublicationFormat:** true');
    for (const absent of [
      'publications\\[0\\].publicationVolume',
      'publications\\[0\\].referendumDeadline',
      'publications\\[0\\].referenceText',
      'publications\\[3\\].publicationYear',
      'publications\\[3\\].publicationNumber',
      'publications\\[3\\].modifiedAt',
    ])
      expect(text).not.toContain(absent);
    expectBusinessParity(result);
  });

  it.each([
    { name: 'a null bill', bills: null },
    {
      name: 'a deferred bill',
      bills: {
        __deferred: {
          uri: `https://ws.parlament.ch/odata.svc/Resolution(ID=guid'${guid}',Language='DE')/Bills`,
        },
      },
    },
    { name: 'a bill in another language', bills: { ...resolutionBill(1), Language: 'FR' } },
    {
      name: 'a bill of another business',
      bills: { ...resolutionBill(1), BusinessNumber: 20991235 },
    },
    {
      name: 'a bill without a business number',
      bills: { ...resolutionBill(1), BusinessNumber: null },
    },
    { name: 'a missing expansion', bills: undefined },
  ])('rejects a resolution or bill link with $name as a serialization error', async ({ bills }) => {
    const { Bills: _joined, ...unjoined } = resolutionSource({ ResolutionText: 'Annahme' });
    serveSectionRows([{ ...unjoined, ...(bills !== undefined && { Bills: bills }) }]);
    const result = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'resolutions',
    });
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.SerializationError },
    });
    expect(result.structuredContent).not.toHaveProperty('resolutions');
    expect(http.calls).toHaveLength(2);

    serveSectionRows([
      {
        ID: guid,
        Language: 'DE',
        IdBill: guid,
        LinkText: 'Document',
        LinkUrl: 'https://example.test/report',
        StartDate: '/Date(0)/',
        ...(bills !== undefined && { Bills: bills }),
      },
    ]);
    const links = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'bill_links',
    });
    expect(links.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.SerializationError },
    });
    expect(links.structuredContent).not.toHaveProperty('billLinks');
    expect(http.calls).toHaveLength(2);
  });

  it('keeps repeated and reversed bill links, exact labels and navigable destinations', async () => {
    const url = ' https://example.test/document 1';
    const link = {
      ID: rowId(1),
      Language: 'DE',
      IdBill: guid,
      LinkText: 'Report',
      LinkUrl: url,
      StartDate: '/Date(0)/',
      LinkType: null,
      LinkTypeId: null,
      Modified: null,
      Bills: resolutionBill(0),
    };
    serveSectionRows([
      link,
      { ...link, ID: rowId(2), IdBill: rowId(3), Bills: resolutionBill(1) },
      {
        ...link,
        ID: rowId(3),
        LinkText: 'https://example.test/file',
        LinkUrl: 'Rapport pour la CEATE-E',
      },
    ]);
    const result = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'bill_links',
    });
    const rows = getBusinessTool.output.parse(result.structuredContent).billLinks;
    expect(rows?.[0]).toEqual({
      id: rowId(1),
      billId: guid,
      billNumber: 0,
      linkText: 'Report',
      url,
      startDate: '1970-01-01T00:00:00.000',
    });
    expect(rows?.[1]).toMatchObject({ billNumber: 1, url });
    expect(rows?.[2]).toMatchObject({
      linkText: 'https://example.test/file',
      url: 'Rapport pour la CEATE-E',
    });
    const { links } = expectBusinessParity(result);
    expect(links.filter((href) => href === 'https://example.test/document%201')).toHaveLength(2);
    expect(links).toContain('https://example.test/file');
    expect(links).not.toContain('Rapport pour la CEATE-E');
  });

  it('distinguishes an empty bill link page from a missing business', async () => {
    serveSectionRows([]);
    const input = { businessId: '20991234', section: 'bill_links' } as const;
    const empty = await runToolContract(getBusinessTool, input);
    expect(empty.structuredContent).toMatchObject({
      found: true,
      billLinks: [],
      totalCount: 0,
      hasMore: false,
    });
    expect(textContent(empty)).toContain('no published records');
    expectBusinessParity(empty);
    serveBusiness(null);
    const missing = await runToolContract(getBusinessTool, input);
    expect(missing.structuredContent).toMatchObject({ found: false });
    expect(missing.structuredContent).not.toHaveProperty('billLinks');
    expect(http.calls).toHaveLength(1);
    expectBusinessParity(missing);
  });

  it.each(['resolutions', 'publications'] as const)(
    'returns an empty %s page with the no-records notice',
    async (section) => {
      serveSectionRows([]);
      const result = await runToolContract(getBusinessTool, { businessId: '20991234', section });
      expect(result.structuredContent).toMatchObject({
        found: true,
        [section]: [],
        returnedCount: 0,
        totalCount: 0,
        hasMore: false,
      });
      expect(result.structuredContent).not.toHaveProperty('nextOffset');
      expect(textContent(result)).toContain('no published records in this section');
      expectBusinessParity(result);
    },
  );

  it.each([
    ['resolutions', 583],
    ['publications', 538],
  ] as const)(
    'sends one %s page request of at most %i bytes at maximum widths',
    async (section, bound) => {
      serveSectionRows([]);
      await withWorkflow(createMockContext(), (workflow) =>
        listBusinessSection(
          '2147483647',
          section,
          'it',
          { limit: 1000, offset: Number.MAX_SAFE_INTEGER },
          workflow,
        ),
      );
      expect(http.calls).toHaveLength(1);
      const url = new URL(http.calls[0]?.request.url ?? '');
      expect(url.searchParams.get('$top')).toBe('1000');
      expect(url.search.length - 1).toBeLessThanOrEqual(bound);
    },
  );

  it.each([
    { total: '0', offset: 0, guidance: 'no published records' },
    { total: '3', offset: 3, guidance: 'offset:0' },
  ])(
    'distinguishes empty relationship from past end ($total/$offset)',
    async ({ total, offset, guidance }) => {
      http.reset();
      http.route({
        match: () => true,
        respond: (request) =>
          Response.json(
            new URL(request.url).pathname.includes('Business(')
              ? { d: businessRow }
              : { d: { results: [], __count: total } },
          ),
      });
      const result = await runToolContract(getBusinessTool, {
        businessId: '20991234',
        section: 'subjects',
        limit: 10_001,
        offset,
      });
      expect(result.structuredContent).toMatchObject({
        found: true,
        subjects: [],
        returnedCount: 0,
        totalCount: Number(total),
        hasMore: false,
        effectiveLimit: 1000,
      });
      expect(result.structuredContent).not.toHaveProperty('nextOffset');
      expect(textContent(result)).toContain(guidance);
      expect(textContent(result)).toContain('clamped to 1000');
      expectBusinessParity(result);
    },
  );

  it('returns every requested relationship row whatever its size and advances by delivered rows', async () => {
    const rows = Array.from({ length: 20 }, (_, index) => ({
      Language: 'DE',
      BusinessNumber: 20991234,
      IdSubject: String(index + 1),
      Title: `<p>${'é'.repeat(300)}\r\n${index}</p>`,
      Subjects: subjectMeeting,
    }));
    http.reset();
    http.route({
      match: () => true,
      respond: (request) =>
        Response.json(
          new URL(request.url).pathname.includes('Business(')
            ? { d: businessRow }
            : { d: { results: rows, __count: '40' } },
        ),
    });
    const result = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'subjects',
      offset: 5,
    });
    const items = getBusinessTool.output.parse(result.structuredContent).subjects ?? [];
    expect(items.map((item) => item.title)).toEqual(rows.map((row) => row.Title));
    expect(result.structuredContent).toMatchObject({
      returnedCount: 20,
      effectiveLimit: 20,
      nextOffset: 25,
      totalCount: 40,
      hasMore: true,
    });
    expect(result.structuredContent).not.toHaveProperty('notice');
    // A page over 24,000 bytes still holds every row the limit asked for.
    expect(resultBytes(result)).toBeGreaterThan(24_000);
    expectBusinessParity(result);
  });

  it.each(relationCases)(
    'returns and completely continues 100 full $section rows per page on both surfaces',
    async ({ section, row, expected, key }) => {
      const [longField, outputField] = longFields[section];
      const total = 250;
      const rows = Array.from({ length: total }, (_, index) => ({
        ...sourceRow(section, row),
        ...(section === 'subjects'
          ? { IdSubject: String(9007199254740993n + BigInt(index)) }
          : { ID: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}` }),
        [longField]: `<p>${'界'.repeat(200)}\r\n${index}</p>`,
      }));
      const expectedRows = rows.map((_, index) => {
        const id = `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
        return {
          ...expected,
          ...(section === 'subjects'
            ? { subjectId: String(9007199254740993n + BigInt(index)) }
            : { id }),
          ...(section === 'bills'
            ? {
                sourceUrl: `https://ws.parlament.ch/odata.svc/Bill(ID=guid'${id}',Language='DE')?$format=json`,
              }
            : {}),
          [outputField]: `<p>${'界'.repeat(200)}\r\n${index}</p>`,
        };
      });
      http.reset();
      http.route({
        match: () => true,
        respond: (request) => {
          const url = new URL(request.url);
          if (url.pathname.includes('Business(')) return Response.json({ d: businessRow });
          const offset = Number(url.searchParams.get('$skip'));
          return Response.json({
            d: {
              results: rows.slice(offset, offset + Number(url.searchParams.get('$top'))),
              __count: String(total),
            },
          });
        },
      });
      const collected: unknown[] = [];
      let offset = 0;
      // Two full pages, then the short last page; the walk is bounded by these three calls.
      for (const size of [100, 100, 50]) {
        const result = await runToolContract(getBusinessTool, {
          businessId: '20991234',
          section,
          limit: 100,
          offset,
        });
        expect(result.isError).not.toBe(true);
        const items = getBusinessTool.output.parse(result.structuredContent)[key] ?? [];
        expect(items).toEqual(expectedRows.slice(offset, offset + size));
        const more = offset + size < total;
        expect(result.structuredContent).toMatchObject({
          effectiveLimit: 100,
          returnedCount: size,
          totalCount: total,
          hasMore: more,
          ...(more && { nextOffset: offset + size }),
        });
        expect(result.structuredContent).not.toHaveProperty('notice');
        if (!more) expect(result.structuredContent).not.toHaveProperty('nextOffset');
        expectBusinessParity(result);
        collected.push(...items);
        offset += size;
      }
      expect(collected).toEqual(expectedRows);
      expect(new URL(http.calls[1]?.request.url ?? '').searchParams.get('$top')).toBe('100');
      const pastEnd = await runToolContract(getBusinessTool, {
        businessId: '20991234',
        section,
        limit: 100,
        offset: total,
      });
      expect(pastEnd.structuredContent).toMatchObject({
        [key]: [],
        totalCount: total,
        returnedCount: 0,
        hasMore: false,
        notice: expect.stringContaining('past the last relationship record'),
      });
      expect(pastEnd.structuredContent).not.toHaveProperty('nextOffset');
      expectBusinessParity(pastEnd);
    },
  );

  it('walks 1,050 relationship rows at the 1,000-row cap, clamps 10001 and 1e20, and rejects over-cap pre-I/O in strict mode', async () => {
    const total = 1050;
    const rows = Array.from({ length: total }, (_, index) => ({
      Language: 'DE',
      BusinessNumber: 20991234,
      IdSubject: String(9007199254740993n + BigInt(index)),
      Title: `Subject ${index}`,
      Subjects: subjectMeeting,
    }));
    http.reset();
    http.route({
      match: () => true,
      respond: (request) => {
        const url = new URL(request.url);
        if (url.pathname.includes('Business(')) return Response.json({ d: businessRow });
        const offset = Number(url.searchParams.get('$skip'));
        const top = Number(url.searchParams.get('$top'));
        return Response.json({
          d: { results: rows.slice(offset, offset + top), __count: String(total) },
        });
      },
    });
    const first = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'subjects',
      limit: 10_001,
    });
    expect(first.isError).not.toBe(true);
    expect(first.structuredContent).toMatchObject({
      effectiveLimit: 1000,
      returnedCount: 1000,
      totalCount: total,
      hasMore: true,
      nextOffset: 1000,
      notice: 'Requested limit 10001 was clamped to 1000.',
    });
    expect(textContent(first)).toContain('Requested limit 10001 was clamped to 1000.');
    expect(textContent(first)).toContain('Subject 0');
    expect(textContent(first)).toContain('Subject 999');
    expect(new URL(http.calls[1]?.request.url ?? '').searchParams.get('$top')).toBe('1000');

    const second = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'subjects',
      limit: 1e20,
      offset: 1000,
    });
    expect(second.isError).not.toBe(true);
    const secondNotice = `Requested limit ${1e20} was clamped to 1000.`;
    expect(second.structuredContent).toMatchObject({
      effectiveLimit: 1000,
      returnedCount: 50,
      totalCount: total,
      hasMore: false,
      notice: secondNotice,
    });
    expect(second.structuredContent).not.toHaveProperty('nextOffset');
    expect(textContent(second)).toContain(secondNotice);
    const deliveredIds = [first, second].flatMap((page) =>
      (getBusinessTool.output.parse(page.structuredContent).subjects ?? []).map(
        (item) => item.subjectId,
      ),
    );
    expect(deliveredIds).toEqual(rows.map((row) => row.IdSubject));

    const limitSchema = () => inputSchemaProperties(getBusinessTool.input).limit;
    expect(limitSchema()).toMatchObject({ type: 'integer', minimum: 1 });
    expect(limitSchema()).not.toHaveProperty('maximum');

    vi.stubEnv('CHPARL_CLAMP_LIMITS', 'false');
    resetServerConfig();
    expect(limitSchema()).toMatchObject({ type: 'integer', minimum: 1, maximum: 1000 });

    const callsBefore = http.calls.length;
    const rejected = await runToolContract(getBusinessTool, {
      businessId: '99999999',
      section: 'subjects',
      limit: 1001,
    });
    expect(rejected.isError).toBe(true);
    const err = validationErrorSurfaces(rejected);
    expect(err.code).toBe(JsonRpcErrorCode.InvalidParams);
    expect(err.message).toContain('1000');
    expect(err.text).toContain('1000');
    for (const section of ['overview', 'texts'] as const) {
      const incompatible = await runToolContract(getBusinessTool, {
        businessId: '20991234',
        section,
        limit: 20,
      });
      expect(incompatible.structuredContent).toMatchObject({
        error: { data: { reason: 'incompatible_fields' } },
      });
    }
    expect(http.calls).toHaveLength(callsBefore);
  });

  const selected = {
    businessId: '20991234',
    section: 'texts',
    textFields: ['proceedings'],
  } as const;

  it('clips at the last tag boundary only with more text and indexes the returned tags', async () => {
    const first = '<p><a href="/a">';
    const last = 'text<img src="/b">end';
    serveBusiness({ ...businessRow, Proceedings: first + last, Description: '<a href="/other">' });
    const partial = await runToolContract(getBusinessTool, {
      ...selected,
      textLength: first.length + 8,
    });
    expect(partial.structuredContent).toMatchObject({
      effectiveFilters: { textOffset: 0, textLength: first.length + 8 },
      textDocument: {
        kind: 'chunk',
        proceedings: first,
        nextTextOffset: first.length,
        references: [{ kind: 'link', originalUrl: '/a' }],
      },
    });
    expectBusinessParity(partial);
    const rest = await runToolContract(getBusinessTool, { ...selected, textOffset: first.length });
    expect(rest.structuredContent).toMatchObject({
      effectiveFilters: { textOffset: first.length, textLength: 24000 },
      textDocument: { proceedings: last, references: [{ kind: 'image', originalUrl: '/b' }] },
    });
    expect(rest.structuredContent).not.toHaveProperty('textDocument.nextTextOffset');
    expectBusinessParity(rest);
    expect(http.calls).toHaveLength(2);
    for (const { request } of http.calls) {
      const fields = new URL(request.url).searchParams.get('$select')?.split(',');
      expect(fields).toContain('Proceedings');
      expect(fields).not.toContain('Description');
      expect(fields).not.toContain('FederalCouncilResponseText');
    }
  });

  it.each([
    [0, 3, '<a ', 0, 3],
    [3, 9, 'href="/a"', 3, 12],
    [12, 1, '>', 12, 13],
    [13, 4, 'é', 13, 15],
    [14, 3, '界', 15, 18],
    [16, 1, 'a', 18, 19],
    [19, 2, '💡', 19, undefined],
  ] as const)(
    'reads from byte %i with a %i byte window',
    async (textOffset, textLength, value, start, next) => {
      serveBusiness({ ...businessRow, Proceedings: '<a href="/a">é界a💡' });
      const result = await runToolContract(getBusinessTool, {
        ...selected,
        textOffset,
        textLength,
      });
      expect(result.structuredContent).toMatchObject({
        effectiveFilters: { textOffset, textLength },
        textDocument: { textOffset: start, proceedings: value, references: [] },
      });
      expect(
        getBusinessTool.output.parse(result.structuredContent).textDocument?.nextTextOffset,
      ).toBe(next);
      expect(result.structuredContent).not.toHaveProperty('textDocument.notice');
      expectBusinessParity(result);
    },
  );

  it.each([
    ['', 0, 0],
    ['é', 1, 2],
    ['é', 2, 2],
    ['é', Number.MAX_SAFE_INTEGER, 2],
  ] as const)(
    'returns a terminal empty chunk of %j at %i and combines notices',
    async (source, textOffset, size) => {
      serveBusiness({ ...businessRow, Proceedings: source });
      const result = await runToolContract(getBusinessTool, {
        ...selected,
        textOffset,
        textLength: 1_000_001,
      });
      expect(result.structuredContent).toMatchObject({
        effectiveFilters: { textOffset, textLength: 1_000_000 },
        notice: expect.stringContaining('clamped to 1000000'),
        textDocument: {
          kind: 'chunk',
          fieldSizeBytes: size,
          textOffset: size,
          proceedings: '',
          notice: expect.stringContaining('past the end'),
        },
      });
      expect(result.structuredContent).not.toHaveProperty('textDocument.nextTextOffset');
      expectBusinessParity(result);
    },
  );

  it('distinguishes a missing field from a missing business in chunk mode', async () => {
    const input = { ...selected, textOffset: 0 };
    serveBusiness(businessRow);
    const absent = await runToolContract(getBusinessTool, input);
    expect(getBusinessTool.output.parse(absent.structuredContent).textDocument).toEqual({
      kind: 'full',
      unavailableTextFields: ['proceedings'],
      references: [],
    });
    expectBusinessParity(absent);
    serveBusiness(null);
    const missing = await runToolContract(getBusinessTool, {
      ...input,
      textLength: Number.MAX_SAFE_INTEGER,
    });
    expect(missing.structuredContent).toMatchObject({
      found: false,
      notice: expect.stringContaining('clamped'),
      effectiveFilters: { textLength: 1_000_000 },
    });
    expect(missing.structuredContent).not.toHaveProperty('textDocument');
    expectBusinessParity(missing);
  });

  it('offers ranges on oversized single fields and returns large chunks without a size notice', async () => {
    const source = 'x'.repeat(24_001);
    serveBusiness({ ...businessRow, Proceedings: source });
    const full = await runToolContract(getBusinessTool, selected);
    expect(full.structuredContent).toMatchObject({
      textDocument: {
        kind: 'full',
        proceedings: source,
        notice: expect.stringContaining('textOffset'),
      },
    });
    expectBusinessParity(full);
    const chunk = await runToolContract(getBusinessTool, { ...selected, textLength: 1_000_000 });
    expect(chunk.structuredContent).not.toHaveProperty('notice');
    expect(chunk.structuredContent).not.toHaveProperty('textDocument.notice');
    expectBusinessParity(chunk);
  });

  it('walks UTF-8 chunks one code point at a time on both surfaces', async () => {
    const source = '\uFEFFa\r\n💡界é \uFEFF';
    serveBusiness({ ...businessRow, Proceedings: source });
    let offset = 0;
    for (const part of source) {
      const result = await runToolContract(getBusinessTool, {
        ...selected,
        textLength: 1,
        textOffset: offset,
      });
      const doc = getBusinessTool.output.parse(result.structuredContent).textDocument;
      expect(doc).toMatchObject({
        kind: 'chunk',
        field: 'proceedings',
        fieldSizeBytes: 19,
        textOffset: offset,
        proceedings: part,
        references: [],
      });
      const { strings } = expectBusinessParity(result);
      expect(strings).toContain(
        part === '\r' || part === '\n' ? part : `textDocument.proceedings: ${part}`,
      );
      offset += Buffer.byteLength(part);
      if (offset === Buffer.byteLength(source)) expect(doc).not.toHaveProperty('nextTextOffset');
      else expect(doc?.nextTextOffset).toBe(offset);
    }
  });

  it('returns every original text field and HTML reference without rewriting its bytes', async () => {
    const html =
      '<p>α\r\n\t``` <a href="https://example.test/a?x=1&amp;y=2">A</a><img src="https://example.test/image.png" alt="Icon [x]"><a href="/relative">R</a><a href="javascript:alert(1)">X</a></p>';
    serveBusiness({
      ...businessRow,
      Description: html,
      InitialSituation: '',
      Proceedings: 'P',
      DraftText: 'D',
      SubmittedText: 'S',
      ReasonText: 'R',
      DocumentationText: 'Doc',
      MotionText: 'M',
      FederalCouncilResponseText: 'Response',
      FederalCouncilProposalText: 'Proposal',
    });
    const result = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'texts',
    });
    expect(result.structuredContent).toMatchObject({
      textDocument: {
        kind: 'full',
        description: html,
        initialSituation: '',
        proceedings: 'P',
        draftText: 'D',
        submittedText: 'S',
        reasonText: 'R',
        documentationText: 'Doc',
        motionText: 'M',
        federalCouncilResponseText: 'Response',
        federalCouncilProposalText: 'Proposal',
        references: [
          {
            kind: 'link',
            originalUrl: 'https://example.test/a?x=1&amp;y=2',
            url: 'https://example.test/a?x=1&y=2',
          },
          {
            kind: 'image',
            originalUrl: 'https://example.test/image.png',
            url: 'https://example.test/image.png',
            label: 'Icon [x]',
          },
          { kind: 'link', originalUrl: '/relative' },
          { kind: 'link', originalUrl: 'javascript:alert(1)' },
        ],
      },
    });
    const output = getBusinessTool.output.parse(result.structuredContent);
    expect(output.textDocument?.references?.[2]).not.toHaveProperty('url');
    expect(output.textDocument?.references?.[3]).not.toHaveProperty('url');
    const decoded = expectBusinessParity(result);
    expect(decoded.strings).toContain(html);
    expect(decoded.links).toContain('https://example.test/a?x=1&y=2');
    expect(decoded.images).toContain('https://example.test/image.png');
  });

  it('uses UTF-8 bytes for text disclosure and preserves a single large field', async () => {
    const overhead = new TextEncoder().encode(
      JSON.stringify({ description: '', initialSituation: '' }),
    ).byteLength;
    const below = 'é'.repeat(1000);
    serveBusiness({ ...businessRow, Description: below, InitialSituation: '' });
    const full = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'texts',
    });
    expect(full.structuredContent).toMatchObject({
      textDocument: { kind: 'full', description: below },
    });
    const exact =
      below + 'a'.repeat(24_000 - overhead - new TextEncoder().encode(below).byteLength);
    serveBusiness({ ...businessRow, Description: exact, InitialSituation: '' });
    const outlined = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'texts',
    });
    expect(outlined.structuredContent).toMatchObject({
      textDocument: {
        kind: 'outline',
        sections: [
          { name: 'description', sizeBytes: 24_000 - overhead },
          { name: 'initialSituation', sizeBytes: 0 },
        ],
      },
    });
    expect(
      getBusinessTool.output.parse(outlined.structuredContent).textDocument,
    ).not.toHaveProperty('references');
    expect(textContent(outlined)).toContain('section:texts');
    expect(textContent(outlined)).toContain('textFields');
    serveBusiness({ ...businessRow, Description: exact, InitialSituation: null });
    const single = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'texts',
    });
    expect(single.structuredContent).toMatchObject({
      textDocument: { kind: 'full', description: exact },
    });
    expectBusinessParity(full);
    expectBusinessParity(outlined);
    expectBusinessParity(single);
  });

  it('outlines multiple fields when the complete public reply exceeds 24000 bytes despite a smaller source map', async () => {
    const description = 'é'.repeat(4000);
    const initialSituation = 'β'.repeat(3000);
    expect(
      new TextEncoder().encode(JSON.stringify({ description, initialSituation })).byteLength,
    ).toBeLessThan(24_000);
    serveBusiness({ ...businessRow, Description: description, InitialSituation: initialSituation });
    const explicit = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'texts',
      textFields: ['description', 'initialSituation'],
    });
    expect(
      new TextEncoder().encode(
        JSON.stringify({
          structuredContent: explicit.structuredContent,
          content: explicit.content,
        }),
      ).byteLength,
    ).toBeGreaterThanOrEqual(24_000);
    expect(explicit.structuredContent).toMatchObject({
      textDocument: { kind: 'full', description, initialSituation },
    });
    const result = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'texts',
    });
    expect(result.structuredContent).toMatchObject({
      textDocument: {
        kind: 'outline',
        sections: [
          { name: 'description', sizeBytes: 8000 },
          { name: 'initialSituation', sizeBytes: 6000 },
        ],
        notice: expect.stringContaining('textFields'),
      },
    });
    expect(getBusinessTool.output.parse(result.structuredContent).textDocument).not.toHaveProperty(
      'description',
    );
    expect(
      new TextEncoder().encode(
        JSON.stringify({ structuredContent: result.structuredContent, content: result.content }),
      ).byteLength,
    ).toBeLessThan(24_000);
    expectBusinessParity(result);
  });

  it('preserves original HTML while making HTML-decoded link and image targets usable', async () => {
    const html =
      '<p><a href="https://example.test/&num;chapter">Chapter</a><img src="https://example.test/&#0;" alt="Original"></p>';
    serveBusiness({ ...businessRow, Description: html });
    const result = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'texts',
    });
    expect(result.structuredContent).toMatchObject({
      textDocument: {
        description: html,
        references: [
          {
            kind: 'link',
            originalUrl: 'https://example.test/&num;chapter',
            url: 'https://example.test/#chapter',
          },
          {
            kind: 'image',
            originalUrl: 'https://example.test/&#0;',
            url: 'https://example.test/%EF%BF%BD',
            label: 'Original',
          },
        ],
      },
    });
    const decoded = expectBusinessParity(result);
    expect(decoded.strings).toContain(html);
    expect(decoded.links).toContain('https://example.test/#chapter');
    expect(decoded.images).toContain('https://example.test/%EF%BF%BD');
  });

  it('returns explicit oversized selected fields whole and reports valid unavailable names separately', async () => {
    const large = `<p>${'界'.repeat(12_000)}</p>`;
    serveBusiness({
      ...businessRow,
      Description: large,
      Proceedings: '<a href="https://example.test/hidden">hidden</a>',
    });
    const result = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'texts',
      textFields: ['description', 'reasonText'],
    });
    expect(result.structuredContent).toMatchObject({
      textDocument: {
        kind: 'full',
        description: large,
        unavailableTextFields: ['reasonText'],
        references: [],
        notice: expect.stringContaining('chparl_get_business'),
      },
    });
    expect(textContent(result)).toContain('textFields');
    expectBusinessParity(result);
    const unavailable = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'texts',
      textFields: ['reasonText'],
    });
    expect(unavailable.structuredContent).toMatchObject({
      textDocument: { kind: 'full', unavailableTextFields: ['reasonText'], references: [] },
    });
    expectBusinessParity(unavailable);
    const invalid = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'texts',
      textFields: ['notAField'],
    });
    expect(invalid.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams },
    });
    expect(http.calls).toHaveLength(2);
  });

  it.each(['overview', 'texts', 'subjects'] as const)(
    'returns missing-parent guidance and no collection metadata for %s',
    async (section) => {
      serveBusiness(null);
      const result = await runToolContract(getBusinessTool, { businessId: '20991234', section });
      expect(result.structuredContent).toMatchObject({
        found: false,
        section,
        guidance: expect.stringContaining('chparl_search_business'),
        effectiveFilters: { section },
      });
      expect(result.structuredContent).not.toHaveProperty('business');
      expect(result.structuredContent).not.toHaveProperty('returnedCount');
      expect(result.structuredContent).not.toHaveProperty('totalCount');
      expect(http.calls).toHaveLength(1);
      expectBusinessParity(result);
    },
  );

  it('resolves the exact published short number without inferring a century', async () => {
    http.reset();
    http.route({
      match: () => true,
      respond: (request) =>
        Response.json(
          new URL(request.url).pathname === '/odata.svc/Business'
            ? { d: { results: [{ ID: 20991234, Language: 'DE' }], __count: '1' } }
            : { d: businessRow },
        ),
    });
    const result = await runToolContract(getBusinessTool, { businessId: ' 99.1234 ' });
    expect(result.structuredContent).toMatchObject({ found: true, business: businessSummary });
    const lookup = new URL(http.calls[0]?.request.url ?? '');
    expect(lookup.searchParams.get('$filter')).toBe(
      "Language eq 'DE' and (BusinessShortNumber eq '99.1234')",
    );
    expect(lookup.searchParams.get('$top')).toBe('2');
    expect(lookup.searchParams.get('$select')).toBe('ID,Language');
    expect(http.calls).toHaveLength(2);
    expectBusinessParity(result);
  });

  it('distinguishes an exact short-number miss from ambiguity with declared recovery', async () => {
    http.reset();
    http.route({
      match: () => true,
      respond: () => Response.json({ d: { results: [], __count: '0' } }),
    });
    const missing = await runToolContract(getBusinessTool, { businessId: '99.1234' });
    expect(missing.structuredContent).toMatchObject({ found: false });
    expectBusinessParity(missing);
    http.reset();
    http.route({
      match: () => true,
      respond: () =>
        Response.json({
          d: {
            results: [
              { ID: 20991234, Language: 'DE' },
              { ID: 19991234, Language: 'DE' },
            ],
            __count: '2',
          },
        }),
    });
    const ambiguous = await runToolContract(getBusinessTool, { businessId: '99.1234' });
    expect(ambiguous.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: {
          reason: 'ambiguous_business_number',
          recovery: {
            hint: 'Use chparl_search_business to identify the intended canonical businessId.',
          },
        },
      },
    });
    expect(textContent(ambiguous)).toContain('canonical businessId');
    expect(http.calls).toHaveLength(1);
  });

  it.each([
    { section: 'overview', limit: 1 },
    { section: 'texts', offset: 0 },
    { section: 'subjects', textFields: ['description'] },
    { section: 'resolutions', textFields: ['description'] },
    { section: 'bill_links', textLength: 1 },
    { section: 'overview', textOffset: 0 },
    { section: 'texts', textOffset: 0 },
    { section: 'texts', textLength: 1, textFields: [] },
    { section: 'texts', textLength: 1, textFields: ['description', 'description'] },
    { section: 'texts', textOffset: 0, textFields: ['description'], limit: 1 },
  ] as const)('publishes incompatible-fields recovery for %o', async (input) => {
    const result = await runToolContract(getBusinessTool, { businessId: '20991234', ...input });
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.ValidationError,
        data: {
          reason: 'incompatible_fields',
          recovery: { hint: expect.stringContaining('section texts') },
        },
      },
    });
    expect(textContent(result)).toContain('incompatible_fields');
    expect(textContent(result)).toContain('relationship section for paging');
    expect(textContent(result)).toContain('textOffset or textLength');
    expect(http.calls).toHaveLength(0);
  });

  it('propagates source failures and rate-limit recovery without private payloads', async () => {
    http.reset();
    http.route({
      match: () => true,
      respond: () =>
        Response.json(
          { error: { innererror: 'private-stack' } },
          { status: 429, headers: { 'Retry-After': '999' } },
        ),
    });
    const result = await runToolContract(getBusinessTool, { businessId: '20991234' });
    expect(result.structuredContent).toMatchObject({
      error: {
        code: JsonRpcErrorCode.RateLimited,
        data: {
          reason: 'upstream_rate_limited',
          retryAfter: 999,
          recovery: { hint: expect.stringContaining('topic coverage') },
        },
      },
    });
    expect(textContent(result)).toContain('topic coverage');
    expect(JSON.stringify(result)).not.toContain('private-stack');
    expect(http.calls).toHaveLength(1);
  });

  it('returns a relationship row over 24000 bytes whole on a limit:1 page without a size notice', async () => {
    const title = `<p>${'界'.repeat(12_000)}</p>`;
    http.reset();
    http.route({
      match: () => true,
      respond: (request) =>
        Response.json(
          new URL(request.url).pathname.includes('Business(')
            ? { d: businessRow }
            : {
                d: {
                  results: [
                    {
                      IdSubject: '1',
                      BusinessNumber: 20991234,
                      Language: 'DE',
                      Title: title,
                      Subjects: subjectMeeting,
                    },
                  ],
                  __count: '2',
                },
              },
        ),
    });
    const result = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'subjects',
      limit: 1,
    });
    expect(result.structuredContent).toMatchObject({
      subjects: [{ subjectId: '1', title }],
      returnedCount: 1,
      totalCount: 2,
      nextOffset: 1,
      hasMore: true,
    });
    expect(result.structuredContent).not.toHaveProperty('notice');
    expect(resultBytes(result)).toBeGreaterThan(24_000);
    expectBusinessParity(result);
  });

  it('treats a keyed 404 as a miss and rejects a mismatched composite key', async () => {
    http.reset();
    http.route({
      match: () => true,
      respond: () => Response.json({ error: 'not found' }, { status: 404 }),
    });
    const missing = await runToolContract(getBusinessTool, { businessId: '20991234' });
    expect(missing.structuredContent).toMatchObject({
      found: false,
      provenance: { sources: [{ url: expect.any(String) }] },
    });
    expectBusinessParity(missing);
    serveBusiness({ ID: 20991235, Language: 'DE' });
    const mismatch = await runToolContract(getBusinessTool, { businessId: '20991234' });
    expect(mismatch.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.SerializationError },
    });
    expect(textContent(mismatch)).toContain('different business');
  });

  it.each([
    { businessId: '' },
    { businessId: '991234' },
    { businessId: '20991234', section: 'subjects', offset: -1 },
    { businessId: '20991234', section: 'subjects', offset: Number.MAX_SAFE_INTEGER + 1 },
    { businessId: '20991234', section: 'subjects', limit: 0 },
    { businessId: '20991234', section: 'subjects', limit: -1 },
    { businessId: '20991234', section: 'subjects', limit: 1.5 },
    { ...selected, textLength: 0 },
    { ...selected, textOffset: -1 },
    { ...selected, textLength: 1.5 },
    { ...selected, textOffset: Number.MAX_SAFE_INTEGER + 1 },
  ] as const)('rejects invalid retrieval arguments %o before HTTP', async (input) => {
    const result = await runToolContract(getBusinessTool, input);
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.InvalidParams },
    });
    expect(http.calls).toHaveLength(0);
  });

  it('explains businessId format on both surfaces without regex syntax and keeps its JSON Schema pattern', async () => {
    const expected =
      'Use an eight-digit business ID (such as 20230073) or a published short number (such as 23.073); use chparl_search_business to find one.';
    for (const input of [{ businessId: '23-073' }, { businessId: '   ' }] as const) {
      const result = await runToolContract(getBusinessTool, input);
      const surfaces = validationErrorSurfaces(result);
      expect(surfaces.code).toBe(JsonRpcErrorCode.InvalidParams);
      for (const surface of [surfaces.text, surfaces.message, surfaces.hint]) {
        expect(surface).toContain(expected);
        expect(surface).not.toContain('must match pattern');
        expect(surface).not.toMatch(/\/\^/);
      }
    }
    expect(inputSchemaProperties(getBusinessTool.input).businessId?.pattern).toBe(
      '^(?:[1-9]\\d{7}|\\d{2}\\.\\d{3,4})$',
    );
    expect(http.calls).toHaveLength(0);
  });

  it('retains the limit clamp notice on missing-business relationship lookups', async () => {
    serveBusiness(null);
    const missing = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: 'bills',
      limit: 10_001,
    });
    expect(missing.isError).not.toBe(true);
    expect(missing.structuredContent).toMatchObject({
      found: false,
      section: 'bills',
      effectiveFilters: { limit: 1000, offset: 0 },
      notice: 'Requested limit 10001 was clamped to 1000.',
    });
    expect(textContent(missing)).toContain('Requested limit 10001 was clamped to 1000.');
    expectBusinessParity(missing);
  });

  it('settles caller cancellation before HTTP on both public surfaces', async () => {
    const result = await runToolContract(
      getBusinessTool,
      { businessId: '20991234' },
      {
        context: {
          signal: AbortSignal.abort(new DOMException('Stop business retrieval.', 'AbortError')),
        },
      },
    );
    expect(result.structuredContent).toMatchObject({
      error: { code: JsonRpcErrorCode.RequestCancelled, message: 'Stop business retrieval.' },
    });
    expect(textContent(result)).toContain('Stop business retrieval.');
    expect(http.calls).toHaveLength(0);
  });

  it('treats blank section as omitted while rejecting whitespace, unknown sections, and blank businessId', async () => {
    serveBusiness(businessRow);
    const omitted = await runToolContract(getBusinessTool, { businessId: '20991234' });
    const blank = await runToolContract(getBusinessTool, {
      businessId: '20991234',
      section: '' as never,
    });
    expect(blank.isError).not.toBe(true);
    expect(blank.structuredContent).toMatchObject({
      found: true,
      section: 'overview',
      effectiveFilters: { businessId: '20991234', language: 'de', section: 'overview' },
      business: { businessId: '20991234' },
    });
    const stripTimestamps = (result: typeof omitted) => ({
      ...(result.structuredContent as Record<string, unknown>),
      provenance: undefined,
    });
    expect(stripTimestamps(blank)).toEqual(stripTimestamps(omitted));
    expectBusinessParity(blank);

    http.reset();
    for (const input of [
      { businessId: '20991234', section: ' ' },
      { businessId: '20991234', section: 'unknown' },
      { businessId: '' },
    ]) {
      const rejected = await runToolContract(getBusinessTool, input as never);
      expect(rejected.structuredContent).toMatchObject({
        error: { code: JsonRpcErrorCode.InvalidParams },
      });
    }
    expect(http.calls).toHaveLength(0);
    expect(inputSchemaProperties(getBusinessTool.input).section).toMatchObject({
      default: 'overview',
      enum: [
        'overview',
        'texts',
        'status_history',
        'bills',
        'bill_links',
        'related_business',
        'preconsultations',
        'subjects',
        'resolutions',
        'publications',
        'roles',
      ],
    });
  });
});
