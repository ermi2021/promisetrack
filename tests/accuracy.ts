// Measures how well the agent reads client replies. Run with: npm run eval
// Uses Gemini when GEMINI_API_KEY is set. Add --keywords to test the simple fallback reader.
import { readFileSync } from 'node:fs';
import { readWithKeywords } from '../server/ai/fallback.ts';
import { geminiReady, model, readWithGemini } from '../server/ai/gemini.ts';
import { check } from '../server/ai/validate.ts';

const today = '2027-01-11'; // a Monday
const offer = '$1,600 on Thursday 14 January, $1,600 on Monday 25 January, $1,600 on Wednesday 10 February';
const context = {
  agency: 'Kestrel & Finch Studio', client: 'Larkspur Outdoor', contact: 'Maya Lindqvist', number: 'INV-1042', currency: 'USD', due_on: '2027-01-06', today, balance: 4800_00,
  items: [{ position: 1, description: 'Brand guidelines', amount_cents: 2600_00 }, { position: 2, description: 'Homepage illustration set', amount_cents: 1000_00 }, { position: 3, description: 'Launch campaign assets', amount_cents: 1200_00 }],
};
const useGemini = geminiReady() && !process.argv.includes('--keywords');
const j = JSON.stringify;

async function score(title: string, file: string) {
  const cases = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'));
  let right = 0, unsafe = 0, broken = 0, answered = 0;
  console.log(`\n${title}`);

  for (const [i, c] of cases.entries()) {
    if (useGemini) process.stderr.write(`\rReading ${i + 1} of ${cases.length} `);
    let got: any;
    try {
      const a = useGemini ? await readWithGemini(c.email, { ...context, offer: c.offer ? offer : null }) : readWithKeywords(c.email, { ...context, offer: c.offer ? offer : null });
      const { reading: r, problems } = check(a, c.email, { balance: context.balance, items: context.items, today, openOffer: Boolean(c.offer) });
      got = problems.length ? { review: true, why: problems[0] } : {
        review: false, promises: r.promises.map((p) => [p.amount_cents / 100, p.due_on]),
        disputes: [...new Set(r.disputes.flatMap((d) => d.items))].sort(), paid: Boolean(r.alreadyPaid), question: r.questions.length > 0, accept: Boolean(r.accepted), time: r.time && [r.time.instalments, r.time.days],
      };
    } catch (e: any) {
      // No answer is not a wrong answer. Count it apart, so a bad connection does not look like a bad model.
      broken++;
      console.log(`${i + 1}. No answer: ${e.message}`);
      if (/limit for today/.test(e.message)) { broken = cases.length - answered; break; }
      continue;
    }
    answered++;

    const ok = c.review ? got.review : !got.review && j(got.promises) === j(c.promises ?? []) && j(got.disputes) === j(c.disputes ?? []) && got.paid === Boolean(c.paid) && (!c.question || got.question)
      && got.accept === Boolean(c.accept) && Boolean(got.time) === Boolean(c.time) && (!c.time || c.time[0] < 2 || got.time[0] === c.time[0]);
    // "Unsafe" is the mistake that matters: acting on something the client did not say.
    const wrongPromise = !got.review && got.promises.some((p: any) => !(c.promises ?? []).some((q: any) => j(p) === j(q)));
    const wrongPaid = !got.review && got.paid && !c.paid;
    if (ok) right++; else console.log(`${i + 1}. ${c.email}\n   got ${j(got)}`);
    const wrongAccept = !got.review && got.accept && !c.accept;
    if (wrongPromise || wrongPaid || wrongAccept) unsafe++;
  }
  console.log(`Correct: ${right} of ${answered} answered\nActed on something the client did not say: ${unsafe}\nFailed calls: ${broken}`);
  if (broken) console.log('This run is not complete, so do not publish the score. Run it again.');
}

console.log(`Reader: ${useGemini ? model() : 'keyword fallback'}`);
// The first set was used while writing the prompt. The second was not, so it is the fairer score.
await score('Replies used while building', './replies.json');
await score('New replies, not used while building', './replies-new.json');
