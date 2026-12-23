# Kshetra: constituency and campaign management

A map-first app for political parties, MLAs and election teams in India. It starts with one real Assembly constituency, **160 Dharmavaram** in Sri Sathya Sai district, Andhra Pradesh, and is built to grow to a whole state.

## Try it

Node 22 or later. No database, key or account is needed for the demo.

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:5173. The menu at the top right switches between the master admin, a manager, coordinators, field workers and an analyst. The తెలుగు button switches language.

For the full system with PostgreSQL, PostGIS and sign-in, see [docs/deployment.md](docs/deployment.md).

## What works

| Module | What you can do |
|---|---|
| Map | Drill from state to house on a flat street map with 81,789 buildings, coloured by visit. Day and night colours, satellite, and an optional 3D view. Administrative and electoral layers switch separately. Edit, draw, import (GeoJSON, KML, WKT), check and publish boundaries |
| Field replay | Play back any of 14 days of walking, auto and car campaigns on a timeline, or follow one campaign with live speed and distance. Distance, unique streets, repeats and missed areas. House visits are counted separately and never inferred from GPS |
| Areas & teams | Give each field worker a mandal or a village. Assignments by booth and street, status, and an activity history that shows tampering |
| Planning | Missed streets, repeats, homes not visited and unfinished work. Compare days. Get suggested work for tomorrow and assign it |
| Elections | Turnout, vote share, margin and leader by mandal, village, ward or booth across three polls, with an interactive what-if |
| State | 175 Andhra Pradesh and 119 Telangana seats on one map, performance and data quality |
| Field app | Installable on phones. GPS recording, visits and tasks, all usable offline and sent later |

## Who sees what

| Role | Map |
|---|---|
| Master admin | Andhra Pradesh and Telangana, then any part of the constituency |
| Manager | The constituency |
| Coordinator | One mandal |
| Field worker | Only the mandal, village or villages given to them |

An admin, manager or coordinator sets a worker's area in Areas & teams. The server applies the same limits to visits, tracks and work. The boundary, street and building files are public open data, are the same for everyone and are not secret.

## Real and synthetic data

| Real | Synthetic, and labelled so in the app |
|---|---|
| Mandal and village boundaries, constituency outline | Municipal wards and booth areas |
| Streets, buildings, water, terrain, satellite image | People, tracks, visits, assignments |
| Outlines of all 294 seats | Electors, turnout and every vote, with fictional parties |

Building heights are estimates. Read [docs/data-sources.md](docs/data-sources.md) before relying on any boundary, including why the files circulated as "ECI" boundaries were not used.

## Privacy rules built into the code

- Results exist only as booth totals. Booths with under 100 votes, or where everyone voted the same way, are withheld on the server.
- A visit stores who called, where, when and one of three outcomes. There is no field for party support, caste or religion, and the API refuses unknown fields.
- Buildings carry no names. The app never predicts how a person votes.

## Tests

```bash
npm test
```

```bash
TEST_DATABASE_URL=postgres://postgres@localhost:5432/postgres npm run test:api
```

```bash
npm run test:e2e
```

The API tests create and drop their own database. Set `E2E_DATABASE_URL` to an empty database to include the browser tests against the server, and `CHROMIUM` to use a browser that is already installed.

## Layout

| Path | Contents |
|---|---|
| `apps/web` | React app, installable, works offline |
| `apps/api` | Fastify API |
| `packages/core` | Rules shared by both: GPS matching, coverage, validation, elections, permissions, sync, sample data |
| `db/migrations` | PostgreSQL and PostGIS schema with row-level security |
| `pipeline` | Python scripts that built the geography |
| `docs` | [Architecture](docs/architecture.md), [API](docs/openapi.yaml), [data sources](docs/data-sources.md), [deployment](docs/deployment.md) |
