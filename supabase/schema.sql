-- ============================================================================
-- YEAR 4 · INTERACTIVE JOURNAL PERSISTENCE SCHEMA (SUPABASE)
-- Run this in your Supabase SQL Editor to enable cloud persistence & media.
-- ============================================================================

create table if not exists public.journal_attachments (
  id text primary key,
  face_page_number integer not null check (face_page_number >= 1),
  kind text not null check (
    kind in (
      'polaroid',
      'photo',
      'sticker',
      'sticky_note',
      'receipt',
      'paperclip',
      'binder_clip',
      'caption'
    )
  ),
  x double precision not null,
  y double precision not null,
  width double precision not null,
  height double precision not null,
  rotation double precision not null default 0,
  z_index integer not null default 1,
  protrude_edge text check (protrude_edge in ('top', 'right', 'bottom', 'left')),
  media_url text,
  caption text,
  date_stamp text,
  note_color text,
  clip_finish text check (clip_finish in ('silver', 'brass', 'matte-black')),
  has_sticker_border boolean not null default false,
  developed_at bigint,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.journal_attachments
  add column if not exists developed_at bigint;

create index if not exists idx_journal_attachments_face_z
  on public.journal_attachments (face_page_number, z_index);

create table if not exists public.journal_stickers (
  id text primary key,
  label text not null,
  image_url text not null,
  has_border boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.journal_settings (
  id text primary key,
  sheet_count integer not null default 10 check (sheet_count >= 2 and sheet_count <= 24),
  updated_at timestamptz not null default now()
);

-- Enable Row Level Security
alter table public.journal_attachments enable row level security;
alter table public.journal_stickers enable row level security;
alter table public.journal_settings enable row level security;

-- Public read & write policies for the private anniversary app
drop policy if exists "journal_attachments_public_select" on public.journal_attachments;
create policy "journal_attachments_public_select"
  on public.journal_attachments
  for select
  using (true);

drop policy if exists "journal_attachments_public_insert" on public.journal_attachments;
create policy "journal_attachments_public_insert"
  on public.journal_attachments
  for insert
  with check (true);

drop policy if exists "journal_attachments_public_update" on public.journal_attachments;
create policy "journal_attachments_public_update"
  on public.journal_attachments
  for update
  using (true)
  with check (true);

drop policy if exists "journal_attachments_public_delete" on public.journal_attachments;
create policy "journal_attachments_public_delete"
  on public.journal_attachments
  for delete
  using (true);

drop policy if exists "journal_stickers_public_select" on public.journal_stickers;
create policy "journal_stickers_public_select"
  on public.journal_stickers
  for select
  using (true);

drop policy if exists "journal_stickers_public_insert" on public.journal_stickers;
create policy "journal_stickers_public_insert"
  on public.journal_stickers
  for insert
  with check (true);

drop policy if exists "journal_stickers_public_update" on public.journal_stickers;
create policy "journal_stickers_public_update"
  on public.journal_stickers
  for update
  using (true)
  with check (true);

drop policy if exists "journal_stickers_public_delete" on public.journal_stickers;
create policy "journal_stickers_public_delete"
  on public.journal_stickers
  for delete
  using (true);

drop policy if exists "journal_settings_public_select" on public.journal_settings;
create policy "journal_settings_public_select"
  on public.journal_settings
  for select
  using (true);

drop policy if exists "journal_settings_public_insert" on public.journal_settings;
create policy "journal_settings_public_insert"
  on public.journal_settings
  for insert
  with check (true);

drop policy if exists "journal_settings_public_update" on public.journal_settings;
create policy "journal_settings_public_update"
  on public.journal_settings
  for update
  using (true)
  with check (true);

drop policy if exists "journal_settings_public_delete" on public.journal_settings;
create policy "journal_settings_public_delete"
  on public.journal_settings
  for delete
  using (true);

-- Public Storage bucket for journal photos, stickers & receipts
insert into storage.buckets (id, name, public)
values ('journal-media', 'journal-media', true)
on conflict (id) do nothing;

drop policy if exists "journal_media_public_read" on storage.objects;
create policy "journal_media_public_read"
  on storage.objects
  for select
  using (bucket_id = 'journal-media');

drop policy if exists "journal_media_public_insert" on storage.objects;
create policy "journal_media_public_insert"
  on storage.objects
  for insert
  with check (bucket_id = 'journal-media');

drop policy if exists "journal_media_public_update" on storage.objects;
create policy "journal_media_public_update"
  on storage.objects
  for update
  using (bucket_id = 'journal-media')
  with check (bucket_id = 'journal-media');

drop policy if exists "journal_media_public_delete" on storage.objects;
create policy "journal_media_public_delete"
  on storage.objects
  for delete
  using (bucket_id = 'journal-media');
