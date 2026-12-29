import { z } from 'zod';

import { clipText } from '../collect/text.js';
import { seoulDate } from './filters.js';
import { addFound } from './found-by.js';
import type { Posting, PostingAdapter } from './types.js';

// Saramin Open API (docs/sources.md: Use with conditions): personal use, under 500 requests a day, show the credit,
// link to the posting. One request per keyword, once a day, so at most a handful of requests.
const ENDPOINT = 'https://oapi.saramin.co.kr/job-search';
const PER_KEYWORD = 100;

const answer = z.object({
  jobs: z.object({
    total: z.coerce.number().optional(),
    job: z
      .array(
        z.object({
          id: z.union([z.string(), z.number()]),
          url: z.string(),
          company: z.object({ detail: z.object({ name: z.string() }) }),
          position: z.object({
            title: z.string(),
            location: z.object({ name: z.string() }).optional(),
            'experience-level': z
              .object({
                code: z.coerce.number().optional(),
                min: z.coerce.number().optional(),
                max: z.coerce.number().optional(),
                name: z.string().optional(),
              })
              .optional(),
          }),
          keyword: z.string().optional(),
          'posting-timestamp': z.coerce.number().optional(),
          'expiration-timestamp': z.coerce.number().optional(),
        }),
      )
      .max(500)
      .default([]),
  }),
});

// The API sends HTML entities in names (`서울 &gt; 강남구`); decode the few that appear.
const decode = (text: string) =>
  text
    .replaceAll('&gt;', '>')
    .replaceAll('&lt;', '<')
    .replaceAll('&quot;', '"')
    .replaceAll('&amp;', '&');

type Job = z.infer<typeof answer>['jobs']['job'][number];

function toPosting(job: Job): Posting {
  const level = job.position['experience-level'];
  // Code 1 is entry level (no years); a max of 0 on any other row means no upper limit.
  const entry = level?.code === 1;
  const posted = job['posting-timestamp'];
  const expires = job['expiration-timestamp'];
  return {
    externalId: String(job.id),
    url: job.url,
    title: clipText(decode(job.position.title), 300),
    company: clipText(decode(job.company.detail.name), 120),
    location: clipText(decode(job.position.location?.name ?? ''), 120) || null,
    experience: level?.name ? clipText(level.name, 60) : null,
    experienceMin: level?.min === undefined ? null : level.min,
    experienceMax: entry ? 0 : level?.max ? level.max : null,
    deadline: expires ? seoulDate(expires) : null,
    postedAt: posted ? new Date(posted * 1000) : null,
    // Saramin lists the posting's keywords (often the stack) as one comma-separated string.
    tags: (job.keyword ?? '')
      .split(',')
      .map((word) => clipText(decode(word), 40).toLowerCase())
      .filter((word) => word.length > 0 && word.length <= 30)
      .slice(0, 8),
  };
}

export const saramin: PostingAdapter = {
  id: 'saramin-jobs',
  name: 'Saramin',
  cron: '20 7 * * *',
  keyEnv: 'SARAMIN_ACCESS_KEY',
  needsKeywords: true,
  async fetch(http, key, keywords) {
    const postings = new Map<string, Posting>();
    let complete = true;
    for (const keyword of keywords) {
      const query = new URLSearchParams({
        'access-key': key,
        keywords: keyword,
        count: String(PER_KEYWORD),
        sort: 'pd',
        fields: 'posting-date expiration-date',
      });
      const response = await http.get(`${ENDPOINT}?${query}`);
      const { jobs } = answer.parse(JSON.parse(response.body));
      if ((jobs.total ?? jobs.job.length) > jobs.job.length) complete = false;
      for (const job of jobs.job) addFound(postings, toPosting(job), keyword);
    }
    return { postings: [...postings.values()], complete };
  },
};
