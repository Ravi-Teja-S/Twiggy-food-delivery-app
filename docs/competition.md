# Competition compatibility checks

From the repository root with dependencies installed and a local Docker engine running, run

```sh
npm run test:competition
```

The command starts a disposable PostgreSQL 17 Alpine container, runs the project migrations, and starts a separate Next.js development server on a random loopback port. Docker may pull the image on the first run. No existing database, running app, browser login, or Sarvam key is required. The command supplies its own database URL and ignores EVAL_BASE_URL. It removes the container and temporary app copy on completion.

The runner shares token acquisition and REST requests with `npm run eval`. It initializes the MCP SDK over Streamable HTTP and uses the same bearer credentials for REST. It checks invalid and duplicate profiles, all four diets, cart and profile isolation, ordering restrictions, approval validity, and order ownership. SQL sets up a small open restaurant and ages one Order Preview to exercise expiry without waiting ten minutes. Assertions use public responses.

Run the ordinary checks separately with

```sh
npm run typecheck
npm test
```
