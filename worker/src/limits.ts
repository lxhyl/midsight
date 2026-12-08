// Who a rate limit counts, and which requests the Worker refuses outright.

/** The client a rate limit counts: an IPv4 address, or the /64 an IPv6
 * address is in, since one host usually holds a whole /64. */
export function clientKey(ip: string | null): string {
  if (!ip) return "unknown";
  if (!ip.includes(":") || ip.includes(".")) return ip; // IPv4, or IPv4 inside IPv6
  const [head, tail] = ip.split("::");
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const groups = tail === undefined ? h : [...h, ...Array<string>(Math.max(0, 8 - h.length - t.length)).fill("0"), ...t];
  return (
    groups
      .slice(0, 4)
      .map((g) => (parseInt(g, 16) || 0).toString(16))
      .join(":") + "::/64"
  );
}

/** A request a web page made. The app never sends these headers; a page
 * that posts to the API (even without reading the answer) always does. */
export function fromBrowser(request: Request): boolean {
  const h = request.headers;
  return h.has("origin") || h.has("sec-fetch-mode") || h.has("sec-fetch-site");
}

/** The media type of a request body, without parameters. */
export function mediaType(request: Request): string {
  return (request.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
}
