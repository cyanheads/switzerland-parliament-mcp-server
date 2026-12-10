/**
 * @fileoverview Published business roles and group membership on the business submission day.
 * @module services/parliament/business-roles
 */

import { z } from '@cyanheads/mcp-ts-core';
import { serializationError } from '@cyanheads/mcp-ts-core/errors';
import type { BusinessSummary } from './business-model.js';
import {
  type Language,
  odataDay,
  odataInt32,
  RawId,
  RawInt32,
  RawLanguage,
  RawText,
} from './normalization.js';
import { ODataClient, type ODataPage, odataEntityUrl } from './odata-client.js';
import type { WorkflowContext } from './workflow.js';

const client = new ODataClient();
const actor = z.object({ Language: RawLanguage });
const RawRoleFields = z.object({
  ID: z.guid(),
  Language: RawLanguage,
  BusinessNumber: RawId,
  Role: RawInt32,
  RoleName: RawText,
  MemberCouncilNumber: RawId.nullish(),
  CommitteeNumber: RawId.nullish(),
  ParlGroupNumber: RawId.nullish(),
  CantonNumber: RawId.nullish(),
  IdExternal: z.guid().nullish(),
});
const roleActors = {
  MembersCouncil: actor
    .extend({ PersonNumber: RawId, FirstName: RawText, LastName: RawText })
    .nullable(),
  Committees: actor.extend({ CommitteeNumber: RawId, CommitteeName: RawText }).nullable(),
  ParlGroups: actor.extend({ ParlGroupNumber: RawId, ParlGroupName: RawText }).nullable(),
  Cantons: actor.extend({ CantonNumber: RawId, CantonName: RawText }).nullable(),
  Externals: actor.extend({ ID: z.guid(), Name: RawText }).nullable(),
};
const RawRoleSchema = RawRoleFields.extend(roleActors);
const roleExpand = Object.keys(roleActors);
const roleSelect = [
  ...Object.keys(RawRoleFields.shape),
  ...Object.entries(roleActors).flatMap(([path, schema]) =>
    Object.keys(schema.unwrap().shape).map((field) => `${path}/${field}`),
  ),
];
const RawGroupSchema = z.object({
  ID: z.guid(),
  Language: RawLanguage,
  PersonNumber: RawId,
  ParlGroupNumber: RawId,
  ParlGroupName: RawText,
});
type RawGroup = z.infer<typeof RawGroupSchema>;

/** One role, with source actor identity distinct from a member's submission-date group. */
export const BusinessRoleRowSchema = z
  .object({
    id: z.guid().describe('Parliament BusinessRole row GUID.'),
    roleId: z.number().int().optional().describe('Published numeric role code.'),
    roleName: z.string().optional().describe('Published role label in the metadata language.'),
    personNumber: z.string().optional().describe('Member actor identifier.'),
    firstName: z.string().optional().describe('Published member first name.'),
    lastName: z.string().optional().describe('Published member last name.'),
    committeeId: z.string().optional().describe('Committee actor identifier.'),
    committeeName: z.string().optional().describe('Published committee name.'),
    groupId: z
      .string()
      .optional()
      .describe('Identifier of a group acting directly on the business.'),
    groupName: z
      .string()
      .optional()
      .describe('Published name of a group acting directly on the business.'),
    cantonId: z.string().optional().describe('Canton actor identifier.'),
    cantonName: z.string().optional().describe('Published canton name.'),
    externalId: z.guid().optional().describe('External actor GUID.'),
    externalName: z.string().optional().describe('Published external actor name.'),
    memberGroupAtSubmission: z
      .object({
        groupId: z
          .string()
          .describe('Parliamentary group identifier on the business submission day.'),
        groupName: z
          .string()
          .optional()
          .describe('Group name published for that historical membership.'),
      })
      .optional()
      .describe(
        'Historical member group on the submission day, when the source identifies one unambiguous group.',
      ),
    sourceUrl: z.string().describe('Exact Parliament BusinessRole record URL.'),
  })
  .describe('One published business role, including any recorded actor identifiers.');
type BusinessRoleRow = z.infer<typeof BusinessRoleRowSchema>;

/**
 * At most 40 IDs per history request leaves space within the encoded query limit for signed
 * Int32-width identifiers, the date predicate, projection, and source continuation options.
 */
const HISTORY_BATCH_SIZE = 40;

async function groupsAtSubmission(
  people: readonly number[],
  day: string,
  language: Language,
  workflow: WorkflowContext,
): Promise<Map<number, RawGroup[]>> {
  const groups = new Map<number, RawGroup[]>();
  for (let start = 0; start < people.length; start += HISTORY_BATCH_SIZE) {
    const batch = new Set(people.slice(start, start + HISTORY_BATCH_SIZE));
    const ids = [...batch].map((person) => `PersonNumber eq ${person}`).join(' or ');
    const query = {
      entity: 'MemberParlGroupHistory',
      language,
      filter: `(${ids}) and DateJoining le ${odataDay(day, 'end')} and (DateLeaving ge ${odataDay(day)} or DateLeaving eq null)`,
      select: Object.keys(RawGroupSchema.shape),
      orderBy: [{ field: 'ID', direction: 'asc' }],
      includeCount: false,
    } as const;
    let offset = 0;
    for (;;) {
      const page: ODataPage<RawGroup> = await client.collection(
        query,
        RawGroupSchema,
        { limit: 1000, offset },
        workflow,
      );
      for (const raw of page.items) {
        if (raw.Language !== language.toUpperCase() || !batch.has(raw.PersonNumber)) {
          throw serializationError('Parliament returned a mismatched group history record.');
        }
        const records = groups.get(raw.PersonNumber);
        if (records) records.push(raw);
        else groups.set(raw.PersonNumber, [raw]);
      }
      if (page.nextOffset === undefined) break;
      offset = page.nextOffset;
    }
  }
  return groups;
}

