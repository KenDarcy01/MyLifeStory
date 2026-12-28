-- The written words of each recording, made by the "mls-transcribe" function.
-- Run after mls_001_books.sql. Like that file, it only adds things that start with mls_.

create table public.mls_transcripts (
  media_id uuid primary key references public.mls_media (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null check (status in ('working', 'done', 'failed')),
  body text not null default '',
  -- When each word was said, as [start, end, word] in milliseconds, so that parts of a recording can be
  -- found and played later. The service only tells us once, before its copy is deleted.
  timings jsonb not null default '[]',
  seconds double precision not null default 0,  -- how long the recording is, for the limits on use
  tries integer not null default 1,
  job text,                                     -- the service's own id, kept until its copy is deleted
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index mls_transcripts_user on public.mls_transcripts (user_id);
create index mls_transcripts_updated on public.mls_transcripts (updated_at);

-- People can read the words of their own recordings. Only the function can write them.
alter table public.mls_transcripts enable row level security;
revoke all on public.mls_transcripts from anon, authenticated;
grant select on public.mls_transcripts to authenticated;
create policy "mls own transcripts" on public.mls_transcripts for select to authenticated
  using (user_id = (select auth.uid()));

-- Deleting a recording deletes its words. The row stays, empty, until the service's copy is gone too.
create function public.mls_forget_words() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.mls_transcripts where media_id = new.id and job is null;
  update public.mls_transcripts set body = '', timings = '[]' where media_id = new.id;
  return null;
end $$;
revoke execute on function public.mls_forget_words() from public, anon, authenticated;

create trigger mls_forget_words after update on public.mls_media
  for each row when (new.deleted and not old.deleted) execute function public.mls_forget_words();

-- What the function should write out next for one person: their oldest recordings without words.
create function public.mls_unwritten(p_user uuid, p_limit integer) returns table (id uuid, seconds double precision)
language sql stable set search_path = '' as $$
  select m.id, coalesce(m.seconds, 0) from public.mls_media m
  where m.user_id = p_user and m.kind = 'audio' and not m.deleted
    and not exists (select 1 from public.mls_transcripts t where t.media_id = m.id)
  order by m.created_at limit p_limit
$$;

-- Seconds of recordings written out in the last 30 days, by one person and by everybody.
create function public.mls_words_used(p_user uuid) returns table (mine double precision, everyone double precision)
language sql stable set search_path = '' as $$
  select coalesce(sum(seconds * tries) filter (where user_id = p_user), 0), coalesce(sum(seconds * tries), 0)
  from public.mls_transcripts where updated_at > now() - interval '30 days'
$$;

revoke execute on function public.mls_unwritten(uuid, integer), public.mls_words_used(uuid) from public, anon, authenticated;
grant execute on function public.mls_unwritten(uuid, integer), public.mls_words_used(uuid) to service_role;
