# Route register

Generated from source by `npx tsx scripts/route-register.mts`. Do not edit by hand; run the script.

- **Frame**: the layout or division shell the page is drawn in, read from its imports.
- **Design**: `editorial` if the page is built in the editorial system (`src/styles/editorial.css`, a division shell or the division header); `legacy` if it still uses the older styling.
- **Reach**: a heuristic over the file's own text (an auth check or a redirect to sign-in, or a path under /admin, /portal or /api). It is not a permissions audit; the middleware and the page are the real gate.
- **Index**: `no` if the page asks not to be indexed, or sits behind sign-in.
- **Cache**: `edge` if `isPublicCacheable()` in `src/lib/edge-cache.ts` lets the CDN keep it; dynamic segments are tested with a stand-in value.

## Summary

| Family | Pages | Editorial | Legacy | Indexable | Edge-cached | Endpoints |
|---|---:|---:|---:|---:|---:|---:|
| Public | 91 | 18 | 73 | 67 | 20 | 3 |
| Careers | 31 | 0 | 31 | 27 | 10 | 0 |
| HEI | 7 | 7 | 0 | 6 | 4 | 0 |
| SAMARTH | 25 | 25 | 0 | 19 | 13 | 0 |
| AquinTutor | 210 | 0 | 210 | 188 | 0 | 2 |
| Portal | 173 | 4 | 169 | 0 | 0 | 2 |
| Admin | 360 | 0 | 360 | 0 | 0 | 16 |
| API | 0 | 0 | 0 | 0 | 0 | 419 |
| **All** | **897** | **54** | **843** | **307** | **47** | **442** |

## Public pages (91)

| Route | Frame | Design | Reach | Index | Cache |
|---|---|---|---|---|---|
| `/404` | Base layout | editorial | public | no | dynamic |
| `/about` | Base layout | editorial | public | yes | edge |
| `/academy/[slug]` | Base layout | legacy | public, personalised | yes | dynamic |
| `/academy` | Base layout | legacy | public | yes | edge |
| `/accessibility` | Base layout | editorial | public | yes | edge |
| `/akasha-q/artifact/[id]` | Base layout | legacy | public | yes | dynamic |
| `/akasha-q/charter/[part]` | Base layout | legacy | public | yes | dynamic |
| `/akasha-q/demo` | Base layout | legacy | public | yes | dynamic |
| `/akasha-q` | Base layout | legacy | public | yes | dynamic |
| `/announcements/[slug]/v/[n]` | Base layout | editorial | public | no | dynamic |
| `/announcements/[slug]` | Base layout | editorial | public | no | edge |
| `/announcements` | Base layout | editorial | public | yes | edge |
| `/bootcamp` | Base layout | legacy | public | yes | dynamic |
| `/c/[token]` | Base layout | legacy | public | yes | dynamic |
| `/contact` | Base layout | editorial | public | yes | dynamic |
| `/credentials/[number]` | AquinTutor layout | legacy | public | no | dynamic |
| `/credentials/course/[code]` | AquinTutor layout | legacy | public | no | dynamic |
| `/credentials` | AquinTutor layout | legacy | public | yes | dynamic |
| `/developers/mail` | Base layout | legacy | public | yes | dynamic |
| `/developers` | Base layout | editorial | public | yes | edge |
| `/ecosystem/[slug]` | Base layout | legacy | public | yes | edge |
| `/ecosystem` | Base layout | editorial | public | yes | edge |
| `/enroll-face` | Base layout | legacy | public, personalised | no | dynamic |
| `/events/[slug]` | Base layout | legacy | public, personalised | yes | dynamic |
| `/events/panel/[eventId]` | Base layout | legacy | public, personalised | yes | dynamic |
| `/events/register/[slug]` | Base layout | legacy | public, personalised | yes | dynamic |
| `/events` | Base layout | editorial | public | yes | edge |
| `/f/[slug]` | Base layout | legacy | public, personalised | no | dynamic |
| `/f` | other | legacy | public, personalised | yes | dynamic |
| `/faq` | Base layout | editorial | public | yes | edge |
| `/forgot-password` | Base layout | legacy | public | no | dynamic |
| `/founder/console` | Admin layout | legacy | public, personalised | no | dynamic |
| `/founder/console/person/[id]/intelligence` | Base layout | legacy | public, personalised | yes | dynamic |
| `/founder/console/person/[id]` | Base layout | legacy | public, personalised | yes | dynamic |
| `/founder` | Base layout | legacy | public | no | dynamic |
| `/i/[slug]` | Base layout | legacy | public | yes | dynamic |
| `/identity-setup` | Base layout | legacy | public | no | dynamic |
| `/image-credits` | Base layout | editorial | public | yes | edge |
| `/` | Base layout | editorial | public | yes | edge |
| `/interview/[token]` | Base layout | legacy | public | yes | dynamic |
| `/invite/[token]` | Base layout | legacy | public | no | dynamic |
| `/invite` | Base layout | legacy | public | no | dynamic |
| `/labs` | Base layout | legacy | public | yes | edge |
| `/mail/analytics` | other | legacy | public, personalised | yes | dynamic |
| `/mail/api` | other | legacy | public, personalised | yes | dynamic |
| `/mail/automations/[id]` | other | legacy | public, personalised | yes | dynamic |
| `/mail/automations` | other | legacy | public, personalised | yes | dynamic |
| `/mail/box/[folder]` | other | legacy | public, personalised | yes | dynamic |
| `/mail/campaigns/[id]/design` | other | legacy | public, personalised | yes | dynamic |
| `/mail/campaigns/[id]` | other | legacy | public, personalised | yes | dynamic |
| `/mail/campaigns` | other | legacy | public, personalised | yes | dynamic |
| `/mail/contacts/[id]` | other | legacy | public, personalised | yes | dynamic |
| `/mail/contacts/import` | other | legacy | public, personalised | yes | dynamic |
| `/mail/contacts` | other | legacy | public, personalised | yes | dynamic |
| `/mail/contacts/lists` | other | legacy | public, personalised | yes | dynamic |
| `/mail/domains` | other | legacy | public, personalised | yes | dynamic |
| `/mail` | other | legacy | public, personalised | yes | dynamic |
| `/mail/mailboxes` | other | legacy | public, personalised | yes | dynamic |
| `/mail/settings` | other | legacy | public, personalised | yes | dynamic |
| `/mail/templates/[id]` | other | legacy | public, personalised | yes | dynamic |
| `/mail/templates` | other | legacy | public, personalised | yes | dynamic |
| `/mail/unsubscribe` | own document | legacy | public | no | dynamic |
| `/onboarding/expired` | Base layout | legacy | public | no | dynamic |
| `/onboarding/form` | Base layout | legacy | public | no | dynamic |
| `/onboarding` | Base layout | legacy | public | no | dynamic |
| `/onboarding/submitted` | Base layout | legacy | public | no | dynamic |
| `/p/[slug]` | Base layout | legacy | public | yes | dynamic |
| `/payments/hr-support/[id]` | Base layout | legacy | public | yes | dynamic |
| `/products/akasha-q` | Base layout | legacy | public, personalised | yes | dynamic |
| `/products/atlas-proctoring` | Base layout | legacy | public, personalised | yes | edge |
| `/products/meet` | Base layout | legacy | public | yes | edge |
| `/products/visvambhara/access` | Base layout | legacy | public, personalised | yes | dynamic |
| `/products/visvambhara` | Base layout | legacy | public, personalised | yes | dynamic |
| `/profile/[slug]` | Base layout | legacy | public | yes | dynamic |
| `/r/[slug]` | own document | legacy | public | no | dynamic |
| `/receipt/[order]` | Base layout | legacy | public, personalised | yes | dynamic |
| `/research/models` | Base layout | editorial | public | yes | edge |
| `/research/evs` | Base layout | editorial | public | yes | edge |
| `/research` | Base layout | editorial | public | yes | edge |
| `/reset-password` | Base layout | legacy | public | no | dynamic |
| `/resume` | Base layout | legacy | public, personalised | yes | dynamic |
| `/search` | Base layout | editorial | public | no | dynamic |
| `/surveys/[slug]` | Base layout | legacy | public | yes | dynamic |
| `/team` | other | legacy | public | yes | edge |
| `/u/[slug]` | Base layout | legacy | public | yes | dynamic |
| `/upcoming` | Base layout | legacy | public | yes | dynamic |
| `/verify/[cert]` | Base layout | legacy | public | yes | dynamic |
| `/verify/document/[serial]` | Base layout | legacy | public | no | dynamic |
| `/verify/id/[token]` | Base layout | legacy | public, personalised | no | dynamic |
| `/verify` | Base layout | editorial | public | yes | edge |
| `/verify-by-questions` | Base layout | legacy | public | no | dynamic |

