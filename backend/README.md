# Backend

## Start Backend

```bash
npm run dev
```

## Tests

```bash
npm test             # unit tests, no database needed
npm run test:db      # database tests against a throwaway PostgreSQL
npm run test:db:down # stop and remove the test database container
```

`npm run test:db` starts the `db-test` service of `../docker-compose.test.yml`
(PostgreSQL 17 on `127.0.0.1:55432`, data in tmpfs, so every start is empty),
waits until it is healthy, applies all migrations with `prisma migrate deploy`
and runs the `*.db.test.ts` files with `vitest.db.config.ts`. That config sets
`DATABASE_URL` and test secrets (`JWT_SECRET`, `SESSION_SECRET`, ...) itself;
no `.env` or Docker secret is read. The container keeps running between runs
(the tests empty all tables before each test); stop it with `npm run test:db:down`.

Database tests build the app with `buildApp({ prisma })` from `src/app.ts` and
call it with `app.inject`. Helpers in `src/__tests__/helpers/db.ts`:
`testPrisma()`, `resetDatabase(prisma)` and `loginToken(app)`. They refuse to
run against any database other than the test one.

## Desktop sync

Backend for the local macOS timer service ("VTT Desktop"). The service measures
time on a Mac and syncs finished and running sessions here. Sessions are stored in
their own tables and never reach a total: `TimeEntry`, its routes and every
summary, stats, estimate and export query see them only through a booking. A
booking made in VTT Desktop creates one `TimeEntry` with source `DESKTOP`; a skip
("Not to book") claims time without creating one.

### Tables

| Table | Purpose |
| --- | --- |
| `Client`, `Project`, `CatalogState` | Catalog of clients and projects handed to the timers. `Client.bookedIn` (`VTT` default, or `TEMPO`, enforced by a check) says where the client's time is booked; projects inherit it. Only `VTT` clients accept bookings. Project keys are 2 to 32 characters (`A-Z`, `0-9`, `-`, starting with a letter), stored upper case, unique. Every catalog write bumps `CatalogState.version` in the same transaction. |
| `ImportMapping` | Owner-set rules link imports to a client or a project. Tempo uses the Jira project key, Toggl and Clockify the trimmed project text. Matching is exact. Rules leave imported entries unchanged. |
| `Device`, `DeviceToken` | One device per Mac. `macId` is bound by the first successful desktop request. Only the SHA-256 of a token is stored; a device has at most one active token. |
| `DesktopSession`, `DesktopSessionVersion` | Newest state of each desktop session plus every version received. `change` numbers come from a sequence under an advisory lock, so they commit in order. |
| `DesktopBooking` | One booking or skip per Mac-made booking id (the idempotency key): kind, day, time zone, project, amount rule, duration, description, the stored request snapshot and the `TimeEntry` of a booking. A row changes once, when a skip is undone (`undoneAt`, new `change`). |
| `DesktopClaim`, `DesktopClaimPiece` | What a booking or skip claims of a session: one claim per session (version and `ms`), with its time pieces (`start`, `end`). Never updated or deleted. |

### Endpoints

Owner routes (JWT, under `/api`): `GET /catalog`, `POST /clients`,
`PATCH /clients/:id`, `POST /projects`, `PATCH /projects/:id`,
`GET /import-mapping/unmapped`, `GET|PUT /import-mapping/rules`,
`DELETE /import-mapping/rules/:id`, `GET /import-mapping/hours`,
`GET /devices`, `POST /devices`, `POST /devices/:id/token`,
`PATCH /devices/:id`, `POST /devices/:id/revoke`. The web app uses them in the
Projects view and under Settings, Devices.

`PUT /import-mapping/rules` requires `source`, `match_value` and exactly one of
`client_id` or `project_id`. Project rules inherit the current catalog client.
Client-only rules have no project and do not contribute to project totals.
`GET /stats?desktop=actors` adds the resolved `client`, `catalogProject` (null
for a client-only rule) and the project's `projectKey` when available. Each
response preserves the original `project` text used for editing and exports.

Apply `20261216115000_import_client_target` before using this API. A previous
Prisma client expects every rule to have a project. Before rolling back to that
version, check for client-only rules and preserve them in the rollback plan.

Desktop routes (device token, under `/api/desktop`):

