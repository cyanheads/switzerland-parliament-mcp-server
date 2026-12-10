/**
 * @fileoverview Plain-text match previews derived from the original printed Bulletin text.
 * @module services/parliament/transcript-match
 */

import { decodeHTML } from 'entities';

const PREVIEW_CHARACTERS = 160;
const BLOCK_TAG = /^(?:address|blockquote|br|div|h[1-6]|hr|li|ol|p|pd_text|table|td|th|tr|ul)$/i;

/** Count visible literal matches and show the context of the first in at most 160 code points. */
export function transcriptMatch(
  text: string,
  query: string,
): { excerpt: string; count: number } | undefined {
  const plain = decodeHTML(
    text.replace(
      /<!--.*?-->|<(script|style)\b(?:[^>"']|"[^"]*"|'[^']*')*>.*?<\/\1\s*>|<\/?([a-z][\w:-]*)(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/gis,
      (_tag, hidden: string | undefined, name: string | undefined) =>
        hidden !== undefined || (name !== undefined && BLOCK_TAG.test(name)) ? ' ' : '',
    ),
  )
    .replace(/\s+/gu, ' ')
    .trim();
  const matches = plain.matchAll(new RegExp(RegExp.escape(query), 'giu'));
  const first = matches.next().value;
  if (!first) return undefined;
  let count = 1;
  for (const _match of matches) count++;
  if (plain.length <= PREVIEW_CHARACTERS) return { excerpt: plain, count };

  const characters = Array.from(plain);
  if (characters.length <= PREVIEW_CHARACTERS) return { excerpt: plain, count };
  const matchStart = Array.from(plain.slice(0, first.index)).length;
  const matchLength = Array.from(first[0]).length;
  // Reserve space for an ellipsis on each side. A longer match starts the preview itself.
  const bodySize = PREVIEW_CHARACTERS - 2;
  const before = Math.max(0, Math.floor((bodySize - matchLength) / 2));
  const start = Math.max(0, Math.min(matchStart - before, characters.length - bodySize));
  const end = start + bodySize;
  const excerpt = `${start > 0 ? '…' : ''}${characters.slice(start, end).join('')}${end < characters.length ? '…' : ''}`;
  return { excerpt, count };
}
