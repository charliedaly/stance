function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function parseStreetSignLabel(fullName: string): {
  primary: string;
  secondary?: string;
} {
  const parts = fullName
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length === 0) return {primary: fullName.trim() || 'Location'};
  if (parts.length === 1) return {primary: parts[0]};

  // First part is the street/venue; second part gives compact city/district context
  return {
    primary: parts[0],
    secondary: parts[1],
  };
}

/**
 * Generates HTML for an enamelled heritage street-sign nameplate used inside
 * Leaflet permanent tooltips. All dynamic text is HTML-escaped.
 */
export function buildStreetSignHtml(
  fullName: string,
  variant: 'primary' | 'secondary' = 'primary'
): string {
  const {primary, secondary} = parseStreetSignLabel(fullName);
  const safePrimary = escapeHtml(primary);
  const safeSecondary = secondary ? escapeHtml(secondary) : '';

  const isPrimary = variant === 'primary';
  const cls = isPrimary
    ? 'chronoatlas-street-sign chronoatlas-street-sign--primary'
    : 'chronoatlas-street-sign chronoatlas-street-sign--secondary';

  const rivets = `
    <span class="chronoatlas-sign-rivet chronoatlas-sign-rivet--tl" aria-hidden="true"></span>
    <span class="chronoatlas-sign-rivet chronoatlas-sign-rivet--tr" aria-hidden="true"></span>
    <span class="chronoatlas-sign-rivet chronoatlas-sign-rivet--bl" aria-hidden="true"></span>
    <span class="chronoatlas-sign-rivet chronoatlas-sign-rivet--br" aria-hidden="true"></span>
  `;

  if (isPrimary && safeSecondary) {
    return `<div class="${cls}"><div class="chronoatlas-street-sign__inner">${rivets}<span class="chronoatlas-street-sign__text">${safePrimary}</span><span class="chronoatlas-street-sign__sub">${safeSecondary}</span></div></div>`;
  }

  return `<div class="${cls}"><div class="chronoatlas-street-sign__inner">${rivets}<span class="chronoatlas-street-sign__text">${safePrimary}</span></div></div>`;
}
