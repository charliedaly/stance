import type {HistoricalMilestone} from '../types/genealogy';

export const WIKIPEDIA_HISTORY_PRESETS = [
  {label: 'History of Cork', title: 'History of Cork'},
  {label: 'Timeline of Irish history', title: 'Timeline of Irish history'},
  {label: 'Irish War of Independence', title: 'Timeline of the Irish War of Independence'},
  {label: 'Irish Civil War', title: 'Timeline of the Irish Civil War'},
] as const;

export interface WikipediaCandidateEvent {
  tempId: string;
  year: number;
  shortLabel: string;
  label: string;
  category: HistoricalMilestone['category'];
  description: string;
}

export interface WikipediaFetchResult {
  pageTitle: string;
  pageUrl: string;
  events: WikipediaCandidateEvent[];
}

export class WikipediaNotFoundError extends Error {
  suggestions: string[];
  constructor(message: string, suggestions: string[] = []) {
    super(message);
    this.name = 'WikipediaNotFoundError';
    this.suggestions = suggestions;
  }
}

const SKIP_SECTIONS = new Set([
  'see also',
  'references',
  'external links',
  'notes',
  'bibliography',
  'further reading',
  'sources',
  'footnotes',
]);

const MONTH_PATTERN =
  '(?:January|February|March|April|May|June|July|August|September|October|November|December)';
const BARE_DATE_RE = new RegExp(
  `^(?:\\d{1,2}(?:[–\\-]\\d{1,2})?\\s+${MONTH_PATTERN}|${MONTH_PATTERN}\\s+\\d{1,2}(?:[–\\-]\\d{1,2})?)(?:,?\\s*(?:1\\d{3}|20[0-2]\\d))?\\s*[:–—\\-]?$`,
  'i'
);
const LEADING_DAY_MONTH_RE = new RegExp(
  `^(\\d{1,2}(?:[–\\-]\\d{1,2})?\\s+${MONTH_PATTERN}|${MONTH_PATTERN}\\s+\\d{1,2}(?:[–\\-]\\d{1,2})?)(?:,?\\s*(?:1\\d{3}|20[0-2]\\d))?\\s*[:–—\\-]\\s+(.+)$`,
  'i'
);
const TABLE_ATTR_PREFIX_RE =
  /^(?:[^|[\]{}]*\b(?:rowspan|colspan|valign|align|style|class|scope|width|bgcolor|data-[a-z-]+)\s*=[^|[\]{}]*)\|([\s\S]*)$/i;

/**
 * Accepts either a plain article title ("History of Cork") or an English Wikipedia URL
 * and returns a clean article title string.
 */
export function extractWikipediaTitle(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname.endsWith('wikipedia.org') && parsed.pathname.includes('/wiki/')) {
        const rawSlug = parsed.pathname.split('/wiki/')[1] || '';
        return decodeURIComponent(rawSlug.split('#')[0]).replace(/_/g, ' ').trim();
      }
    } catch {
      // Fall through to plain title
    }
  }
  return trimmed.replace(/_/g, ' ');
}

function stripNoise(raw: string): string {
  return raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref\b[^>]*\/>/gi, '')
    .replace(/<ref\b[^>]*>[\s\S]*?<\/ref>/gi, '');
}

