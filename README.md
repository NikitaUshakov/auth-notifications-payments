# Auth + Real-Time Notifications + Payments

A small, framework-agnostic foundation for a web platform: secure user
authentication, real-time in-app notifications, and payment processing that
runs in Stripe's test mode and flips to live with one env var change.

## Stack

- **Node.js + Express** for the HTTP API.
- **SQLite** (via `better-sqlite3`) for storage — zero setup, swap for
  Postgres/MySQL later by replacing `src/db.js` without touching the rest of
  the code (every other module only talks to `db` through prepared statements).
- **JWT access tokens (15 min) + rotating refresh tokens** for session
  security. Refresh tokens are single-use: each `/auth/refresh` call revokes
  the old token and issues a new pair, so a leaked, already-used refresh
  token is dead on arrival. `logoutAll` revokes every session for a user
  (e.g. on a password change).
- **Socket.io** for real-time notifications. Sockets authenticate the
  handshake with the same JWT used for REST calls, then join a
  per-user room so `notifyUser(userId, event, payload)` only reaches that
  user's open connections.
- **Stripe** (test mode) for payments. Payment intents are created
  server-side and confirmed via signed webhook, not by trusting the client,
  so a user can't fake a successful payment by hitting an endpoint directly.

## Run it

```bash
npm install
JWT_SECRET=$(openssl rand -hex 32) \
STRIPE_SECRET_KEY=sk_test_... \
npm start
```

Then:

```bash
curl -X POST localhost:3000/auth/register \
  -H 'content-type: application/json' \
  -d '{"email":"alice@example.com","password":"correct-horse-battery"}'
```

Use the returned `accessToken` as a `Bearer` header for `/me` and
`/payments/intents`, and as `auth.token` in the Socket.io client handshake
to receive `payment:update` events in real time.

Point a Stripe CLI listener at `/webhooks/stripe` during development:

```bash
stripe listen --forward-to localhost:3000/webhooks/stripe
```

## Test

```bash
npm test
```

24 tests, all offline: the payment tests inject a fake Stripe client (no
network calls, no real account needed) and the notification tests spin up a
real Socket.io server/client pair over a local port to verify a user only
ever receives their own events.

## Endpoints

| Method | Path                      | Auth | Notes |
|--------|---------------------------|------|-------|
| POST   | `/auth/register`          | –    | `{email, password}` (password ≥ 8 chars) |
| POST   | `/auth/login`              | –    | `{email, password}` |
| POST   | `/auth/refresh`            | –    | `{refreshToken}`, rotates the token |
| POST   | `/auth/logout`             | –    | `{refreshToken}`, revokes it |
| GET    | `/me`                       | Bearer | returns the authenticated user id |
| POST   | `/payments/intents`         | Bearer | `{amountCents, currency}` -> Stripe client secret |
| GET    | `/payments/intents/:id`     | Bearer | payment status, scoped to the requesting user |
| POST   | `/webhooks/stripe`          | Stripe signature | updates payment status, pushes a `payment:update` socket event |

## Extending this

- Swap `src/db.js` for a Postgres pool behind the same function names to
  scale past a single process.
- Add a `password_changed_at` column and call `logoutAll` from a
  `/auth/change-password` route to force re-login on other devices.
- The notification room key (`user:<id>`) can be widened to
  `org:<id>` rooms if you need team-wide broadcasts later.
