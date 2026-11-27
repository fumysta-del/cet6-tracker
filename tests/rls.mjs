import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { PGlite } = require(process.env.CET6_PGLITE_PACKAGE || '@electric-sql/pglite')
const db = new PGlite()
const userA = '12345678-0000-0000-0000-000000000001'
const userB = '12345678-0000-0000-0000-000000000002'

try {
  // Minimal Supabase-compatible roles, auth.uid() and storage metadata tables.
  await db.exec(`
    create role anon;
    create role authenticated;
    create schema auth;
    create schema storage;
    create table auth.users (id uuid primary key);
    insert into auth.users values ('${userA}'), ('${userB}');
    create function auth.uid() returns uuid language sql stable as
      'select nullif(current_setting(''request.jwt.claim.sub'', true), '''')::uuid';
    grant usage on schema auth, storage to anon, authenticated;
    create table storage.buckets (id text primary key, name text, public boolean, file_size_limit integer, allowed_mime_types text[]);
    create table storage.objects (bucket_id text, name text, primary key(bucket_id,name));
    alter table storage.objects enable row level security;
    grant select on storage.objects to anon, authenticated;
    grant insert, update on storage.objects to authenticated;
  `)
  await db.exec(readFileSync('supabase/migrations/20261127000000_init.sql', 'utf8'))
  assert.equal((await db.query("select public from storage.buckets where id='cet6-materials'")).rows[0].public, false)
  await db.exec("set role anon")
  await assert.rejects(db.query('select * from public.cet6_events'), /permission denied/)
  assert.equal((await db.query('select * from storage.objects')).rows.length, 0)
  const account = id => db.exec(`reset role; set role authenticated; set "request.jwt.claim.sub" = '${id}'`)
  const event = (user, id) => db.query(
    'insert into public.cet6_events (user_id,event_id,payload) values ($1,$2,$3) on conflict (user_id,event_id) do nothing',
    [user,id,{ id,type:'review',at:'2026-11-28T00:00:00Z' }],
  )
  const putObject = id => db.query("insert into storage.objects values ('cet6-materials',$1)", [id + '/cet6.json'])
  await account(userA)
  await event(userA, 'one')
  await event(userA, 'one')
  await event(userA, 'offline')
  assert.equal((await db.query('select * from public.cet6_events')).rows.length, 2)
  await assert.rejects(event(userB, 'foreign'), /row-level security/)
  await putObject(userA)
  await assert.rejects(putObject(userB), /row-level security/)
  await assert.rejects(db.query('update public.cet6_events set payload = payload'), /permission denied/)
  await account(userB)
  assert.equal((await db.query('select * from public.cet6_events')).rows.length, 0)
  assert.equal((await db.query('select * from storage.objects')).rows.length, 0)
  await event(userB, 'one')
  await putObject(userB)
  assert.equal((await db.query('select * from storage.objects')).rows.length, 1)
  console.log('Local PostgreSQL migration passed: anonymous denial, two-account isolation, own storage, append-only events and duplicate suppression.')
} finally {
  await db.close()
}