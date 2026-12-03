import { cisaKevAdvisories } from './cisa-kev-advisories.js';
import { githubAdvisories } from './github-advisories.js';
import type { AdvisoryAdapter } from './types.js';

/** Every advisory source that is on. Add one only after its row in docs/sources.md says Use or Use with conditions. */
export const ADVISORY_ADAPTERS: readonly AdvisoryAdapter[] = [githubAdvisories, cisaKevAdvisories];