| Request | Purpose |
| --- | --- |
| `GET /api/desktop/me` | Device name and server time |
| `GET /api/desktop/catalog?since=<n>` | Clients and projects (a project of an archived client counts as archived); 304 when `since` is the current version |
| `PUT /api/desktop/sessions/:id/versions/:version` | Store one session version (idempotent; 409 `version_conflict` for the same version with another payload; 403 `not_owner`) |
| `GET /api/desktop/changes?after=<n>&limit=<k>` | Newest state of each session of other devices, oldest change first, plus the other devices with their last sync |
| `PUT /api/desktop/bookings/:id` | Book or skip a day's claims of sessions (201 first time, 200 for an equal retry; 400 `validation`, 404 `unknown_project`, 409 `booked_in_tempo`, `booking_conflict`, `booking_refused`) |
| `POST /api/desktop/bookings/:id/undo` | Undo a skip (200, a retry answers the same; 404 `not_found`; 409 `not_a_skip`) |
| `GET /api/desktop/bookings/changes?after=<n>&limit=<k>` | Bookings and skips of every device, newest state of each, oldest change first, with their claims and pieces |
| `GET /api/desktop/entries?from=&to=&tz=` | Existing VTT entries of up to 62 days in a time zone, for the review |

### Bookings

`PUT /api/desktop/bookings/:id` runs in one transaction under the desktop change
advisory lock and locks the claimed `DesktopSession` rows in id order. Order of
checks: body validation, stored booking with this id (equal body answers 200 with
the stored receipt, even after the client moved to Tempo; another body is 409
`booking_conflict`), project, guard. The guard refuses the whole request with 409
`booking_refused` and lists every failing claim with a reason: `unknown`,
`not_stopped`, `changed` (newest session version differs from the claimed one),
`already_claimed` (a piece overlaps a piece of an active claim of a booking or of
a skip not undone, answered with that `booking_id`) or `over_total` (active claims
plus this one exceed the session's `total_ms`). Pieces are half-open, so pieces
touching at a local midnight do not overlap. A booking creates one `DESKTOP`
`TimeEntry` (`externalId` is the booking id, `date` the `first_start`, no start or
end time); a skip creates none and can be undone, which frees its pieces. A late
retry of an undone skip answers 200 with the stored receipt and does not redo it.

`DESKTOP` rows are refused by the owner entry routes (`PUT` and `DELETE
/api/entries/:id`, `POST /api/entries/bulk-delete`, which then deletes nothing)
with 409, and `POST /api/entries` or a `PUT` with `source: "DESKTOP"` is 400. A
correction step for booked time is still to come. Empty JSON bodies on desktop
routes count as no body.

For a sum booking the duration must match the sum of its claims and the
combined personal and agent figures. A coverage booking must match the approved
coverage figure. Only an explicit custom amount is independent of those figures.

The tests `src/__tests__/desktop-booking.db.test.ts`,
`desktop-entries.db.test.ts` and `booking-totals.db.test.ts` pin the contract.

Every desktop request carries `Authorization: Bearer vttd_...` and
`X-VTT-Mac-Id: <the Mac's local device id>`. A JWT is refused on `/api/desktop/*`
and a device token everywhere else. Request and response shapes, error codes and
validation rules are the shared contract of the desktop sync plan (bodies are JSON,
errors are `{"error": "<code>", "message": "<text>"}`); the tests in
`src/__tests__/desktop.db.test.ts` pin them.

### Device tokens

The owner creates a device in Settings, Devices (or `POST /api/devices`). The
response contains the plain token (`vttd_` plus 43 base64url characters) exactly
once. It is not stored and cannot be shown again; "new token" (`POST
/api/devices/:id/token`) revokes the old one and issues another, and "revoke"
ends its access. The first desktop request binds the Mac id; another Mac id
with the same token gets 403 `mac_mismatch`.

### Running the database tests

`npm run test:db` (see Tests above) uses only the throwaway database of
`../docker-compose.test.yml`. Stop the container with `npm run test:db:down`.

### Trying the API by hand

Start the container of `../docker-compose.test.yml`, run
`DATABASE_URL=postgresql://vtt_test:vtt_test@127.0.0.1:55432/vtt_test npx prisma migrate deploy`,
start `server.ts` with test values for `JWT_SECRET`, `SESSION_SECRET`,
`ADMIN_USER` and `ADMIN_PASSWORD_HASH`, log in with `POST /api/auth/cli-login`
and call the routes with `curl`. Stop it with `npm run test:db:down`.

## Open Database

```bash
npx prisma studio
```

## Troubleshooting Steps:

- Use Prisma Studio (`npx prisma studio`) to inspect the database.
- Run `npx prisma db push` to synchronize the database schema with the Prisma schema.
