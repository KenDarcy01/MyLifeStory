-- Written chapters: one for each chapter of the book, written from what the person said by the "mls-chapter"
-- function, and then read and changed by the person in the app.
-- Run after mls_003_episodes.sql. Like that file, it only adds things that start with mls_.

create table public.mls_written (
  chapter_id uuid primary key,
  user_id uuid not null,
  status text not null check (status in ('working', 'done', 'failed')),
  problem text,                                 -- why it failed: 'nothing', 'long' or 'again'
  -- The paragraphs, in order: [{ id, text, said: [{ media, start, end, text }] }], or [{ id, photo }].
  -- said is what the paragraph was written from. media is null for something that was typed.
  paras jsonb not null default '[]' check (length(paras::text) <= 3000000),
  -- Suggestions: [{ id, kind, question, why, choices, para, order, done }]. kind is ask, choose, order or photo.
  ideas jsonb not null default '[]' check (length(ideas::text) <= 100000),
  heard jsonb not null default '[]',            -- the recordings it was written from, so the app can spot new ones
  finished boolean not null default false,      -- the person has said the chapter is finished
  version integer not null default 1,           -- goes up with every change, so that one device can't undo another's
  asked_at timestamptz not null default now(),
  foreign key (chapter_id, user_id) references public.mls_chapters (id, user_id) on delete cascade
);
create index mls_written_user on public.mls_written (user_id);

-- One row each time Claude is asked for something, for the limits on use.
create table public.mls_written_uses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  kind text not null check (kind in ('write', 'answer')),
  made_at timestamptz not null default now()
);
create index mls_written_uses_user on public.mls_written_uses (user_id);
create index mls_written_uses_made on public.mls_written_uses (made_at);

-- People can read their own chapters and change the words. Only the function can start one.
alter table public.mls_written enable row level security;
alter table public.mls_written_uses enable row level security;
revoke all on public.mls_written, public.mls_written_uses from anon, authenticated;
grant select, update (paras, ideas, heard, finished) on public.mls_written to authenticated;
grant all on public.mls_written, public.mls_written_uses to service_role;
create policy "mls own written read" on public.mls_written for select to authenticated
  using (user_id = (select auth.uid()));
create policy "mls own written change" on public.mls_written for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create function public.mls_written_changed() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.version := old.version + 1;
  return new;
end $$;
revoke execute on function public.mls_written_changed() from public, anon, authenticated;
create trigger mls_written_changed before update on public.mls_written
  for each row execute function public.mls_written_changed();

-- Deleting a recording or a photo takes it out of the written chapter. The words the person has read and kept
-- stay. Deleting a chapter deletes what was written for it.
create function public.mls_forget_said() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.mls_written set paras = coalesce((
    select jsonb_agg(case when para ? 'said' then jsonb_set(para, '{said}', coalesce((
        select jsonb_agg(bit order by n) from jsonb_array_elements(para -> 'said') with ordinality as bits (bit, n)
        where bit ->> 'media' is distinct from new.id::text), '[]')) else para end order by place)
    from jsonb_array_elements(paras) with ordinality as list (para, place)
    where para ->> 'photo' is distinct from new.id::text), '[]')
  where user_id = new.user_id and position(new.id::text in paras::text) > 0;
  return null;
end $$;
create function public.mls_forget_written() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.mls_written where chapter_id = new.id;
  return null;
end $$;
revoke execute on function public.mls_forget_said(), public.mls_forget_written() from public, anon, authenticated;

create trigger mls_forget_said after update on public.mls_media
  for each row when (new.deleted and not old.deleted) execute function public.mls_forget_said();
create trigger mls_forget_written after update on public.mls_chapters
  for each row when (new.deleted and not old.deleted) execute function public.mls_forget_written();

-- Counts one use of Claude, unless a limit for the last 30 days has been reached. Returns null if it has.
create function public.mls_written_use(p_user uuid, p_kind text, p_each integer, p_everyone integer) returns uuid
language plpgsql set search_path = '' as $$
declare
  made uuid;
begin
  perform pg_advisory_xact_lock(hashtext('mls_written_use'));
  if (select count(*) filter (where u.user_id = p_user) >= p_each or count(*) >= p_everyone
      from public.mls_written_uses u where u.kind = p_kind and u.made_at > now() - interval '30 days') then
    return null;
  end if;
  insert into public.mls_written_uses (user_id, kind) values (p_user, p_kind) returning id into made;
  return made;
end $$;

-- Marks a chapter as being written. result is 'ok', 'missing', 'busy' or 'full'.
create function public.mls_written_start(p_user uuid, p_chapter uuid, p_each integer, p_everyone integer)
returns table (result text, use_id uuid) language plpgsql set search_path = '' as $$
declare
  made uuid;
begin
  perform pg_advisory_xact_lock(hashtext('mls_written_use')); -- So two taps can't start two.
  if not exists (select 1 from public.mls_chapters c where c.id = p_chapter and c.user_id = p_user and not c.deleted) then
    return query select 'missing', null::uuid; return;
  end if;
  if exists (select 1 from public.mls_written w where w.chapter_id = p_chapter and w.status = 'working'
      and w.asked_at > now() - interval '8 minutes') then
    return query select 'busy', null::uuid; return;
  end if;
  made := public.mls_written_use(p_user, 'write', p_each, p_everyone);
  if made is null then return query select 'full', null::uuid; return; end if;
  insert into public.mls_written (chapter_id, user_id, status) values (p_chapter, p_user, 'working')
    on conflict (chapter_id) do update set status = 'working', problem = null, asked_at = now();
  return query select 'ok', made;
end $$;

-- Everything in a chapter that has words, oldest first: what was typed, and what was said.
create function public.mls_written_words(p_user uuid, p_chapter uuid)
returns table (media_id uuid, title text, recorded_at bigint, typed text, timings jsonb)
language sql stable set search_path = '' as $$
  select m.id, s.title, m.created_at, null::text, t.timings
  from public.mls_stories s
  join public.mls_media m on m.story_id = s.id and m.kind = 'audio' and not m.deleted
  join public.mls_transcripts t on t.media_id = m.id and t.status = 'done'
  where s.user_id = p_user and s.chapter_id = p_chapter and not s.deleted
  union all
  select null, s.title, s.created_at, s.body, null
  from public.mls_stories s
  where s.user_id = p_user and s.chapter_id = p_chapter and not s.deleted and s.body ~ '\S'
  order by 3, 1
$$;

revoke execute on function public.mls_written_use(uuid, text, integer, integer),
  public.mls_written_start(uuid, uuid, integer, integer), public.mls_written_words(uuid, uuid) from public, anon, authenticated;
grant execute on function public.mls_written_use(uuid, text, integer, integer),
  public.mls_written_start(uuid, uuid, integer, integer), public.mls_written_words(uuid, uuid) to service_role;
