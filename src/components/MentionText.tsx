import React, {useMemo} from 'react';
import {
  BookOpen,
  Calendar,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Map as MapIcon,
  MapPin,
  User,
} from 'lucide-react';
import {
  DossierTarget,
  GrampsNote,
  HistoricMapLayer,
  LifeEvent,
  MediaAttachment,
  Person,
  Place,
  Story,
} from '../types/genealogy';
import {dossierKey, parseDossierText} from '../utils/dossierMentions';

interface MentionTextProps {
  text: string;
  people: Person[];
  places: Place[];
  events: LifeEvent[];
  mediaList?: MediaAttachment[];
  stories?: Story[];
  historicMaps?: HistoricMapLayer[];
  notesCatalog?: GrampsNote[];
  dossierKeys: Set<string>;
  onOpenDossier?: (target: DossierTarget) => void;
  className?: string;
  /** Render safe Markdown (headings, bold, italic, lists, quotes, rules, links). Defaults to true. */
  markdown?: boolean;
}

function isSafeExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function MentionText({
  text,
  people,
  places,
  events,
  mediaList = [],
  stories = [],
  historicMaps = [],
  notesCatalog = [],
  dossierKeys,
  onOpenDossier,
  className,
  markdown = true,
}: MentionTextProps) {
  const personMap = useMemo(() => new Map(people.map((p) => [p.id, p])), [people]);
  const placeMap = useMemo(() => new Map(places.map((p) => [p.id, p])), [places]);
  const eventMap = useMemo(() => new Map(events.map((e) => [e.id, e])), [events]);
  const mediaMap = useMemo(() => new Map(mediaList.map((m) => [m.id, m])), [mediaList]);
  const storyMap = useMemo(() => new Map(stories.map((s) => [s.id, s])), [stories]);
  const mapLayerMap = useMemo(
    () => new Map(historicMaps.map((m) => [m.id, m])),
    [historicMaps]
  );
  const noteMap = useMemo(
    () => new Map(notesCatalog.map((n) => [n.id, n])),
    [notesCatalog]
  );

  const renderMentionChip = (
    kind: DossierTarget['kind'],
    id: string,
    label: string,
    keyStr: string
  ) => {
    const k = dossierKey(kind, id);
    const hasDossier = dossierKeys.has(k);
    const noteObj = kind === 'note' ? noteMap.get(id) : undefined;
    const resolvedLabel =
      kind === 'person'
        ? personMap.get(id)?.fullName || label
        : kind === 'place'
          ? placeMap.get(id)?.name || label
          : kind === 'event'
            ? eventMap.get(id)?.title || label
            : kind === 'media'
              ? mediaMap.get(id)?.title || label
              : kind === 'story'
                ? storyMap.get(id)?.title || label
                : kind === 'note'
                  ? label || noteObj?.grampsId || noteObj?.type || 'Note'
                  : mapLayerMap.get(id)?.title || label;
    const missing =
      (kind === 'person' && !personMap.has(id)) ||
      (kind === 'place' && !placeMap.has(id)) ||
      (kind === 'event' && !eventMap.has(id)) ||
      (kind === 'media' && !mediaMap.has(id)) ||
      (kind === 'story' && !storyMap.has(id)) ||
      (kind === 'map' && !mapLayerMap.has(id)) ||
      (kind === 'note' && !noteMap.has(id));

    const Icon =
      kind === 'person'
        ? User
        : kind === 'place'
          ? MapPin
          : kind === 'event'
            ? Calendar
            : kind === 'media'
              ? ImageIcon
              : kind === 'story'
                ? BookOpen
                : kind === 'note'
                  ? FileText
                  : MapIcon;

    return (
      <button
        key={keyStr}
        type="button"
        onClick={() => onOpenDossier?.({kind, id})}
        className={`inline-flex items-center gap-1 px-1.5 py-0.5 mx-0.5 rounded align-baseline text-[0.92em] font-medium leading-snug transition-colors cursor-pointer ${
          hasDossier
            ? 'bg-[#FAF4E8] border border-[#D4B982] text-[#1B1E23] hover:bg-[#F3E7CE]'
            : missing
              ? 'bg-[#F2F0EA] border border-dashed border-[#C9C4B8] text-[#6B707A] hover:bg-[#E7E4DC]'
              : 'bg-[#EEF2F6] border border-[#C6D2E0] text-[#1E3A5F] hover:bg-[#DCE4EE]'
        }`}
        title={
          hasDossier
            ? `Open ${kind} dossier: ${resolvedLabel}`
            : `Open ${kind} page (no dossier written yet): ${resolvedLabel}`
        }
      >
        <Icon className="w-3 h-3 shrink-0 opacity-75" />
        <span>{resolvedLabel}</span>
        {hasDossier && (
          <span
            className="w-1.5 h-1.5 rounded-full bg-[#B08D57] shrink-0"
            aria-hidden="true"
          />
        )}
      </button>
    );
  };

  /** Safe inline Markdown parser for plain text segments (bold, italic, code, external links). */
  const renderInlineMarkdown = (raw: string, prefix: string): React.ReactNode[] => {
    if (!raw) return [];
    const nodes: React.ReactNode[] = [];
    // Token order: external link, inline code, bold (** or __), italic (* or _)
    const INLINE_RE =
      /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|_([^_\n]+)_/g;
    let last = 0;
    let match: RegExpExecArray | null;
    let idx = 0;
    while ((match = INLINE_RE.exec(raw)) !== null) {
      if (match.index > last) {
        nodes.push(raw.slice(last, match.index));
      }
      const key = `${prefix}-md-${idx++}`;
      if (match[1] !== undefined && match[2] !== undefined) {
        const href = match[2];
        if (isSafeExternalUrl(href)) {
          nodes.push(
            <a
              key={key}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[#1E3A5F] underline decoration-[#B08D57]/70 underline-offset-2 hover:text-[#162C49] inline-flex items-center gap-0.5"
            >
              <span>{match[1]}</span>
              <ExternalLink className="w-2.5 h-2.5 opacity-70 inline shrink-0" />
            </a>
          );
        } else {
          nodes.push(match[0]);
        }
      } else if (match[3] !== undefined) {
        nodes.push(
          <code
            key={key}
            className="px-1 py-0.5 rounded bg-[#F2F0EA] text-[#1B1E23] text-[0.88em] font-mono-nums"
          >
            {match[3]}
          </code>
        );
      } else if (match[4] !== undefined || match[5] !== undefined) {
        nodes.push(
          <strong key={key} className="font-semibold text-[#1B1E23]">
            {renderInlineMarkdown(match[4] ?? match[5], key)}
          </strong>
        );
      } else if (match[6] !== undefined || match[7] !== undefined) {
        nodes.push(
          <em key={key} className="italic">
            {renderInlineMarkdown(match[6] ?? match[7], key)}
          </em>
        );
      }
      last = match.index + match[0].length;
    }
    if (last < raw.length) {
      nodes.push(raw.slice(last));
    }
    return nodes;
  };

  /** Parse a single line for dossier mentions first, then inline Markdown inside plain runs. */
  const renderInlineWithMentions = (line: string, keyPrefix: string): React.ReactNode[] => {
    const segs = parseDossierText(line);
    const out: React.ReactNode[] = [];
    segs.forEach((seg, idx) => {
      if (seg.type === 'mention') {
        out.push(renderMentionChip(seg.kind, seg.id, seg.label, `${keyPrefix}-m-${idx}`));
      } else {
        out.push(...renderInlineMarkdown(seg.text, `${keyPrefix}-t-${idx}`));
      }
    });
    return out;
  };

  const blocks = useMemo(() => {
    if (!markdown || !text) return null;
    const lines = text.replace(/\r\n/g, '\n').split('\n');
    const out: React.ReactNode[] = [];
    let i = 0;
    let bIdx = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      // Blank line
      if (!trimmed) {
        i += 1;
        continue;
      }

      // Horizontal rule
      if (/^([-*_])\1{2,}$/.test(trimmed)) {
        out.push(<hr key={`hr-${bIdx++}`} className="border-0 border-t border-[#E4E1D9] my-3" />);
        i += 1;
        continue;
      }

      // Heading (#, ##, ###, ####)
      const hMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
      if (hMatch) {
        const level = hMatch[1].length;
        const content = renderInlineWithMentions(hMatch[2], `h-${bIdx}`);
        const headingClass =
          level === 1
            ? 'font-display text-xl font-semibold text-[#1B1E23] leading-snug pt-2'
            : level === 2
              ? 'font-display text-lg font-semibold text-[#1B1E23] leading-snug pt-1.5'
              : 'font-display text-[15px] font-semibold text-[#1E3A5F] leading-snug pt-1';
        out.push(
          <div key={`h-${bIdx++}`} className={headingClass}>
            {content}
          </div>
        );
        i += 1;
        continue;
      }

      // Blockquote (consecutive > lines)
      if (/^>\s?/.test(trimmed)) {
        const qLines: string[] = [];
        while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
          qLines.push(lines[i].trim().replace(/^>\s?/, ''));
          i += 1;
        }
        out.push(
          <blockquote
            key={`q-${bIdx++}`}
            className="border-l-2 border-[#B08D57] pl-3.5 py-0.5 italic text-[#4A4F57] bg-[#FAF4E8]/45 rounded-r"
          >
            {qLines.map((ql, qi) => (
              <React.Fragment key={qi}>
                {qi > 0 && <br />}
                {renderInlineWithMentions(ql, `q-${bIdx}-${qi}`)}
              </React.Fragment>
            ))}
          </blockquote>
        );
        continue;
      }

      // Unordered list (consecutive - / * / • items)
      if (/^[-*•]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
          i += 1;
        }
        out.push(
          <ul key={`ul-${bIdx++}`} className="list-disc pl-5 space-y-1 marker:text-[#B08D57]">
            {items.map((it, ii) => (
              <li key={ii}>{renderInlineWithMentions(it, `ul-${bIdx}-${ii}`)}</li>
            ))}
          </ul>
        );
        continue;
      }

      // Ordered list (consecutive 1. / 2. items)
      if (/^\d+\.\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
          items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
          i += 1;
        }
        out.push(
          <ol key={`ol-${bIdx++}`} className="list-decimal pl-5 space-y-1 marker:text-[#8A601E] marker:font-mono-nums">
            {items.map((it, ii) => (
              <li key={ii}>{renderInlineWithMentions(it, `ol-${bIdx}-${ii}`)}</li>
            ))}
          </ol>
        );
        continue;
      }

      // Regular paragraph (merge consecutive non-special lines with <br />)
      const pLines: string[] = [];
      while (i < lines.length) {
        const cur = lines[i].trim();
        if (
          !cur ||
          /^([-*_])\1{2,}$/.test(cur) ||
          /^(#{1,4})\s+/.test(cur) ||
          /^>\s?/.test(cur) ||
          /^[-*•]\s+/.test(cur) ||
          /^\d+\.\s+/.test(cur)
        ) {
          break;
        }
        pLines.push(lines[i]);
        i += 1;
      }
      out.push(
        <p key={`p-${bIdx++}`} className="leading-[1.7]">
          {pLines.map((pl, pi) => (
            <React.Fragment key={pi}>
              {pi > 0 && <br />}
              {renderInlineWithMentions(pl, `p-${bIdx}-${pi}`)}
            </React.Fragment>
          ))}
        </p>
      );
    }
    return out;
  }, [text, markdown, personMap, placeMap, eventMap, mediaMap, storyMap, mapLayerMap, noteMap, dossierKeys, onOpenDossier]);

  if (!markdown) {
    const segments = parseDossierText(text);
    return (
      <div className={className || 'text-[15px] text-[#2A2D34] leading-[1.7] whitespace-pre-wrap'}>
        {segments.map((seg, idx) =>
          seg.type === 'text' ? (
            <span key={`t-${idx}`}>{seg.text}</span>
          ) : (
            renderMentionChip(seg.kind, seg.id, seg.label, `m-${idx}`)
          )
        )}
      </div>
    );
  }

  return (
    <div
      className={
        className
          ? `${className.replace('whitespace-pre-wrap', '')} space-y-2.5`
          : 'text-[15px] text-[#2A2D34] leading-[1.7] space-y-2.5'
      }
    >
      {blocks}
    </div>
  );
}
