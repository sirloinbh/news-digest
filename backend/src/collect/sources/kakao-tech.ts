import { parseFeed } from '../rss.js';
import type { Adapter } from '../types.js';

// Kakao tech blog RSS: summaries only, no key (docs/sources.md: Use). Title, link and categories are kept.
export const kakaoTech: Adapter = {
  id: 'kakao-tech',
  name: 'Kakao Tech',
  cron: '10 */2 * * *',
  async fetch(http, conditional) {
    const response = await http.get('https://tech.kakao.com/feed/', conditional);
    if (response.status === 304) return { notModified: true };
    return {
      notModified: false,
      items: parseFeed(response.body, ['kakao']),
      etag: response.etag,
      lastModified: response.lastModified,
    };
  },
};
