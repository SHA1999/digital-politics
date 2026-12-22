# Deployment

## Demo only

The demo is static files. Build it and put `apps/web/dist` on any static host over HTTPS. Phones allow GPS and offline use only over HTTPS.

```bash
npm ci && npm run build
```

If the host limits the number of files, `npm run build:packed -w @kshetra/web` makes `apps/web/dist-packed` with about 50 files. That version has no offline install.

## Full system with Docker

1. Create the settings file and fill in the two secrets, using the commands inside it.

```bash
cp .env.example .env
```

2. Start everything.

```bash
docker compose up --build -d
```

3. Open http://localhost:8000. If you left `SEED_PASSWORD` empty, read the generated one:

```bash
docker compose logs setup
```

Accounts all use the domain `dharmavaram.example`: `state`, `manager`, `analyst`, `coordinator0` to `coordinator3`, and field workers by first name, such as `anitha` or `eswari`.

For a public server, set `SITE_ADDRESS` to your domain, `HTTP_PORT=80` and `HTTPS_PORT=443`. Caddy then gets a certificate.

## Without Docker

PostgreSQL 16 with PostGIS 3.4, and Node 22. The first migration creates the PostGIS extension and a role, so run it as a user who may do both.

```bash
DATABASE_URL=postgres://… npm run migrate -w @kshetra/api
```

```bash
DATABASE_URL=postgres://… npm run seed -w @kshetra/api
```

```bash
DATABASE_URL=postgres://… JWT_SECRET=… npm start -w @kshetra/api
```

```bash
VITE_API_URL=https://api.example.org npm run build -w @kshetra/web
```

If the app and API have different addresses, list the app's address in `CORS_ORIGINS`.

| API setting | Meaning |
|---|---|
| `DATABASE_URL` | required |
| `JWT_SECRET` | required, 32 characters or more. Changing it signs everyone out |
| `CORS_ORIGINS` | comma-separated web addresses |
| `TRUST_PROXY=1` | only behind your own proxy, so sign-in limits see the real address |
| `GEO_DIR` | geography bundle, `apps/web/public/data` by default |
| `DB_POOL`, `PORT`, `HOST` | 10, 8080, 0.0.0.0 |

## Before real campaign data

- Run the API as a database user that does not own the tables and is only a member of `kshetra_app`. The supplied compose file uses one user for simplicity.
- Skip the seed, or delete the demo tenant. Replace the synthetic wards, booths and results.
- Back up the database and test a restore. Keep it in India if your policy asks for that.
- GPS tracks and visits are personal data about your workers under the Digital Personal Data Protection Act 2023. Tell them, get consent and set a deletion date.
- Take legal advice on the Model Code of Conduct, spending records and the 48 hours before polling.
- Arrange map tiles you may use commercially. See [data-sources.md](data-sources.md).
- Have the security reviewed independently. The tests cover tenant isolation and permissions, and they are not a penetration test.
