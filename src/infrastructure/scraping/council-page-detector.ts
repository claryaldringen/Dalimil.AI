const URL_PATTERNS = [
  /zastupitelstv/i,
  /samosprav/i,
  /organy[._-]obce/i,
  /vedeni[._-]obce/i,
  /rada[._-]obce/i,
  /clenove[._-]zastupitelstv/i,
  /obecni[._-]rada/i,
  /zastupitele/i,
];

const TITLE_KEYWORDS = [
  /zastupitelstv/i,
  /samospráv/i,
  /vedení obce/i,
  /rada obce/i,
  /obecní rada/i,
  /členové zastupitelstv/i,
];

/**
 * Pages of the council's meetings – minutes, resolutions, programmes,
 * invitations – name the council in their address too, one page per meeting,
 * but say what was decided, not who sits on the council.
 */
const MEETING_RECORD =
  /zapis|usnesen|zasedani|jednani|program|pozvank|vypis|hlasovani|terminy/;

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();

/** Whether the page is likely to list the members of the council. */
export function isCouncilPage(url: string, pageTitle?: string | null): boolean {
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    if (MEETING_RECORD.test(plain(decodeURIComponent(pathname)))) return false;
    if (URL_PATTERNS.some((pattern) => pattern.test(pathname))) {
      return true;
    }
  } catch {
    // Invalid URL, fall through to title check
  }

  if (pageTitle && !MEETING_RECORD.test(plain(pageTitle))) {
    return TITLE_KEYWORDS.some((pattern) => pattern.test(pageTitle));
  }

  return false;
}
