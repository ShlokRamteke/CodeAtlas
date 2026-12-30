/**
 * Only allow link targets that cannot execute script. Repository content and
 * model prose are untrusted, so render anything else as plain text.
 */
export function safeHref(raw: string): string | null {
  const href = raw.trim();
  if (!href) return null;
  if (/^(https?:|mailto:)/i.test(href)) return href;
  // Reject any other explicit scheme (javascript:, data:, vbscript:, ...);
  // relative paths and #anchors have no scheme and are safe.
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) return null;
  return href;
}
