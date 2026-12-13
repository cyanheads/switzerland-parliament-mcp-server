---
name: switzerland-parliament-guide
description: Use the chparl_* tools to research the Swiss Federal Assembly. Trace a business through committee, debate, and Nationalrat roll calls, establish what a member said or how they voted, or join a committee roster to a vote. Covers identifier routes, picking the right roll call, reading each council's recorded decisions and gazette citations, and the checks before reporting a vote, a speaker's position, or committee membership.
license: Apache-2.0
metadata:
  author: "cyanheads"
  version: "1.3"
---

## Scope

Use this guide when a question about the Swiss Federal Assembly needs more than one record: a business and its roll calls, a debate and its speakers, a committee and how its members voted. The server is keyless and reads Curia Vista business, the Amtliches Bulletin for both councils, Nationalrat member roll calls, members, committee composition (current, or on a past day), and declared interests.

No tool returns popular-vote (referendum) results, enacted law text, cantonal parliaments, or Ständerat member decisions. Say so instead of inferring them. `chparl_get_business` section publications gives the gazette citations and referendum deadline of adopted texts, not their text.

## Identifiers

| ID | Comes from | Goes to |
|:--|:--|:--|
| `voteId` (Vote.ID) | `chparl_get_votes` votes mode; `voteId` on member-history rows | `chparl_get_votes` members and groups modes |
| `rollCallVoteId` | Nationalrat vote announcement with a unique matching roll call | `chparl_get_votes` members and groups modes |
| Bulletin passage `voteId` and `registrationNumber` | Vote-announcement passages in `chparl_search_transcripts` | Match the registration in votes mode within the same session when `rollCallVoteId` is unavailable |
| `personNumber` | Member search and roster rows, debate passages, vote member rows | `chparl_get_member`, `chparl_get_votes`, `chparl_search_transcripts`, `chparl_search_business` |
| `committeeId` (CommitteeNumber) | `chparl_list_reference` topic committees; `committeeId` on `chparl_get_business` preconsultations rows and `chparl_get_member` committees and committee_history rows | `chparl_search_members`, `chparl_search_business` |
| `groupId` (ParlGroupNumber) | `chparl_list_reference` topic groups | `chparl_search_members` |
| `tagId` | `chparl_list_reference` topic tags | `chparl_search_business` |
| `subjectId` | `chparl_get_business` section subjects; `subjectId` on passages | `chparl_search_transcripts` |
| `sessionId` | `chparl_list_reference` topic sessions. To find a session on a debate or vote day, use `onDate`. For example, 2025-12-10 finds Wintersession 2025 (5211). Use `dateFrom` and `dateTo` for whole-session containment | `chparl_get_votes`, `chparl_search_transcripts`, `chparl_search_business` |
| Bulletin `sessionId` | `chparl_search_transcripts` passage rows | `chparl_search_transcripts`, copying the exact code, including leading zeroes |

- Pass the announcement's `rollCallVoteId` as the vote tool's `voteId`. The raw Bulletin `voteId` names a registration. For example, passage 336841 announces registration 28507 in session 5202, and the roll call is Vote 32247. If the roll-call lookup was unavailable, retry the passage or list votes for its session and check `registrationNumber`, `subject`, and the sitting. A passage and roll call can carry different business numbers. Ständerat announcements have no member roll call here.
- A `personNumber` on a passage or vote row opens `chparl_get_member` directly; no name search is needed. A Federal Council speaker's passages can carry one too.
- Each council has its own committee number (Legal Affairs is RK-N 12 and RK-S 25), and a sub-committee has its own number and roster. Find a committee's number with `chparl_list_reference` topic committees and `query`, a substring of its name or abbreviation in the metadata language (`WAK` finds the German names; `CER` the French), or, when a business or member is already in hand, read it off its preconsultations or committees rows.
- Vote rows carry a group code (`V`, `S`, `RL`), while `chparl_search_members` filters by numeric `groupId`. For current groups, topic groups maps one to the other: its `code` equals the vote row's code. Some codes on older rows (`C` on a 2017 roll call) have no entry there.
- A passage's own `businessId` is set only on vote announcements. Join other passages to business through `subjectId` and `subjectBusinesses`.

## Gates

