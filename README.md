# News Digest

A personal service that gathers developer community hot topics, new job postings, security news (including vulnerabilities found in my projects) and economy and stock topics in one place. Official APIs and RSS only; it shows titles, links and short summaries. There is one user (me); sign-in is the shared owner-only sign-in.

## Development baseline

Node.js **24.21.0**, npm **11.19.0**. The common rules come from the central repo [sirloinbh/project-standards](https://github.com/sirloinbh/project-standards), and the centrally managed files in this repo change only through sync PRs.

| Command                   | What it does                                                 |
| ------------------------- | ------------------------------------------------------------ |
| `npm ci`                  | Install dependencies (`.npmrc` blocks install scripts)       |
| `npm run check`           | Format, lint, contract copy, skill copy, types, tests, build |
| `npm run standards:check` | Check the centrally managed files and the registry values    |
| `npm run test:e2e`        | Playwright browser checks (needs a test DB)                  |
| `npm run db:migrate`      | Apply DB migrations                                          |
| `npm run openapi`         | Regenerate `docs/openapi.json` after changing the API        |

## Run

```powershell
Copy-Item .env.example .env   # change the password, then run
docker compose up --build -d
```

Open http://localhost:8114 . Data is stored in the `news-data` volume. `docker compose down -v` deletes the data.

## Ports (central registry slot 14)

| Use             | Port        |
| --------------- | ----------- |
| Web (Docker)    | 8114        |
| API             | 3114        |
| Vite dev server | 5214        |
| DB (host)       | 15414       |
| e2e API / web   | 3214 / 5314 |

## Repo layout

The repo `news-digest` is the only source and the only deploy repository (ADR-0022); `main` changes only through PRs.

## Docs

- [Agent instructions](AGENTS.md), [Project-specific instructions](AGENTS.project.md)
- [Deployment and operations](docs/deployment.md), [Backup and restore](docs/backup-restore.md)
- [Daily log](docs/daily/README.md), [Next steps](docs/next-steps/README.md)
- [DB migrations](database/README.md)
