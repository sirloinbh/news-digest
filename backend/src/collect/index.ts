import { bleepingComputer, theHackerNews } from '../security-feeds/news.js';
import { cisaKev } from './sources/cisa-kev.js';
import { devTo } from './sources/dev-to.js';
import { ECONOMY_FEEDS } from './sources/economy-news.js';
import { hackerNews } from './sources/hacker-news.js';
import { kakaoTech } from './sources/kakao-tech.js';
import { KOREAN_ADAPTERS } from './sources/korean-feeds.js';
import { lobsters } from './sources/lobsters.js';
import type { Adapter } from './types.js';

/** Every source that is on. Add one only after its row in docs/sources.md says Use or Use with conditions. */
export const ADAPTERS: readonly Adapter[] = [
  hackerNews,
  cisaKev,
  kakaoTech,
  lobsters,
  devTo,
  ...KOREAN_ADAPTERS,
  ...ECONOMY_FEEDS,
  theHackerNews,
  bleepingComputer,
];
