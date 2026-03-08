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

export function isCouncilPage(url: string, pageTitle?: string | null): boolean {
  try {
    const pathname = new URL(url).pathname.toLowerCase();
    if (URL_PATTERNS.some((pattern) => pattern.test(pathname))) {
      return true;
    }
  } catch {
    // Invalid URL, fall through to title check
  }

  if (pageTitle) {
    return TITLE_KEYWORDS.some((pattern) => pattern.test(pageTitle));
  }

  return false;
}
