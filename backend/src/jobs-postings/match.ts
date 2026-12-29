import type { Profile } from './career.js';

// How well a posting fits the owner (#18). A posting that names a skill the owner has earns points by the owner's
// proficiency (1 to 5); a posting that asks for more years than the owner has loses points. 70 or more is a high match.
export const HIGH_MATCH = 70;
const POINTS_PER_PROFICIENCY = 15;
const YEARS_PENALTY = 15;
const MAX_PENALTY = 45;

export type Matchable = {
  title: string;
  tags: string[];
  experienceMin: number | null;
};

// Names the posting side may spell differently. Both sides are compared after this mapping.
const ALIASES: Record<string, string> = {
  'node.js': 'node',
  nodejs: 'node',
  'react.js': 'react',
  reactjs: 'react',
  'vue.js': 'vue',
  vuejs: 'vue',
  golang: 'go',
  k8s: 'kubernetes',
  postgresql: 'postgres',
  ts: 'typescript',
  js: 'javascript',
};
const canon = (name: string) => {
  const key = name.trim().toLowerCase();
  return ALIASES[key] ?? key;
};

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Short names that are also the ending of other names: Node.js and Next.js do not say JavaScript. */
const ENDINGS = new Set(['js', 'ts']);

/** True when `name` appears as a whole word (or Hangul run) in `text`, so "go" does not match "google". */
function mentions(text: string, name: string): boolean {
  const before = ENDINGS.has(name) ? '.+#' : '+#';
  const pattern = new RegExp(
    `(^|[^\\p{L}\\p{N}${before}])${escape(name)}($|[^\\p{L}\\p{N}+#])`,
    'iu',
  );
  return pattern.test(text);
}

export function scorePosting(
  posting: Matchable,
  profile: Profile,
): { score: number; skills: string[] } {
  const words = [posting.title, ...posting.tags].map((part) => part.toLowerCase());
  const text = words.join('\n');
  const matched = new Map<string, number>();
  for (const skill of profile.skills) {
    const name = canon(skill.name);
    if (!name || matched.has(name)) continue;
    const spellings = [
      name,
      ...Object.entries(ALIASES)
        .filter(([, to]) => to === name)
        .map(([from]) => from),
    ];
    if (spellings.some((spelling) => mentions(text, spelling))) {
      matched.set(name, skill.proficiency);
    }
  }
  let score = [...matched.values()].reduce((sum, level) => sum + level * POINTS_PER_PROFICIENCY, 0);
  if (
    profile.years !== null &&
    posting.experienceMin !== null &&
    posting.experienceMin > profile.years
  ) {
    score -= Math.min(MAX_PENALTY, (posting.experienceMin - profile.years) * YEARS_PENALTY);
  }
  return { score: Math.max(0, Math.min(100, Math.round(score))), skills: [...matched.keys()] };
}
