/**
 * True for addresses the server must not fetch: anything but http(s), and
 * local, private, link-local and cloud metadata addresses.
 *
 * Checks the address as written; a public name that resolves to a private
 * address is not caught here.
 */
export function isPrivateUrl(urlString: string): boolean {
  let url: URL;
  try {
    url = new URL(urlString);
  } catch {
    return true;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return true;

  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".internal") ||
    hostname.endsWith(".local")
  ) {
    return true;
  }

  // IPv6 (the URL keeps the brackets).
  if (hostname.startsWith("[")) {
    const ip = hostname.slice(1, -1);
    const mapped = ip.match(/^::ffff:(.+)$/);
    if (mapped) {
      const v4 = mapped[1].includes(".") ? mapped[1] : null;
      return v4 ? isPrivateIpv4(v4) : true;
    }
    return (
      ip === "::" ||
      ip === "::1" ||
      /^f[cd][0-9a-f]{2}:/.test(ip) ||
      /^fe[89ab][0-9a-f]:/.test(ip)
    );
  }

  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return isPrivateIpv4(hostname);
  return false;
}

function isPrivateIpv4(ip: string): boolean {
  const [a, b] = ip.split(".").map(Number);
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168)
  );
}
