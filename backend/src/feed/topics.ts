// The feed tabs. A story belongs to the topic of the sources its articles came from; a source that is listed under no
// other topic is a developer source. Jobs have their own screen (job postings are not stories).
import { ECONOMY_SOURCES } from '../collect/sources/economy-news.js';
import { SECURITY_NEWS_SOURCES } from '../security-feeds/news.js';

export const TOPICS = ['dev', 'security', 'economy'] as const;
export type Topic = (typeof TOPICS)[number];

/** Source ids by topic, other than the default `dev`. The economy collectors add their ids here. */
const SOURCES: Record<Exclude<Topic, 'dev'>, readonly string[]> = {
  security: SECURITY_NEWS_SOURCES,
  economy: ECONOMY_SOURCES,
};

/** Every source id that is not a developer source. */
export const NON_DEV_SOURCES: readonly string[] = Object.values(SOURCES).flat();

export function topicSources(topic: Exclude<Topic, 'dev'>): readonly string[] {
  return SOURCES[topic];
}
