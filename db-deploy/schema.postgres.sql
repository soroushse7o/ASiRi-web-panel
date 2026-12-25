create table if not exists aether_storage (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
