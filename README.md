# News Digest

A personal service that gathers developer community hot topics, new job postings, security news (including vulnerabilities found in my projects) and economy and stock topics in one place. Official APIs and RSS only; it shows titles, links and short summaries. There is one user (me); sign-in is the shared owner-only sign-in.

## What and why

I used to open a dozen sites every morning: developer communities, job boards, security advisories and market news. News Digest collects them on a schedule, ranks what is new, and shows each item as a title, a link back to the source and a short summary. It is a single-owner tool, so there is no sign-up and nothing is shown to anyone else.

## Screenshots

Screenshots arrive with the first deploy and the screenshot work in [project-standards#1304](https://github.com/sirloinbh/project-standards/issues/1304).

## Demo

Not deployed yet. It will run at `news-digest.<root domain>` behind the shared owner-only sign-in, so there is no public demo. To try it, follow [Run](#run).

## Features

- **Developer feed**: hot topics from Hacker News, Lobsters, dev.to, GeekNews, Korean company tech blogs and rising GitHub repositories, ranked and de-duplicated by normalized URL.
- **Jobs**: new postings (Hacker News "Who is hiring", Saramin, Work24) scored against my own skills and years, and a one-click save into my application list.
- **Security**: advisories (GitHub, CISA known-exploited list, security news), a daily check of the npm lockfiles of my own repositories against OSV, critical alerts read from GitHub, and a private brief written by AI that says what to upgrade first.
- **Economy**: market news and indicators in the feed (collectors are being added).
- **Daily briefing**: one page that sums up the day: a brief written by AI from the top stories (07:15) and the lists it comes from.
- **Deep read**: study notes from five long DEV Community articles, made by AI every Saturday morning.
- **Push**: a Web Push message for a high job match or a new critical finding.
- **Read tools for shared-ai**: the stories, postings and alerts can be asked about through the shared AI service.

## Architecture

```text
 sources (RSS, official APIs)
          |
          v
 pg-boss jobs ---> Express API ---> PostgreSQL
 (one queue per         |
  source and cron)      +--> React app (feed, jobs, security, briefing)
          |             +--> shared-auth (owner-only sign-in)
          +----------------> shared-ai (summaries, career profile, read tools)
```

- `backend/`: Express 5 API and the job runner (pg-boss). Each source has its own adapter, queue and schedule, and one failing source never stops the others.
- `frontend/`: React 19, Vite and Tailwind, with the shared design system.
- `database/`: plain SQL migrations.
- Authentication comes from [shared-auth](https://github.com/sirloinbh/shared-auth); summaries, the career profile and the read tools go through [shared-ai](https://github.com/sirloinbh/shared-ai).

## Technical highlights

- **Sources first, code second.** [docs/sources.md](docs/sources.md) records each source's terms, rate limit and attribution rule; an adapter does not merge until its row says it may be used. Only titles, links and short summaries are stored, never a full article.
- **A spending cap on AI.** Summaries cover only top-ranked items, never the same URL twice, inside a daily token budget; when it is spent, items show their original title and link and collection carries on.
- **Safe to run twice.** Jobs are idempotent. A push marks an item as notified only after it was delivered, so a failed delivery is retried on the next run instead of being lost.

## Run

```powershell
Copy-Item .env.example .env   # change the password, then run
docker compose up --build -d
```

Open http://localhost:8114 . Data is stored in the `news-data` volume; `docker compose down -v` deletes it. Node versions, the command table, ports and the repo layout are in [CONTRIBUTING.md](CONTRIBUTING.md).
