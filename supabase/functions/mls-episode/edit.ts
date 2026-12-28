// The parts of making an episode that don't need anything online: numbering what was said, and turning
// the numbers Claude chose back into passages that can be played.

export type Word = [start: number, end: number, text: string]; // Times in milliseconds.
export type Recording = { media_id: string; title: string; question_id: string | null; recorded_at: number; timings: Word[] };
export type Sentence = { media: string; start: number; end: number; text: string }; // Times in seconds.
export type Piece = Sentence & { id: number; part: number | null; why?: string };
export type Range = { from: number; to: number };
export type Plan = {
  parts: { title: string; question: string | null; passages: Range[] }[];
  left_out: (Range & { why: string })[];
};

const LONG_PAUSE = 2000;
const MOST_WORDS = 60;
// A little quiet kept around each passage, so that it doesn't start or stop abruptly.
const BEFORE = 200;
const AFTER = 350;
const ENDS = /[.!?…]["'”’)]*$/;
const SHORT_FORMS = /^(mr|mrs|ms|dr|fr|sr|st|no)\.$/i;

// Splits a recording into sentences. Someone who talks without a break is split at long pauses too.
export function sentences({ media_id, timings }: Recording): Sentence[] {
  const result: Sentence[] = [];
  let first = 0;
  timings.forEach(([, end, text], i) => {
    const next = timings[i + 1];
    const over = !next || (ENDS.test(text) && !SHORT_FORMS.test(text)) || next[0] - end >= LONG_PAUSE || i - first + 1 >= MOST_WORDS;
    if (!over) return;
    const start = timings[first][0];
    // Neighbours share the quiet between them, so nobody's word is ever cut into.
    const before = first ? Math.max(0, start - timings[first - 1][1]) / 2 : start;
    const after = next ? Math.max(0, next[0] - end) / 2 : AFTER;
    result.push({
      media: media_id,
      start: (start - Math.min(BEFORE, before)) / 1000,
      end: (end + Math.min(AFTER, after)) / 1000,
      text: timings.slice(first, i + 1).map((word) => word[2]).join(" "),
    });
    first = i + 1;
  });
  return result;
}

// What Claude reads: every sentence with a number, under the recording it is from.
export function numbered(recordings: Recording[], all: Sentence[]): string {
  let n = 0;
  return recordings.map((recording, i) => {
    const lines = [];
    while (n < all.length && all[n].media === recording.media_id) lines.push(`[${n + 1}] ${all[n++].text}`);
    const date = new Date(Number(recording.recorded_at)).toISOString().slice(0, 10);
    return lines.length ? `Recording ${i + 1}, ${date}, titled “${recording.title}”\n${lines.join("\n")}` : "";
  }).filter(Boolean).join("\n\n");
}

// Every sentence ends up in exactly one piece, whatever the plan says: used at most once, and anything that
// isn't used is listed as left out, so nothing the person said can disappear without them seeing it.
export function toPieces(plan: Plan, all: Sentence[]): { parts: { title: string; question: string | null }[]; pieces: Piece[] } {
  const taken = new Set<number>();
  const pieces: Piece[] = [];
  const add = (numbers: number[], part: number | null, why?: (n: number) => string) => {
    let last = -1;
    for (const n of numbers) {
      if (taken.has(n) || !all[n]) continue;
      taken.add(n);
      const piece = pieces[pieces.length - 1];
      const reason = why?.(n);
      if (last >= 0 && n === last + 1 && piece.media === all[n].media && piece.why === reason) {
        piece.end = all[n].end;
        piece.text += ` ${all[n].text}`;
      } else pieces.push({ id: pieces.length + 1, ...all[n], part, ...(reason && { why: reason }) });
      last = n;
    }
  };
  const range = ({ from, to }: Range) => {
    const numbers = [];
    for (let n = Math.max(1, from); n <= Math.min(all.length, to); n += 1) numbers.push(n - 1);
    return numbers;
  };

  const parts: { title: string; question: string | null }[] = [];
  const asked = new Set<string>();
  for (const { title, question, passages } of plan.parts) {
    const before = pieces.length;
    add(passages.flatMap(range), parts.length);
    if (pieces.length === before) continue;
    const ask = question && !asked.has(question) ? question : null;
    if (ask) asked.add(ask);
    parts.push({ title: title.trim().slice(0, 100), question: ask });
  }
  const reasons = new Map<number, string>();
  for (const item of plan.left_out) for (const n of range(item)) reasons.set(n, item.why);
  add(all.map((_, n) => n), null, (n) => reasons.get(n) ?? "other");
  return { parts, pieces };
}
