# Chart Streak API

GitHub Pages serves the game at https://tehes.github.io/chart-streak/.
The stateless Worker at https://chart-streak.tehes.workers.dev checks Deezer
track availability. It needs no bindings or chart files. The scripts in
`tools/` still use Deno locally.

## Deployment

Cloudflare Workers Builds deploys `chart-streak` from `master` when a push
changes `api/main.js`, `api/worker.config.json` or `api/deploy.sh`.
Preview builds are disabled. The deploy command runs from the repository root
with no separate build step.

```sh
npx --yes --package=cf@1.2.0 -- sh api/deploy.sh
```

For changes that affect both deployments, push the backward-compatible Worker
first. Verify the commit in Workers Builds and test the live API before pushing
the frontend.

For initial setup or recovery, run `cf auth whoami` and `sh api/deploy.sh --dry-run`.
Check the account and staged files before running `sh api/deploy.sh` to publish
the local Worker.

## Smoke test

```sh
url=https://chart-streak.tehes.workers.dev
curl -i -H "Origin: http://127.0.0.1:5500" "$url/health"
curl -i -H "Origin: https://tehes.github.io" "$url/deezer-track/526614342"
curl -i "$url/health"
```

Expect HTTP 200 with `{"ok":true}`, HTTP 200 with the requested ID as a string
and a boolean `readable`, then HTTP 403 for the missing origin. In the browser,
start a game and shuffle. Check the track requests in the network panel since
the game continues even when the availability check fails.
