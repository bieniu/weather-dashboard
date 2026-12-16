<!-- CLAUDE.md is a symlink to this file — edit only AGENTS.md -->
# Instructions for AI Agents (Copilot, Claude, Codex)

## Structure

```
backend/           FastAPI async app (Python 3.14, SQLAlchemy + aiosqlite, aiomqtt)
  app/main.py      Entrypoint — `uvicorn app.main:app`
  app/config.py    Reads config.yaml + .env
frontend/          Vanilla JS + Chart.js (vendored), no build step
  *.js             ES modules: app.js (entry, init) and the modules it pulls in (api, dom, format, icons, charts, meteogram, hero, forecast, readings, alerts, theme, ws) — imported without ?v=
  vendor/          Chart.js copied from node_modules by `npm run vendor`
  weather_icons/   22 SVG weather icons (Meteocons fill style)
utils/             Icon generation scripts
  generate_icons.py  Generates weather icons from SVGs
  icon_with_bg.svg   Icon template with background
  icon.svg           Base icon SVG
tests/backend/     Tests (pytest)
.venv/             Python virtual environment (root dir)
config.yaml        Sensor definitions (name, type, unit, round, color, group, history_hours)
pyproject.toml     Project config, deps, ruff/ty settings (root dir)
README.md          Minimal docs — icon source reference only
```

## Setup & run

```bash
uv sync --frozen   # run from root (requires uv installed)
# Requires .env in project root with MQTT_BROKER, MQTT_USER, MQTT_PASSWORD
# (optional: MQTT_BASE_TOPIC, default weather-dashboard)
uvicorn app.main:app --host 0.0.0.0 --port 8332   # run from backend/
# Or from root:
docker compose up
```

## Key points

