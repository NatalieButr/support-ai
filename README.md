# SupportAI

[![CI](../../actions/workflows/ci.yml/badge.svg)](../../actions/workflows/ci.yml)

An AI support agent that talks to customers, turns their requests into classified tickets and asks a human before acting on sensitive ones.

Built with **NestJS 12**, **LangGraph.js** and a local LLM (**Ollama**, llama3.1). Ticket data lives in **PostgreSQL** via **Prisma**, and the agent's state is checkpointed to Postgres, so dialogs and paused approvals survive restarts. Critical tickets raise **Telegram** alerts.

## Features

- **Conversational agent**: every message gets an LLM reply that takes the dialog history into account (the last 10 messages go into the prompt, up to 50 are kept).
- **Ticket pipeline**: the first message of a dialog is classified (category), prioritized (`low` … `critical`), tagged and saved. Follow-ups only get a reply, so no duplicate tickets are created.
- **Human in the loop**: requests to delete data, reset passwords, cancel or refund are marked for approval. The graph pauses with `interrupt()`, the team gets a Telegram alert and the ticket is saved only after `POST /tickets/confirm` with `yes`.
- **Durable state**: LangGraph checkpoints in Postgres. A server restart continues the dialog or a pending approval from where it stopped.
- **Prompt-injection defence**: input sanitization (Unicode NFKC, control characters), a blocklist of injection patterns, a guard node that flags suspicious tickets without calling the LLM, and customer text wrapped in `<user_data>` blocks in every prompt.
- **Resilient LLM calls**: per-attempt timeouts and retries with exponential backoff. Permanent errors (4xx except 408/429) are not retried. Every node has a safe fallback, so a failing LLM degrades the answer instead of failing the request.
- **Observability**: structured JSON logs in production (customer text is never logged), per-node logging, optional LangSmith tracing, and `/health`, `/health/ready` and `/health/metrics` endpoints.
- **Rate limiting**: a per-IP limit on the API (`RATE_LIMIT_PER_MINUTE`, with `429`, `Retry-After` and `X-RateLimit-*` headers); health probes are exempt.
- **Docker**: multi-stage image (non-root, healthcheck) plus a Compose stack with Postgres and a one-shot migration job.

## How the agent works

```mermaid
flowchart TD
    START([message]) --> chat
    chat -->|goodbye| closed([closed])
    chat -->|ticket already saved| dialog_end([reply only])
    chat -->|new ticket| guard
    guard -->|injection detected| saver
    guard --> classifier --> prioritizer --> tagger
    tagger -->|critical or needs approval| alert
    tagger --> saver
    alert -->|needs approval| confirmation{{"confirmation<br/>(interrupt, waits for a human)"}}
    alert --> saver
    confirmation -->|yes| saver
    confirmation -->|no| rejected([rejected, not saved])
    saver --> done([saved])
```

Each node is an injectable NestJS provider (`src/agent/nodes`), and the graph is assembled in [`src/agent/graph.ts`](src/agent/graph.ts). The state schema is defined with zod, and the message history has its own reducer ([`src/agent/state.ts`](src/agent/state.ts)).

## API

| Method | Path                                          | Description                                                                                                                                                                 |
| ------ | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST` | `/tickets`                                    | Start a dialog: `{ "userInput": "...", "threadId"?: "..." }`. Returns `201` with a saved ticket, `202` when it awaits approval, or `200` when the message closes the dialog |
| `POST` | `/tickets/chat/:threadId/messages`            | Send a follow-up message: `{ "content": "..." }`                                                                                                                            |
| `GET`  | `/tickets/chat/:threadId`                     | Dialog history and state                                                                                                                                                    |
| `POST` | `/tickets/confirm`                            | Approve or reject a paused ticket: `{ "threadId": "...", "decision": "yes" \| "no" }`                                                                                       |
| `GET`  | `/tickets`                                    | List tickets, with filters `threadId`, `status`, `priority`, `limit` and `offset`                                                                                           |
| `GET`  | `/tickets/:id`                                | One ticket                                                                                                                                                                  |
| `GET`  | `/health`, `/health/ready`, `/health/metrics` | Liveness, dependency readiness (DB and LLM), ticket metrics                                                                                                                 |

Concurrent requests to the same thread get `409 Conflict`; clients over the rate limit get `429 Too Many Requests`.

### Example

```bash
# A sensitive request pauses for approval (202)
curl -s localhost:3000/tickets -H 'Content-Type: application/json' \
  -d '{"threadId":"demo-1","userInput":"I want to delete my account"}'

