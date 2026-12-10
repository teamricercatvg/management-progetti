begin;
alter table public.reports
 add column result_id uuid,
 add column budget_line_id uuid,
 add foreign key(project_id,result_id) references public.logical_framework_items(project_id,id),
 add foreign key(project_id,budget_line_id) references public.budget_lines(project_id,id);
-- Without an activity, the composite activity FK no longer verifies the source.
alter table public.indicator_measurements alter column activity_id drop not null,
 add foreign key(project_id,source_report_id) references public.reports(project_id,id);
create unique index measurement_without_activity on public.indicator_measurements(project_id,source_report_id,indicator_id) where activity_id is null;

-- Operators only need labels, never amounts or financial transactions.
create function public.report_budget_options(p_project uuid)
returns table(id uuid,code text,title text,current_line boolean)
language sql stable security definer set search_path='' as $$
 select l.id,i.code,l.description,l.revision_id=s.current_revision_id
 from public.budget_lines l join public.budget_line_items i on i.id=l.line_item_id
 join public.project_budget_state s on s.project_id=l.project_id
 where l.project_id=p_project and public.report_workflow_role(p_project) is not null
 and (l.revision_id=s.current_revision_id or exists(
 select from public.reports r where r.budget_line_id=l.id and
 (public.report_workflow_role(p_project)<>'operator' or r.author_id=auth.uid())))
 order by i.code,l.id
$$;

create function app_private.set_report_links(p_id uuid,p_result uuid,p_budget uuid)
returns void language plpgsql security definer set search_path='' as $$
declare r public.reports;
begin
 select * into strict r from public.reports where id=p_id for update;
 if p_result is not null and not exists(select from public.logical_framework_items f
 where f.id=p_result and f.project_id=r.project_id and f.type='expected_result'
 and (f.status='active' or f.id=r.result_id or exists(select from public.reports x where x.id=r.supersedes_report_id and x.result_id=f.id)))
 then raise exception 'Risultato non disponibile'; end if;
 if p_budget is not null and p_budget is distinct from r.budget_line_id and
 not exists(select from public.reports x where x.id=r.supersedes_report_id and x.budget_line_id=p_budget) and
 not exists(select from public.report_budget_options(r.project_id) b where b.id=p_budget and b.current_line)
 then raise exception 'Linea di budget non disponibile'; end if;
 update public.reports set result_id=p_result,budget_line_id=p_budget where id=p_id;
end $$;
revoke all on function app_private.set_report_links from public,anon,authenticated,service_role;

