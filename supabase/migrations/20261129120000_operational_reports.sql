begin;
create table public.reports (
 id uuid primary key default gen_random_uuid(),
 project_id uuid not null references public.projects(id),
 author_id uuid not null references public.profiles(id),
 updated_by uuid not null references public.profiles(id),
 updated_at timestamptz not null default now(),
 title text not null check(length(btrim(title)) between 1 and 240),
 type text not null check(type in ('narrative','quantitative','mixed')),
 narrative text not null check(length(narrative)<=30000),
 period_start date not null check(isfinite(period_start)),
 period_end date not null check(isfinite(period_end) and period_end>=period_start),
 status text not null check(status in ('draft','validated')),
 validated_by uuid references public.profiles(id), validated_at timestamptz,
 supersedes_report_id uuid unique,
 row_version integer not null default 1,
 unique(project_id,id),
 foreign key(project_id,supersedes_report_id) references public.reports(project_id,id),
 check((status='validated')=(validated_at is not null) and (status='validated')=(validated_by is not null))
);
create table public.report_activities (
 project_id uuid not null, report_id uuid not null, activity_id uuid not null,
 primary key(project_id,report_id,activity_id),
 foreign key(project_id,report_id) references public.reports(project_id,id),
 foreign key(project_id,activity_id) references public.activities(project_id,id)
);
create table public.indicator_measurements (
 id uuid primary key default gen_random_uuid(),
 project_id uuid not null, source_report_id uuid not null, activity_id uuid not null, indicator_id uuid not null,
 value numeric(20,6), numerator numeric(20,6), denominator numeric(20,6),
 check((value is not null and numerator is null and denominator is null) or
       (value is null and numerator is not null and denominator is not null and denominator>0)),
 check('NaN'::numeric not in (value,numerator,denominator)),
 unique(project_id,source_report_id,activity_id,indicator_id),
 foreign key(project_id,source_report_id,activity_id) references public.report_activities(project_id,report_id,activity_id),
 foreign key(project_id,indicator_id) references public.indicators(project_id,id)
);
create index measurement_indicator_idx on public.indicator_measurements(project_id,indicator_id);
create index report_activity_idx on public.report_activities(project_id,activity_id);
do $$ declare t text; begin
 foreach t in array array['reports','report_activities','indicator_measurements'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated,service_role',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy project_read on public.%I for select to authenticated using(app_private.can_access_project(project_id))',t);
 end loop;
end $$;

create function app_private.report_indicator_matches(activity uuid, indicator uuid) returns boolean
language sql stable set search_path='' as $$
 with recursive ancestry(id,parent_id) as (
  select f.id,f.parent_id from public.activities a left join public.activities parent on parent.id=a.parent_activity_id
  join public.logical_framework_items f on f.id=coalesce(a.result_id,parent.result_id) where a.id=activity
  union all select f.id,f.parent_id from public.logical_framework_items f join ancestry on ancestry.parent_id=f.id
 ) select exists(select 1 from ancestry join public.indicators i on i.framework_item_id=ancestry.id where i.id=indicator);
$$;
revoke all on function app_private.report_indicator_matches from public;
create function app_private.check_report_structure() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.indicator_measurements m where m.project_id=new.project_id
 and not app_private.report_indicator_matches(m.activity_id,m.indicator_id)) then
 raise exception 'La modifica renderebbe incoerenti le rilevazioni esistenti'; end if;
 return new;
end $$;
revoke all on function app_private.check_report_structure() from public;
create trigger report_structure after update of framework_item_id on public.indicators for each row
 when(old.framework_item_id is distinct from new.framework_item_id) execute function app_private.check_report_structure();
create trigger report_structure after update of result_id,parent_activity_id on public.activities for each row
 when((old.result_id,old.parent_activity_id) is distinct from (new.result_id,new.parent_activity_id)) execute function app_private.check_report_structure();
create trigger report_structure after update of parent_id on public.logical_framework_items for each row
 when(old.parent_id is distinct from new.parent_id) execute function app_private.check_report_structure();

