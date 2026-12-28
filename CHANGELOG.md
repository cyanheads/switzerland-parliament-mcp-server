# Changelog

All notable changes to this project. Each entry links to its full per-version file in [changelog/](changelog/).

## [0.2.6](changelog/0.2.x/0.2.6.md) — 2026-12-28

Treat empty-string defaulted selectors as omitted, restore numeric Retry-After handling in ODataClient retries and cooldowns, and adopt `@cyanheads/mcp-ts-core` 0.13.29 with Bun 1.5.0.

## [0.2.5](changelog/0.2.x/0.2.5.md) — 2026-12-25

Raise per-call page caps up to 1,000 rows with default-on clamping and CHPARL_CLAMP_LIMITS opt-out, and replace raw regex validation errors with plain-language format guidance.

## [0.2.4](changelog/0.2.x/0.2.4.md) — 2026-12-13

Read large business texts in UTF-8 chunks, follow committee and referendum links by bill, and filter roll calls by group and decision.

## [0.2.3](changelog/0.2.x/0.2.3.md) — 2026-12-10

Published business roles, full-name member search, and roll-call links from Bulletin vote announcements.

## [0.2.2](changelog/0.2.x/0.2.2.md) — 2026-11-28

Council and committee decisions and gazette citations in chparl_get_business, a passage type filter for chparl_search_transcripts, author searches that return a page before the deadline, and past-end pages for offsets above 2,147,483,647.

## [0.2.1](changelog/0.2.x/0.2.1.md) — 2026-11-19

Collection pages return the requested limit rows, debate passages page in debate order, and new filters find a member's business, past committee rosters, members by declared interest, and business by topic tag.

## [0.2.0](changelog/0.2.x/0.2.0.md) — 2026-11-15

A published switzerland-parliament-guide skill, committee rosters in chparl_search_members, debate-to-business links in chparl_search_transcripts, and per-section row schemas in chparl_get_business.

## [0.1.2](changelog/0.1.x/0.1.2.md) — 2026-10-25

Member voting history, canonical canton identifiers, and count-free author search.

## [0.1.1](changelog/0.1.x/0.1.1.md) — 2026-10-25

Seven read-only tools for Swiss parliamentary research.
