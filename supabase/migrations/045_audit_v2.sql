-- 045_audit_v2.sql — Mr. Audit v2: screenshots kept apart from the report, and issues a
-- customer has chosen to hide.
--
-- Safe to re-run. Without it the audit still runs and files reports; only screenshots and the
-- Ignore button are unavailable.

create table if not exists site_audit_shots (
  id          uuid primary key default gen_random_uuid(),
  tenant_id   uuid not null references tenants(id) on delete cascade,
  audit_id    uuid not null references site_audits(id) on delete cascade,
  url         text not null,
  -- A 360px-wide mobile screenshot, ~20-30 KB. Only the last three audits keep theirs.
  jpeg_base64 text not null,
  created_at  timestamptz not null default now()
);
create index if not exists site_audit_shots_audit_idx on site_audit_shots (audit_id, url);
alter table site_audit_shots enable row level security;
drop policy if exists site_audit_shots_read on site_audit_shots;
create policy site_audit_shots_read on site_audit_shots for select using (is_tenant_member(tenant_id));

create table if not exists site_audit_ignores (
  tenant_id  uuid not null references tenants(id) on delete cascade,
  check_id   text not null,
  created_at timestamptz not null default now(),
  primary key (tenant_id, check_id)
);
alter table site_audit_ignores enable row level security;
drop policy if exists site_audit_ignores_tenant on site_audit_ignores;
create policy site_audit_ignores_tenant on site_audit_ignores for all
  using (is_tenant_member(tenant_id)) with check (is_tenant_member(tenant_id));
