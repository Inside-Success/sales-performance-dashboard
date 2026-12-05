create table if not exists coaching_insight_projections (
  channel text not null check (channel in ('official','manual')),
  report_id text not null,
  source_revision text not null,
  format_version integer not null,
  projection jsonb not null,
  primary key (channel, report_id)
);