function memberGroup(records: readonly RawGroup[]): BusinessRoleRow['memberGroupAtSubmission'] {
  const first = records[0];
  if (!first || records.some((raw) => raw.ParlGroupNumber !== first.ParlGroupNumber)) return;
  const names = new Set(
    records.flatMap((raw) => (raw.ParlGroupName == null ? [] : [raw.ParlGroupName])),
  );
  const [groupName] = names;
  return {
    groupId: String(first.ParlGroupNumber),
    ...(names.size === 1 && groupName !== undefined && { groupName }),
  };
}

/** Page exact role rows for the resolved business and read group history for this page's members. */
export async function listBusinessRoles(
  business: Pick<BusinessSummary, 'businessId' | 'submissionDate'>,
  language: Language,
  paging: { limit: number; offset: number },
  workflow: WorkflowContext,
): Promise<ODataPage<BusinessRoleRow>> {
  const page = await client.collection(
    {
      entity: 'BusinessRole',
      language,
      filter: `BusinessNumber eq ${odataInt32(business.businessId)}`,
      select: roleSelect,
      expand: roleExpand,
      orderBy: [
        { field: 'Role', direction: 'asc' },
        { field: 'ID', direction: 'asc' },
      ],
    },
    RawRoleSchema,
    paging,
    workflow,
  );
  const people = new Set<number>();
  const sourceLanguage = language.toUpperCase();
  for (const raw of page.items) {
    const { MembersCouncil, Committees, ParlGroups, Cantons, Externals } = raw;
    if (
      raw.Language !== sourceLanguage ||
      String(raw.BusinessNumber) !== business.businessId ||
      [MembersCouncil, Committees, ParlGroups, Cantons, Externals].some(
        (actorRow) => actorRow !== null && actorRow.Language !== sourceLanguage,
      ) ||
      (MembersCouncil !== null && MembersCouncil.PersonNumber !== raw.MemberCouncilNumber) ||
      (Committees !== null && Committees.CommitteeNumber !== raw.CommitteeNumber) ||
      (ParlGroups !== null && ParlGroups.ParlGroupNumber !== raw.ParlGroupNumber) ||
      (Cantons !== null && Cantons.CantonNumber !== raw.CantonNumber) ||
      (Externals !== null && Externals.ID !== raw.IdExternal)
    )
      throw serializationError('Parliament returned a mismatched business role.');
    if (raw.MemberCouncilNumber != null) people.add(raw.MemberCouncilNumber);
  }
  const history =
    business.submissionDate !== undefined && people.size > 0
      ? await groupsAtSubmission(
          [...people],
          business.submissionDate.slice(0, 10),
          language,
          workflow,
        )
      : undefined;
  return {
    ...page,
    items: page.items.map((raw) => {
      const { MembersCouncil, Committees, ParlGroups, Cantons, Externals } = raw;
      const group =
        raw.MemberCouncilNumber == null
          ? undefined
          : memberGroup(history?.get(raw.MemberCouncilNumber) ?? []);
      return {
        id: raw.ID,
        ...(raw.Role != null && { roleId: raw.Role }),
        ...(raw.RoleName != null && { roleName: raw.RoleName }),
        ...(raw.MemberCouncilNumber != null && { personNumber: String(raw.MemberCouncilNumber) }),
        ...(MembersCouncil?.FirstName != null && { firstName: MembersCouncil.FirstName }),
        ...(MembersCouncil?.LastName != null && { lastName: MembersCouncil.LastName }),
        ...(raw.CommitteeNumber != null && { committeeId: String(raw.CommitteeNumber) }),
        ...(Committees?.CommitteeName != null && { committeeName: Committees.CommitteeName }),
        ...(raw.ParlGroupNumber != null && { groupId: String(raw.ParlGroupNumber) }),
        ...(ParlGroups?.ParlGroupName != null && { groupName: ParlGroups.ParlGroupName }),
        ...(raw.CantonNumber != null && { cantonId: String(raw.CantonNumber) }),
        ...(Cantons?.CantonName != null && { cantonName: Cantons.CantonName }),
        ...(raw.IdExternal != null && { externalId: raw.IdExternal }),
        ...(Externals?.Name != null && { externalName: Externals.Name }),
        ...(group !== undefined && { memberGroupAtSubmission: group }),
        sourceUrl: odataEntityUrl('BusinessRole', `guid'${raw.ID}'`, language),
      };
    }),
  };
}
