import { hnHiring } from './hn-hiring.js';
import { saramin } from './saramin.js';
import type { PostingAdapter } from './types.js';
import { work24 } from './work24.js';

/** Every posting source that is on. Add one only after its row in docs/sources.md says Use or Use with conditions. */
export const POSTING_ADAPTERS: readonly PostingAdapter[] = [saramin, work24, hnHiring];