# Approve it: the ticket is saved as in_progress
curl -s localhost:3000/tickets/confirm -H 'Content-Type: application/json' \
  -d '{"threadId":"demo-1","decision":"yes"}'

# Continue the dialog
curl -s localhost:3000/tickets/chat/demo-1/messages -H 'Content-Type: application/json' \
  -d '{"content":"How long will it take?"}'
```

## Getting started

### Requirements

- Node.js 22+
- PostgreSQL 15+ (or Docker)
- [Ollama](https://ollama.com) with the model pulled: `ollama pull llama3.1`

### Local run

```bash
npm install
cp .env.example .env     # then check DATABASE_URL
npm run check:env        # validates Node, packages and .env
npm run db:deploy        # applies Prisma migrations
npm run db:generate
npm run start:dev
```

### Docker

The Compose stack runs Postgres, applies migrations and starts the app. Ollama stays on the host and is reached through `host.docker.internal`.

```bash
cp .env.example .env
docker compose up --build -d
curl localhost:3000/health/ready
```

## Configuration

All settings come from `.env` and are validated at startup with zod ([`src/config/env.schema.ts`](src/config/env.schema.ts)); see [`.env.example`](.env.example) for the full list.

| Variable                                                                           | Purpose                                             |
| ---------------------------------------------------------------------------------- | --------------------------------------------------- |
| `DATABASE_URL`                                                                     | Postgres connection string                          |
| `OLLAMA_BASE_URL`, `LLM_MODEL`, `LLM_TEMPERATURE`, `LLM_NUM_CTX`, `LLM_MAX_TOKENS` | LLM settings                                        |
| `APP_PORT`, `APP_ENV`                                                              | Port; `dev` for readable logs, `prod` for JSON logs |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`                                           | Alerts; leave them empty to disable alerts          |
| `LANGSMITH_*`                                                                      | Optional tracing                                    |
| `CORS_ORIGINS`                                                                     | Allowed origins, comma-separated                    |
| `RATE_LIMIT_PER_MINUTE`                                                            | Requests per minute per client IP                   |

## Testing

```bash
npm test               # unit tests (no DB or LLM needed)
npm run test:e2e       # e2e test, needs Postgres
npm run lint
```

The unit tests cover:

- the security layer;
- retry and fallback logic;
- graph routing;
- the HIL flow;
- dialog history;
- the ticket service.

Recovery tests ([`src/agent/recovery.spec.ts`](src/agent/recovery.spec.ts)) run the real nodes with only the LLM, DB and Telegram faked. They check that a dialog and a pending approval continue on a freshly built graph.

Manual scripts against a real Postgres and Ollama:

```bash
npm run agent:test           # run the graph on sample tickets
npm run checkpoints:test     # persistence, crash recovery, thread isolation, dialog after restart
npm run checkpoints:cleanup -- --keep 50  # keep the latest 50 checkpoints per thread
npm run db:test              # DB connection and queries (rolled back)
```

## Project structure

```
src/
  agent/          LangGraph graph, state, nodes, retry logic, checkpointer
  tickets/        REST controller, service, repository, DTOs
  security/       sanitization, injection detection, prompt helpers, rate limit
  notifications/  Telegram client
  health/         liveness, readiness and metrics
  logging/        app logger and HTTP logging middleware
  config/         env schema
  db/             Prisma service
prisma/           schema and migrations
scripts/          manual checks and maintenance
```

## Known limitations

- The default llama3.1 8B model sometimes invents product details or mixes languages. A larger model gives better replies.
- The per-thread lock and the rate limit counters are in memory. Running several instances would need a shared store such as Redis.

## License

[MIT](LICENSE)
