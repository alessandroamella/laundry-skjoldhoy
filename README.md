# laundry-skjoldhoy

Live status of the Skjoldhøjkollegiet laundry machines, scraped from the MieleLogic API.

Live: https://laundry-skjoldhoy.vercel.app · Android widget setup: [WIDGET.md](WIDGET.md)

## Setup

`.env` (never committed):

```
MIELE_USER=...
MIELE_PASS=...
MIELE_COUNTRY=DA
```

```bash
bun install
bun run dev        # web page + API on http://localhost:3000
bun run status     # print all machines in the terminal (add --json for JSON)
bun test           # cache tests
vercel deploy --prod
```

## API

- `GET /api/states`: all laundries and machines
- `GET /api/widget`: compact summary per block; `?laundry=9533` for a single block

Responses are cached 60 s (in memory with single-flight refresh, plus the Vercel CDN via `s-maxage`), so MieleLogic gets at most about one request burst per minute no matter how many clients there are.
