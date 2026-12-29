/**
 * Text from a news or job source inside the English page: Korean text is marked, so a screen reader uses a Korean voice for
 * it. The rest of the page keeps the page language (#129).
 */
export function SourceText({ text }: { text: string }) {
  return /\p{Script=Hangul}/u.test(text) ? <span lang="ko">{text}</span> : text;
}
