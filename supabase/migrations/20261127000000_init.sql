begin;

create table public.cet6_events (
  user_id uuid not null references auth.users (id) on delete cascade,
  event_id text not null check (char_length(event_id) between 1 and 128),
  payload jsonb not null check (
    jsonb_typeof(payload) = 'object'
    and coalesce(payload->>'id', '') = event_id
    and coalesce(payload->>'type', '') in ('review', 'plan', 'extra', 'module', 'settings', 'custom')
    and coalesce(jsonb_typeof(payload->'at'), '') = 'string'
    and octet_length(payload::text) <= 100000
  ),
  received_at timestamptz not null default now(),
  primary key (user_id, event_id)
);

alter table public.cet6_events enable row level security;
revoke all on public.cet6_events from public, anon, authenticated;
grant select on public.cet6_events to authenticated;
grant insert (user_id, event_id, payload) on public.cet6_events to authenticated;
create policy "Read own CET6 events" on public.cet6_events
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "Append own CET6 events" on public.cet6_events
  for insert to authenticated with check ((select auth.uid()) = user_id);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('cet6-materials', 'cet6-materials', false, 2097152, array['application/json']);

create policy "Read own CET6 materials" on storage.objects
  for select to authenticated using (
    bucket_id = 'cet6-materials'
    and name in ((select auth.uid())::text || '/cet6.json', (select auth.uid())::text || '/writing_additions.json')
  );
create policy "Upload own CET6 materials" on storage.objects
  for insert to authenticated with check (
    bucket_id = 'cet6-materials'
    and name in ((select auth.uid())::text || '/cet6.json', (select auth.uid())::text || '/writing_additions.json')
  );
create policy "Replace own CET6 materials" on storage.objects
  for update to authenticated using (
    bucket_id = 'cet6-materials'
    and name in ((select auth.uid())::text || '/cet6.json', (select auth.uid())::text || '/writing_additions.json')
  ) with check (
    bucket_id = 'cet6-materials'
    and name in ((select auth.uid())::text || '/cet6.json', (select auth.uid())::text || '/writing_additions.json')
  );

commit;
