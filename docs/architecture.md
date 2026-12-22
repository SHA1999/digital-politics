# Architecture

```
 phone / browser                              server
┌───────────────────────────────┐        ┌─────────────────────────────┐
│ React views   MapLibre engine │        │ Caddy: HTTPS, static files  │
│        store (zustand)        │  /api  ├─────────────────────────────┤
│        packages/core  ◄───────┼────────┼──► packages/core            │
│ IndexedDB queue, service worker│       │ Fastify API                 │
└───────────────────────────────┘        ├─────────────────────────────┤
                                         │ PostgreSQL + PostGIS, RLS   │
                                         └─────────────────────────────┘
```

`packages/core` has no browser or server code. Both sides run the same functions for coverage, permissions and conflict handling, so a phone without a signal shows what the server will later agree with.

## Decisions

**Two boundary trees.** Administrative units (district, mandal, village) and electoral units (assembly, ward, booth) are separate tables with their own validity dates. Neither assumes it contains the other, because delimitation and district reorganisation happen at different times. `geo.booth_village` records where they meet, by area share.

**Boundary edits are versions.** Saving creates a draft and publishing names one exact draft. The source boundary is never overwritten. Publishing does not yet re-assign streets to the new shape, so totals keep using the source boundary until the geography is rebuilt.

**Changes, not records, are synced.** Each action becomes a small operation with an id made on the device. The server stores an id once, so a batch can be sent again after a dropped connection. For task status the latest device time wins, with the id as tie-breaker, so all devices reach the same result in any order. Tracks and visits are only ever added.

**Three layers of access control.** The token names tenant and member. Row-level security limits every query to the tenant, even if a query forgets its filter, because each transaction runs as a role that cannot bypass it. Role and area rules in `core/access.ts` then decide what a member may see and do.

**Activity history is a hash chain.** Each entry's hash covers the previous one. The database refuses updates and deletes. Someone with full database rights could still disable that, and `/v1/audit/verify` would then report the first broken entry. An owner who rewrote the entire chain would not be detected, so export the newest hash somewhere else regularly if that matters to you.

**Coverage and visits stay apart.** GPS fixes are cleaned by accuracy and speed, matched to street segments by distance and direction, and stored as covered stretches of each street. A street counts as covered at 60% of its length. Passing a house never records a visit.

## Roles

| | State user | Manager | Coordinator | Field worker | Analyst |
|---|---|---|---|---|---|
| Sees | all seats | one seat | one mandal | own booths, tracks and tasks | results and state totals |
| Edits boundaries | yes | yes | drafts only | no | no |
| Assigns work | yes | yes | in the mandal | no | no |
| Records tracks and visits | yes | yes | yes | yes | no |
| Reads activity history | yes | yes | no | no | no |

`packages/core/src/access.ts` is the reference.

## Growing to a state

What is ready: seat keys on every row, a geography bundle per seat, vector tiles from PostGIS for all layers, seat summaries, and indexes by tenant, seat and day.

What needs building first:

1. A bundle for each seat. The pipeline takes one seat's mandals today, and the web app loads one bundle.
2. A job that fills `app.seat_summary` from fieldwork. It holds sample data now.
3. Partitioning `app.track` by month, and moving raw GPS fixes to object storage. One campaign records roughly 500 fixes.
4. Scoped first downloads. Bootstrap sends 14 days for one seat, about 1 MB compressed.
5. One sync lock per seat instead of per tenant.

## Known limits

- Browsers stop GPS when the screen is off, so the app keeps the screen on while recording. Recording in a pocket needs a native wrapper such as Capacitor with a background location plug-in.
- A recording in progress is saved on the phone every few fixes and offered again after a restart.
- Everyone signs in with a password. There is no OTP, password reset or user management screen yet.
- Unsent changes on a shared phone stay there until the same person signs in again.

## How the 3D scene is drawn

`apps/web/src/map/engine.ts` owns the MapLibre map: ground, roads, borders, camera and clicks. `scene.ts` is one MapLibre custom layer that uses three.js in the same WebGL context, so there is a single canvas and a shared depth buffer.

- **Buildings** are merged into blocks of about 420 m and dropped when out of view. Windows, doors and night lights are computed in the shader. A small texture holds each building's visit colour, so a new visit changes four bytes and no geometry.
- **Shadows** redraw the building mesh flattened along the sun's direction. This needs no shadow map and follows the time of day.
- **Trails** store the time at every point. Replay changes one number per frame.
- **Columns** in Elections, Plan and State read their heights from a texture and glide between values.
- `light.ts` holds the three times of day. They also decide whether panels are light or dark.
- The scene starts lighter on phones and drops shadows, trees and sharpness if frames arrive slowly. Add `?q=high`, `?q=mid` or `?q=low` to the address to fix the level.