- Backend mounts `/api/weather/*` router, then serves `../frontend/` as static files at `/`
- PWA: `frontend/service-worker.js` is registered from `app.js` (inline scripts are blocked by CSP). Its `VERSION` constant names the cache and is bumped by `scripts/set_version.sh`; the precache list must only contain files that exist (a single 404 aborts the install), which `tests/frontend/service-worker.test.js` checks. Every ES module imported by `app.js` must be listed in `APP_MODULES` (precached under its plain path); the same test fails if one is missing.
- Chart.js is a `dependency` in `package.json` and its browser bundle lives in `frontend/vendor/` (same-origin, CSP `script-src 'self'`). After a version bump run `npm run vendor`; `npm run vendor:check` (CI + pre-commit) fails while the copy is stale.
- MQTT topic pattern: `{mqtt_base_topic}/{sensor_key}` (base topic from `Settings.mqtt_base_topic`, env var `MQTT_BASE_TOPIC`, default `weather-dashboard`)
- WebSocket at `/api/weather/ws` pushes live readings (a browser `Origin` outside `settings.allowed_origins`, or more than `MAX_WS_CONNECTIONS` (500) open handlers / `MAX_WS_CONNECTIONS_PER_IP` (5) per `client_key` (IPv4 address or IPv6 /64), is refused before `accept()`, which the browser sees as HTTP 403; slow clients are closed after `WS_SEND_TIMEOUT_SECONDS`); REST at `/api/weather/sensors`, `/api/weather/current` (single query; the frontend uses it for current values at startup and after a reconnect), and `/api/weather/history/{parameter}?hours=N` (charts only; default `DEFAULT_HISTORY_HOURS` = 24, mirrored by `HISTORY_HOURS` in `frontend/api.js`; numeric sensors only (400 otherwise); at most `MAX_HISTORY_POINTS` = 1000 real rows by even-stride sampling that keeps the first and last reading)
- Frontend startup: the WebSocket opens before the initial requests (`loadHistory` merges live points that arrive meanwhile); reconnects use 5 s → 60 s backoff with jitter, `visibilitychange`/`online` reconnect immediately, and every reconnect backfills `/current`, chart histories, alerts, the forecast and the sun state; while the handshake keeps failing (cap reached, server unreachable) the page polls `/current` every 60 s (`WS_POLL_INTERVAL_MS` in `frontend/ws.js`) and stops as soon as a socket opens
- MQTT payload limits: `MAX_PAYLOAD_BYTES` (64 kB), non-object JSON and NaN/inf are rejected, strings are cut to their column width, forecasts keep the first `MAX_FORECAST_ITEMS`
- Alerts: the `alerts` topic carries meteorological and hydrological warnings with the same payload (`value`, `valid_to`, optional `level` yellow/orange/red or null); a `valid_to` beyond `MAX_ALERT_VALID_HOURS` (IMGW hydro warnings send `9999-12-31T23:59:59+00:00` for "no end date") is clamped to now + 48 h − 1 min; `/api/weather/alerts` returns every alert with `valid_to` in the future newest first, and `frontend/alerts.js` shows only the newest valid alert, falling back to the next-newest when it expires; null level shows the green icon
- DB cleanup: deletes readings older than 30d, runs at startup and then every hour in a background asyncio task; `/health` returns 503 when a background task has died
- Logging: `LOG_LEVEL` env var (default `INFO`) configures the root logger in `lifespan`
- DB migrations: `init_db()` in `backend/app/database.py` applies schema migrations from the `_MIGRATIONS` list, then creates any index declared on the models that the existing table lacks (`create_all` never touches existing tables). When adding a new column to `WeatherReading`, add it to `_MIGRATIONS`; a new `Index` in `__table_args__` needs no migration entry. Extend `test_init_db_adds_missing_columns_and_indexes` either way. The model uses `Mapped[...]`/`mapped_column`; datetime columns use the `UTCDateTime` type (`models.py`), which stores UTC and always loads tz-aware UTC values.
- Sensor types: `SensorConfig.type` is the `SensorType` StrEnum (`config.py`); an unknown type in `config.yaml` fails at startup. MQTT parsing is a registry `PARSERS[SensorType]` in `mqtt_client.py` — a new sensor type needs a parser there (returning the row and the broadcast payload) and nothing else; `Settings.key_for_type()` finds the configured key for a type.
- SQLite pragmas: every connection gets `journal_mode=WAL`, `synchronous=NORMAL`, `busy_timeout=5000` via `create_engine_with_pragmas()` (tests use the same factory). WAL keeps `weather.db-wal`/`-shm` files next to the database, so back it up with `sqlite3 weather.db ".backup out.db"` (or `VACUUM INTO`), never by copying `weather.db` alone while the app runs.
- Linting: `ruff check backend` (run from root)
- Formatting: `ruff format backend` (run from root). Ruff selects `ALL` rules with minimal ignores (D203, D213).
- Type checking: `ty check backend` (run from root). configured in `pyproject.toml` (root).
- Both ruff and ty are dev dependencies — install via `uv sync --frozen` from root.
- Pre-commit wrapper: `prek` (reads `.pre-commit-config.yaml`). Run `prek run --all-files` to run all hooks.
- `.env` is gitignored; example vars in docker-compose.yml: `MQTT_BROKER`, `MQTT_PORT`, `MQTT_USER`, `MQTT_PASSWORD`, `MQTT_BASE_TOPIC`
- Middleware is pure ASGI (no `BaseHTTPMiddleware`): `RateLimitMiddleware` (`ratelimit.py`) resolves the raw client IP with `client_ip(scope)` (`Cf-Connecting-IP`, else socket peer) into `scope["state"]["real_ip"]` and limits `/api/*` per `client_key` (IPv4 address, or the IPv6 /64 since one subscriber owns a whole /64; unparsable values as is); `SecurityHeadersMiddleware` (`main.py`, outermost) adds CSP (`script-src`/`connect-src 'self'` + Umami host, `base-uri`, `form-action`, `object-src 'none'`, `frame-ancestors 'none'`), `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Cache-Control`: `no-cache` for `/`, `/index.html`, `/service-worker.js` and every other static path without `?v=` (icons, ES modules), `no-store` for `/api/*`, `immutable` for `?v=` assets on 200/304 only; a Cache-Control already set by the app is kept.
- Page layout (`index.html` is a static skeleton, filled once `/sensors` has loaded): the hero (`hero.js`: condition icon and text, the headline value = the first meteogram row, text sensors and the headline's grouped sensors as facts, and the "pasiak" — the headline's history as 96 stripes coloured by temperature, shown only when its unit is `°C`; a stripe without a reading (sensors publish only on change) is interpolated from its neighbours when a reading lies within the hover tolerance, and stays empty otherwise), the alert ribbon (`alerts.js`), the meteogram (`meteogram.js`) and the forecast (`forecast.js`). `readings.js` routes a reading from the WebSocket or `/current` to the right module by sensor type.
- Meteogram: every numeric sensor without `group` is a row (label | line | value); a sensor with `group: <key>` is an extra line in that sensor's row (`Settings._check_groups` rejects a group that is missing, non-numeric or itself grouped at startup). Rows sharing a `history_hours` form a block with one time axis; the window ends at `Date.now()` and slides every minute. `charts.js` keeps one Chart.js chart per row with hidden linear axes and no tooltip; the axis ticks, night shading, crosshair, value dot and readout are HTML drawn by `meteogram.js`, positioned in percent of the window, so one hover time reads every row (pointer, or arrow keys on a focused block). The hover time is shared with the pasiak in the hero.
- Sun: the `sun` topic carries `value` (above/below horizon) and optional ISO 8601 `sunrise`/`sunset` (the next events), stored in the `sunrise`/`sunset` columns and returned by `/sun` and the WebSocket message. `nightSpans()` in `icons.js` shades the night in the meteogram by repeating those two times every 24 h.
- Inline `style="..."` attributes are blocked by the CSP (`style-src 'self'`): set dynamic styles through the CSSOM (`el.style...`) and build markup with `createElement`/`textContent`, not HTML strings with config values.
- Sensor colours in `config.yaml` are one set validated for colour-blind separation on both the light and the dark surface; icons in the page are the Meteocons SVGs plus two inline SVGs in the theme button (no icon font).
- Theme: CSS renders the OS preference before JS runs (no flash), including the theme button's sun/moon icon; an explicit toggle is stored in `localStorage` under `theme`.
- Deployment: the Cloudflare tunnel is the only public entry point. docker-compose binds 8332 to `127.0.0.1` only, uvicorn runs without `--proxy-headers`, and the client IP for rate limiting / WebSocket caps comes solely from `Cf-Connecting-IP` (falling back to the socket peer; `app.ratelimit.client_ip`), and both the limiter and the WebSocket caps key on `client_key` (IPv4 address or IPv6 /64). HSTS and HTTPS redirects are configured in Cloudflare, not in the app.