## Careers pages (31)

| Route | Frame | Design | Reach | Index | Cache |
|---|---|---|---|---|---|
| `/apply/active` | Base layout | legacy | public, personalised | no | dynamic |
| `/apply/confirmation` | Base layout | legacy | public, personalised | yes | dynamic |
| `/apply/gateway` | Base layout | legacy | public, personalised | no | dynamic |
| `/apply` | other | legacy | public, personalised | yes | dynamic |
| `/apply/level` | Apply layout | legacy | public, personalised | yes | dynamic |
| `/apply/pay` | Base layout | legacy | public, personalised | yes | dynamic |
| `/apply/step-1` | Apply layout | legacy | public, personalised | yes | dynamic |
| `/apply/step-2` | Apply layout | legacy | public, personalised | yes | dynamic |
| `/apply/step-3` | Apply layout | legacy | public, personalised | yes | dynamic |
| `/apply/step-4` | Apply layout | legacy | public, personalised | yes | dynamic |
| `/apply/step-5` | Apply layout | legacy | public, personalised | yes | dynamic |
| `/apply/step-6` | Apply layout | legacy | public, personalised | yes | dynamic |
| `/apply/waiver` | Base layout | legacy | public, personalised | yes | dynamic |
| `/careers/[slug]` | Base layout | legacy | public | yes | edge |
| `/careers/campus-ambassador` | Base layout | legacy | public, personalised | yes | dynamic |
| `/careers/department/[id]` | Base layout | legacy | public | no | dynamic |
| `/careers/departments` | Base layout | legacy | public | yes | edge |
| `/careers/division/[slug]` | Base layout | legacy | public | no | dynamic |
| `/careers/fee-waiver` | Base layout | legacy | public, personalised | yes | dynamic |
| `/careers/hr-support` | Base layout | legacy | public, personalised | yes | dynamic |
| `/careers/membership` | Base layout | legacy | public, personalised | yes | dynamic |
| `/careers/opportunities` | Base layout | legacy | public | yes | edge |
| `/careers` | Base layout | legacy | public | yes | edge |
| `/offer/verify/[token]/request` | Base layout | legacy | public | yes | dynamic |
| `/offer/verify/[token]` | Base layout | legacy | public | yes | dynamic |
| `/policy/candidate-transparency` | Base layout | legacy | public | yes | edge |
| `/policy/hiring` | Base layout | legacy | public | yes | edge |
| `/policy/recruitment` | Base layout | legacy | public | yes | edge |
| `/policy/work-culture` | Base layout | legacy | public | yes | edge |
| `/policy/working-hours` | Base layout | legacy | public | yes | edge |
| `/policy` | other | legacy | public | yes | edge |

## HEI pages (7)

| Route | Frame | Design | Reach | Index | Cache |
|---|---|---|---|---|---|
| `/ecosystem/hei` | HEI shell | editorial | public | yes | edge |
| `/hei/claim` | HEI shell | editorial | public | yes | dynamic |
| `/hei/login` | HEI shell | editorial | public, personalised | yes | dynamic |
| `/hei/register` | HEI shell | editorial | public, personalised | yes | dynamic |
| `/hei/story/[slug]` | HEI shell | editorial | public | yes | edge |
| `/hei/v1` | HEI shell | editorial | public | yes | edge |
| `/hei` | HEI shell | editorial | public | no | edge |

## SAMARTH pages (25)

| Route | Frame | Design | Reach | Index | Cache |
|---|---|---|---|---|---|
| `/samarth/consultancy` | SAMARTH shell | editorial | public | yes | edge |
| `/samarth/consultation` | SAMARTH shell | editorial | public | yes | dynamic |
| `/samarth/engineering` | SAMARTH shell | editorial | public | yes | edge |
| `/samarth/events` | SAMARTH shell | editorial | public | yes | dynamic |
| `/samarth/for/[segment]` | SAMARTH shell | editorial | public | yes | edge |
| `/samarth/for` | SAMARTH shell | editorial | public | yes | edge |
| `/samarth/government` | SAMARTH shell | editorial | public | yes | edge |
| `/samarth` | SAMARTH shell | editorial | public | yes | edge |
| `/samarth/industries` | SAMARTH shell | editorial | public | yes | edge |
| `/samarth/industry` | SAMARTH shell | editorial | public | yes | edge |
| `/samarth/insights/[slug]` | SAMARTH shell | editorial | public | yes | dynamic |
| `/samarth/insights` | SAMARTH shell | editorial | public | no | dynamic |
| `/samarth/international` | SAMARTH shell | editorial | public | yes | edge |
| `/samarth/partners` | SAMARTH shell | editorial | public | yes | dynamic |
| `/samarth/partners/status/[ref]` | SAMARTH shell | editorial | public | no | dynamic |
| `/samarth/questions` | SAMARTH shell | editorial | public | yes | edge |
| `/samarth/r/[ref]` | SAMARTH shell | editorial | public | no | dynamic |
| `/samarth/r` | SAMARTH shell | editorial | public | no | dynamic |
| `/samarth/register` | SAMARTH shell | editorial | public | yes | dynamic |
| `/samarth/services/[slug]` | SAMARTH shell | editorial | public | yes | edge |
| `/samarth/services` | SAMARTH shell | editorial | public | yes | edge |
| `/samarth/start` | SAMARTH shell | editorial | public | no | dynamic |
| `/samarth/x/apply` | SAMARTH shell | editorial | public | yes | dynamic |
| `/samarth/x` | SAMARTH shell | editorial | public | yes | edge |
| `/samarth/x/status/[ref]` | SAMARTH shell | editorial | public | no | dynamic |

## AquinTutor pages (210)

