import { z } from 'zod';

// The installed npm packages of a repo, read from its package-lock.json (lockfileVersion 2 or 3). A workspace repo has
// one root lockfile that lists every workspace's packages under `packages`.

export type LockedPackage = { name: string; version: string; dev: boolean };

const lockfile = z.object({
  packages: z
    .record(
      z.string(),
      z.object({
        version: z.string().optional(),
        dev: z.boolean().optional(),
        link: z.boolean().optional(),
      }),
    )
    .optional(),
});

const PREFIX = 'node_modules/';

/** Every distinct name and version in the lockfile text. Throws when the text is not a lockfile with `packages`. */
export function parseLockfile(text: string): LockedPackage[] {
  const parsed = lockfile.parse(JSON.parse(text));
  if (!parsed.packages)
    throw new Error('The lockfile has no packages list (lockfileVersion 1 is not supported)');
  const found = new Map<string, LockedPackage>();
  for (const [path, entry] of Object.entries(parsed.packages)) {
    const at = path.lastIndexOf(PREFIX);
    // The root ("") and a workspace folder have no node_modules/ in the path; a link points at a workspace.
    if (at < 0 || entry.link || !entry.version) continue;
    const name = path.slice(at + PREFIX.length);
    const key = `${name}@${entry.version}`;
    const before = found.get(key);
    // A package that is installed both for development and for production counts as production.
    found.set(key, {
      name,
      version: entry.version,
      dev: (before?.dev ?? true) && Boolean(entry.dev),
    });
  }
  return [...found.values()];
}