## Testing

### Backend (pytest)

```bash
uv sync --group test       # install test deps (run from root)
pytest tests/backend -v    # run all backend tests (run from root)
pytest tests/backend -v --timeout=10 -k "test_mqtt"  # filter by name
```

- **Framework:** pytest + pytest-asyncio (auto mode), pytest-timeout (10s default)
- **DB:** each test gets a fresh in-memory SQLite via `db_engine` fixture
- **MQTT:** `_process_mqtt_message` tested directly with mock messages; `aiomqtt.Client` is never connected in tests
- **Time:** `freezegun` for freezing `datetime.now(UTC)`
- **WebSocket:** `WebSocketManager` unit tests plus endpoint lifecycle tests that drive the ASGI app directly with a scripted websocket scope (no TestClient, no lifespan, so no MQTT connection)
- **HTTP client:** `httpx.AsyncClient` with `ASGITransport` and `get_db` overridden to test engine

### Frontend (vitest)

```bash
npm test       # run all frontend tests with coverage (run from root)
```

- **Framework:** vitest (5.x) + happy-dom + @vitest/coverage-v8
- **Config:** `vitest.config.js` in root
- **Setup:** `tests/frontend/setup.js` — loads the `<body>` of `frontend/index.html`, sets `TZ=UTC`, and per test stubs `Chart`, `Notification`, `matchMedia` and a rejecting `fetch` via `vi.stubGlobal` (undone by `vi.unstubAllGlobals`); tests import each module directly and call `resetState()` from `app.js` before every test
- **Lint:** `npx eslint frontend/ tests/frontend scripts/` (per-file globals from the `globals` package), `npx stylelint "frontend/**/*.css"`, `npx prettier --check`
- **Coverage:** always collected via `--coverage`; check uncovered lines for missing test coverage

### Linting & type checking

```bash
ruff check backend       # ruff lint (from root)
ruff format backend      # ruff format (from root)
ty check backend         # type checking (from root)
prek run --all-files     # pre-commit wrapper
```

### After every implementation

Always verify correctness by running **all** these before committing:

```bash
ruff check backend && ty check backend && pytest tests/backend -v --timeout=10 && npm test
```

Failing any of these must be fixed before the implementation is complete.

### Test files (`tests/backend/`)

| File | What it covers |
|---|---|
| `test_config.py` | `SensorConfig` (incl. sensor type validation), `Settings` (sensors, base topic, allowed origins, log level, `key_for_type`) |
| `test_database.py` | Table creation, column + index migrations, SQLite pragmas, cleanup query plan, `get_db` |
| `test_models.py` | ORM creation, default timestamp, declared indexes, `UTCDateTime` round-trip |
| `test_schemas.py` | `WeatherReadingOut` serialization (ISO 8601 `+00:00`), nullables |
| `test_mqtt_client.py` | Topic map, `WebSocketManager` (concurrent broadcast, stalled-client drop), `_process_mqtt_message` (every sensor type + sun: stored row and broadcast; error paths, payload limits), reconnect backoff |
| `test_ratelimit.py` | Rate limiter through a minimal ASGI harness (pass, 429 + Retry-After, non-API bypass, non-http passthrough, client-IP fallback, cleanup, LRU cap, per-IP isolation), `client_key` normalisation (IPv6 /64, IPv4-mapped, brackets), shared window per /64 |
| `test_routers.py` | REST endpoints (`/sensors`, `/current`, `/history` incl. the `MAX_HISTORY_POINTS` row cap and numeric-only check), sensor structure, WebSocket origin check + global / per-key caps (incl. IPv6 /64) |
| `test_main.py` | Middleware through the real stack (per-IP rate limit via `Cf-Connecting-IP`, static bypass, CSP, security headers, Cache-Control policy, CORS), DB cleanup task, lifespan |

### Test structure conventions

- Tests use lazy imports inside each function (pytest fixtures trigger app module loading).
- `conftest.py` sets required env vars (`MQTT_BROKER`, `MQTT_USER`, `MQTT_PASSWORD`, `DATABASE_URL`) and `chdir`s to `backend/` before any app module is imported.
- `patched_session` (conftest) points the `SessionLocal` of `app.mqtt_client` and `app.main` at the per-test database; `make_message(topic, payload)` in `test_mqtt_client.py` builds MQTT messages.
- Ruff and ty both run on test files; per-file-ignores in `pyproject.toml` suppress rules inappropriate for tests (ANN, D, S101, PLC0415, etc.).
