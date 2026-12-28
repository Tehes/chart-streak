# Chart Streak API

GitHub Pages serves the game at https://tehes.github.io/chart-streak/.
The Worker at https://chart-streak.tehes.workers.dev resolves recording
identifiers using Deezer. It needs no bindings or chart files.

## Recording lookup

`GET /recording/{ISRC}` takes the primary ISRC and up to four reviewed equivalent
ISRCs as repeated `alternative` parameters in preference order. The browser also
sends optional `artist` and `title` search hints (up to 300 characters each).
Each track must match the requested ISRC exactly and have a
positive ID, readable status, German availability where reported, an HTTPS
preview and an HTTPS cover. Artist and title checks belong to editorial review.

If the ISRC lookup returns an unavailable listing with that exact code, the Worker
checks Deezer’s alternative and searches using Deezer’s own artist and title fields.
If the listing is absent or lacks usable metadata, the Worker can search with
the chart hints instead. Both the search hit and the individual track record
must carry the requested ISRC. A text match alone never qualifies. Missing
recordings advance to the next reviewed code. The cache key contains the ordered
ISRCs only.

Success returns `{ "id": "…", "isrc": "…", "cover": "…" }`. Successful lookups
are held for up to six hours in each Worker isolate, with at most 512 entries.
Unavailable recordings return `{ "unavailable": true }`. A Deezer request failure
returns HTTP 502 and the browser offers to retry the same song.

## Local checks

Run `deno test` for simulated API and chart checks. Run `deno task api` to serve
the local Worker on port 8787 alongside the static site at http://127.0.0.1:5500.
The browser uses the local Worker on that origin. The annual maintenance workflow
is in [the review guide](../tools/verify-charts-prompt.md).

## Deployment

Cloudflare Workers Builds deploys `chart-streak` from `master` when a push
changes `api/main.js`, `api/worker.config.json` or `api/deploy.sh`.
Preview builds are disabled. The deploy command runs from the repository root
with no separate build step.

```sh
npx --yes --package=cf@1.2.0 -- sh api/deploy.sh
```

This migration removes the ID endpoint. Coordinate the two releases because
previous clients will lose availability checks when the Worker changes.
Verify the Worker build and the recording endpoint before releasing the frontend.

For initial setup or recovery, run `cf auth whoami` and `sh api/deploy.sh --dry-run`.
Check the account and staged files before running `sh api/deploy.sh` to publish
the local Worker.

## Smoke test

```sh
url=https://chart-streak.tehes.workers.dev
curl -i -H "Origin: http://127.0.0.1:5500" "$url/health"
curl -i -H "Origin: https://tehes.github.io" "$url/recording/DEN120102119?alternative=DEMA61600590"
curl -i "$url/health"
```

Expect HTTP 200 for health and recording metadata or unavailability, followed
by HTTP 403 for the request without an origin. Confirm that the returned ISRC
belongs to the request. Start a game and shuffle to check the current cover colors.
