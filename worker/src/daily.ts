// The daily verse on X at 6:30 AM New York time (see wrangler.toml [triggers]).

/** Starts the daily verse job on GitHub, but only at 6 AM in New York (the
 *  two cron times cover summer and winter time). The job itself skips a day
 *  already posted, so a late GitHub schedule never posts twice. */
export async function startDailyPost(env: { SOCIAL_DISPATCH_TOKEN?: string }, now: Date, send: typeof fetch = fetch): Promise<boolean> {
  if (!env.SOCIAL_DISPATCH_TOKEN) return false
  const hour = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(now)
  if (Number(hour) !== 6) return false
  const res = await send('https://api.github.com/repos/jesuspirate/plain-bible/actions/workflows/social.yml/dispatches', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.SOCIAL_DISPATCH_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'plain-bible-sync',
      'X-GitHub-Api-Version': '2022-11-28',
    },
    body: JSON.stringify({ ref: 'main', inputs: { mode: 'post' } }),
  })
  if (!res.ok) console.error(`Daily post: GitHub answered ${res.status} ${await res.text()}`)
  return res.ok
}
