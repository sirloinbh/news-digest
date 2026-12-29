/** A calendar day in Asia/Seoul from a Unix time in seconds. */
export function seoulDate(unixSeconds: number): string {
  return new Date((unixSeconds + 9 * 3600) * 1000).toISOString().slice(0, 10);
}