- Search business titles in the source language. `chparl_search_business` `query` is a literal substring of the title in the selected metadata language: "marriage for all" matches nothing, "Ehe für alle" finds 13.468. A miss is not absence; try the French or Italian title, a shorter stem, or the type, author, committee, or tag filters. An empty `author` page with `hasMore: true` is not a miss: follow `nextCursor` or add `submittedFrom` and `submittedTo`.
- Search a topic by tag, not by title wording. Resolve the tag in `chparl_list_reference` topic tags, then pass its id as `chparl_search_business` `tagId`. Without `committeeId` or `personNumber`, the search needs `submittedFrom` and `submittedTo` at most 366 days apart or fails as `tag_scope_required`, and only its first page reports `totalCount`; if a call runs out of time, retry with a narrower window. Tag ids are not a hierarchy: `12` does not match `1216`.
- Find what a member submitted or co-signed with `chparl_search_business` `personNumber`, not `author`. `author` matches the published submitter label, which misses co-signatories and cannot tell members with one surname apart. `personNumber` covers any published role and former members; `role` (`author`, `cosignatory`, `spokesperson`, `opponent`, `successor`) narrows it and reports an exact `totalCount`. Without `role`, the total is omitted and pages can be short.
- To name who acted on a business, page the `chparl_get_business` `roles` section. The overview's submitter label can be absent. Each role row represents one published relationship, including rows with no actor identified. Use `memberGroupAtSubmission` for a member's affiliation on the submission day when known. The row's `groupId` names a group acting in its own right.
- Treat `chparl_search_business` `sessionId` as the submission session. 13.468 was submitted in session 4911; its roll calls fall in sessions 5009, 5104, and 5107. Find what happened in a session through `chparl_get_votes` votes mode or `chparl_search_transcripts` with that `sessionId`.
- Pick the roll call before reporting "the vote". Votes mode lists the business's Nationalrat roll calls newest first, and they come in several kinds: entry into the matter (Eintreten, entrer en matière), article votes between majority and minority proposals, the vote on the whole bill in that council (Gesamtabstimmung, vote sur l'ensemble), the final vote at the close of a session (Schlussabstimmung, vote final), and procedural votes such as a deadline extension. Read `subject`, `billTitle`, `meaningYes`, and `meaningNo` first, and name the roll call in the answer; a member's history rows carry them too. These fields are stored as recorded, sometimes in French under `de` metadata.
- Read yes as the `meaningYes` proposal. On an article vote, yes usually backs the committee majority's wording, so a member's yes or no is support or opposition for that proposal, not for the bill.
- Report a tally, not an inferred outcome. No roll call states whether its proposal carried. Give the groups-mode counts with the meanings they decided between. The council's own published count is the vote-announcement passage (type 2) from that sitting; select it with `chparl_search_transcripts` `type: 2`. For the 13.468 final vote it reads 136 for, 48 against, 9 abstentions, matching groups mode. Each council's recorded decision on a bill is in `chparl_get_business` section resolutions (21.3009: the Ständerat rejected points 1 and 2 and adopted point 3); quote its `resolutionText` and council.
- Never report a Ständerat member's vote. The Ständerat's tally exists only as its announcement passage (`council: S`, `type: 2`; 24 to 11 with 7 abstentions on the 13.468 final vote). A Ständerat member's stance comes only from what they said in debate.
- Check who is speaking. `speakerFunction` BR-F or BR-M marks a Federal Council member presenting the government's position, and P-F or P-M the presiding officer. Type 2 passages have no speaker and announce a vote.
- Write text queries in the language that was spoken. Passages stay in the speaker's language whatever the metadata language, so `query` finds only that wording: `mariage` on 13.468 in session 5104 returned no German or Italian passage. Repeat the query in each language speakers may have used, or drop it and scope by business, subject, and `personNumber`.
- Don't count from one page. A page holds `limit` rows (clamped to the tool's maximum, with a notice) unless it is the last, and member-business pages (`personNumber` without `role`) and committee business pages can run short with `hasMore: true`; so can `author` pages, and one can come back empty when the search reaches its time limit, its notice naming the lowest business ID searched. Before saying "only N", follow `nextOffset` or `nextCursor` to the end or use `totalCount` where it is present.
- Read a missing `subjectBusinesses` against the notices. A notice saying the lookup was unavailable means it failed and the field is omitted; retry the same call, since no other tool maps a `subjectId` to its business. With no such notice, no delivered passage carries a `subjectId`. An entry with `businesses: []` means none are published for that subject.
- Search former members with `membership: all`. The default `current` drops anyone who has left parliament. For names, word order, case, and accents do not matter, and one word can match part of a name. A notice identifies the whole-query fallback for very long name filters. Confirm the `personNumber` before reading a profile.
- Don't present today's committee as the committee that handled a past business. The default roster and a member's committees section list current memberships only; a former member's committees section is empty. For a past day, pass `asOf` with `committeeId` to `chparl_search_members`, or read a member's `chparl_get_member` section committee_history, which lists every published committee membership, past and current, oldest first, with its first and last day.
- Read an `asOf` roster as that day's memberships. A person whose function changed on the day appears twice, because a membership's last day is included. Names, party, and group are as recorded then, and a `committeeLeftDate` can lie in the future. History starts per committee, 1995-12-04 for standing committees; before a committee's history starts, `asOf` returns no rows with a notice, and a day after today in Switzerland fails as `as_of_in_future`.
- Search declared interests with `chparl_search_members` `interest`, which returns one row per declaration with the declarant's record. The match ignores case and accents but never translates, so the same organisation needs its name as declared in each language (Groupe de réflexion Groupe Mutuel, Gruppo di riflessione Groupe Mutuel). `membership: all` adds former members. An empty result does not establish that no member has a tie.
- Date a roster and a declaration separately. Joining `asOf` members to `chparl_get_member` section `interests` gives what the register publishes now. Entries can disappear after a member leaves. Even when `dateFrom` is present, there is no end date to establish a tie on the day of a vote.
- Before quoting a passage, check its meeting’s `publicationStatus`. Identify a `draft` as provisional and re-read the same `transcriptId` before publication. An absent status leaves finality unknown. `modifiedAt` dates the passage itself and carries no timezone.
- Read debate passages in published order. `chparl_search_transcripts` runs in debate order, oldest first: meeting day, sitting, subject, then `sortOrder`, the speaking order within the subject from 1.
- To find dissent within a group, establish its majority from `groups` first. On 21.047’s final vote (`voteId: "31404"`), group `V` recorded 36 yes and 18 no. Use `members` with that `voteId`, `groupCode: "V"` and `decisionCode: 2` for the names. Read every page. A filtered miss alone says nothing about roll-call coverage.
- Check group labels before reporting how a group voted on an older roll call. Rows can carry a group name adopted later, and one group can be split across codes: a June 2017 roll call shows `C` CVP-Fraktion (22 rows) beside `M-E` "Die Mitte-Fraktion. Die Mitte. EVP." (8 rows), a group that did not exist under that name until 2021. Name the group as it was then, and say when its rows are split.
- Compare statuses by name across the 1 July 2023 change. Codes below 200 are the earlier vocabulary and 2xx the current one, and one business's status history can mix both (13.468: 24, 1, 2, 4, then 229). Compare `statusName`; topic statuses tags each code's `era`.
- Follow `bill_links` for committee papers and referendum pages. Join by `billNumber`, retaining bill 0 and repeated URLs. Read both `linkText` and `url` because the source sometimes puts the address in the label. A referendum link alone gives no result.
- For long business texts, choose one field from `availableTextFields`, request `texts` with that name in `textFields` and `textOffset: 0`, then copy `nextTextOffset` into the next call. Join the original strings before interpreting HTML, since tags can cross chunks. Each call refetches the field. Restart if the source changes.
- Cite a gazette publication in the language edition you read. Section publications rows belong to one language edition and the page differs between them (13.468 adopted text: BBl 2020 9913 in `de`, FF 2020 9607 in `fr`, FF 2020 8695 in `it`). The string `"null"` and the date 1900-01-01 are placeholders, not values. A missing Official Compilation (AS) row or `referendumDeadline` is not evidence that none exists.

