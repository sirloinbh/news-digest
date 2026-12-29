import { XMLParser } from 'fast-xml-parser';

import { clipText } from '../collect/text.js';
import { cleanUrl } from '../collect/url.js';
import { addFound } from './found-by.js';
import type { Posting, PostingAdapter } from './types.js';

// Work24 (고용24) job posting Open API (docs/sources.md: Use with conditions). The key is issued after sign-up and is
// not transferable. The response shape is read from the public spec; check it against a real answer when the key
// arrives (#15) and update the fixture.
const ENDPOINT = 'https://www.work24.go.kr/cm/openApi/call/wk/callOpenApiSvcInfo210L01.do';
const PER_KEYWORD = 100;

const parser = new XMLParser({ isArray: (name) => name === 'wanted', parseTagValue: false });

type Node = Record<string, unknown>;
const str = (value: unknown, max: number) =>
  typeof value === 'string' ? clipText(value, max) : '';

function toPosting(node: Node): Posting | null {
  const url = cleanUrl(str(node.wantedInfoUrl, 500));
  const id = str(node.wantedAuthNo, 60);
  const title = str(node.title, 300);
  if (!url || !id || !title) return null;
  const career = str(node.career, 60);
  const years = /(\d+)\s*년/.exec(career);
  const close = /^\d{4}-\d{2}-\d{2}$/.exec(str(node.closeDt, 20));
  const reg = /^\d{4}-\d{2}-\d{2}$/.exec(str(node.regDt, 20));
  return {
    externalId: id,
    url,
    title,
    company: str(node.company, 120) || 'Unknown',
    location: str(node.region, 120) || null,
    experience: career || null,
    experienceMin: years ? Number(years[1]) : career.startsWith('신입') ? 0 : null,
    experienceMax: career.startsWith('신입') ? 0 : null,
    deadline: close ? close[0] : null,
    postedAt: reg ? new Date(`${reg[0]}T00:00:00+09:00`) : null,
  };
}

export const work24: PostingAdapter = {
  id: 'work24-jobs',
  name: 'Work24',
  cron: '40 7 * * *',
  keyEnv: 'WORK24_AUTH_KEY',
  needsKeywords: true,
  async fetch(http, key, keywords) {
    const postings = new Map<string, Posting>();
    let complete = true;
    for (const keyword of keywords) {
      const query = new URLSearchParams({
        authKey: key,
        callTp: 'L',
        returnType: 'XML',
        startPage: '1',
        display: String(PER_KEYWORD),
        keyword,
      });
      const response = await http.get(`${ENDPOINT}?${query}`);
      const root = (parser.parse(response.body) as Node).wantedRoot as Node | undefined;
      if (!root) throw new Error('Work24 answered something that is not a posting list');
      const wanted = (root.wanted ?? []) as Node[];
      if (Number(root.total ?? wanted.length) > wanted.length) complete = false;
      for (const node of wanted) {
        const posting = toPosting(node);
        if (posting) addFound(postings, posting, keyword);
      }
    }
    return { postings: [...postings.values()], complete };
  },
};
