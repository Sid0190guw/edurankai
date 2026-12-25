# EduRankAI

EduRankAI is an Astro 5 platform repository with education, institutional research, careers, workforce, and mail products. Its largest learner product is AquinTutor; its higher education research surface is the Holistic Education Index (HEI).

## Develop locally

```sh
npm install
npm run dev
```

Most server-rendered product routes depend on PostgreSQL and configured service integrations. Do not point local scripts at production data. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DATABASE.md](docs/DATABASE.md), and [CLAUDE.md](CLAUDE.md) before working on a subsystem.

## Useful commands

```sh
npm run build
npm test
npm run horizon:check
```

`npm test` runs Vitest, shim tests, and the wiring audit. Some pages cannot be rendered without a database and the required local integrations. Never copy production credentials into a local environment.

## Current readiness notes

- The repo contains many product surfaces; the root homepage presents EduRankAI as an AI research company. Product-level work should name its target surface and user journey.
- The HEI ranking is pre-launch by default. It requires the `HEI_PUBLIC_RANKING_RELEASED=true` runtime setting after methodology review and release checks. See [docs/audit-2026-12-04-market-readiness.md](docs/audit-2026-12-04-market-readiness.md).
- AquinTutor's LMS has assignment, gradebook, section, transcript, and xAPI/SCORM/CSV work; its discovery audit still lists API, AI, learner-model, security, accessibility, and low-bandwidth verification as incomplete.
- Verified cross-product gaps and schema constraints are tracked in [docs/KNOWN_GAPS.md](docs/KNOWN_GAPS.md). Do not treat a feature as production-ready just because a route or UI exists.

## License

No open-source license is granted. The code is visible here; it is not published for installation, reuse or redistribution.
