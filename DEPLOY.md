# Deploying Apparatus

Two supported paths. Both keep BYOK keys out of the image (pass at runtime).

## A) Docker Compose — self-host with GROBID (recommended)

This is the full system: the app **plus** a GROBID service, wired together so
parsing uses GROBID automatically.

```bash
# from the repo root
GEMINI_API_KEY=sk-... docker compose up --build
# open http://localhost:3000
```

- The app reads `GROBID_URL=http://grobid:8070` (set in `docker-compose.yml`), so
  uploads are parsed by GROBID; if GROBID is unhealthy the app falls back to the
  in-process parser automatically.
- First boot pulls the GROBID image (large) and waits for its healthcheck.
- Keys: pass `GEMINI_API_KEY` / `OPENAI_API_KEY` as env (or paste in the UI).

> Note: on networks that block large downloads (e.g. a proxy capping >300 MB),
> pull the GROBID image from an unrestricted network first, or point `GROBID_URL`
> at a hosted GROBID. The app still runs fully without GROBID (fallback parser).

## B) Vercel — app only (easiest cloud)

The Next.js app deploys to Vercel as-is (no Docker). GROBID is a separate Java
service Vercel can't host, so either run a hosted GROBID and set `GROBID_URL`, or
leave it unset to use the built-in parser.

```bash
npm i -g vercel
vercel            # link + deploy a preview
vercel --prod     # production
```

Set environment variables in the Vercel dashboard (Project → Settings → Env):

| Variable | Required | Notes |
|---|---|---|
| `GEMINI_API_KEY` and/or `OPENAI_API_KEY` | for review/editing | or users paste a key in the UI |
| `OPENALEX_MAILTO` | recommended | OpenAlex polite pool |
| `GROBID_URL` | optional | a reachable GROBID; unset → fallback parser |
| `SEMANTIC_SCHOLAR_API_KEY` | optional | raises S2 rate limits |

Increase the function timeout for `/api/review` and `/api/edit` (they call the
LLM + scholarly APIs); on Vercel set `maxDuration` (already declared in the route
handlers) and use a plan that permits it.

## Build locally (standalone)

```bash
npm run build      # produces .next/standalone
node .next/standalone/server.js   # serves on :3000
```
