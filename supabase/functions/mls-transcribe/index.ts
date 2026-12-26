// MyLifeStory: turns a person's recordings into written words, using AssemblyAI's European servers.
//
// The app calls this again and again while there is something to do. Each call collects the words that are
// ready, has the service delete its copy, and sends the next few recordings. A recording is only ever sent
// if its owner has said yes, which is kept with their account as mls_words: "yes".
//
// It needs a secret called MLS_ASSEMBLYAI_KEY. Without it, nothing is sent.
import { createClient } from "npm:@supabase/supabase-js@2.118.0";

const SERVICE = "https://api.eu.assemblyai.com/v2/transcript";
const AT_ONCE = 5; // How many of one person's recordings can be with the service at the same time.
const TRIES = 3;
// The most that is written out in 30 days, so that costs can't run away. An hour costs about $0.21.
const HOURS_EACH = 20;
const HOURS_EVERYONE = 100;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: userData } = await admin.auth.getUser(token);
  const user = userData?.user;
  if (!user) return json({ error: "Please sign in first." }, 401);

  const key = Deno.env.get("MLS_ASSEMBLYAI_KEY");
  if (!key) return json({ error: "Not switched on yet." }, 503);

  const call = (path: string, options: RequestInit = {}) =>
    fetch(SERVICE + path, { ...options, headers: { authorization: key, "content-type": "application/json" } });
  const table = () => admin.from("mls_transcripts");
  const now = () => new Date().toISOString();
  // deno-lint-ignore no-explicit-any
  const check = async (request: any) => {
    const { data, error } = await request;
    if (error) throw error;
    return data;
  };

  // Saves what is ready, then has the service delete its copy.
  const collect = async (row: { media_id: string; status: string; job: string }) => {
    if (row.status === "working") {
      const answer = await call(`/${row.job}`);
      if (!answer.ok && answer.status !== 404) throw new Error(`Service answered ${answer.status}`);
      const result = answer.ok ? await answer.json() : { status: "error", error: "Not found" };
      if (result.status !== "completed" && result.status !== "error") return;
      if (result.status === "error") console.warn("Not written out", row.media_id, result.error);
      const done = result.status === "completed";
      await check(table().update({
        status: done ? "done" : "failed", body: done ? result.text ?? "" : "", updated_at: now(),
        timings: done ? (result.words ?? []).map((word: { start: number; end: number; text: string }) => [word.start, word.end, word.text]) : [],
        ...(result.audio_duration && { seconds: result.audio_duration }),
      }).eq("media_id", row.media_id));
    }
    const removed = await call(`/${row.job}`, { method: "DELETE" });
    if (!removed.ok && removed.status !== 404) throw new Error(`Delete answered ${removed.status}`);
    await check(table().update({ job: null }).eq("media_id", row.media_id));
    // The person may have deleted the recording in the meantime.
    const media = await check(admin.from("mls_media").select("deleted").eq("id", row.media_id).maybeSingle());
    if (!media || media.deleted) await check(table().delete().eq("media_id", row.media_id));
  };

  // Sends one recording. Its row is already there, so no other call sends it too.
  const send = async (id: string) => {
    const { data: link } = await admin.storage.from("mls-media").createSignedUrl(`${user.id}/${id}`, 3600);
    const answer = link && await call("", {
      method: "POST",
      body: JSON.stringify({
        audio_url: link.signedUrl, speech_models: ["assemblyai-stt-3-7", "universal-2"], language_code: "en", disfluencies: false,
      }),
    });
    if (!answer?.ok) {
      // The service being busy, or the account being empty, isn't the recording's fault. Try it again later.
      if (answer?.status === 400) await check(table().update({ status: "failed", updated_at: now() }).eq("media_id", id));
      else await check(table().delete().eq("media_id", id));
      throw new Error(`Service answered ${answer?.status ?? "nothing, because the recording has no file"}`);
    }
    await check(table().update({ job: (await answer.json()).id }).eq("media_id", id));
  };

  const attempt = async (work: Promise<void>[]) => {
    const failures = (await Promise.allSettled(work)).filter((result) => result.status === "rejected");
    failures.forEach((failure) => console.error((failure as PromiseRejectedResult).reason));
    return failures.length > 0;
  };

  try {
    const { again } = await req.json().catch(() => ({}));
    // A call that broke off before the service had the recording leaves a row without a job.
    await check(table().delete().eq("user_id", user.id).eq("status", "working").is("job", null)
      .lt("updated_at", new Date(Date.now() - 600_000).toISOString()));
    const waiting = await check(table().select("media_id, status, job").eq("user_id", user.id).not("job", "is", null).limit(20));
    let trouble = await attempt(waiting.map(collect));

    const count = async () => (await check(table().select("media_id").eq("user_id", user.id).eq("status", "working"))).length;
    let full = false;
    let left = 0;
    // Saying no stops anything more being sent. What was already sent is still collected and deleted, above.
    if (user.user_metadata?.mls_words === "yes") {
      const [used] = await check(admin.rpc("mls_words_used", { p_user: user.id }));
      const room = Math.min(HOURS_EACH * 3600 - used.mine, HOURS_EVERYONE * 3600 - used.everyone);
      const free = Math.max(0, AT_ONCE - await count());
      full = room <= 0;
      if (full) console.warn("The limit for the last 30 days has been reached.");

      if (!full && typeof again === "string") {
        const [old] = await check(table().select("media_id, tries").eq("user_id", user.id).eq("media_id", again)
          .eq("status", "failed").is("job", null).lt("tries", TRIES));
        const claimed = old && await check(table().update({ status: "working", tries: old.tries + 1, updated_at: now() })
          .eq("media_id", again).eq("status", "failed").select("media_id"));
        if (claimed?.length) trouble = await attempt([send(again)]) || trouble;
      }

      const next = await check(admin.rpc("mls_unwritten", { p_user: user.id, p_limit: AT_ONCE + 1 }));
      let seconds = 0;
      const chosen = full ? [] : next.slice(0, free).filter((item: { seconds: number }) => (seconds += item.seconds) <= room);
      if (chosen.length) {
        const claimed = await check(table().upsert(
          chosen.map((item: { id: string; seconds: number }) => ({ media_id: item.id, user_id: user.id, status: "working", seconds: item.seconds })),
          { onConflict: "media_id", ignoreDuplicates: true },
        ).select("media_id"));
        trouble = await attempt(claimed.map((row: { media_id: string }) => send(row.media_id))) || trouble;
      } else if (free && next.length) full = true;
      left = next.length - chosen.length;
    }
    return json({ working: await count(), left, full, trouble });
  } catch (error) {
    console.error(error);
    return json({ error: "That didn’t work just now." }, 500);
  }
});