create function public.save_operational_report(p_project uuid, p_report uuid, p_version integer, p_previous uuid,
 p_title text, p_type text, p_text text, p_start date, p_end date, p_activities uuid[], p_values jsonb, p_register boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare
 actor uuid := auth.uid();
 saved public.reports%rowtype;
 prior public.reports%rowtype;
 entry record;
 kind text;
begin
 if actor is null or not app_private.can_access_project(p_project) then raise insufficient_privilege; end if;
 perform 1 from public.projects where id=p_project and status<>'archived' for update;
 if not found then raise exception 'Progetto archiviato'; end if;
 if p_register is null or coalesce(cardinality(p_activities),0)=0 or jsonb_typeof(p_values) is distinct from 'array'
 then raise exception 'Selezionare almeno una attività e verificare le rilevazioni'; end if;
 if p_report is not null then
  select * into saved from public.reports where project_id=p_project and id=p_report for update;
  if not found or saved.status<>'draft' or saved.row_version is distinct from p_version or saved.supersedes_report_id is distinct from p_previous
  then raise exception 'Bozza modificata o già registrata. Ricaricare la pagina'; end if;
 end if;
 if p_previous is not null then
  select * into prior from public.reports where project_id=p_project and id=p_previous and status='validated' for update;
  if not found or prior.period_start<>p_start or prior.period_end<>p_end or
    exists(select 1 from public.reports where supersedes_report_id=p_previous and id is distinct from p_report) or
    (select array_agg(activity_id order by activity_id) from public.report_activities where report_id=p_previous)
    is distinct from (select array_agg(a order by a) from unnest(p_activities) a)
  then raise exception 'Rettifica non disponibile o periodo e attività modificati'; end if;
 end if;
 perform 1 from public.activities where project_id=p_project and id=any(p_activities)
 and (deleted_at is null or p_previous is not null) order by id for share;
 if (select count(*) from public.activities where project_id=p_project and id=any(p_activities)
 and (deleted_at is null or p_previous is not null))<>cardinality(p_activities)
 then raise exception 'Attività non disponibile'; end if;
 if p_type='narrative' and jsonb_array_length(p_values)>0 or p_register and
 ((p_type in ('mixed','narrative') and btrim(p_text)='') or (p_type in ('mixed','quantitative') and jsonb_array_length(p_values)=0))
 then raise exception 'Contenuto incompleto per il tipo di rapporto'; end if;
 if p_report is null then
  insert into public.reports(project_id,author_id,updated_by,title,type,narrative,period_start,period_end,status,supersedes_report_id)
  values(p_project,actor,actor,btrim(p_title),p_type,p_text,p_start,p_end,'draft',p_previous) returning * into saved;
 else
  update public.reports set title=btrim(p_title),type=p_type,narrative=p_text,period_start=p_start,period_end=p_end,
    updated_by=actor,updated_at=now(),row_version=row_version+1 where id=p_report;
  delete from public.indicator_measurements where source_report_id=p_report;
  delete from public.report_activities where report_id=p_report;
 end if;
 insert into public.report_activities select p_project,saved.id,a from unnest(p_activities) a;
 for entry in select * from jsonb_to_recordset(p_values) as v(activity_id uuid,indicator_id uuid,value numeric,numerator numeric,denominator numeric) order by indicator_id loop
  select type into kind from public.indicators where project_id=p_project and id=entry.indicator_id and status='active' for share;
  if not found or (kind='absolute')<>(entry.value is not null) then raise exception 'Indicatore inattivo o valore incompatibile'; end if;
  if not app_private.report_indicator_matches(entry.activity_id,entry.indicator_id) then raise exception 'Indicatore non collegato al risultato o agli obiettivi della attività'; end if;
  insert into public.indicator_measurements(project_id,source_report_id,activity_id,indicator_id,value,numerator,denominator)
  values(p_project,saved.id,entry.activity_id,entry.indicator_id,entry.value,entry.numerator,entry.denominator);
 end loop;
 if p_register then update public.reports set status='validated',validated_by=actor,validated_at=clock_timestamp() where id=saved.id; end if;
 insert into public.audit_log(project_id,actor_id,actor_kind,action,entity_table,entity_id,new_values)
 values(p_project,actor,'user',case when p_report is null then 'INSERT' else 'UPDATE' end,'reports',saved.id::text,
 jsonb_build_object('status',case when p_register then 'validated' else 'draft' end,'supersedes_report_id',p_previous));
 return saved.id;
end $$;
revoke all on function public.save_operational_report from public,anon,service_role;
grant execute on function public.save_operational_report to authenticated;

create view public.report_indicator_totals with (security_invoker=true) as
 select m.project_id,m.indicator_id,case i.aggregation_method
 when 'sum' then sum(m.value) when 'mean' then avg(m.value)
 when 'ratio_of_sums' then i.ratio_scale*sum(m.numerator)/sum(m.denominator)
 when 'last' then (array_agg(coalesce(m.value,i.ratio_scale*m.numerator/m.denominator)
 order by r.period_end desc,r.validated_at desc,m.id desc))[1] end as current_value
 from public.indicator_measurements m join public.reports r on r.id=m.source_report_id
 join public.indicators i on i.id=m.indicator_id
 where r.status='validated' and not exists(select 1 from public.reports s where s.supersedes_report_id=r.id and s.status='validated')
 group by m.project_id,m.indicator_id,i.aggregation_method,i.ratio_scale;
revoke all on public.report_indicator_totals from public,anon,service_role,authenticated;
grant select on public.report_indicator_totals to authenticated;

create function app_private.freeze_measured_indicator() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if (new.type,new.unit,new.ratio_scale,new.aggregation_method,new.baseline_date,new.baseline_value,new.baseline_numerator,new.baseline_denominator,
 new.target_date,new.target_value,new.target_numerator,new.target_denominator) is distinct from
 (old.type,old.unit,old.ratio_scale,old.aggregation_method,old.baseline_date,old.baseline_value,old.baseline_numerator,old.baseline_denominator,
 old.target_date,old.target_value,old.target_numerator,old.target_denominator) and exists(
 select 1 from public.indicator_measurements m join public.reports r on r.id=m.source_report_id where m.indicator_id=old.id and r.status='validated')
 then raise exception 'Metodo, baseline e target bloccati dopo la prima rilevazione validata'; end if;
 return new;
end $$;
revoke all on function app_private.freeze_measured_indicator() from public;
create trigger freeze_measured_indicator before update on public.indicators for each row execute function app_private.freeze_measured_indicator();
notify pgrst,'reload schema';
commit;
