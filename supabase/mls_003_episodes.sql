-- Podcast episodes: one for each chapter, put together by the "mls-episode" function.
-- Run after mls_002_transcripts.sql. Like that file, it only adds things that start with mls_.
--
-- An episode holds no sound. It is a list of which parts of the person's recordings to play, in what order.

create table public.mls_episodes (
  chapter_id uuid primary key,
  user_id uuid not null,
  status text not null check (status in ('working', 'done', 'failed')),
  problem text,                                 -- why it failed: 'nothing', 'long' or 'again'
  -- [{ title, question }]. question is the id of one the narrator can ask, or null.
  parts jsonb not null default '[]' check (length(parts::text) <= 50000),
  -- Every passage, in playing order: [{ id, media, start, end, text, part, why }], with times in seconds.
  -- part is a place in parts, or null for a passage that is left out. why says why it was left out.
  pieces jsonb not null default '[]' check (length(pieces::text) <= 3000000),
  heard jsonb not null default '[]',            -- the recordings that were read, so the app can spot new ones
  asked_at timestamptz not null default now(),
  foreign key (chapter_id, user_id) references public.mls_chapters (id, user_id) on delete cascade
);
create index mls_episodes_user on public.mls_episodes (user_id);

-- One row each time an episode is made, for the limits on use.
create table public.mls_episode_uses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  made_at timestamptz not null default now()
);
create index mls_episode_uses_user on public.mls_episode_uses (user_id);
create index mls_episode_uses_made on public.mls_episode_uses (made_at);

-- People can read their own episodes and rearrange them. Only the function can make them.
alter table public.mls_episodes enable row level security;
alter table public.mls_episode_uses enable row level security;
revoke all on public.mls_episodes, public.mls_episode_uses from anon, authenticated;
grant select, update (pieces) on public.mls_episodes to authenticated;
grant all on public.mls_episodes, public.mls_episode_uses to service_role;
create policy "mls own episodes read" on public.mls_episodes for select to authenticated
  using (user_id = (select auth.uid()));
create policy "mls own episodes change" on public.mls_episodes for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Deleting a recording takes it, and its words, out of every episode. Deleting a chapter deletes its episode.
create function public.mls_forget_pieces() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.mls_episodes set pieces = coalesce((
    select jsonb_agg(piece order by place) from jsonb_array_elements(pieces) with ordinality as list (piece, place)
    where piece ->> 'media' is distinct from new.id::text), '[]')
  where user_id = new.user_id and pieces @> jsonb_build_array(jsonb_build_object('media', new.id));
  return null;
end $$;
create function public.mls_forget_episode() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.mls_episodes where chapter_id = new.id;
  return null;
end $$;
revoke execute on function public.mls_forget_pieces(), public.mls_forget_episode() from public, anon, authenticated;

create trigger mls_forget_pieces after update on public.mls_media
  for each row when (new.deleted and not old.deleted) execute function public.mls_forget_pieces();
create trigger mls_forget_episode after update on public.mls_chapters
  for each row when (new.deleted and not old.deleted) execute function public.mls_forget_episode();

-- Marks a chapter's episode as being made. result is 'ok', 'missing', 'busy' or 'full'.
-- p_each and p_everyone are the most that can be made in 30 days, by one person and by everybody.
create function public.mls_episode_start(p_user uuid, p_chapter uuid, p_each integer, p_everyone integer)
returns table (result text, use_id uuid) language plpgsql set search_path = '' as $$
declare
  made uuid;
begin
  perform pg_advisory_xact_lock(hashtext('mls_episode_start')); -- So two taps can't start two.
  if not exists (select 1 from public.mls_chapters c where c.id = p_chapter and c.user_id = p_user and not c.deleted) then
    return query select 'missing', null::uuid; return;
  end if;
  if exists (select 1 from public.mls_episodes e where e.chapter_id = p_chapter and e.status = 'working'
      and e.asked_at > now() - interval '8 minutes') then
    return query select 'busy', null::uuid; return;
  end if;
  if (select count(*) filter (where u.user_id = p_user) >= p_each or count(*) >= p_everyone
      from public.mls_episode_uses u where u.made_at > now() - interval '30 days') then
    return query select 'full', null::uuid; return;
  end if;
  insert into public.mls_episode_uses (user_id) values (p_user) returning id into made;
  insert into public.mls_episodes (chapter_id, user_id, status) values (p_chapter, p_user, 'working')
    on conflict (chapter_id) do update set status = 'working', problem = null, asked_at = now();
  return query select 'ok', made;
end $$;

-- The written words of a chapter's recordings, oldest first.
create function public.mls_episode_words(p_user uuid, p_chapter uuid)
returns table (media_id uuid, title text, question_id text, recorded_at bigint, timings jsonb)
language sql stable set search_path = '' as $$
  select m.id, s.title, s.question_id, m.created_at, t.timings
  from public.mls_stories s
  join public.mls_media m on m.story_id = s.id and m.kind = 'audio' and not m.deleted
  join public.mls_transcripts t on t.media_id = m.id and t.status = 'done'
  where s.user_id = p_user and s.chapter_id = p_chapter and not s.deleted
  order by m.created_at, m.id
$$;

revoke execute on function public.mls_episode_start(uuid, uuid, integer, integer), public.mls_episode_words(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.mls_episode_start(uuid, uuid, integer, integer), public.mls_episode_words(uuid, uuid) to service_role;