## Workflows

### Business to votes and debate

1. Resolve the business by title wording, or pass a known short number such as `13.468` straight to `chparl_get_business`.
2. Section preconsultations names the committees that examined it, status_history its procedural steps, bills the drafts that a roll call's `billNumber` refers to, and resolutions each council's and committee's decision per bill, joined to bills and roll calls by `billNumber`.
3. List roll calls in votes mode, choose one under the gates, and read its tally in groups mode. For one member's record across the business, use members mode with that `personNumber` and the `businessId`.
4. For the debate, search transcripts by `businessId`. Narrow to the sitting of a roll call by setting both date bounds to the day in its `endTime`. Pass `type: 2` for vote announcements and match `rollCallVoteId`, or check the registration and session. A business with more than 20 subjects needs a council, a session code without leading zeroes, or date bounds that leave at most 20. If it still fails as `business_scope_too_broad`, page section subjects and search one `subjectId` at a time. Subject rows also carry the meeting date, council name, session ID, and session name.

### A committee and a vote

1. Get the committee number (Identifiers), then page the roster to its end with `chparl_search_members` `committeeId` (leave `membership` at `current`; for a past roll call add `asOf`, the day of its `endTime`). `committeeFound: false` marks an unknown number; an existing committee with no published members returns `committeeFound: true` and no rows.
2. For a few members, call members mode once per `personNumber` with the `businessId`. For a whole committee on one roll call, page that roll call in members mode and join its rows to the roster on `personNumber`.
3. Ständerat committee members have no roll calls; use their debate passages.
4. State which day the roster describes: the current composition without `asOf`, that day's with it.

### What a member said

1. Resolve the `personNumber`, with `membership: all` if they may have left. `chparl_get_member` section council_terms holds the earlier terms a search row does not show.
2. When the topic maps to a business, search transcripts by its `businessId` or `subjectId` plus the `personNumber`. Add `query` to narrow by wording in the original language.
3. With only a speaker and a text query, add the exact `sessionId` or a closed date window of at most 31 days. Use `chparl_list_reference` with `topic: "sessions"` and `onDate` when you have a day.
4. In metadata query results, use `match.excerpt` and `match.count` to locate visible hits. Parliament searches the original markup, so a returned passage can lack a preview. Read whole passages with `includeText` or an exact `transcriptId`, and join `subjectBusinesses` to name the business.
