-- MyLifeStory tables and private file storage, in the shared "Family Quiz" Supabase project.
-- Everything here starts with mls_ and leaves the other apps' tables, files and settings alone.
-- Ids and times come from the app, which works offline and sends its changes later.
-- Times are milliseconds since 1970, as in JavaScript.

create table public.mls_chapters (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  title text not null default '' check (length(title) <= 200),
  theme text check (length(theme) <= 100),      -- the suggested chapter it came from, if any
  position double precision not null default 0,
  created_at bigint not null,
  updated_at bigint not null,
  deleted boolean not null default false,
  unique (id, user_id)
);

create table public.mls_stories (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  chapter_id uuid,                              -- null: not in a chapter yet
  question_id text check (length(question_id) <= 100),
  title text not null default '' check (length(title) <= 300),
  body text not null default '' check (length(body) <= 500000),
  created_at bigint not null,
  updated_at bigint not null,
  deleted boolean not null default false,
  unique (id, user_id),
  -- Including user_id means a story can only sit in its owner's own chapter.
  foreign key (chapter_id, user_id) references public.mls_chapters (id, user_id)
);

create table public.mls_media (
  id uuid primary key,                          -- the file is at <user_id>/<id> in the mls-media bucket
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  story_id uuid not null,
  kind text not null check (kind in ('audio', 'photo', 'video')),
  name text not null default '' check (length(name) <= 300),
  seconds double precision,
  created_at bigint not null,
  updated_at bigint not null,
  deleted boolean not null default false,
  foreign key (story_id, user_id) references public.mls_stories (id, user_id)
);

create index mls_chapters_user on public.mls_chapters (user_id);
create index mls_stories_user on public.mls_stories (user_id);
create index mls_stories_chapter on public.mls_stories (chapter_id, user_id);
create index mls_media_user on public.mls_media (user_id);
create index mls_media_story on public.mls_media (story_id, user_id);

-- A device that was offline must not overwrite a newer change made on another device.
create function public.mls_keep_newest() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.updated_at < old.updated_at then return null; end if;
  return new;
end $$;
revoke execute on function public.mls_keep_newest() from public, anon, authenticated;

create trigger mls_keep_newest before update on public.mls_chapters for each row execute function public.mls_keep_newest();
create trigger mls_keep_newest before update on public.mls_stories for each row execute function public.mls_keep_newest();
create trigger mls_keep_newest before update on public.mls_media for each row execute function public.mls_keep_newest();

-- People can only reach their own rows. Rows are emptied and marked deleted, never removed, so that
-- the person's other devices find out.
alter table public.mls_chapters enable row level security;
alter table public.mls_stories enable row level security;
alter table public.mls_media enable row level security;

revoke all on public.mls_chapters, public.mls_stories, public.mls_media from anon, authenticated;
grant select, insert, update on public.mls_chapters, public.mls_stories, public.mls_media to authenticated;

create policy "mls own chapters" on public.mls_chapters for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "mls own stories" on public.mls_stories for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "mls own media" on public.mls_media for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- Recordings, photos and videos. The bucket is private, and each person has their own folder.
insert into storage.buckets (id, name, public, allowed_mime_types)
values ('mls-media', 'mls-media', false, array['audio/*', 'image/*', 'video/*']);

create policy "mls own files read" on storage.objects for select to authenticated
  using (bucket_id = 'mls-media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "mls own files add" on storage.objects for insert to authenticated
  with check (bucket_id = 'mls-media' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "mls own files delete" on storage.objects for delete to authenticated
  using (bucket_id = 'mls-media' and (storage.foldername(name))[1] = (select auth.uid())::text);
