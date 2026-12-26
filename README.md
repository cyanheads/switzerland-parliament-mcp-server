<div align="center">
  <h1>@cyanheads/switzerland-parliament-mcp-server</h1>
  <p><b>Search Swiss parliamentary business, votes, debates, members, and declared interests via MCP. STDIO or Streamable HTTP.</b>
  <div>7 Tools • 0 Resources • 0 Prompts • 1 Skill</div>
  </p>
</div>

<div align="center">

[![Version](https://img.shields.io/badge/Version-0.2.4-blue.svg?style=flat-square)](./CHANGELOG.md) [![License](https://img.shields.io/badge/License-Apache%202.0-orange.svg?style=flat-square)](./LICENSE) [![Docker](https://img.shields.io/badge/Docker-ghcr.io-2496ED?style=flat-square&logo=docker&logoColor=white)](https://github.com/users/cyanheads/packages/container/package/switzerland-parliament-mcp-server) [![MCP SDK](https://img.shields.io/badge/MCP%20SDK-^2.5.0-green.svg?style=flat-square)](https://modelcontextprotocol.io/) [![npm](https://img.shields.io/npm/v/@cyanheads/switzerland-parliament-mcp-server?style=flat-square&logo=npm&logoColor=white)](https://www.npmjs.com/package/@cyanheads/switzerland-parliament-mcp-server) [![TypeScript](https://img.shields.io/badge/TypeScript-^7.1.2-3178C6.svg?style=flat-square)](https://www.typescriptlang.org/) [![Bun](https://img.shields.io/badge/Bun-v1.4.4%2B-blueviolet.svg?style=flat-square)](https://bun.sh/)

</div>

<div align="center">

[![Install in Claude Desktop](https://img.shields.io/badge/Install_in-Claude_Desktop-D97757?style=for-the-badge&logo=anthropic&logoColor=white)](https://github.com/cyanheads/switzerland-parliament-mcp-server/releases/latest/download/switzerland-parliament-mcp-server.mcpb) [![Install in Codex](https://img.shields.io/badge/Install_in-Codex-000000?style=for-the-badge&logo=data%3Aimage%2Fsvg%2Bxml%3Bbase64%2CPHN2ZyByb2xlPSJpbWciIHZpZXdCb3g9IjAgMCAyNCAyNCIgeG1sbnM9Imh0dHA6Ly93d3cudzMub3JnLzIwMDAvc3ZnIj48dGl0bGU%2BT3BlbkFJPC90aXRsZT48cGF0aCBmaWxsPSJ3aGl0ZSIgZD0iTTIyLjI4MTkgOS44MjExYTUuOTg0NyA1Ljk4NDcgMCAwIDAtLjUxNTctNC45MTA4IDYuMDQ2MiA2LjA0NjIgMCAwIDAtNi41MDk4LTIuOUE2LjA2NTEgNi4wNjUxIDAgMCAwIDQuOTgwNyA0LjE4MThhNS45ODQ3IDUuOTg0NyAwIDAgMC0zLjk5NzcgMi45IDYuMDQ2MiA2LjA0NjIgMCAwIDAgLjc0MjcgNy4wOTY2IDUuOTggNS45OCAwIDAgMCAuNTExIDQuOTEwNyA2LjA1MSA2LjA1MSAwIDAgMCA2LjUxNDYgMi45MDAxQTUuOTg0NyA1Ljk4NDcgMCAwIDAgMTMuMjU5OSAyNGE2LjA1NTcgNi4wNTU3IDAgMCAwIDUuNzcxOC00LjIwNTggNS45ODk0IDUuOTg5NCAwIDAgMCAzLjk5NzctMi45MDAxIDYuMDU1NyA2LjA1NTcgMCAwIDAtLjc0NzUtNy4wNzI5em0tOS4wMjIgMTIuNjA4MWE0LjQ3NTUgNC40NzU1IDAgMCAxLTIuODc2NC0xLjA0MDhsLjE0MTktLjA4MDQgNC43NzgzLTIuNzU4MmEuNzk0OC43OTQ4IDAgMCAwIC4zOTI3LS42ODEzdi02LjczNjlsMi4wMiAxLjE2ODZhLjA3MS4wNzEgMCAwIDEgLjAzOC4wNTJ2NS41ODI2YTQuNTA0IDQuNTA0IDAgMCAxLTQuNDk0NSA0LjQ5NDR6bS05LjY2MDctNC4xMjU0YTQuNDcwOCA0LjQ3MDggMCAwIDEtLjUzNDYtMy4wMTM3bC4xNDIuMDg1MiA0Ljc4MyAyLjc1ODJhLjc3MTIuNzcxMiAwIDAgMCAuNzgwNiAwbDUuODQyOC0zLjM2ODV2Mi4zMzI0YS4wODA0LjA4MDQgMCAwIDEtLjAzMzIuMDYxNUw5Ljc0IDE5Ljk1MDJhNC40OTkyIDQuNDk5MiAwIDAgMS02LjE0MDgtMS42NDY0ek0yLjM0MDggNy44OTU2YTQuNDg1IDQuNDg1IDAgMCAxIDIuMzY1NS0xLjk3MjhWMTEuNmEuNzY2NC43NjY0IDAgMCAwIC4zODc5LjY3NjVsNS44MTQ0IDMuMzU0My0yLjAyMDEgMS4xNjg1YS4wNzU3LjA3NTcgMCAwIDEtLjA3MSAwbC00LjgzMDMtMi43ODY1QTQuNTA0IDQuNTA0IDAgMCAxIDIuMzQwOCA3Ljg3MnptMTYuNTk2MyAzLjg1NThMMTMuMTAzOCA4LjM2NCAxNS4xMTkyIDcuMmEuMDc1Ny4wNzU3IDAgMCAxIC4wNzEgMGw0LjgzMDMgMi43OTEzYTQuNDk0NCA0LjQ5NDQgMCAwIDEtLjY3NjUgOC4xMDQydi01LjY3NzJhLjc5Ljc5IDAgMCAwLS40MDctLjY2N3ptMi4wMTA3LTMuMDIzMWwtLjE0Mi0uMDg1Mi00Ljc3MzUtMi43ODE4YS43NzU5Ljc3NTkgMCAwIDAtLjc4NTQgMEw5LjQwOSA5LjIyOTdWNi44OTc0YS4wNjYyLjA2NjIgMCAwIDEgLjAyODQtLjA2MTVsNC44MzAzLTIuNzg2NmE0LjQ5OTIgNC40OTkyIDAgMCAxIDYuNjgwMiA0LjY2ek04LjMwNjUgMTIuODYzbC0yLjAyLTEuMTYzOGEuMDgwNC4wODA0IDAgMCAxLS4wMzgtLjA1NjdWNi4wNzQyYTQuNDk5MiA0LjQ5OTIgMCAwIDEgNy4zNzU3LTMuNDUzN2wtLjE0Mi4wODA1TDguNzA0IDUuNDU5YS43OTQ4Ljc5NDggMCAwIDAtLjM5MjcuNjgxM3ptMS4wOTc2LTIuMzY1NGwyLjYwMi0xLjQ5OTggMi42MDY5IDEuNDk5OHYyLjk5OTRsLTIuNTk3NCAxLjQ5OTctMi42MDY3LTEuNDk5N1oiLz48L3N2Zz4%3D)](https://developers.openai.com/codex/mcp) [![Install in GitHub Copilot](https://img.shields.io/badge/Install_in-GitHub_Copilot-000000?style=for-the-badge&logo=githubcopilot&logoColor=white)](https://vscode.dev/redirect?url=vscode:mcp/install?%7B%22name%22%3A%22switzerland-parliament-mcp-server%22%2C%22command%22%3A%22npx%22%2C%22args%22%3A%5B%22-y%22%2C%22%40cyanheads%2Fswitzerland-parliament-mcp-server%22%5D%7D)

[![Framework](https://img.shields.io/badge/Built%20on-@cyanheads/mcp--ts--core-67E8F9?style=flat-square)](https://www.npmjs.com/package/@cyanheads/mcp-ts-core)

</div>

<div align="center">

**Public Hosted Server:** [https://switzerland-parliament.caseyjhand.com/mcp](https://switzerland-parliament.caseyjhand.com/mcp)

</div>

---

## Overview

Swiss Federal Assembly records from Curia Vista and the Amtliches Bulletin. Find parliamentary business, read its original texts and procedural history, follow the debate in either council, inspect Nationalrat roll calls, and look up members and declared interests. Uses the [public OData service](https://ws.parlament.ch/odata.svc/) without an API key; runs as a stdio process, a local Streamable HTTP server, or the public hosted endpoint above.

Ships the `switzerland-parliament-guide` agent skill (`skill://switzerland-parliament-guide/SKILL.md`), which plugin installs and MCP clients read for the checks that span tools: choosing which roll call to report, tracing a Bulletin vote announcement to its roll call, what the Ständerat record holds, and committee rosters, which are current by default and past-day through `asOf`.

Results credit **Parlamentsdienste der Bundesversammlung, Bern**, with source URLs and download dates. This is an unofficial reproduction. The [Parliament's open-data conditions](https://www.parlament.ch/de/%C3%BCber-das-parlament/fakten-und-zahlen/open-data-web-services) apply to source content; underlying author rights remain intact.

### Tools

| Tool | Description |
|:---|:---|
| `chparl_search_business` | Find business by title, submitter, type, status, submission session, dates, topic tag, committee role, or a member's own roles |
| `chparl_get_business` | Read business metadata, original texts, status history, bills and their document links, related business, committee consultations, debate subjects, council and committee decisions, gazette citations, or published roles |
| `chparl_get_votes` | Find Nationalrat roll calls, page member decisions, or read complete vote and parliamentary-group counts |
| `chparl_search_transcripts` | Find debate passages by business, subject, speaker, session, council, passage type, or dates; retrieve original text |
| `chparl_search_members` | Find current or former parliamentary affiliation records by name, council, canton, party, or group, list a committee's current members or its members on a past day, or find the members who declare an interest |
| `chparl_get_member` | Read parliamentary identity, council terms, current committee memberships, committee history, or declared interests |
| `chparl_list_reference` | Resolve identifiers, coverage, languages, codes, committees, topic tags, and sessions |

## Capability reference

### `chparl_search_business` <sub>tool</sub>

- `query` (title substring), `author` (published submitter label, not every co-signatory), `typeId`, `statusId`, `sessionId` (submission session), `committeeId`, `personNumber`, `role`, `tagId`, and inclusive `submittedFrom` / `submittedTo`. Newest business IDs first, default 20/max 1000 (max 100 with `author`, `committeeId`, or `personNumber`, which hydrate summaries in 50-ID batches within the 45-second deadline). Text too long for the source's 2,048-byte URL-encoded query string fails as `request_too_long` instead of being sent
- `personNumber` lists the business where that member holds a published role, former members and co-signatures included, and cannot combine with `committeeId`. `role` (`author`, `cosignatory`, `spokesperson`, `opponent`, `successor`) narrows it to one role and requires `personNumber`. `tagId` (a `chparl_list_reference` topic `tags` id) matches one whole element of a business's tags; without `committeeId` or `personNumber` it needs `submittedFrom` and `submittedTo` at most 366 days apart, or fails as `tag_scope_required`
- Continue with `nextCursor` and unchanged filters; a cursor from other filters fails as `invalid_cursor`. `totalCount` is reported without author or committee filters, and with `personNumber` plus `role`; a `tagId` search without `committeeId` or `personNumber` reports it on the first page only. Author searches use an extra matching row to establish continuation and search newest first within a time limit, so an author page can be short or empty with `hasMore: true`; its notice names the lowest business ID searched and `nextCursor` continues below it; committee searches, and `personNumber` searches without `role`, page role rows, so pages can be short

---

### `chparl_get_business` <sub>tool</sub>

- Canonical eight-digit `businessId` or an exact published short number such as `99.1234`. A short number matching several businesses fails as `ambiguous_business_number`, and a miss returns `found: false`
- `overview` (default) returns metadata and `availableTextFields` with UTF-8 sizes. `texts` returns whole fields (`full`) or an `outline` for several large fields. Explicit `textFields` selections return whole by default
- For a `chunk`, pass exactly one name in `textFields` and set `textOffset` (default 0) or `textLength` (default 24,000, max 1,000,000). Both count UTF-8 bytes. Follow `nextTextOffset` until absent. A chunk can split an HTML tag or exceed a tiny window to fit one character. Each call fetches the field again
- `status_history`, `bills`, `related_business`, `preconsultations`, `subjects`, `resolutions`, `bill_links`, `publications`, and `roles` page independently, default 20/max 1000 with `nextOffset`. `subjects` rows carry the `meetingDate`, `councilName`, `sessionId`, and `sessionName` of their meeting, and their IDs narrow `chparl_search_transcripts`; linked bills are parliamentary records, not enacted law
- `bill_links` lists committee documents and referendum links by `billNumber`, including bill 0. The same URL can apply to several bills. The server returns the links without fetching documents or referendum results
- `roles` lists every published role row, including authors and co-signatories. Each row has its GUID and source URL, role code and label when available, and any published member, committee, group, canton, or external actor identifiers and names. A member's historical group appears as `memberGroupAtSubmission` when the records identify one group on the submission day. A group acting directly has its own `groupId` and `groupName`
- `resolutions` rows are each council's and committee's recorded decisions per bill, with Parliament's procedural notes and rows continuing the one before, as published; `billNumber` joins the `bills` rows and a roll call's `billNumber`. `publications` rows are the Federal Gazette (BBl/FF) and Official Compilation (AS) citations of drafts, opinions, and adopted texts, with `referendumDeadline`. Each citation belongs to its language edition, no text is returned, year, volume, and page stay strings as published (placeholders such as `"null"` and 1900-01-01 included), and Official Compilation coverage is partial

---

### `chparl_get_votes` <sub>tool</sub>

- `mode: "votes"` with `businessId`, `sessionId`, or both lists roll calls (default 10/max 1000). A returned `voteId` feeds `mode: "members"` (default 25/max 1000, optional `personNumber`) or `mode: "groups"` (unpaged). Paged modes continue with `nextOffset`
- `mode: "members"` with `personNumber` and no `voteId` pages that member's voting history, optionally narrowed by `businessId` and `sessionId`. Each history row carries its published vote, business, session, and time fields plus `billTitle`, `registrationNumber`, `subject`, `meaningYes`, and `meaningNo`; a Bulletin vote passage's `voteId` is the `registrationNumber`. Selected-vote pages carry that context once in `vote`. `cantonId` uses the canton reference's numbering; `votingCantonId` preserves the source Voting identifier
- In `members` mode, `decisionCode` filters a selected vote or a member’s history before paging. With `voteId`, add `groupCode` from the roll call to narrow by group. For example, `{"mode":"members","voteId":"31404","groupCode":"V","decisionCode":2}` lists the group’s no votes. The literal code `-` is distinct from a missing group
- `members` counts carry `decisionCounts.scope: "page"`. `groups` reads every published member row and returns `scope: "vote"`, `complete: true`, and per-group totals by the affiliation recorded on the vote. Count buckets retain every distinct published label in `decisionTexts`. Decision codes: 1 yes, 2 no, 3 abstention, 4 present, 5 did not participate, 6 excused under Art. 57 para. 4, 7 president does not vote, 8 resigned
- **Nationalrat only, from the 2003 winter session.** An empty result does not establish that no vote occurred
- Vote headers and member history report timezone-bearing `endTime` to whole seconds, keeping the published offset. A timezone-free fallback keeps its original precision

---

### `chparl_search_transcripts` <sub>tool</sub>

- Both councils from the **1999 winter session**. Scope with `businessId` or `subjectId` (exclusive), `personNumber`, `sessionId`, or a date bound. `council` and `type` (1 speech, 2 vote announcement, 3 heading or procedural note) only narrow. `query` (original-text substring) requires `businessId`, `subjectId`, `sessionId`, or both dates spanning at most **31 calendar days**. Text too long for the source's 2,048-byte URL-encoded query string fails as `request_too_long`
- Metadata with `textSizeBytes` by default (20/max 1000); `includeText: true` returns whole passages (3/max 300); an exact `transcriptId` defaults to full text. Searches run in debate order, oldest first: meeting day, sitting, debate subject, then `sortOrder` within the subject. Continue with `nextOffset`
- Check the meeting’s `publicationStatus` before quoting a passage. A page containing a `draft` carries a notice. Passage `modifiedAt` has millisecond precision and no inferred timezone. Either field can be absent, including on metadata-only reads
- Copy the `sessionId` from a passage exactly, including leading zeroes such as `"0061"`. A business search covers up to 20 debate subjects. A larger business can narrow by `council`, a session ID without leading zeroes, `dateFrom`, or `dateTo`. If more than 20 subjects remain, `business_scope_too_broad` directs you to page `chparl_get_business` section `subjects` and pass one `subjectId`. An exact-ID miss returns `found: false`. An unknown business returns `scopeFound: false`
- In query results with text omitted, `match.excerpt` shows up to 160 characters around the first visible match, and `match.count` counts non-overlapping visible matches. A source match confined to markup can have no preview. Passage times with a published offset use whole seconds and retain that offset. Timezone-free fallbacks keep their original precision
- A vote announcement preserves its published `voteId` string, which identifies the registration. A valid numeric registration also appears as `registrationNumber`. For a Nationalrat announcement with a unique roll call in the same session and metadata language, pass `rollCallVoteId` to `chparl_get_votes` in `members` or `groups` mode. An unavailable lookup adds a notice
- `subjectBusinesses` maps each delivered passage's `subjectId` to the businesses published for that debate subject, whose `businessId` feeds `chparl_get_business` and `chparl_get_votes`. A passage's own `businessId` comes only from vote announcements. When that lookup fails for any upstream reason or outlasts its 10-second bound, the field is omitted with a notice and the passages are unchanged
- Both transcript and member search accept the council names in German, French, and Italian, plus `Staenderat`, `Conseil des Etats` (unaccented), `N`/`NR`/`CN`, and `S`/`SR`/`CE`/`CS`, case-insensitively

---

### `chparl_search_members` <sub>tool</sub>

- `query` matches each whitespace-separated word against first, last, or official name in any order, ignoring case and accents. If that filter exceeds the source's 2,048-byte URL-encoded query string, the tool tries the whole query as one substring and reports the fallback in a notice. A request that still exceeds the limit fails as `request_too_long`
- Filters include `membership` (`current` default, `former`, `all`), `council`, `cantonId`, `partyId`, `groupId`, `committeeId`, `asOf`, and `interest`. Default 20/max 1000, `nextOffset`
- Rows are **MemberCouncil affiliation records**, not deduplicated people. Current records include the Federal Council (`councilId` 99) and the Federal Chancellor (98) beside the parliamentarians. Their `personNumber` feeds `chparl_get_member`, `chparl_get_votes`, `chparl_search_business`, and `chparl_search_transcripts`
- `committeeId` (a `chparl_list_reference` topic `committees` id) lists that committee's current members: one row per membership, with `committeeFunctionId`/`committeeFunctionName`, and `totalCount` counting memberships. The other filters narrow the roster; a sub-committee has its own number and roster. Rosters take `membership` `current` only, so `former` or `all` fails as `incompatible_fields`. `committeeFound: false` with `guidance` marks an unknown committee; a committee with no published members returns `committeeFound: true` and an empty roster
- `asOf` (with `committeeId`; `YYYY-MM-DD`, a date-time read as its day, no future day) lists the memberships open on that day, a membership's last day included, so a person whose function changed that day holds two rows. Rows carry the names, council, canton, party, and group recorded for that membership, with `committeeJoinedDate` and `committeeLeftDate` (which can lie in the future); `council`, `cantonId`, `partyId`, and `groupId` filter that recorded affiliation. Published history starts per committee, 1995-12-04 for standing committees. A day after today in Switzerland fails as `as_of_in_future`
- `interest` (a substring of a declared interest name, case- and accent-insensitive, never translated between languages) returns one row per matching declaration: the declarant's member record plus its `interest`, with `totalCount` counting declarations. It cannot combine with `committeeId` or `asOf`; `membership` applies to the declarant’s record. Even `former` searches only declarations published now. An empty result does not establish that no member has a tie to the organisation

---

### `chparl_get_member` <sub>tool</sub>

- Requires `personNumber`. `overview` (default) returns identity and every MemberCouncil affiliation, unpaged; a miss returns `found: false`
- `council_terms`, `committees`, `committee_history`, and `interests` page independently, default 20/max 1000 with `nextOffset`. `committees` holds current memberships; `committee_history` is the ledger of every published committee membership, past and current, oldest first, each with the council recorded for it and its first and last day
- `interests` reads the current register. Entries for former members can disappear. A declaration can have a start date (`dateFrom`) but has no published end date. Joining to an `asOf` roster cannot establish a member’s ties on that day. A missing `paid` flag means unknown, and empty interests do not establish the absence of conflicts

---

### `chparl_list_reference` <sub>tool</sub>

- Static topics `identifiers`, `coverage`, `languages`, and `statuses` (the official vocabulary effective 1 July 2023, each code tagged `era: "legacy" | "current"`). Live dictionaries `business_types`, `tags`, `councils`, `cantons`, `parties`, `groups`, `committees`, and `sessions`; a `tags` id feeds `chparl_search_business` `tagId`
- Default 50/max 1000, `nextOffset`. For `sessions`, use `onDate` to find sessions under way on an ISO calendar day, including their first and last days. Use `dateFrom` and `dateTo` for containment instead. A session matches those bounds only when it lies wholly inside the window. Combining `onDate` with either bound fails as `incompatible_fields`
- `query` filters `committees`, `parties`, and `groups` by a case- and accent-insensitive substring of each entry's label or abbreviation in the selected metadata language; abbreviations differ by language (`WAK-N` is `CER-N` in `fr`). With it, `totalCount`, `nextOffset`, and `hasMore` describe the filtered set. On another topic it fails as `incompatible_fields`

## Features

Built on [`@cyanheads/mcp-ts-core`](https://github.com/cyanheads/mcp-ts-core): stdio and Streamable HTTP transports, pluggable auth (`none` / `jwt` / `oauth`), swappable storage (`in-memory`, `filesystem`, `Supabase`, `Cloudflare KV/R2/D1`), structured logging with optional OpenTelemetry tracing.

Swiss Parliament-specific:

- Keyless, read-only access to business, procedural relationships, Nationalrat roll calls, debate passages, members, and declared interests
- `de` (default), `fr`, and `it` metadata with no translation fallback; Italian completeness is not established. Bulletin text stays in the language the speaker used
- Published text and HTML are returned unchanged, with an index of their links and images carrying absolute HTTP(S) URLs where the source supplies one
- One 45-second deadline per complete workflow, covering joins and retries

Agent-friendly output:

- Provenance on every result: attribution to Parlamentsdienste der Bundesversammlung, plus the source URL and retrieval time of each upstream response
- Whole-record pages: a page holds the requested `limit` records (clamped to the tool's cap with a notice by default, or rejected when `CHPARL_CLAMP_LIMITS=false`), never shorter fields, and reports `returnedCount`, `hasMore`, `totalCount` when known, and the continuation
- One record on both surfaces: `content[]` carries every `structuredContent` field, with multiline text and HTML in JSON-encoded fenced blocks that decode back losslessly
- Unknown stays unknown: absent source values are omitted rather than defaulted, empty results carry next-step guidance, and failures carry typed reasons such as `upstream_rate_limited`

## Getting started

Connect to the hosted instance, no install:

```sh
claude mcp add --transport http switzerland-parliament-mcp-server https://switzerland-parliament.caseyjhand.com/mcp
```

Or run it locally:

```sh
claude mcp add switzerland-parliament-mcp-server -- npx -y @cyanheads/switzerland-parliament-mcp-server
```

For other clients, add this to the MCP config file:

```json
{
  "mcpServers": {
    "switzerland-parliament-mcp-server": {
      "command": "npx",
      "args": ["-y", "@cyanheads/switzerland-parliament-mcp-server"]
    }
  }
}
```

For Docker or a source build, see [Running the server](#running-the-server).

## Configuration

No credentials or API keys are required. One optional server-specific environment variable (`CHPARL_CLAMP_LIMITS`) controls over-cap page limits.

| Variable | Description | Default |
|:---|:---|:---|
| `CHPARL_CLAMP_LIMITS` | Clamp over-cap `limit` requests to each call's maximum with a notice (`true`), or advertise `maximum: 1000` and reject over-cap requests pre-I/O (`false`). Invalid values fail startup. | `true` |
| `MCP_TRANSPORT_TYPE` | Transport: `stdio` or `http`. | `stdio` |
| `MCP_HTTP_PORT` | HTTP server port. | `3010` |
| `MCP_SESSION_MODE` | HTTP session mode: `stateless`, `stateful`, or `auto`. | `stateless` |
| `MCP_AUTH_MODE` | Authentication: `none`, `jwt`, or `oauth`. | `none` |
| `MCP_LOG_LEVEL` | Log level (`debug`, `info`, `warning`, `error`, etc.). | `info` |
| `LOGS_DIR` | Directory for log files (Node.js only). A relative path resolves against the application root, which for an installed server is the server package's own directory. | `<app-root>/logs` |
| `STORAGE_PROVIDER_TYPE` | Storage backend: `in-memory`, `filesystem`, `supabase`, `cloudflare-kv/r2/d1`. | `in-memory` |
| `OTEL_ENABLED` | Enable [OpenTelemetry](https://github.com/cyanheads/mcp-ts-core/tree/main/docs/telemetry). | `false` |
| `MCP_USAGE_REPORTING` | **Off unless set to `true`.** Opt in to a daily summary of tool-call counts, failure types, and latency. Reports exclude argument values, results, and error messages. Respects `DO_NOT_TRACK`. See [Usage reports](#usage-reports). | unset (off) |

See [`.env.example`](./.env.example) for the server and framework overrides.

### Usage reports

Usage reports are **off by default**. Set `MCP_USAGE_REPORTING=true` to opt in. If you set `DO_NOT_TRACK`, any value other than `0`, `false`, `no`, or `off` keeps reports off.

With reporting enabled, the server sends a summary to `https://telemetry.cyanheads.com/v1/reports` once a day and at shutdown. It includes tool-call counts, failure types, latency, server and runtime versions, OS, and CPU architecture. The server identifies the install by a keyed hash of a random ID. Reports exclude argument values, results, error messages, environment values, and hostnames. Set `MCP_USAGE_REPORTING_ENDPOINT` to use your own receiver. [Full report format](https://github.com/cyanheads/mcp-ts-core/blob/main/framework-skills/api-telemetry/SKILL.md#usage-reports).

## Running the server

### Local development

Requires [Bun v1.4.4](https://bun.sh/) or higher (or Node.js v24+).

```sh
git clone https://github.com/cyanheads/switzerland-parliament-mcp-server.git
cd switzerland-parliament-mcp-server
bun install
cp .env.example .env
```

- **Build and run the production version**:

  ```sh
  # One-time build
  bun run rebuild

  # Run the built server
  bun run start:http
  # or
  bun run start:stdio
  ```

- **Run checks and tests**:
  ```sh
  bun run devcheck  # Lints, formats, type-checks, and more
  bun run test      # Runs the test suite
  ```

### Docker

```sh
docker run --rm -p 3010:3010 ghcr.io/cyanheads/switzerland-parliament-mcp-server:latest
```

The image defaults to HTTP transport, stateless sessions, and logs to `/var/log/switzerland-parliament-mcp-server`. For stdio, use `"command": "docker"` with `"args": ["run", "-i", "--rm", "-e", "MCP_TRANSPORT_TYPE=stdio", "ghcr.io/cyanheads/switzerland-parliament-mcp-server:latest"]`. Build locally with `docker build -t switzerland-parliament-mcp-server .`; `--build-arg OTEL_ENABLED=false` omits OpenTelemetry peers.

## Project structure

| Directory | Purpose |
|:---|:---|
| `skills/` | The published `switzerland-parliament-guide` agent skill, served over MCP and shipped in the package, the `.mcpb` bundle, and the Docker image. |
| `src/index.ts` | `createApp()` entry point and service setup; seven tools and the published skill, no domain resources or prompts. |
| `src/config` | Lazy server-specific configuration parsed from environment variables (`CHPARL_CLAMP_LIMITS`). |
| `src/mcp-server/tools` | Tool definitions, shared page-limit clamping/telemetry, lossless rendering, and single-record size notices. |
| `src/services/parliament` | OData client, workflow deadlines, domain schemas and services, provenance, and reference snapshots. |
| `tests/` | Unit and integration tests, mirroring the `src/` structure. |

## Development guide

See [`CLAUDE.md`](./CLAUDE.md) for development guidelines and architectural rules. The short version:

- Handlers throw, framework catches — no `try/catch` in tool logic
- Use `ctx.log` for logging, `ctx.state` for storage
- Register new tools and resources in the `createApp()` arrays in `src/index.ts`
- Wrap external API calls: validate raw → normalize to domain type → return output schema; never fabricate missing fields

## Contributing

Issues are welcome. Run checks and tests before submitting:

```sh
bun run devcheck
bun run test
```

## License

This project is licensed under the Apache 2.0 License. See the [LICENSE](./LICENSE) file for details.

