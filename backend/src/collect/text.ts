// Text from other sites is untrusted: it can be megabytes long, hold broken tags, or be cut in the middle of an emoji.
// Every adapter cleans and shortens it here. PostgreSQL refuses a lone surrogate and U+0000 in jsonb, and the rows of a
// run go to it as one jsonb value, so one bad title would lose the whole run.

/** Only this much of a field is read; no title needs more, and it bounds the work on a hostile one. */
const MAX_RAW = 10_000;

/** Cuts by UTF-16 length without leaving half of an emoji, and drops what PostgreSQL cannot store. */
function cut(text: string, max: number): string {
  const safe = text.slice(0, max + 1).replaceAll('\0', '');
  const short = safe.slice(0, max);
  const last = short.charCodeAt(short.length - 1);
  const half = last >= 0xd800 && last <= 0xdbff;
  return (half ? short.slice(0, -1) : short).replace(/\p{Surrogate}/gu, '\ufffd');
}

/**
 * Replaces every `<...>` span, in one pass over the text (a regex starts again at every `<`). A `<` that is never
 * closed is kept: it is a character of the title. The result is only ever rendered escaped, never as HTML.
 */
export function stripTags(text: string, replacement = ''): string {
  let out = '';
  let from = 0;
  for (;;) {
    const open = text.indexOf('<', from);
    const close = open < 0 ? -1 : text.indexOf('>', open);
    if (close < 0) return out + text.slice(from);
    out += text.slice(from, open) + replacement;
    from = close + 1;
  }
}

/** One line of plain text, at most `max` long: white space collapsed, safe to store. */
export function clipText(text: string, max: number): string {
  return cut(cut(text, MAX_RAW).replace(/\s+/g, ' ').trim(), max);
}

/** `clipText` for a field that may hold HTML tags. */
export function clipHtml(html: string, max: number): string {
  return clipText(stripTags(cut(html, MAX_RAW), ' '), max);
}