function cleanWikitextFragment(raw: string): string {
  let s = stripNoise(raw);
  // Unwrap common safe inline templates before stripping remaining braces
  s = s.replace(/\{\{(?:circa|c\.)\|([^}|]+)[^}]*\}\}/gi, 'c. $1');
  s = s.replace(/\{\{(?:nowrap|small|lang\|[a-z-]+)\|([^}|]+)\}\}/gi, '$1');
  s = s.replace(/\{\{(?:sfn|efn|cn|citation needed|cite[^}]*|harvnb[^}]*|refn[^}]*|rp[^}]*)\}\}/gi, '');
  // Repeatedly strip simple nested templates (e.g. citations)
  for (let i = 0; i < 4; i++) {
    const next = s.replace(/\{\{[^{}]*\}\}/g, '');
    if (next === s) break;
    s = next;
  }
  // Remove File/Image/Category wikilinks
  s = s.replace(/\[\[(?:File|Image|Category):[^\]]*\]\]/gi, '');
  // Unwrap wikilinks [[Target|Display]] -> Display, [[Target]] -> Target
  s = s.replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g, '$1');
  s = s.replace(/\[\[([^\]]+)\]\]/g, '$1');
  // Remove external bare links [https://... text] -> text
  s = s.replace(/\[https?:\/\/[^\s\]]+\s+([^\]]+)\]/gi, '$1');
  s = s.replace(/\[https?:\/\/[^\s\]]+\]/gi, '');
  // Strip wiki emphasis and HTML tags
  s = s.replace(/'{2,5}/g, '');
  s = s.replace(/&nbsp;/gi, ' ');
  s = s.replace(/&ndash;|&mdash;/gi, '–');
  s = s.replace(/&amp;/gi, '&');
  s = s.replace(/<br\s*\/?>/gi, ' ');
  s = s.replace(/<[^>]+>/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

/**
 * Splits a wikitable row string on `||` only at top-level bracket depth
 * (so `[[Target|Display]]` and `{{template|a||b}}` are preserved).
 */
function splitTableRowCells(rowContent: string): string[] {
  const cells: string[] = [];
  let buf = '';
  let linkDepth = 0;
  let tplDepth = 0;
  for (let i = 0; i < rowContent.length; i++) {
    const ch = rowContent[i];
    const next = rowContent[i + 1];
    if (ch === '[' && next === '[') {
      linkDepth += 1;
      buf += '[[';
      i += 1;
      continue;
    }
    if (ch === ']' && next === ']' && linkDepth > 0) {
      linkDepth -= 1;
      buf += ']]';
      i += 1;
      continue;
    }
    if (ch === '{' && next === '{') {
      tplDepth += 1;
      buf += '{{';
      i += 1;
      continue;
    }
    if (ch === '}' && next === '}' && tplDepth > 0) {
      tplDepth -= 1;
      buf += '}}';
      i += 1;
      continue;
    }
    if (linkDepth === 0 && tplDepth === 0 && ch === '|' && next === '|') {
      cells.push(buf);
      buf = '';
      i += 1;
      continue;
    }
    buf += ch;
  }
  cells.push(buf);
  return cells;
}

interface ParsedTableCell {
  text: string;
  rowspan: number;
}

function parseTableCell(rawCell: string): ParsedTableCell {
  let inner = rawCell.trim();
  let rowspan = 1;
  const attrMatch = inner.match(TABLE_ATTR_PREFIX_RE);
  if (attrMatch) {
    const attrs = inner.slice(0, inner.length - attrMatch[1].length - 1);
    const rsMatch = attrs.match(/\browspan\s*=\s*["']?(\d+)/i);
    if (rsMatch) {
      rowspan = Math.max(1, parseInt(rsMatch[1], 10));
    }
    inner = attrMatch[1];
  }
  return {
    text: cleanWikitextFragment(inner),
    rowspan,
  };
}

function extractYearFromCellText(text: string): number | null {
  if (!text) return null;
  // Skip BCE / BC dates so prehistoric rows are ignored
  if (/\b(?:BC|BCE)\b/i.test(text)) return null;
  const m = text.match(/\b(1\d{3}|20[0-2]\d)\b/);
  return m ? parseInt(m[1], 10) : null;
}

function inferCategory(text: string): HistoricalMilestone['category'] {
  const lower = text.toLowerCase();
  if (
    /\b(war|burning|burn|burned|burnt|rising|rebellion|treaty|killed|assassinated|sunk|sinking|torpedo|battle|riot|siege|raid|attack|strike|famine|fire|executed|ambush|military|army|ira|troops|revolt|civil war|revolution|conflict|explosion|bomb)\b/.test(
      lower
    )
  ) {
    return 'conflict';
  }
  if (
    /\b(rail|railway|train|bridge|tram|tramway|harbour|harbor|port|ship|titanic|lusitania|station|road|streetcar|airport|ferry|canal|tunnel|voyage|steamship|quay|dock|dockyard)\b/.test(
      lower
    )
  ) {
    return 'transport';
  }
  if (
    /\b(cathedral|church|chapel|abbey|university|college|school|opera|exhibition|library|museum|theatre|theater|gallery|festival|newspaper|pub|brewery|cinema|music|art|sport|gaa|football|hurling|park)\b/.test(
      lower
    )
  ) {
    return 'culture';
  }
  if (
    /\b(observatory|hospital|infirmary|telegraph|telephone|electric|electricity|power|gasworks|waterworks|patent|science|radio|broadcast|factory|mill|industry|manufacture|shipbuilding)\b/.test(
      lower
    )
  ) {
    return 'science';
  }
  return 'civic';
}

function makeShortLabel(text: string): string {
  const cleaned = text.replace(/[.!?]+$/, '').trim();
  if (cleaned.length <= 24) return cleaned;
  const slice = cleaned.slice(0, 24);
  const lastSpace = slice.lastIndexOf(' ');
  return (lastSpace > 12 ? slice.slice(0, lastSpace) : slice).replace(/[,;:\-–]+$/, '').trim();
}

function makeLabel(text: string): string {
  // Prefer the first clause or sentence up to ~88 chars
  const firstSent = text.split(/(?<=[.!?])\s+/)[0] || text;
  const cleaned = firstSent.replace(/[.]+$/, '').trim();
  if (cleaned.length <= 88) return cleaned;
  const slice = cleaned.slice(0, 88);
  const lastSpace = slice.lastIndexOf(' ');
  return `${(lastSpace > 40 ? slice.slice(0, lastSpace) : slice).replace(/[,;:\-–]+$/, '').trim()}…`;
}

export function parseWikipediaWikitext(wikitext: string): WikipediaCandidateEvent[] {
  const lines = stripNoise(wikitext).split(/\r?\n/);
  const results: WikipediaCandidateEvent[] = [];
  const seen = new Set<string>();
  let inSkippedSection = false;
  let activeYear: number | null = null;
  let activeDateLabel = '';
  let counter = 0;

  // Wikitable parsing state
  let tableDepth = 0;
  let currentRowCells: string[] = [];
  let rowspanYear: number | null = null;
  let rowspanYearRemaining = 0;
  let rowspanDate = '';
  let rowspanDateRemaining = 0;

  const pushCandidate = (year: number, bodyRaw: string, datePrefix?: string) => {
    if (year < 1000 || year > 2030) return;
    const body = bodyRaw
      .replace(/^[\s\-–—:,.;()]+/, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (body.length < 8) return;

    const label = makeLabel(body);
    const shortLabel = makeShortLabel(label);
    const fullDescription = datePrefix ? `${datePrefix} — ${body}` : body;
    const description =
      fullDescription.length > 280 ? `${fullDescription.slice(0, 277).trim()}…` : fullDescription;
    const dedupeKey = `${year}|${label.toLowerCase().slice(0, 36)}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    counter += 1;
    results.push({
      tempId: `wp-${year}-${counter}`,
      year,
      shortLabel,
      label,
      category: inferCategory(body),
      description,
    });
  };

  const flushTableRow = () => {
    if (currentRowCells.length === 0) return;
    const rawCells = currentRowCells;
    currentRowCells = [];

    const parsedCells = rawCells.map(parseTableCell);
    if (parsedCells.length === 0) return;

    let year: number | null = null;
    let dateText = '';
    let restStart = 0;

    if (rowspanYearRemaining > 0 && rowspanYear !== null) {
      // Year column is carried over from an earlier row's rowspan
      year = rowspanYear;
      rowspanYearRemaining -= 1;
      if (rowspanYearRemaining === 0) rowspanYear = null;

      if (rowspanDateRemaining > 0 && rowspanDate) {
        dateText = rowspanDate;
        rowspanDateRemaining -= 1;
        if (rowspanDateRemaining === 0) rowspanDate = '';
        restStart = 0;
      } else if (parsedCells.length >= 2 && BARE_DATE_RE.test(parsedCells[0].text)) {
        dateText = parsedCells[0].text.replace(/:$/, '').trim();
        if (parsedCells[0].rowspan > 1) {
          rowspanDate = dateText;
          rowspanDateRemaining = parsedCells[0].rowspan - 1;
        }
        restStart = 1;
      } else {
        restStart = 0;
      }
    } else {
      // Fresh row: inspect first cell for a year
      const firstCell = parsedCells[0];
      const extractedYear = extractYearFromCellText(firstCell.text);
      if (extractedYear === null || firstCell.text.length > 40) {
        // Not a year-first timeline row (skip header/population/non-timeline rows)
        if (firstCell.rowspan > 1) {
          rowspanYear = null;
          rowspanYearRemaining = 0;
        }
        return;
      }
      year = extractedYear;
      if (firstCell.rowspan > 1) {
        rowspanYear = year;
        rowspanYearRemaining = firstCell.rowspan - 1;
      }
      if (parsedCells.length >= 3) {
        const secondCell = parsedCells[1];
        if (secondCell.text && (BARE_DATE_RE.test(secondCell.text) || secondCell.text.length <= 24)) {
          dateText = secondCell.text.replace(/:$/, '').trim();
          if (secondCell.rowspan > 1) {
            rowspanDate = dateText;
            rowspanDateRemaining = secondCell.rowspan - 1;
          }
          restStart = 2;
        } else {
          restStart = 1;
        }
      } else {
        restStart = 1;
      }
    }

    if (year === null) return;
    const candidateBody = parsedCells
      .slice(restStart)
      .map((c) => c.text)
      .filter((t) => t.length > 0)
      .join(' ')
      .trim();

    if (candidateBody.length >= 8) {
      pushCandidate(year, candidateBody, dateText || undefined);
    }
  };

  const resetTableState = () => {
    currentRowCells = [];
    rowspanYear = null;
    rowspanYearRemaining = 0;
    rowspanDate = '';
    rowspanDateRemaining = 0;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    // Detect headings (== Section ==)
    const headingMatch = line.match(/^(={2,5})\s*(.+?)\s*\1$/);
    if (headingMatch) {
      if (tableDepth > 0) {
        flushTableRow();
        resetTableState();
        tableDepth = 0;
      }
      const headingText = cleanWikitextFragment(headingMatch[2]);
      const headingLower = headingText.toLowerCase();
      inSkippedSection = SKIP_SECTIONS.has(headingLower);
      const yrMatches = headingText.match(/\b(1\d{3}|20[0-2]\d)\b/g);
      // Treat exact year or month-year headings (e.g. "=== 1920 ===" or "=== January 1920 ===") as activeYear
      activeYear = yrMatches && yrMatches.length === 1 ? parseInt(yrMatches[0], 10) : null;
      activeDateLabel = '';
      continue;
    }

    if (inSkippedSection) continue;

    // Wikitable boundaries
    if (line.startsWith('{|')) {
      tableDepth += 1;
      if (tableDepth === 1) resetTableState();
      continue;
    }
    if (line.startsWith('|}')) {
      if (tableDepth === 1) {
        flushTableRow();
        resetTableState();
      }
      tableDepth = Math.max(0, tableDepth - 1);
      continue;
    }

    if (tableDepth > 0) {
      if (tableDepth > 1) continue; // Skip nested tables
      if (line.startsWith('|-')) {
        flushTableRow();
        continue;
      }
      if (line.startsWith('!') || line.startsWith('|+')) {
        // Header or table caption
        continue;
      }
      if (line.startsWith('|')) {
        const afterPipe = line.slice(1);
        currentRowCells.push(...splitTableRowCells(afterPipe));
        continue;
      }
      // Continuation line of the previous table cell
      if (currentRowCells.length > 0) {
        currentRowCells[currentRowCells.length - 1] += ` ${line}`;
      }
      continue;
    }

    if (line.startsWith('*')) {
      const isNested = line.startsWith('**');
      const cleaned = cleanWikitextFragment(line.replace(/^\*+\s*/, ''));
      if (!cleaned) continue;

      // Remember bare date sub-bullets (e.g. "*21 January:" or "*17 May 1919:" or "*1 August –")
      if (!isNested && BARE_DATE_RE.test(cleaned)) {
        activeDateLabel = cleaned.replace(/[:–—\-\s]+$/, '').trim();
        continue;
      }
      if (!isNested) {
        activeDateLabel = '';
      }

      // Pattern 1: "1849 – Event..." / "c. 1849: Event..." / "1849–1851 – Event..."
      const startYearMatch = cleaned.match(
        /^(?:c\.?\s*|circa\s*|around\s*)?(1\d{3}|20[0-2]\d)(?:\s*[–\-/]\s*(?:1\d{3}|20[0-2]\d|\d{2}))?\s*[–—:\-,]?\s+(.+)$/i
      );
      if (startYearMatch) {
        const y = parseInt(startYearMatch[1], 10);
        const body = startYearMatch[2];
        if (body.length >= 8) {
          pushCandidate(y, body);
        }
        continue;
      }

      // Pattern 2: "11 December 1920 – Event..." or "December 11, 1920 – Event..."
      const fullDateMatch = cleaned.match(
        new RegExp(
          `^(?:\\d{1,2}\\s+)?${MONTH_PATTERN}\\s+(?:\\d{1,2},?\\s+)?(1\\d{3}|20[0-2]\\d)\\s*[–—:\\-,]?\\s+(.+)$`,
          'i'
        )
      );
      if (fullDateMatch) {
        pushCandidate(parseInt(fullDateMatch[1], 10), fullDateMatch[2]);
        continue;
      }

      // Pattern 3: Bullet inside a year or month-year heading
      if (activeYear) {
        const dmMatch = cleaned.match(LEADING_DAY_MONTH_RE);
        if (dmMatch && dmMatch[2].length >= 8) {
          pushCandidate(activeYear, dmMatch[2], dmMatch[1].trim());
        } else {
          pushCandidate(activeYear, cleaned, isNested && activeDateLabel ? activeDateLabel : undefined);
        }
      }
      continue;
    }

    // Also pick up simple prose sentences inside history articles that contain a clear 4-digit year
    if (!line.startsWith('|') && !line.startsWith('{{') && !line.startsWith(':') && !line.startsWith('!')) {
      const cleaned = cleanWikitextFragment(line);
      if (cleaned.length < 30) continue;
      const sentences = cleaned.split(/(?<=[.!?])\s+/);
      for (const sent of sentences) {
        const m = sent.match(/\b(1[6-9]\d{2}|20[0-2]\d)\b/);
        if (m && sent.length >= 28 && sent.length <= 360) {
          pushCandidate(parseInt(m[1], 10), sent);
        }
      }
    }
  }

  if (tableDepth > 0) {
    flushTableRow();
  }

  return results.sort((a, b) => a.year - b.year || a.label.localeCompare(b.label));
}

export async function searchWikipediaTitles(query: string): Promise<string[]> {
  const cleaned = query.trim();
  if (!cleaned) return [];
  try {
    const endpoint = new URL('https://en.wikipedia.org/w/api.php');
    endpoint.searchParams.set('action', 'query');
    endpoint.searchParams.set('list', 'search');
    endpoint.searchParams.set('srnamespace', '0');
    endpoint.searchParams.set('srlimit', '5');
    endpoint.searchParams.set('srsearch', cleaned);
    endpoint.searchParams.set('format', 'json');
    endpoint.searchParams.set('origin', '*');
    const res = await fetch(endpoint.toString());
    if (!res.ok) return [];
    const data = (await res.json()) as {
      query?: {search?: Array<{title?: string}>};
    };
    return (data.query?.search || [])
      .map((item) => item.title?.trim() || '')
      .filter(Boolean);
  } catch {
    return [];
  }
}

export async function fetchWikipediaHistoryEvents(
  titleOrUrl: string
): Promise<WikipediaFetchResult> {
  const title = extractWikipediaTitle(titleOrUrl);
  if (!title) {
    throw new Error('Enter a Wikipedia page title or URL.');
  }

  const endpoint = new URL('https://en.wikipedia.org/w/api.php');
  endpoint.searchParams.set('action', 'query');
  endpoint.searchParams.set('prop', 'revisions');
  endpoint.searchParams.set('rvprop', 'content');
  endpoint.searchParams.set('rvslots', 'main');
  endpoint.searchParams.set('format', 'json');
  endpoint.searchParams.set('formatversion', '2');
  endpoint.searchParams.set('redirects', '1');
  endpoint.searchParams.set('titles', title);
  endpoint.searchParams.set('origin', '*');

  const res = await fetch(endpoint.toString());
  if (!res.ok) {
    throw new Error(`Wikipedia request failed (${res.status}).`);
  }
  const data = (await res.json()) as {
    query?: {
      pages?: Array<{
        title?: string;
        missing?: boolean;
        revisions?: Array<{
          slots?: {main?: {content?: string}};
          content?: string;
        }>;
      }>;
    };
  };

  const page = data.query?.pages?.[0];
  if (!page || page.missing) {
    const rawSuggestions = await searchWikipediaTitles(title);
    // For "Timeline of Cork" / similar Cork queries, always offer "History of Cork" if missing
    const suggestions =
      /\bcork\b/i.test(title) && !rawSuggestions.includes('History of Cork')
        ? ['History of Cork', ...rawSuggestions.slice(0, 4)]
        : rawSuggestions;
    throw new WikipediaNotFoundError(
      `Wikipedia page “${title}” does not exist.`,
      suggestions
    );
  }
  const content =
    page.revisions?.[0]?.slots?.main?.content ||
    page.revisions?.[0]?.content ||
    '';
  if (!content) {
    throw new Error(`No readable article text found for “${page.title || title}”.`);
  }

  const pageTitle = page.title || title;
  const pageUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(
    pageTitle.replace(/ /g, '_')
  )}`;
  const events = parseWikipediaWikitext(content);

  return {pageTitle, pageUrl, events};
}
