import type {EventType} from '../types/genealogy';

export interface EventTypeMeta {
  type: EventType;
  label: string;
  shortLabel: string;
  accent: string;
  /** Inner crisp SVG icon rendered inside a 16x16 viewBox */
  svgInner: string;
}

export const EVENT_TYPE_META: Record<EventType, EventTypeMeta> = {
  birth: {
    type: 'birth',
    label: 'Birth',
    shortLabel: 'B',
    accent: '#2B6247',
    svgInner:
      '<path d="M8 2.2l1.6 3.5 3.8.5-2.8 2.6.7 3.7L8 10.7 4.7 12.5l.7-3.7-2.8-2.6 3.8-.5L8 2.2z" fill="currentColor"/>',
  },
  baptism: {
    type: 'baptism',
    label: 'Baptism',
    shortLabel: 'Bp',
    accent: '#2A6B78',
    svgInner:
      '<path d="M8 2.4C6.1 5.1 4.2 7.2 4.2 9.5a3.8 3.8 0 007.6 0c0-2.3-1.9-4.4-3.8-7.1z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>',
  },
  education: {
    type: 'education',
    label: 'Education',
    shortLabel: 'Ed',
    accent: '#554073',
    svgInner:
      '<path d="M1.8 6.5L8 3.5l6.2 3L8 9.5l-6.2-3z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M4.2 7.9v3.2c0 .9 1.7 1.9 3.8 1.9s3.8-1 3.8-1.9V7.9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
  },
  residence: {
    type: 'residence',
    label: 'Residence',
    shortLabel: 'R',
    accent: '#1E3A5F',
    svgInner:
      '<path d="M2.5 7.4L8 2.8l5.5 4.6" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><path d="M4.2 6.6v6.2h7.6V6.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
  },
  marriage: {
    type: 'marriage',
    label: 'Marriage',
    shortLabel: 'M',
    accent: '#8C3B3B',
    svgInner:
      '<circle cx="6.2" cy="8.4" r="3.3" fill="none" stroke="currentColor" stroke-width="1.4"/><circle cx="9.8" cy="8.4" r="3.3" fill="none" stroke="currentColor" stroke-width="1.4"/>',
  },
  occupation: {
    type: 'occupation',
    label: 'Occupation',
    shortLabel: 'O',
    accent: '#8A601E',
    svgInner:
      '<rect x="2.6" y="5.6" width="10.8" height="7.2" rx="1.2" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.8 5.6V4.2c0-.6.4-1 1-1h2.4c.6 0 1 .4 1 1v1.4" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M2.6 8.8h10.8" stroke="currentColor" stroke-width="1.2"/>',
  },
  census: {
    type: 'census',
    label: 'Census',
    shortLabel: 'C',
    accent: '#4F5A66',
    svgInner:
      '<rect x="3.2" y="2.4" width="9.6" height="11.2" rx="1" fill="none" stroke="currentColor" stroke-width="1.4"/><path d="M5.4 5.6h5.2M5.4 8h5.2M5.4 10.4h3.2" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
  },
  travel: {
    type: 'travel',
    label: 'Travel',
    shortLabel: 'T',
    accent: '#2A6B78',
    svgInner:
      '<circle cx="8" cy="8" r="5.4" fill="none" stroke="currentColor" stroke-width="1.35"/><path d="M10.4 5.6L8.9 9 5.6 10.4 7.1 7l3.3-1.4z" fill="currentColor"/>',
  },
  military: {
    type: 'military',
    label: 'Military',
    shortLabel: 'Mi',
    accent: '#634338',
    svgInner:
      '<path d="M8 2.4l4.8 1.8v4c0 2.9-2.1 4.6-4.8 5.5-2.7-.9-4.8-2.6-4.8-5.5v-4L8 2.4z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/>',
  },
  death: {
    type: 'death',
    label: 'Death',
    shortLabel: 'D',
    accent: '#30343B',
    svgInner:
      '<path d="M8 2.6v10.8M4.6 6.1h6.8" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
  },
  burial: {
    type: 'burial',
    label: 'Burial',
    shortLabel: 'Bu',
    accent: '#595E66',
    svgInner:
      '<path d="M4.2 13V7.2a3.8 3.8 0 017.6 0V13H4.2z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/><path d="M2.5 13h11" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
  },
  other: {
    type: 'other',
    label: 'Event',
    shortLabel: 'E',
    accent: '#5C616B',
    svgInner: '<circle cx="8" cy="8" r="2.8" fill="currentColor"/>',
  },
};

export const EVENT_TYPE_LIST: EventType[] = [
  'birth',
  'baptism',
  'education',
  'residence',
  'marriage',
  'occupation',
  'census',
  'travel',
  'military',
  'death',
  'burial',
  'other',
];

export const PERSON_PALETTE = [
  '#1E3A5F', // Prussian lapis
  '#8C3B3B', // Oxide crimson
  '#2B6247', // Veridian forest
  '#8A601E', // Ochre brass
  '#554073', // Muted plum
  '#2A6B78', // Teal slate
  '#6B4A35', // Umber
  '#3E5470', // Slate blue
];

export function parseDateToDecimalYear(dateStr?: string): number | null {
  if (!dateStr) return null;
  const trimmed = dateStr.trim();
  const match = trimmed.match(/^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?/);
  if (!match) return null;
  const year = parseInt(match[1], 10);
  const month = match[2] ? parseInt(match[2], 10) : 1;
  const day = match[3] ? parseInt(match[3], 10) : 1;
  if (Number.isNaN(year)) return null;
  const clampedMonth = Math.min(12, Math.max(1, month));
  const clampedDay = Math.min(31, Math.max(1, day));
  return year + (clampedMonth - 1) / 12 + (clampedDay - 1) / 365;
}

export function formatEventDate(startDate: string, endDate?: string): string {
  const fmtSingle = (raw: string) => {
    const match = raw.trim().match(/^(\d{4})(?:-(\d{1,2}))?(?:-(\d{1,2}))?$/);
    if (!match) return raw;
    const months = [
      'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
      'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
    ];
    const y = match[1];
    if (!match[2]) return y;
    const m = months[Math.min(11, Math.max(0, parseInt(match[2], 10) - 1))];
    if (!match[3]) return `${m} ${y}`;
    return `${parseInt(match[3], 10)} ${m} ${y}`;
  };
  if (endDate && endDate.trim() && endDate.trim() !== startDate.trim()) {
    return `${fmtSingle(startDate)} – ${fmtSingle(endDate)}`;
  }
  return fmtSingle(startDate);
}

export function extractYear(dateStr?: string): number | null {
  if (!dateStr) return null;
  const match = dateStr.trim().match(/(\d{4})/);
  return match ? parseInt(match[1], 10) : null;
}

export function hasKnownYear(year?: number | null): year is number {
  return typeof year === 'number' && Number.isFinite(year) && year > 0;
}

export function formatLifeYears(
  birthYear?: number | null,
  deathYear?: number | null,
  opts?: {unknownDeath?: string; unknownBoth?: string; separator?: string}
): string {
  const b = hasKnownYear(birthYear);
  const d = hasKnownYear(deathYear);
  const sep = opts?.separator ?? '–';
  if (b && d) return `${birthYear}${sep}${deathYear}`;
  if (b) return opts?.unknownDeath ? `${birthYear}${sep}${opts.unknownDeath}` : `${birthYear}`;
  if (d) return `?${sep}${deathYear}`;
  return opts?.unknownBoth ?? '';
}