| Route | Frame | Design | Reach | Index | Cache |
|---|---|---|---|---|---|
| `/aquintutor/about` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/access` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/accessibility` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/achievements` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/admission` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/aes/[id]` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/aes-console` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/aes` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/ai-tutor` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/alerts` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/analytics` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/aquin` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/assess/[id]` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/assignments/[id]` | AquinTutor layout | legacy | public, personalised | no | dynamic |
| `/aquintutor/assignments` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/backlog` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/billing` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/board/live` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/board/physical` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/board` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/bootcamps/quantum-science-asi` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/broadcast/[id]` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/broadcast` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/calendar` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/campus/aquin-copilot` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/campus/commons` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/campus/cultural` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/campus/forge` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/campus/halls` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/campus/language-houses` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/campus/library-archives` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/campus/research-commons` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/campus/test-centres` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/campus/wellness` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/campus` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/career` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/careerflow/advisory` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/careerflow` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/careerflow/network` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/careerflow/placement` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/careerflow/study-abroad` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/classroom/live` | own document | legacy | public | no | dynamic |
| `/aquintutor/classroom` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/classrooms/[id]` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/classrooms` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/clinical-campus` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/competencies` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/concept/[slug]` | own document | legacy | public | no | dynamic |
| `/aquintutor/converse` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/course/[id]` | AquinTutor layout | legacy | public, personalised | no | dynamic |
| `/aquintutor/courses/[slug]/learn/[lessonSlug]` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/courses/[slug]` | AquinTutor layout | legacy | public, personalised | no | dynamic |
| `/aquintutor/courses` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/credential-path` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/credentials` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/customize` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/daily` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/dashboard` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/discussion` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/enrol` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/exam-prep` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/exam-prep/olympiad` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/exams` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/facility` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/friends` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/grades` | AquinTutor layout | legacy | public, personalised | no | dynamic |
| `/aquintutor/guardian` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/homework` | AquinTutor layout | legacy | public, personalised | no | dynamic |
| `/aquintutor/hpc/simulator` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/hub` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/incubation` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/instructors/[slug]` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/instructors` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/interview/[slug]/preflight` | own document | legacy | public | no | dynamic |
| `/aquintutor/interview/[slug]/run` | own document | legacy | public | no | dynamic |
| `/aquintutor/interview/[slug]` | AquinTutor layout | legacy | public, personalised | no | dynamic |
| `/aquintutor/interview/done` | AquinTutor layout | legacy | public | no | dynamic |
| `/aquintutor/invite` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/knowledge-graph` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/lab/airfoil` | own document | legacy | public | no | dynamic |
| `/aquintutor/lab/venturi` | own document | legacy | public | no | dynamic |
| `/aquintutor/lab` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/ai-ml` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/animator` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/attention` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/biotech-bench` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/cad-assembly` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/cad-bench` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/cad-fea` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/cad-studio` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/circuit` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/control-lab` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/control-systems` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/cpu-pipeline` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/cro-bench` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/cybersecurity` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/dsa-bench` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/dsp-lab` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/dsp` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/ecc-workbench` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/ecosystem` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/eee-bench` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/eee` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/exploit-sandbox` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/filter-designer` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/flight-sim` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/fluid-bench` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/fourier` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/genetics` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/linear-algebra` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/logic-bench` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/logic-gates` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/machines` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/mcu-emulator` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/mechanical` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/molecular` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/networks` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/neural-net` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/nn-playground` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/numerical` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/optics-bench` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/optics` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/os` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/pathfinding` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/pendulum` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/periodic` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/plot` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/projectile` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/quantum-lab` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/quantum-vqe` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/reaction-bench` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/robotics` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/rsa-attacks` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/signals-systems` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/sorting` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/structural` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/titration-bench` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/titration` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/train` | Base layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/labs/vesper-bench` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/vlsi` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/labs/xr` | Base layout | legacy | public | yes | dynamic |
| `/aquintutor/language` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/leaderboard` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/league` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/learn/[lesson]` | own document | legacy | public, personalised | no | dynamic |
| `/aquintutor/learn` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/lesson/[id]` | AquinTutor layout | legacy | public, personalised | no | dynamic |
| `/aquintutor/lesson-index/[courseId]` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/library` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/login` | AquinTutor layout | legacy | public, personalised | no | dynamic |
| `/aquintutor/mastery` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/mind` | AquinTutor layout | legacy | public, personalised | no | dynamic |
| `/aquintutor/moderate` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/notifications` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/offline` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/onboarding` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/partner` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/partners` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/partnerships` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/paths/[slug]` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/paths` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/player` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/practice/[slug]` | own document | legacy | public, personalised | no | dynamic |
| `/aquintutor/practice-hub` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/practice` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/profile` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/programs/[slug]` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/programs` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/progress` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/quantum/composer` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/recall` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/receipt/[id]` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/record` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/research/citation` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/research/collab` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/research/grants` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/research` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/research/literature` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/research-workspace` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/review` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/rewards` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/roadmap` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/schools/[slug]` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/schools` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/search` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/security` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/settings` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/shared-progress/[token]` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/shop` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/signup` | AquinTutor layout | legacy | public, personalised | no | dynamic |
| `/aquintutor/stages` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/start` | AquinTutor layout | legacy | public, personalised | no | dynamic |
| `/aquintutor/stories/[slug]` | own document | legacy | public, personalised | yes | dynamic |
| `/aquintutor/study-calendar` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/systems` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/teach` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/test/[slug]/result` | own document | legacy | public, personalised | yes | dynamic |
| `/aquintutor/test/[slug]/run` | own document | legacy | public, personalised | no | dynamic |
| `/aquintutor/test/[slug]` | own document | legacy | public, personalised | yes | dynamic |
| `/aquintutor/tests` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/tots` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/transcript` | AquinTutor layout | legacy | public, personalised | no | dynamic |
| `/aquintutor/tutor` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/universe` | AquinTutor layout | legacy | public | yes | dynamic |
| `/aquintutor/vod/[id]` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/vod` | AquinTutor layout | legacy | public, personalised | yes | dynamic |
| `/aquintutor/xp` | AquinTutor layout | legacy | public, personalised | yes | dynamic |

## Portal pages (173)

| Route | Frame | Design | Reach | Index | Cache |
|---|---|---|---|---|---|
| `/hei/portal/[token]/findings` | HEI shell | editorial | signed in | no | dynamic |
| `/hei/portal/[token]/submit` | HEI shell | editorial | signed in | no | dynamic |
| `/hei/portal/[token]` | HEI shell | editorial | signed in | no | dynamic |
| `/hei/portal` | HEI shell | editorial | signed in | no | dynamic |
| `/portal/achievements` | Base layout | legacy | signed in | no | dynamic |
| `/portal/activate` | other | legacy | signed in | no | dynamic |
| `/portal/appeals` | Base layout | legacy | signed in | no | dynamic |
| `/portal/appeals/new` | Base layout | legacy | signed in | no | dynamic |
| `/portal/applications/[id]` | Base layout | legacy | signed in | no | dynamic |
| `/portal/applications` | Base layout | legacy | signed in | no | dynamic |
| `/portal/approvals` | own document | legacy | signed in | no | dynamic |
| `/portal/certificate/[number]` | own document | legacy | signed in | no | dynamic |
| `/portal/claim/[token]` | Base layout | legacy | signed in | no | dynamic |
| `/portal/clubs/[slug]` | Base layout | legacy | signed in | no | dynamic |
| `/portal/clubs` | Base layout | legacy | signed in | no | dynamic |
| `/portal/consultant` | other | legacy | signed in | no | dynamic |
| `/portal/contract` | other | legacy | signed in | no | dynamic |
| `/portal/course-waivers` | Base layout | legacy | signed in | no | dynamic |
| `/portal/courses/[slug]/discuss` | own document | legacy | signed in | no | dynamic |
| `/portal/courses/[slug]` | own document | legacy | signed in | no | dynamic |
| `/portal/courses/external` | Base layout | legacy | signed in | no | dynamic |
| `/portal/courses` | Base layout | legacy | signed in | no | dynamic |
| `/portal/crm` | Base layout | legacy | signed in | no | dynamic |
| `/portal/decision/[id]` | Base layout | legacy | signed in | no | dynamic |
| `/portal/discussion` | own document | legacy | signed in | no | dynamic |
| `/portal/doubts/[id]` | Base layout | legacy | signed in | no | dynamic |
| `/portal/doubts` | Base layout | legacy | signed in | no | dynamic |
| `/portal/employee/assets` | other | legacy | signed in | no | dynamic |
| `/portal/employee/attendance/approvals` | other | legacy | signed in | no | dynamic |
| `/portal/employee/attendance/clock-out` | other | legacy | signed in | no | dynamic |
| `/portal/employee/attendance/corrections` | other | legacy | signed in | no | dynamic |
| `/portal/employee/attendance` | other | legacy | signed in | no | dynamic |
| `/portal/employee/attendance/overtime` | other | legacy | signed in | no | dynamic |
| `/portal/employee/attendance/roster` | other | legacy | signed in | no | dynamic |
| `/portal/employee/benefits` | other | legacy | signed in | no | dynamic |
| `/portal/employee/calendar` | other | legacy | signed in | no | dynamic |
| `/portal/employee/conduct/[id]` | other | legacy | signed in | no | dynamic |
| `/portal/employee/conduct` | other | legacy | signed in | no | dynamic |
| `/portal/employee/contract` | other | legacy | signed in | no | dynamic |
| `/portal/employee/credits/approvals` | other | legacy | signed in | no | dynamic |
| `/portal/employee/credits` | other | legacy | signed in | no | dynamic |
| `/portal/employee/delegation` | Base layout | legacy | signed in | no | dynamic |
| `/portal/employee/directory` | other | legacy | signed in | no | dynamic |
| `/portal/employee/documents` | other | legacy | signed in | no | dynamic |
| `/portal/employee/evidence` | other | legacy | signed in | no | dynamic |
| `/portal/employee/expenses` | other | legacy | signed in | no | dynamic |
| `/portal/employee/feedback` | other | legacy | signed in | no | dynamic |
| `/portal/employee/fusion` | other | legacy | signed in | no | dynamic |
| `/portal/employee/horizon` | other | legacy | signed in | no | dynamic |
| `/portal/employee/id-card` | other | legacy | signed in | no | dynamic |
| `/portal/employee/intelligence` | other | legacy | signed in | no | dynamic |
| `/portal/employee/internship` | other | legacy | signed in | no | dynamic |
| `/portal/employee/knowledge` | other | legacy | signed in | no | dynamic |
| `/portal/employee/learning` | other | legacy | signed in | no | dynamic |
| `/portal/employee/leave` | other | legacy | signed in | no | dynamic |
| `/portal/employee/loans` | other | legacy | signed in | no | dynamic |
| `/portal/employee/mail` | Base layout | legacy | signed in | no | dynamic |
| `/portal/employee/onboarding` | Base layout | legacy | signed in | no | dynamic |
| `/portal/employee/payslips` | other | legacy | signed in | no | dynamic |
| `/portal/employee/performance` | other | legacy | signed in | no | dynamic |
| `/portal/employee/procurement` | other | legacy | signed in | no | dynamic |
| `/portal/employee/profile` | other | legacy | signed in | no | dynamic |
| `/portal/employee/projects/[id]` | other | legacy | signed in | no | dynamic |
| `/portal/employee/projects` | other | legacy | signed in | no | dynamic |
| `/portal/employee/referrals` | other | legacy | signed in | no | dynamic |
| `/portal/employee/reports` | other | legacy | signed in | no | dynamic |
| `/portal/employee/reports/team` | other | legacy | signed in | no | dynamic |
| `/portal/employee/schedule/approvals` | other | legacy | signed in | no | dynamic |
| `/portal/employee/schedule` | other | legacy | signed in | no | dynamic |
| `/portal/employee/security` | Base layout | legacy | signed in | no | dynamic |
| `/portal/employee/support` | other | legacy | signed in | no | dynamic |
| `/portal/employee/timesheet` | other | legacy | signed in | no | dynamic |
| `/portal/employee/wallet` | other | legacy | signed in | no | dynamic |
| `/portal/employee` | own document | legacy | signed in | no | dynamic |
| `/portal/enroll-face` | own document | legacy | signed in | no | dynamic |
| `/portal/face-data` | Base layout | legacy | signed in | no | dynamic |
| `/portal/face-setup` | Base layout | legacy | signed in | no | dynamic |
| `/portal/feed/company` | own document | legacy | signed in | no | dynamic |
| `/portal/feed` | Base layout | legacy | signed in | no | dynamic |
| `/portal/flashcards` | Base layout | legacy | signed in | no | dynamic |
| `/portal/forgot` | Base layout | legacy | signed in | no | dynamic |
| `/portal/freelance` | other | legacy | signed in | no | dynamic |
| `/portal/groups` | Base layout | legacy | signed in | no | dynamic |
| `/portal/hackathons/[slug]` | Base layout | legacy | signed in | no | dynamic |
| `/portal/hackathons` | Base layout | legacy | signed in | no | dynamic |
| `/portal/hr-support/[id]` | Base layout | legacy | signed in | no | dynamic |
| `/portal/hr-support` | Base layout | legacy | signed in | no | dynamic |
| `/portal` | Base layout | legacy | signed in | no | dynamic |
| `/portal/intern` | other | legacy | signed in | no | dynamic |
| `/portal/interviews` | own document | legacy | signed in | no | dynamic |
| `/portal/jobs/[slug]` | Base layout | legacy | signed in | no | dynamic |
| `/portal/jobs` | Base layout | legacy | signed in | no | dynamic |
| `/portal/lead` | other | legacy | signed in | no | dynamic |
| `/portal/library` | Base layout | legacy | signed in | no | dynamic |
| `/portal/liveclass` | Base layout | legacy | signed in | no | dynamic |
| `/portal/login` | Admin layout | legacy | signed in | no | dynamic |
| `/portal/mail` | Base layout | legacy | signed in | no | dynamic |
| `/portal/manager/[employeeId]` | other | legacy | signed in | no | dynamic |
| `/portal/manager/completion/[employeeId]` | other | legacy | signed in | no | dynamic |
| `/portal/manager` | other | legacy | signed in | no | dynamic |
| `/portal/meet/[id]` | Base layout | legacy | signed in | no | dynamic |
| `/portal/meet` | Base layout | legacy | signed in | no | dynamic |
| `/portal/mentor` | own document | legacy | signed in | no | dynamic |
| `/portal/mentors/[slug]` | Base layout | legacy | signed in | no | dynamic |
| `/portal/mentors` | Base layout | legacy | signed in | no | dynamic |
| `/portal/messages` | Base layout | legacy | signed in | no | dynamic |
| `/portal/my-record-access` | Base layout | legacy | signed in | no | dynamic |
| `/portal/notes/share/[token]` | Base layout | legacy | signed in | no | dynamic |
| `/portal/notes` | Base layout | legacy | signed in | no | dynamic |
| `/portal/notifications` | Base layout | legacy | signed in | no | dynamic |
| `/portal/offer/[token]` | Base layout | legacy | signed in | no | dynamic |
| `/portal/onboarding` | Base layout | legacy | signed in | no | dynamic |
| `/portal/organization` | own document | legacy | signed in | no | dynamic |
| `/portal/parent` | Base layout | legacy | signed in | no | dynamic |
| `/portal/profile/edit` | Base layout | legacy | signed in | no | dynamic |
| `/portal/profile` | Base layout | legacy | signed in | no | dynamic |
| `/portal/requests/fee-waiver/[id]` | Base layout | legacy | signed in | no | dynamic |
| `/portal/requests` | Base layout | legacy | signed in | no | dynamic |
| `/portal/requests/visvambhara/[id]` | Base layout | legacy | signed in | no | dynamic |
| `/portal/resume-builder` | Base layout | legacy | signed in | no | dynamic |
| `/portal/search` | own document | legacy | signed in | no | dynamic |
| `/portal/security` | Base layout | legacy | signed in | no | dynamic |
| `/portal/sign-out` | Base layout | legacy | signed in | no | dynamic |
| `/portal/signup` | Base layout | legacy | signed in | no | dynamic |
| `/portal/study-abroad/[id]` | Base layout | legacy | signed in | no | dynamic |
| `/portal/study-abroad` | Base layout | legacy | signed in | no | dynamic |
| `/portal/study-abroad/new` | Base layout | legacy | signed in | no | dynamic |
| `/portal/submissions` | Base layout | legacy | signed in | no | dynamic |
| `/portal/submissions/new` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tasks/[id]` | own document | legacy | signed in | no | dynamic |
| `/portal/tasks` | own document | legacy | signed in | no | dynamic |
| `/portal/team-groups` | Base layout | legacy | signed in | no | dynamic |
| `/portal/team` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/brand-kit` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/canvas-pro` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/canvas` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/compress` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/extract` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/from-image` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/ide` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/img-bgremove` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/img-compress` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/img-convert` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/img-crop` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/img-meme` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/img-resize` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/img-rotate` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/img-watermark` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/merge` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/notebook` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/ocr` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/organize` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/pagenumber` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/pass` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/rotate` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/sign` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/split` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/templates` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/to-jpg` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/unlock` | Base layout | legacy | signed in | no | dynamic |
| `/portal/tools/watermark` | Base layout | legacy | signed in | no | dynamic |
| `/portal/totp-setup` | other | legacy | signed in | no | dynamic |
| `/portal/visvambhara` | Base layout | legacy | signed in | no | dynamic |
| `/portal/volunteer` | other | legacy | signed in | no | dynamic |
| `/portal/waivers` | Base layout | legacy | signed in | no | dynamic |
| `/portal/wallet` | Base layout | legacy | signed in | no | dynamic |
| `/portal/wellbeing` | Base layout | legacy | signed in | no | dynamic |
| `/portal/wellness/consult` | Base layout | legacy | signed in | no | dynamic |
| `/portal/wellness/consultant` | Base layout | legacy | signed in | no | dynamic |
| `/portal/wellness` | Base layout | legacy | signed in | no | dynamic |
| `/portal/worklog` | Base layout | legacy | signed in | no | dynamic |
| `/portal/workspace` | Base layout | legacy | signed in | no | dynamic |

## Admin pages (360)

| Route | Frame | Design | Reach | Index | Cache |
|---|---|---|---|---|---|
| `/admin/access-preview` | Admin layout | legacy | admin | no | dynamic |
| `/admin/accessibility` | Admin layout | legacy | admin | no | dynamic |
| `/admin/activity` | Admin layout | legacy | admin | no | dynamic |
| `/admin/admissions` | Admin layout | legacy | admin | no | dynamic |
| `/admin/ai-interview-templates` | Admin layout | legacy | admin | no | dynamic |
| `/admin/analytics/domains/[domain]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/analytics/domains` | other | legacy | admin | no | dynamic |
| `/admin/analytics/workforce` | Admin layout | legacy | admin | no | dynamic |
| `/admin/analytics` | Admin layout | legacy | admin | no | dynamic |
| `/admin/animations` | Admin layout | legacy | admin | no | dynamic |
| `/admin/announcements/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/announcements` | Admin layout | legacy | admin | no | dynamic |
| `/admin/announcements/recognition` | Admin layout | legacy | admin | no | dynamic |
| `/admin/api-keys` | Admin layout | legacy | admin | no | dynamic |
| `/admin/app-settings` | Admin layout | legacy | admin | no | dynamic |
| `/admin/appeals` | Admin layout | legacy | admin | no | dynamic |
| `/admin/application-sources` | Admin layout | legacy | admin | no | dynamic |
| `/admin/applications/[id]/decision` | Admin layout | legacy | admin | no | dynamic |
| `/admin/applications/[id]/offer-letter` | Admin layout | legacy | admin | no | dynamic |
| `/admin/applications/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/applications/dedup` | Admin layout | legacy | admin | no | dynamic |
| `/admin/applications` | Admin layout | legacy | admin | no | dynamic |
| `/admin/applications/intents` | Admin layout | legacy | admin | no | dynamic |
| `/admin/applications/invitations` | Admin layout | legacy | admin | no | dynamic |
| `/admin/applications/new` | Admin layout | legacy | admin | no | dynamic |
| `/admin/aquintutor/courses/[id]/edit` | Admin layout | legacy | admin | no | dynamic |
| `/admin/aquintutor/courses/[id]/lessons/[lid]/edit` | Admin layout | legacy | admin | no | dynamic |
| `/admin/aquintutor/courses` | Admin layout | legacy | admin | no | dynamic |
| `/admin/aquintutor/curriculum` | Admin layout | legacy | admin | no | dynamic |
| `/admin/aquintutor` | Admin layout | legacy | admin | no | dynamic |
| `/admin/aquintutor-bootstrap` | Admin layout | legacy | admin | no | dynamic |
| `/admin/assessments` | Admin layout | legacy | admin | no | dynamic |
| `/admin/assets` | Admin layout | legacy | admin | no | dynamic |
| `/admin/audit/chat` | Admin layout | legacy | admin | no | dynamic |
| `/admin/audit` | Admin layout | legacy | admin | no | dynamic |
| `/admin/backup` | Admin layout | legacy | admin | no | dynamic |
| `/admin/billing` | Admin layout | legacy | admin | no | dynamic |
| `/admin/campus-ambassadors` | Admin layout | legacy | admin | no | dynamic |
| `/admin/campus` | Admin layout | legacy | admin | no | dynamic |
| `/admin/certificates` | Admin layout | legacy | admin | no | dynamic |
| `/admin/chat` | Admin layout | legacy | admin | no | dynamic |
| `/admin/community-moderation` | Admin layout | legacy | admin | no | dynamic |
| `/admin/contact` | Admin layout | legacy | admin | no | dynamic |
| `/admin/content` | Admin layout | legacy | admin | no | dynamic |
| `/admin/course-waivers` | Admin layout | legacy | admin | no | dynamic |
| `/admin/courses/[id]/edit` | Admin layout | legacy | admin | no | dynamic |
| `/admin/courses/[id]/sessions` | Admin layout | legacy | admin | no | dynamic |
| `/admin/courses/edit` | Admin layout | legacy | admin | no | dynamic |
| `/admin/courses/external` | Admin layout | legacy | admin | no | dynamic |
| `/admin/courses` | Admin layout | legacy | admin | no | dynamic |
| `/admin/credential-transfer` | Admin layout | legacy | admin | no | dynamic |
| `/admin/credentials` | Admin layout | legacy | admin | no | dynamic |
| `/admin/credits` | Admin layout | legacy | admin | no | dynamic |
| `/admin/departments/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/departments` | Admin layout | legacy | admin | no | dynamic |
| `/admin/deployment-check` | Admin layout | legacy | admin | no | dynamic |
| `/admin/diag` | Admin layout | legacy | admin | no | dynamic |
| `/admin/diagnostics` | Admin layout | legacy | admin | no | dynamic |
| `/admin/enrolment` | Admin layout | legacy | admin | no | dynamic |
| `/admin/era-editor-demo` | Admin layout | legacy | admin | no | dynamic |
| `/admin/events/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/events` | Admin layout | legacy | admin | no | dynamic |
| `/admin/feature-flags` | Admin layout | legacy | admin | no | dynamic |
| `/admin/fee-waiver-coupons` | Admin layout | legacy | admin | no | dynamic |
| `/admin/fee-waivers` | Admin layout | legacy | admin | no | dynamic |
| `/admin/feedback` | Admin layout | legacy | admin | no | dynamic |
| `/admin/finance/invoices/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/finance/invoices` | Admin layout | legacy | admin | no | dynamic |
| `/admin/finance/invoices/settings` | Admin layout | legacy | admin | no | dynamic |
| `/admin/finance` | Admin layout | legacy | admin | no | dynamic |
| `/admin/forms/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/forms` | Admin layout | legacy | admin | no | dynamic |
| `/admin/governance/audit` | Admin layout | legacy | admin | no | dynamic |
| `/admin/governance/consent` | Admin layout | legacy | admin | no | dynamic |
| `/admin/governance` | Admin layout | legacy | admin | no | dynamic |
| `/admin/governance/retention` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hardening` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hei/claims` | HEI admin layout | legacy | admin | no | dynamic |
| `/admin/hei/crawlers` | HEI admin layout | legacy | admin | no | dynamic |
| `/admin/hei/entity-types` | HEI admin layout | legacy | admin | no | dynamic |
| `/admin/hei/findings` | HEI admin layout | legacy | admin | no | dynamic |
| `/admin/hei/import` | HEI admin layout | legacy | admin | no | dynamic |
| `/admin/hei` | HEI admin layout | legacy | admin | no | dynamic |
| `/admin/hei/institutions` | HEI admin layout | legacy | admin | no | dynamic |
| `/admin/hei/leads` | HEI admin layout | legacy | admin | no | dynamic |
| `/admin/hei/legal` | HEI admin layout | legacy | admin | no | dynamic |
| `/admin/hei/replies` | HEI admin layout | legacy | admin | no | dynamic |
| `/admin/hei/rti` | HEI admin layout | legacy | admin | no | dynamic |
| `/admin/hei/score/[id]` | HEI admin layout | legacy | admin | no | dynamic |
| `/admin/hei/stories` | HEI admin layout | legacy | admin | no | dynamic |
| `/admin/hei/submetrics` | HEI admin layout | legacy | admin | no | dynamic |
| `/admin/hei/submissions` | HEI admin layout | legacy | admin | no | dynamic |
| `/admin/hei/surveys` | HEI admin layout | legacy | admin | no | dynamic |
| `/admin/hei/v1-methodology` | HEI admin layout | legacy | admin | no | dynamic |
| `/admin/help` | Admin layout | legacy | admin | no | dynamic |
| `/admin/helpdesk` | Admin layout | legacy | admin | no | dynamic |
| `/admin/helpdesk/knowledge/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/helpdesk/knowledge` | Admin layout | legacy | admin | no | dynamic |
| `/admin/horizon/employee/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/horizon` | Admin layout | legacy | admin | no | dynamic |
| `/admin/horizon/integration` | Admin layout | legacy | admin | no | dynamic |
| `/admin/horizon/interpretation` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/attendance` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/attendance/reports` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/benefits/enrolments` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/benefits` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/bgv` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/classification` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/completion/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/completions` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/contracts` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/contracts/probation` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/credits/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/credits` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/documents/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/documents` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/employees/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/employees` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/flags` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/fusion/[employeeId]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/fusion` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/holidays` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/horizon` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/id-cards` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/intelligence/[employeeId]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/intelligence` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/internships` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/leave` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/leave/workflow` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/onboarding/journey` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/onboarding` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/payroll/bonuses` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/payroll/claims` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/payroll/components` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/payroll` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/payroll/loans` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/payroll/reports` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/performance/cycles` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/performance/feedback` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/performance/learning` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/performance/skills` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/performance` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/portals` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/promotions/[id]/letter` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/promotions` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/recommendation` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/reconciliation` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/reports` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/requisitions` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/role-compare` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/separation` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/separation/settlement` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/separations` | other | legacy | admin | no | dynamic |
| `/admin/hr/signals/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/signals` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/training` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/transfers` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/wallet` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/warnings/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr/warnings` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr-support/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/hr-support` | Admin layout | legacy | admin | no | dynamic |
| `/admin/i18n` | Admin layout | legacy | admin | no | dynamic |
| `/admin/identity-verifications` | Admin layout | legacy | admin | no | dynamic |
| `/admin` | Admin layout | legacy | admin | no | dynamic |
| `/admin/infra` | Admin layout | legacy | admin | no | dynamic |
| `/admin/instructors` | Admin layout | legacy | admin | no | dynamic |
| `/admin/interviews/[id]/intelligence` | Admin layout | legacy | admin | no | dynamic |
| `/admin/interviews/[id]/scorecard` | Admin layout | legacy | admin | no | dynamic |
| `/admin/interviews/ai/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/interviews/ai` | Admin layout | legacy | admin | no | dynamic |
| `/admin/interviews/manual/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/interviews/manual` | Admin layout | legacy | admin | no | dynamic |
| `/admin/interviews` | Admin layout | legacy | admin | no | dynamic |
| `/admin/intl-payments` | Admin layout | legacy | admin | no | dynamic |
| `/admin/jobs` | Admin layout | legacy | admin | no | dynamic |
| `/admin/knowledge` | Admin layout | legacy | admin | no | dynamic |
| `/admin/learning/assign` | Admin layout | legacy | admin | no | dynamic |
| `/admin/learning/catalogue` | Admin layout | legacy | admin | no | dynamic |
| `/admin/learning/person/[employeeId]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/learning/progress` | Admin layout | legacy | admin | no | dynamic |
| `/admin/learning-analytics` | Admin layout | legacy | admin | no | dynamic |
| `/admin/learning` | Admin layout | legacy | admin | no | dynamic |
| `/admin/llm` | Admin layout | legacy | admin | no | dynamic |
| `/admin/login` | Base layout | legacy | admin | no | dynamic |
| `/admin/lti` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/analytics` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/api` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/automation` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/billing` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/campaigns/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/campaigns` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/contacts/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/contacts` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/continuity` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/domains/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/domains` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/enterprise/audit` | other | legacy | admin | no | dynamic |
| `/admin/mail/enterprise/consent` | other | legacy | admin | no | dynamic |
| `/admin/mail/enterprise/data` | other | legacy | admin | no | dynamic |
| `/admin/mail/enterprise/holds` | other | legacy | admin | no | dynamic |
| `/admin/mail/enterprise` | other | legacy | admin | no | dynamic |
| `/admin/mail/enterprise/organizations` | other | legacy | admin | no | dynamic |
| `/admin/mail/enterprise/retention` | other | legacy | admin | no | dynamic |
| `/admin/mail/enterprise/search` | other | legacy | admin | no | dynamic |
| `/admin/mail/enterprise/security` | other | legacy | admin | no | dynamic |
| `/admin/mail/enterprise/support` | other | legacy | admin | no | dynamic |
| `/admin/mail/enterprise/users` | other | legacy | admin | no | dynamic |
| `/admin/mail/event-bus` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/groups` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/health` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/integrations` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/lists` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/mailboxes` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/performance` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/rules` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/settings` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/setup` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/shared` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/templates` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/tenants` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail/webhooks` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mail` | Admin layout | legacy | admin | no | dynamic |
| `/admin/mentors` | Admin layout | legacy | admin | no | dynamic |
| `/admin/messages` | Admin layout | legacy | admin | no | dynamic |
| `/admin/moderation-live` | Admin layout | legacy | admin | no | dynamic |
| `/admin/moderation` | Admin layout | legacy | admin | no | dynamic |
| `/admin/notification-log` | Admin layout | legacy | admin | no | dynamic |
| `/admin/notifications-setup` | Admin layout | legacy | admin | no | dynamic |
| `/admin/notifications` | Admin layout | legacy | admin | no | dynamic |
| `/admin/observability` | Admin layout | legacy | admin | no | dynamic |
| `/admin/offer/blank` | Admin layout | legacy | admin | no | dynamic |
| `/admin/offer/templates` | Admin layout | legacy | admin | no | dynamic |
| `/admin/offer-verifications` | Admin layout | legacy | admin | no | dynamic |
| `/admin/offers` | Admin layout | legacy | admin | no | dynamic |
| `/admin/offline-work` | Admin layout | legacy | admin | no | dynamic |
| `/admin/offline` | Admin layout | legacy | admin | no | dynamic |
| `/admin/ops` | Admin layout | legacy | admin | no | dynamic |
| `/admin/org/graph` | Admin layout | legacy | admin | no | dynamic |
| `/admin/org/structure` | Admin layout | legacy | admin | no | dynamic |
| `/admin/paid-stuck` | Admin layout | legacy | admin | no | dynamic |
| `/admin/partnerships` | Admin layout | legacy | admin | no | dynamic |
| `/admin/paths` | Admin layout | legacy | admin | no | dynamic |
| `/admin/proctoring/[session]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/proctoring` | Admin layout | legacy | admin | no | dynamic |
| `/admin/procurement` | Admin layout | legacy | admin | no | dynamic |
| `/admin/procurement/vendors` | Admin layout | legacy | admin | no | dynamic |
| `/admin/products` | Admin layout | legacy | admin | no | dynamic |
| `/admin/profile` | Admin layout | legacy | admin | no | dynamic |
| `/admin/profiles/[userId]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/profiles` | Admin layout | legacy | admin | no | dynamic |
| `/admin/projects/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/projects` | Admin layout | legacy | admin | no | dynamic |
| `/admin/projects/roadmap` | Admin layout | legacy | admin | no | dynamic |
| `/admin/rbac` | Admin layout | legacy | admin | no | dynamic |
| `/admin/recruitment/dashboard` | Admin layout | legacy | admin | no | dynamic |
| `/admin/recruitment/feedback/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/recruitment/feedback` | Admin layout | legacy | admin | no | dynamic |
| `/admin/recruitment` | Admin layout | legacy | admin | no | dynamic |
| `/admin/recruitment/referrals` | Admin layout | legacy | admin | no | dynamic |
| `/admin/recruitment/talent-pool` | Admin layout | legacy | admin | no | dynamic |
| `/admin/render-policy` | Admin layout | legacy | admin | no | dynamic |
| `/admin/resumes/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/resumes` | Admin layout | legacy | admin | no | dynamic |
| `/admin/roles/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/roles/diagnose` | Admin layout | legacy | admin | no | dynamic |
| `/admin/roles/divisions` | Admin layout | legacy | admin | no | dynamic |
| `/admin/roles` | Admin layout | legacy | admin | no | dynamic |
| `/admin/roles/intelligence` | Admin layout | legacy | admin | no | dynamic |
| `/admin/roles/new` | Admin layout | legacy | admin | no | dynamic |
| `/admin/samarth/applications/[id]` | SAMARTH admin frame | legacy | admin | no | dynamic |
| `/admin/samarth/applications` | SAMARTH admin frame | legacy | admin | no | dynamic |
| `/admin/samarth/discovery` | SAMARTH admin frame | legacy | admin | no | dynamic |
| `/admin/samarth/engagements/[id]` | SAMARTH admin frame | legacy | admin | no | dynamic |
| `/admin/samarth/engagements` | SAMARTH admin frame | legacy | admin | no | dynamic |
| `/admin/samarth/events` | SAMARTH admin frame | legacy | admin | no | dynamic |
| `/admin/samarth/fees` | SAMARTH admin frame | legacy | admin | no | dynamic |
| `/admin/samarth/geo` | SAMARTH admin frame | legacy | admin | no | dynamic |
| `/admin/samarth` | SAMARTH admin frame | legacy | admin | no | dynamic |
| `/admin/samarth/insights/[id]` | SAMARTH admin frame | legacy | admin | no | dynamic |
| `/admin/samarth/insights` | SAMARTH admin frame | legacy | admin | no | dynamic |
| `/admin/samarth/partners/[id]` | SAMARTH admin frame | legacy | admin | no | dynamic |
| `/admin/samarth/partners` | SAMARTH admin frame | legacy | admin | no | dynamic |
| `/admin/samarth/search` | SAMARTH admin frame | legacy | admin | no | dynamic |
| `/admin/samarth/x/[id]` | SAMARTH admin frame | legacy | admin | no | dynamic |
| `/admin/samarth/x` | SAMARTH admin frame | legacy | admin | no | dynamic |
| `/admin/schedule` | Admin layout | legacy | admin | no | dynamic |
| `/admin/schools` | Admin layout | legacy | admin | no | dynamic |
| `/admin/search` | Admin layout | legacy | admin | no | dynamic |
| `/admin/sections` | Admin layout | legacy | admin | no | dynamic |
| `/admin/security` | Admin layout | legacy | admin | no | dynamic |
| `/admin/settings/face` | Admin layout | legacy | admin | no | dynamic |
| `/admin/settings/permissions` | Admin layout | legacy | admin | no | dynamic |
| `/admin/settings` | Admin layout | legacy | admin | no | dynamic |
| `/admin/setup` | Admin layout | legacy | admin | no | dynamic |
| `/admin/skills/ontology` | Admin layout | legacy | admin | no | dynamic |
| `/admin/sos` | Admin layout | legacy | admin | no | dynamic |
| `/admin/study-abroad/consultants` | Admin layout | legacy | admin | no | dynamic |
| `/admin/study-abroad` | Admin layout | legacy | admin | no | dynamic |
| `/admin/submissions/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/submissions` | Admin layout | legacy | admin | no | dynamic |
| `/admin/sync` | Admin layout | legacy | admin | no | dynamic |
| `/admin/talent/access` | Admin layout | legacy | admin | no | dynamic |
| `/admin/talent/candidates` | Admin layout | legacy | admin | no | dynamic |
| `/admin/talent/codes` | Admin layout | legacy | admin | no | dynamic |
| `/admin/talent/identity` | Admin layout | legacy | admin | no | dynamic |
| `/admin/talent` | Admin layout | legacy | admin | no | dynamic |
| `/admin/talent/onboarding` | Admin layout | legacy | admin | no | dynamic |
| `/admin/talent/opportunities` | Admin layout | legacy | admin | no | dynamic |
| `/admin/talent/pipeline` | Admin layout | legacy | admin | no | dynamic |
| `/admin/talent/selected` | Admin layout | legacy | admin | no | dynamic |
| `/admin/talent/sources` | Admin layout | legacy | admin | no | dynamic |
| `/admin/team/roles` | Admin layout | legacy | admin | no | dynamic |
| `/admin/test-payment` | Admin layout | legacy | admin | no | dynamic |
| `/admin/tests/[id]/translations` | Admin layout | legacy | admin | no | dynamic |
| `/admin/tests/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/tests/attempts/[id]/integrity` | Admin layout | legacy | admin | no | dynamic |
| `/admin/tests/attempts/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/tests/attempts` | Admin layout | legacy | admin | no | dynamic |
| `/admin/tests/sentinel/[attemptId]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/tests` | Admin layout | legacy | admin | no | dynamic |
| `/admin/threads` | Admin layout | legacy | admin | no | dynamic |
| `/admin/tutor` | Admin layout | legacy | admin | no | dynamic |
| `/admin/user-settings` | Admin layout | legacy | admin | no | dynamic |
| `/admin/users/[id]` | Admin layout | legacy | admin | no | dynamic |
| `/admin/users` | Admin layout | legacy | admin | no | dynamic |
| `/admin/visvambhara-access` | Admin layout | legacy | admin | no | dynamic |
| `/admin/vod` | Admin layout | legacy | admin | no | dynamic |
| `/admin/wellness/consultants` | Admin layout | legacy | admin | no | dynamic |
| `/admin/wellness` | Admin layout | legacy | admin | no | dynamic |
| `/admin/xp-config` | Admin layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/analytics` | AquinTutor admin layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/console` | AquinTutor admin layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/courses/[id]/edit` | AquinTutor layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/courses/[id]/lessons/[lid]/edit` | AquinTutor layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/courses` | AquinTutor admin layout | legacy | admin | no | dynamic |
| `/aquintutor/admin` | AquinTutor layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/lms/assignments` | AquinTutor layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/lms/course-home` | AquinTutor layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/lms/grade` | AquinTutor layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/lms/gradebook` | AquinTutor layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/lms` | AquinTutor layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/lms/interop` | AquinTutor layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/lms/live` | AquinTutor layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/lms/media` | AquinTutor layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/lms/sections` | AquinTutor layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/login` | AquinTutor layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/logout` | other | legacy | admin | no | dynamic |
| `/aquintutor/admin/mind` | AquinTutor admin layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/moderator` | AquinTutor admin layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/partner` | AquinTutor admin layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/partners` | AquinTutor layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/payouts` | AquinTutor admin layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/people` | AquinTutor admin layout | legacy | admin | no | dynamic |
| `/aquintutor/admin/teacher` | AquinTutor admin layout | legacy | admin | no | dynamic |
| `/founder/admin/held-records` | Admin layout | legacy | admin | no | dynamic |
| `/founder/admin/legal-hold` | Admin layout | legacy | admin | no | dynamic |
| `/founder/admin/wellness` | Admin layout | legacy | admin | no | dynamic |
| `/founder/admin` | Base layout | legacy | admin | no | dynamic |

## Endpoints (442)

Grouped by their first two path segments.

| Prefix | Endpoints |
|---|---:|
| `/admin/api` | 11 |
| `/admin/finance` | 1 |
| `/admin/hr` | 3 |
| `/admin/logout` | 1 |
| `/announcements/[slug]` | 1 |
| `/api/2fa` | 8 |
| `/api/activity` | 1 |
| `/api/admin` | 57 |
| `/api/ai` | 1 |
| `/api/apply` | 1 |
| `/api/aquintutor` | 91 |
| `/api/auth` | 11 |
| `/api/careers` | 6 |
| `/api/certificates` | 1 |
| `/api/cron` | 9 |
| `/api/discuss` | 2 |
| `/api/discussion` | 1 |
| `/api/export` | 3 |
| `/api/forge` | 1 |
| `/api/forms` | 4 |
| `/api/founder` | 4 |
| `/api/fx` | 1 |
| `/api/health` | 4 |
| `/api/help` | 3 |
| `/api/hiring` | 2 |
| `/api/hr` | 1 |
| `/api/id-card` | 3 |
| `/api/interviews` | 1 |
| `/api/jobs` | 1 |
| `/api/jobs-feed` | 1 |
| `/api/kernel` | 2 |
| `/api/labs` | 1 |
| `/api/lessons` | 2 |
| `/api/location` | 2 |
| `/api/lti` | 2 |
| `/api/mail` | 66 |
| `/api/mailops` | 1 |
| `/api/meet` | 2 |
| `/api/metrics` | 1 |
| `/api/offer-verification` | 2 |
| `/api/offline` | 2 |
| `/api/payments` | 13 |
| `/api/plugins` | 3 |
| `/api/portal` | 23 |
| `/api/proctoring` | 1 |
| `/api/push` | 3 |
| `/api/rbac` | 1 |
| `/api/render` | 1 |
| `/api/resume` | 2 |
| `/api/runtime` | 3 |
| `/api/safety` | 3 |
| `/api/samarth` | 1 |
| `/api/search` | 1 |
| `/api/talent` | 2 |
| `/api/tests` | 5 |
| `/api/track` | 1 |
| `/api/track-location` | 1 |
| `/api/uploads` | 1 |
| `/api/v1` | 52 |
| `/api/xp` | 1 |
| `/aquintutor/calendar` | 1 |
| `/aquintutor/logout` | 1 |
| `/portal/logout` | 1 |
| `/portal/payslip` | 1 |
| `/sitemap.xml` | 1 |
| `/visvambhara/[module]` | 1 |
