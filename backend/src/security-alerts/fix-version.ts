// Picks the version an issue draft tells to move to (#136). An advisory can fix several release lines, so the answer is
// the lowest fixed version above the installed one, compared as versions and not as text.

type Version = { main: number[]; pre: string[] };

function parse(text: string): Version | null {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    text.trim(),
  );
  return match ? { main: match.slice(1, 4).map(Number), pre: match[4]?.split('.') ?? [] } : null;
}

// Semantic version order: a pre-release comes before its release, numeric identifiers before text ones.
function compare(a: Version, b: Version): number {
  for (let i = 0; i < 3; i++) if (a.main[i] !== b.main[i]) return a.main[i] - b.main[i];
  if (a.pre.length === 0 || b.pre.length === 0) return b.pre.length - a.pre.length;
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
    const [x, y] = [a.pre[i], b.pre[i]];
    if (x === y) continue;
    const [numberX, numberY] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (numberX && numberY) return Number(x) - Number(y);
    if (numberX !== numberY) return numberX ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return a.pre.length - b.pre.length;
}

/**
 * `fixedVersion` is the lowest of `fixed` above `installed`. When none is, or a version cannot be read, it is null and
 * `listed` holds every fixed version, lowest first.
 */
export function chooseFix(
  installed: string,
  fixed: readonly string[],
): { fixedVersion: string | null; listed: string[] } {
  const all = [...new Set(fixed)].sort((a, b) => {
    const [x, y] = [parse(a), parse(b)];
    return x && y ? compare(x, y) : a.localeCompare(b);
  });
  const current = parse(installed);
  const above = current
    ? all.find((candidate) => {
        const version = parse(candidate);
        return version !== null && compare(version, current) > 0;
      })
    : undefined;
  return above ? { fixedVersion: above, listed: [] } : { fixedVersion: null, listed: all };
}
