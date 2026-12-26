/**
 * @fileoverview Strict synthetic Parliament HTTP fixtures and public Markdown decoding.
 * @module tests/helpers/parliament
 */

import { z } from '@cyanheads/mcp-ts-core';
import { createFetchMock, type FetchMockResponder } from '@cyanheads/mcp-ts-core/testing';
import MarkdownIt from 'markdown-it';

/** Install a strict GET-only fake at Parliament's fixed upstream origin. */
export function parliamentHttp(respond: FetchMockResponder) {
  const http = createFetchMock([
    {
      method: 'GET',
      match: (request) => {
        const url = new URL(request.url);
        return (
          url.origin === 'https://ws.parlament.ch' && /^\/(?:odata|OData)\.svc\//.test(url.pathname)
        );
      },
      respond,
    },
  ]);
  http.install();
  return http;
}

/** Join the text blocks exposed to a content-only MCP consumer. */
export function textContent(result: {
  content: readonly { type: string; text?: string }[];
}): string {
  return result.content
    .flatMap((block) => (block.type === 'text' ? [block.text ?? ''] : []))
    .join('\n');
}

/** Render a tool's input JSON Schema properties as advertised to `tools/list`. */
export function inputSchemaProperties(schema: z.ZodType): Record<string, Record<string, unknown>> {
  const rendered = z.toJSONSchema(schema, { io: 'input' }) as {
    properties?: Record<string, Record<string, unknown>>;
  };
  return rendered.properties ?? {};
}

/** Extract the validation error strings rendered across both MCP error surfaces. */
export function validationErrorSurfaces(result: {
  content: readonly { type: string; text?: string }[];
  structuredContent?: unknown;
}): {
  code: unknown;
  text: string;
  message: string;
  hint: string;
} {
  const error = (
    result.structuredContent as
      | {
          error?: {
            code?: unknown;
            message?: unknown;
            data?: { recovery?: { hint?: unknown } };
          };
        }
      | undefined
  )?.error;
  return {
    code: error?.code,
    text: textContent(result),
    message: typeof error?.message === 'string' ? error.message : '',
    hint: typeof error?.data?.recovery?.hint === 'string' ? error.data.recovery.hint : '',
  };
}

/** UTF-8 bytes of both public surfaces of a tool result, measured independently of the server's fitting. */
export function resultBytes(result: { structuredContent?: unknown; content: unknown }): number {
  return new TextEncoder().encode(
    JSON.stringify({ structuredContent: result.structuredContent, content: result.content }),
  ).byteLength;
}

/** Decode CommonMark text, JSON string fences, and usable link/image destinations independently. */
export function decodeParliamentMarkdown(markdown: string) {
  const tokens = new MarkdownIt('commonmark').parse(markdown, {});
  const strings: string[] = [];
  const links: string[] = [];
  const images: string[] = [];
  for (const token of tokens) {
    if (token.type === 'fence' && token.info === 'json') {
      const value: unknown = JSON.parse(token.content);
      if (typeof value !== 'string') throw new Error('Expected a JSON string fence.');
      strings.push(value);
    }
    if (token.type !== 'inline') continue;
    let line = '';
    for (const child of token.children ?? []) {
      if (child.type === 'text' || child.type === 'code_inline') line += child.content;
      if (child.type === 'softbreak' || child.type === 'hardbreak') line += '\n';
      if (child.type === 'link_open') links.push(String(child.attrGet('href') ?? ''));
      if (child.type === 'image') images.push(String(child.attrGet('src') ?? ''));
    }
    strings.push(line);
  }
  return { strings, links, images };
}
