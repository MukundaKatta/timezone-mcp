#!/usr/bin/env node
/**
 * timezone MCP server. Three tools: `convert`, `offset`, `list`.
 *
 * Backed by Node's built-in `Intl.DateTimeFormat` IANA tz database — no
 * external deps. `list` returns every IANA zone name the runtime knows.
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

const VERSION = '0.1.0';

function assertValidZone(zone: string): void {
  // Intl.DateTimeFormat throws RangeError on unknown zone.
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
  } catch {
    throw new Error('unknown timezone: ' + zone);
  }
}

/**
 * Render an ISO 8601 instant as a wall-clock string for the given timezone.
 * Output includes the numeric offset (e.g. `2024-01-15T07:34:56-05:00`).
 */
export function convert(isoInstant: string, zone: string): {
  zone: string;
  iso: string;
  wallclock: string;
  offset: string;
} {
  assertValidZone(zone);
  const d = new Date(isoInstant);
  if (Number.isNaN(d.getTime())) throw new Error('invalid ISO instant: ' + isoInstant);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  const off = offsetFor(d, zone);
  const offStr =
    (off >= 0 ? '+' : '-') +
    String(Math.floor(Math.abs(off) / 60)).padStart(2, '0') +
    ':' +
    String(Math.abs(off) % 60).padStart(2, '0');
  const hour = map.hour === '24' ? '00' : map.hour; // Intl quirk on some hosts
  const wall = `${map.year}-${map.month}-${map.day}T${hour}:${map.minute}:${map.second}${offStr}`;
  return { zone, iso: d.toISOString(), wallclock: wall, offset: offStr };
}

/**
 * Offset in minutes for `instant` in `zone`. Positive means east of UTC.
 * Computed by formatting the instant in the zone and comparing back to UTC.
 */
export function offsetFor(instant: Date, zone: string): number {
  assertValidZone(zone);
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(instant);
  const map: Record<string, number> = {};
  for (const p of parts) if (p.type !== 'literal') map[p.type] = Number(p.value);
  const asUTC = Date.UTC(
    map.year,
    map.month - 1,
    map.day,
    map.hour === 24 ? 0 : map.hour,
    map.minute,
    map.second,
  );
  return Math.round((asUTC - instant.getTime()) / 60_000);
}

export function listZones(): string[] {
  // Intl.supportedValuesOf is available in Node 18.13+. It returns canonical
  // IANA names; "UTC" is reported as "Etc/UTC" so we add the bare alias.
  const fn = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf;
  const raw = typeof fn === 'function' ? fn('timeZone') : [];
  const set = new Set<string>(raw);
  set.add('UTC');
  return Array.from(set).sort();
}

const server = new Server({ name: 'timezone', version: VERSION }, { capabilities: { tools: {} } });

const TOOLS = [
  {
    name: 'convert',
    description: 'Convert an ISO 8601 UTC instant to wall-clock time in the given IANA timezone.',
    inputSchema: {
      type: 'object',
      properties: {
        iso: { type: 'string', description: 'ISO 8601 timestamp (UTC).' },
        zone: { type: 'string', description: 'IANA tz name, e.g. "America/Los_Angeles".' },
      },
      required: ['iso', 'zone'],
    },
  },
  {
    name: 'offset',
    description: 'Return the UTC offset (in minutes and as ±HH:MM) for an instant in the given zone.',
    inputSchema: {
      type: 'object',
      properties: {
        iso: { type: 'string', description: 'ISO 8601 instant. Defaults to now.' },
        zone: { type: 'string' },
      },
      required: ['zone'],
    },
  },
  {
    name: 'list',
    description: 'List every IANA timezone the runtime knows about.',
    inputSchema: { type: 'object', properties: {} },
  },
] as const;

server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: TOOLS }));

server.setRequestHandler(CallToolRequestSchema, async (req) => {
  const { name, arguments: args } = req.params;
  try {
    if (name === 'convert') {
      const a = args as unknown as { iso: string; zone: string };
      return jsonResult(convert(a.iso, a.zone));
    }
    if (name === 'offset') {
      const a = args as unknown as { iso?: string; zone: string };
      const d = a.iso ? new Date(a.iso) : new Date();
      if (Number.isNaN(d.getTime())) return errorResult('invalid iso: ' + a.iso);
      const mins = offsetFor(d, a.zone);
      const sign = mins >= 0 ? '+' : '-';
      const hh = String(Math.floor(Math.abs(mins) / 60)).padStart(2, '0');
      const mm = String(Math.abs(mins) % 60).padStart(2, '0');
      return jsonResult({ zone: a.zone, iso: d.toISOString(), offset_minutes: mins, offset: `${sign}${hh}:${mm}` });
    }
    if (name === 'list') {
      const zones = listZones();
      return jsonResult({ count: zones.length, zones });
    }
    return errorResult('unknown tool: ' + name);
  } catch (err) {
    return errorResult('timezone tool failed: ' + (err as Error).message);
  }
});

function jsonResult(value: unknown) {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}
function errorResult(message: string) {
  return { isError: true, content: [{ type: 'text', text: message }] };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const transport = new StdioServerTransport();
  await server.connect(transport);
  process.stderr.write(`timezone MCP server v${VERSION} ready on stdio\n`);
}
