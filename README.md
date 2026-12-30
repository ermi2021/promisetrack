# PromiseTrack

An AI accounts receivable agent for digital agencies. It works to get every invoice paid: it prevents late payments, chases overdue ones, negotiates payment plans, resolves disputes with evidence, and matches the money when it arrives.

**Reminder tools send emails. PromiseTrack handles what happens next.**

## Try it

You need Node.js 22.18 or newer. The demo needs no accounts, keys or database.

```bash
npm install
npm run build
npm start
```

Open http://localhost:3000 and choose **Open the demo**. If you set `PORT` in `.env`, use that number instead.

### A three-minute demo

1. Choose **Check now**. The agent checks in on invoices due soon, sends reminders, and prepares a final notice for you to approve.
2. Open **Larkspur Outdoor**, pick **Needs time and disputes a line**, and send it as the client.
3. In **Approvals**, open the Larkspur reply. See the contract and email quotes the agent found, and the payment plan it offers. Approve it.
4. Go back to the invoice and pick **Accepts the plan**. Each payment becomes a tracked promise.
5. In **Payments**, choose **Use a sample statement**. Clear payments are matched, and one with a missing bank fee asks you.
6. Choose **Skip a week** three times. The second payment is missed, and the agent follows up by itself.
7. Open **Why the agent acted or waited** on the invoice to see every step.

## What it does

| Feature | Where |
| --- | --- |
| Prevents late payment: a check-in 7 days before the due date | `server/rules.ts` |
| Negotiates plans inside the owner's limits, for up to 3 rounds | `server/plans.ts`, `server/negotiate.ts` |
| Resolves disputes with quotes from contracts and emails | `server/evidence.ts` |
| Matches bank payments, including partial and combined ones | `server/matching.ts`, `server/bank.ts` |
| Learns how each client pays, and forecasts 8 weeks of cash | `server/habits.ts`, `server/forecast.ts` |
| Learns wording from the owner's edits | `server/preferences.ts` |
| Shows why it acted or waited | `server/trace.ts` |

## How it works

Gemini reads, weighs evidence and writes. Fixed code decides.

| Part | Where |
| --- | --- |
| Rules: who to contact, how firmly, what needs approval | `server/rules.ts` |
| Checks on every AI answer | `server/ai/validate.ts` |
| One full run of the agent | `server/engine.ts` |
| Reading replies and recording what they mean | `server/replies.ts` |
| Sending email without duplicates | `server/actions.ts` |
| Jobs that survive a restart | `server/jobs.ts` |
| HTTP API | `server/app.ts` |
| Web app (React, Tailwind) | `web/src` |

**Safety**

- The database refuses a second email for the same reminder stage, promise or client message, and refuses to import the same bank payment twice.
- If the server stops mid-run, the next start finishes the run. An email that was only saved is sent then. One that was already on its way to Gmail is flagged for the owner and never resent automatically.
- AI output is used only if its quotes are in the email or document, and its dates and amounts are possible.
- Code works out every plan. It is checked against the owner's limits again just before it is sent.
- No AI is used to match payments or change a balance.
- Gemini writes the reminders, but one is sent only if it names the right invoice and the exact amount. Otherwise a plain version is sent.
- Instructions inside a client's email cannot mark an invoice as paid, change the limits or send anything.
- Real email goes only to addresses in `ALLOWED_RECIPIENTS`.

**When Gemini is not available**, emails use plain wording. The demo reads replies and documents with a simple keyword reader and says so on screen. For real clients, the reply goes to the owner instead.

## Tests

```bash
npm test          # rules, plans, matching, forecast, safety, the full story, API
npm run typecheck
npm run eval      # accuracy on 60 labelled client replies
```

| Reader | Replies used while building | New replies | Unsafe actions |
| --- | --- | --- | --- |
| Gemini 3.5 Flash-Lite | 40 of 40 | 20 of 20 | 0 |
| Keyword backup reader | 30 of 40 | 11 of 20 | 0 |

An unsafe action means acting on something the client did not say. The first set was used to improve the prompt. The second was not, so it is the fairer score.

Both sets are small and were written for this project, so treat it as a check, not proof. The forecast is also tested against past invoices, and the result is shown under the chart. In the demo those invoices are made up.

## Set up the real thing

Copy `.env.example` to `.env`. Never commit `.env`.

1. **Owner login:** run `npm run hash-password -- "your long password"` and `openssl rand -hex 32` for `SESSION_SECRET`.
2. **Gemini:** create a key in Google AI Studio and set `GEMINI_API_KEY`. The free tier may use what you send to improve Google's products, so use made-up clients.
3. **Google:** in Google Cloud, create a project, turn on the Gmail API and Google Calendar API, and set up the OAuth consent screen as External with yourself as a test user. Create an OAuth client of type *Web application* with the redirect address `http://localhost:3000/api/google/callback` (and your deployed address later). It must match `PUBLIC_URL`.
4. Set `ALLOWED_RECIPIENTS` to the test address that plays the client.
5. Start the app, sign in as the owner, connect Google in **Settings**, and import `docs/sample-invoices.csv` on the **Invoices** screen after changing the email address in it.
6. Add `docs/sample-agreement.txt` to the invoice, and import `docs/sample-bank-statement.csv` on the **Payments** screen.

### Deploy

1. Create a free Postgres database on Neon and copy its connection string.
2. Push this folder to GitHub and create a Blueprint on Render from `render.yaml`. Fill in the values it asks for.
3. In the GitHub repository, add the secrets `APP_URL` and `CRON_SECRET` (copy the second from Render). The daily check then runs every morning.

An older database upgrades itself the next time the server starts.

## More documentation

- [Technical guide](docs/technical-guide.md): how the parts fit together, where to start reading, and the design decisions
- Solution design: the approved document, sent with this submission

## Known limits

- Google access for an app in testing mode expires after 7 days. Reconnect in Settings.
- Render's free server sleeps when idle and takes about a minute to wake.
- Contracts are added as text. PDF files need to be pasted in.
- Bank payments come from a CSV file. A live bank connection is future work.
- The forecast covers one currency, the one with the most money owed.
