import { type FeedQuery, listFeed } from '../feed/store.js';
import { type Topic, TOPICS } from '../feed/topics.js';
import type { Db } from '../routes/shared.js';

/** Stories a topic shows in the briefing. */
export const PER_TOPIC = 3;

export type BriefingStory = {
  id: number;
  title: string;
  url: string;
  summary: string | null;
  sources: string[];
};
export type Briefing = {
  day: string;
  topics: Record<Topic, BriefingStory[]>;
  notified: boolean;
};

type Row = { day: string; topics: Record<Topic, BriefingStory[]>; notified_at: Date | null };

/**
 * The top stories of every topic right now, hottest first. Economy shows older stories only when it has no fresh one:
 * market news of last week says nothing about this morning.
 */
export async function topStories(
  db: Db,
  options: { forAi?: boolean; toKeep?: boolean } = {},
): Promise<Record<Topic, BriefingStory[]>> {
  const topics = {} as Record<Topic, BriefingStory[]>;
  for (const topic of TOPICS) {
    const query: FeedQuery = {
      topic,
      q: '',
      bookmarked: false,
      unread: false,
      limit: PER_TOPIC,
      offset: 0,
      forAi: options.forAi,
      toKeep: options.toKeep,
    };
    let items = await listFeed(db, { ...query, freshOnly: topic === 'economy' });
    if (topic === 'economy' && items.length === 0) items = await listFeed(db, query);
    topics[topic] = items.map(({ id, title, url, summary, sources }) => ({
      id,
      title,
      url,
      summary,
      sources,
    }));
  }
  return topics;
}

/**
 * Makes today's briefing. A second run on the same day keeps the first one (so the page and the push agree) and only
 * fills it in when it was stored without any story. Briefings are never deleted, so a story that only Naver has is not
 * in one: its title and link may be kept for 14 days only (docs/sources.md).
 */
export async function makeBriefing(db: Db): Promise<Briefing> {
  const topics = await topStories(db, { toKeep: true });
  await db.query(
    `INSERT INTO briefings (day, topics) VALUES ((now() AT TIME ZONE 'Asia/Seoul')::date, $1::jsonb)
     ON CONFLICT (day) DO UPDATE SET topics = EXCLUDED.topics
       WHERE NOT EXISTS (SELECT 1 FROM jsonb_each(briefings.topics) AS t (topic, stories)
                          WHERE t.stories <> '[]'::jsonb)`,
    [JSON.stringify(topics)],
  );
  return (await readBriefing(db, null))!;
}

/** The briefing of a day (`YYYY-MM-DD`), or the latest one when `day` is null. Null when there is none. */
export async function readBriefing(db: Db, day: string | null): Promise<Briefing | null> {
  const result = day
    ? await db.query<Row>('SELECT day, topics, notified_at FROM briefings WHERE day = $1', [day])
    : await db.query<Row>(
        'SELECT day, topics, notified_at FROM briefings ORDER BY day DESC LIMIT 1',
      );
  const row = result.rows[0];
  if (!row) return null;
  return { day: row.day, topics: row.topics, notified: row.notified_at !== null };
}

/** Marks today's briefing as pushed. */
export async function markBriefingNotified(db: Db, day: string): Promise<void> {
  await db.query(
    'UPDATE briefings SET notified_at = now() WHERE day = $1 AND notified_at IS NULL',
    [day],
  );
}
