import { serviceToday } from './lib/format';

/** The day of a timestamp in the service time zone (Asia/Seoul), as `YYYY-MM-DD`. */
export const dayOf = (iso: string | null) => (iso ? serviceToday(new Date(iso)) : 'No date');
