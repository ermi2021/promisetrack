# Technical guide

How PromiseTrack is built, and why. The README explains how to run it, and the solution design explains what it does for the user.

## How the parts fit together

One Node.js server serves the React app, answers the API and runs background jobs. Postgres stores everything. Gemini, Gmail and Google Calendar are called only from the server.

**The daily check**

1. GitHub Actions calls the server, or the owner presses *Run daily check*. The server saves a job and answers at once.
2. The job reads new replies in the email threads the agent started.
3. For each invoice, the rules engine chooses one action, or decides to wait.
4. Gemini writes the reminders. Code checks each one, and uses a plain version if a check fails.
5. The email is sent, or it waits in Approvals. The reasons are saved with it.

**A client's reply**

1. Gemini turns the email into structured data: promises, disputes, questions, a request for more time, or an accepted plan.
2. Code checks the quotes, dates and amounts. If anything fails, the reply goes to the owner.
3. For a dispute, Postgres finds passages in the contract and past emails, and Gemini weighs them.
4. The promise, dispute, evidence, plan and answer are saved in one transaction.

## Reading the code

1. `server/rules.ts`: `decide()` looks at one invoice and returns one action, with every rule it checked. It uses no AI and no database.
2. `server/plans.ts`: `makeOffer()` turns "we need more time" into amounts and dates inside the owner's limits.
3. `server/ai/validate.ts`: `check()` decides whether to trust Gemini's reading. `reminderIsSafe()` does the same for an email it wrote.
4. `server/evidence.ts`: finds the passages, and `checkVerdict()` refuses any quote that is not really there.
5. `server/replies.ts`: `processReply()` does the slow work first, then saves everything together.
6. `server/matching.ts`: `matchPayment()` compares one bank payment with the open invoices.
7. `server/forecast.ts`: 600 simulated futures, drawn from how late each client paid before.
8. `server/actions.ts`: `sendAction()` claims an email, sends it and records the result.
9. `server/engine.ts` and `server/jobs.ts`: one daily check, and how it survives a restart.
10. `web/src/main.tsx`: `act()` runs every button. `useJob` in `web/src/api.ts` follows a run and refreshes the screen.

## Design decisions

**AI proposes, code decides.** A model can be wrong, or be misled by the text of an email. It never changes a balance, a limit or an invoice status directly.

**Code works out payment plans.** Gemini reads what the client wants and writes the message. The amounts and dates come from code, and are checked again just before sending.

**Payment matching uses no AI.** It changes a balance, so it must be exact and testable. Unsure cases go to the owner.

**Postgres full-text search, not a vector database.** Contracts are short, and disputes use the same words as the invoice line. Vectors would help if clients used very different words.

**Jobs live in Postgres.** The free server can stop at any time. A job has a lease that is renewed while it runs, so the next start can take over an abandoned one.

**A missing email is better than two.** If the server stops while Gmail is sending, the app cannot know the result. It asks the owner and never resends by itself.

**A small, fast model.** Reading a short email does not need a large model. The model is one setting, and `npm run eval` measures it on labelled replies.

## What I would do next

- Run the background worker as its own service, so several can run at once.
- Add a live bank connection and Gmail push notifications.
- Read contracts from PDF files.
- Add user accounts with roles, and Postgres row-level security.
- Use versioned database migrations and error monitoring.
