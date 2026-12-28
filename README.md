# PromiseTrack

An AI accounts receivable agent for digital agencies. It chases overdue invoices, understands what clients write back, and follows up when a promised payment does not arrive.

**Reminder tools send emails. PromiseTrack handles what happens next.**

## Try it

You need Node.js 22.18 or newer. The demo needs no accounts, keys or database.

```bash
npm install
npm run build
npm start
```

Open http://localhost:3000 and choose **Open the demo**.

### A two-minute demo

1. Choose **Run daily check**. The agent sends reminders and drafts a final notice for approval.
2. Open **Larkspur Outdoor**, pick **Half now, one line is wrong**, and send it as the client.
3. The agent records a $2,400 promise, stops chasing the $1,000 line, and drafts a reply.
4. Approve the reply in **Approvals**.
5. Choose **Skip a week**, then **Next day**. The promise is missed, so the agent follows up by itself.

## How it works

Gemini reads and drafts. Fixed code decides.

| Part | Where |
| --- | --- |
| Rules: who to contact, how firmly, what needs approval | `server/rules.ts` |
| Checks on every AI answer | `server/ai/validate.ts` |
| One full run of the agent | `server/engine.ts` |
| Reading replies, recording promises and disputes | `server/replies.ts` |
| Sending email without duplicates | `server/actions.ts` |
| Jobs that survive a restart | `server/jobs.ts` |
| HTTP API | `server/app.ts` |
| Web app (React, Tailwind) | `web/src` |

**Safety**

- The database refuses a second email for the same reminder stage, promise or client message.
- If the app stops while sending, the email is flagged for the owner and never resent automatically.
- AI output is used only if its quotes are in the email and its dates and amounts are possible.
- Instructions inside a client's email cannot mark an invoice as paid or send anything. Only the owner records payments.
- Real email goes only to addresses in `ALLOWED_RECIPIENTS`.

**When Gemini is not available**, the demo uses a simple keyword reader and says so on screen. For real clients, the reply goes to the owner instead.

## Tests

```bash
npm test          # rules, safety, the full story, API
npm run typecheck
npm run eval      # accuracy on 30 labelled client replies
```

Accuracy on `tests/replies.json`:

| Reader | Correct | Acted on something the client did not say |
| --- | --- | --- |
| Gemini | Not measured yet: add a key and run `npm run eval` | |
| Keyword backup reader | 23 of 30 | 0 |

The set is small and was written for this project, so treat it as a check, not proof.

## Set up the real thing

Copy `.env.example` to `.env`. Never commit `.env`.

1. **Owner login:** run `npm run hash-password -- "your long password"` and `openssl rand -hex 32` for `SESSION_SECRET`.
2. **Gemini:** create a key in Google AI Studio and set `GEMINI_API_KEY`. The free tier may use what you send to improve Google's products, so use made-up clients.
3. **Google:** in Google Cloud, create a project, turn on the Gmail API and Google Calendar API, and set up the OAuth consent screen as External with yourself as a test user. Create an OAuth client of type *Web application* with the redirect address `http://localhost:3000/api/google/callback` (and your deployed address later).
4. Set `ALLOWED_RECIPIENTS` to the test address that plays the client.
5. Start the app, sign in as the owner, connect Google in **Settings**, and import `docs/sample-invoices.csv` after changing the email address in it.

### Deploy

1. Create a free Postgres database on Neon and copy its connection string.
2. Push this folder to GitHub and create a Blueprint on Render from `render.yaml`. Fill in the values it asks for.
3. In the GitHub repository, add the secrets `APP_URL` and `CRON_SECRET` (copy the second from Render). The daily check then runs every morning.

## Known limits

- Google access for an app in testing mode expires after 7 days. Reconnect in Settings.
- Render's free server sleeps when idle and takes about a minute to wake.
- Payments are recorded by hand. Bank and accounting integrations are future work.