create or replace function app_private.write_report(p_project uuid, p_report uuid, p_version integer, p_previous uuid,
 p_title text, p_type text, p_text text, p_start date, p_end date, p_activities uuid[], p_values jsonb, p_register boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare
 actor uuid := auth.uid();
 saved public.reports%rowtype;
 prior public.reports%rowtype;
 entry record;
 kind text;
 operator_mode boolean := public.report_workflow_role(p_project)='operator';
begin
 if actor is null or public.report_workflow_role(p_project) is null then raise insufficient_privilege; end if;
 perform 1 from public.projects where id=p_project and status<>'archived' for update;
 if not found then raise exception 'Progetto archiviato'; end if;
 if p_register is null or p_activities is null or jsonb_typeof(p_values) is distinct from 'array'
 then raise exception 'Verificare le rilevazioni'; end if;
 if p_report is not null then
  select * into saved from public.reports where project_id=p_project and id=p_report for update;
  if not found or (operator_mode or saved.operator_report) and saved.author_id<>actor or saved.status<>'draft' or saved.row_version is distinct from p_version or saved.supersedes_report_id is distinct from p_previous
  then raise exception 'Bozza modificata o già registrata. Ricaricare la pagina'; end if;
 end if;
 if saved.operator_report then operator_mode:=true; end if;
 if p_previous is not null then
  select * into prior from public.reports where project_id=p_project and id=p_previous and status='validated' for update;
  if not found or operator_mode and prior.author_id<>actor or prior.period_start<>p_start or prior.period_end<>p_end or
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
  if entry.activity_id is not null and not app_private.report_indicator_matches(entry.activity_id,entry.indicator_id) then raise exception 'Indicatore non collegato al risultato o agli obiettivi della attività'; end if;
  insert into public.indicator_measurements(project_id,source_report_id,activity_id,indicator_id,value,numerator,denominator)
  values(p_project,saved.id,entry.activity_id,entry.indicator_id,entry.value,entry.numerator,entry.denominator);
 end loop;
 if operator_mode then
  if p_register and not exists(select from public.project_memberships m join public.profiles u on u.id=m.user_id where m.project_id=p_project and m.role='manager' and m.status='active' and u.is_active and u.id<>actor) then raise exception 'Assegna un Manager attivo distinto dall’autore prima di inviare il rapporto'; end if;
  update public.reports set operator_report=true,status=case when p_register then 'submitted' else 'draft' end,submitted_at=case when p_register then now() end where id=saved.id;
 elsif p_register then update public.reports set status='validated',validated_by=actor,validated_at=clock_timestamp() where id=saved.id; end if;
 insert into public.audit_log(project_id,actor_id,actor_kind,action,entity_table,entity_id,new_values)
 values(p_project,actor,'user',case when p_report is null then 'INSERT' else 'UPDATE' end,'reports',saved.id::text,
 jsonb_build_object('status',case when p_register and operator_mode then 'submitted' when p_register then 'validated' else 'draft' end,'supersedes_report_id',p_previous));
 return saved.id;
end $$;
create or replace function public.save_report_record(p_project uuid,p_report uuid,p_version integer,p_previous uuid,p_title text,p_text text,p_start date,p_end date,p_activities uuid[],p_indicator uuid,p_values jsonb,p_files uuid[],p_register boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved uuid; fid uuid; f app_private.report_files; kind text;
begin
 if public.report_workflow_role(p_project) is null then raise insufficient_privilege; end if;
 if cardinality(p_activities)>1 or p_files is null then raise exception 'Seleziona una attività del progetto'; end if;
 perform 1 from public.indicators where project_id=p_project and id=p_indicator and status='active' for share;
 if p_indicator is not null and not found then raise exception 'Seleziona un indicatore attivo del progetto'; end if;
 if jsonb_array_length(p_values)>1 or exists(select from jsonb_array_elements(p_values) v where (v->>'indicator_id')::uuid is distinct from p_indicator or (v->>'activity_id')::uuid is distinct from p_activities[1]) then raise exception 'Rilevazione incoerente'; end if;
 kind:=case when jsonb_array_length(p_values)=0 then 'narrative' when btrim(p_text)='' then 'quantitative' else 'mixed' end;
 saved:=app_private.write_report(p_project,p_report,p_version,p_previous,p_title,kind,p_text,p_start,p_end,p_activities,p_values,p_register);
 update public.reports set indicator_id=p_indicator where id=saved;
 foreach fid in array p_files loop
  select * into strict f from app_private.report_files where id=fid and project_id=p_project for update;
  if f.sealed then
   if not exists(select from public.report_attachments where file_id=fid and report_id in (saved,p_previous)) then raise insufficient_privilege; end if;
  elsif f.uploader<>auth.uid() or f.size<>(select coalesce(sum(octet_length(bytes)),0) from app_private.report_file_parts where file_id=fid) then raise exception 'Caricamento incompleto'; end if;
  update app_private.report_files set sealed=true where id=fid;
  insert into public.report_attachments values(p_project,saved,fid,f.filename,f.size) on conflict do nothing;
 end loop;
 delete from public.report_attachments where report_id=saved and not(file_id=any(p_files));
 delete from app_private.report_files orphan where orphan.project_id=p_project and orphan.sealed and not exists(select from public.report_attachments a where a.file_id=orphan.id);
 return saved;
end $$;
create function public.save_linked_report(p_project uuid,p_report uuid,p_version integer,p_previous uuid,p_title text,p_text text,p_start date,p_end date,p_activities uuid[],p_indicator uuid,p_values jsonb,p_files uuid[],p_register boolean,p_result uuid,p_budget uuid,p_legacy_type text)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved uuid;
begin
 if p_legacy_type is null then
  saved:=public.save_report_record(p_project,p_report,p_version,p_previous,p_title,p_text,p_start,p_end,p_activities,p_indicator,p_values,p_files,p_register);
 else
  saved:=public.save_operational_report(p_project,p_report,p_version,p_previous,p_title,p_legacy_type,p_text,p_start,p_end,p_activities,p_values,p_register);
 end if;
 perform app_private.set_report_links(saved,p_result,p_budget);
 return saved;
end $$;

-- Keep the original author, text, dates and evidence. Fail atomically on stale submissions.
create function public.approve_linked_report(p_project uuid,p_report uuid,p_version integer,p_activity uuid,p_indicator uuid,p_result uuid,p_budget uuid,p_values jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare r public.reports; kind text; v record;
begin
 if p_version is null or not app_private.has_project_role(p_project) then raise insufficient_privilege; end if;
 perform 1 from public.projects where id=p_project and status<>'archived' for update;
 if not found then raise exception 'Progetto archiviato'; end if;
 select * into strict r from public.reports where project_id=p_project and id=p_report for update;
 if r.status<>'submitted' or r.author_id=auth.uid() or r.row_version<>p_version or
 (select count(*) from public.report_activities where report_id=p_report)>1 or
 (select count(*) from public.indicator_measurements where source_report_id=p_report)>1
 then raise exception 'Rapporto non disponibile'; end if;
 if r.supersedes_report_id is not null and p_activity is distinct from
 (select activity_id from public.report_activities where report_id=r.supersedes_report_id)
 then raise exception 'Attività della rettifica non modificabile'; end if;
 if p_indicator is not null then
  select type into strict kind from public.indicators where project_id=p_project and id=p_indicator and status='active' for share;
 end if;
 if jsonb_typeof(p_values) is distinct from 'array' or jsonb_array_length(p_values)>1 or
 (jsonb_array_length(p_values)=0 and btrim(r.narrative)='') then raise exception 'Contenuto incompleto'; end if;
 perform app_private.set_report_links(p_report,p_result,p_budget);
 delete from public.indicator_measurements where source_report_id=p_report;
 delete from public.report_activities where report_id=p_report;
 if p_activity is not null then
  perform 1 from public.activities where id=p_activity and project_id=p_project and (deleted_at is null or r.supersedes_report_id is not null) for share;
  if not found then raise exception 'Attività non disponibile'; end if;
  insert into public.report_activities values(p_project,p_report,p_activity);
 end if;
 for v in select * from jsonb_to_recordset(p_values) as x(value numeric,numerator numeric,denominator numeric) loop
  if kind is null or (kind='absolute')<>(v.value is not null) then raise exception 'Valore incompatibile'; end if;
  insert into public.indicator_measurements(project_id,source_report_id,activity_id,indicator_id,value,numerator,denominator)
  values(p_project,p_report,p_activity,p_indicator,v.value,v.numerator,v.denominator);
 end loop;
 update public.reports set indicator_id=p_indicator,type=case when jsonb_array_length(p_values)=0 then 'narrative' when btrim(narrative)='' then 'quantitative' else 'mixed' end where id=p_report;
 perform public.review_report(p_project,p_report,p_version,true);
end $$;
revoke all on function public.report_budget_options,public.save_linked_report,public.approve_linked_report from public,anon,service_role;
grant execute on function public.report_budget_options,public.save_linked_report,public.approve_linked_report to authenticated;
notify pgrst,'reload schema';
commit;
