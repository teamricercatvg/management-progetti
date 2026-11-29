begin;
create table public.report_operators(
 project_id uuid not null references public.projects(id),user_id uuid not null references public.profiles(id), primary key(project_id,user_id)
);
alter table public.report_operators enable row level security;
revoke all on public.report_operators from public,anon,authenticated,service_role;
grant select,insert,delete on public.report_operators to authenticated;
create policy operator_admin on public.report_operators for all to authenticated using(app_private.is_admin()) with check(app_private.is_admin());
create policy self_read on public.report_operators for select to authenticated using(user_id=auth.uid());
create function app_private.report_operator(p uuid) returns boolean language sql stable security definer set search_path='' as $$
 select app_private.is_active_user() and exists(select from public.report_operators where project_id=p and user_id=auth.uid())
$$;
revoke all on function app_private.report_operator from public;
grant execute on function app_private.report_operator to authenticated;
create function public.report_workflow_role(p uuid) returns text language sql stable security definer set search_path='' as $$
 select case when app_private.has_project_role(p) then 'manager' when app_private.is_admin() then 'admin' when app_private.report_operator(p) then 'operator' end
$$;
revoke all on function public.report_workflow_role from public; grant execute on function public.report_workflow_role to authenticated;
alter table public.reports add column operator_report boolean not null default false, add column submitted_at timestamptz;
alter table public.reports drop constraint reports_status_check, add check(status in ('draft','submitted','validated'));
create policy operator_project on public.projects for select to authenticated using(app_private.report_operator(id));
create policy operator_activity on public.activities for select to authenticated using(app_private.report_operator(project_id));
create policy operator_indicator on public.indicators for select to authenticated using(app_private.report_operator(project_id));
create policy operator_framework on public.logical_framework_items for select to authenticated using(app_private.report_operator(project_id));
create policy operator_own on public.reports for select to authenticated using(app_private.report_operator(project_id) and author_id=auth.uid());
create policy operator_own on public.report_attachments for select to authenticated using(app_private.report_operator(project_id) and exists(select from public.reports r where r.id=report_id and r.author_id=auth.uid()));
create policy operator_own on public.report_activities for select to authenticated using(app_private.report_operator(project_id) and exists(select from public.reports r where r.id=report_id and r.author_id=auth.uid()));
create policy operator_own on public.indicator_measurements for select to authenticated using(app_private.report_operator(project_id) and exists(select from public.reports r where r.id=source_report_id and r.author_id=auth.uid()));
create function app_private.write_report(p_project uuid, p_report uuid, p_version integer, p_previous uuid,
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
 if p_register is null or coalesce(cardinality(p_activities),0)=0 or jsonb_typeof(p_values) is distinct from 'array'
 then raise exception 'Selezionare almeno una attività e verificare le rilevazioni'; end if;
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
  if not app_private.report_indicator_matches(entry.activity_id,entry.indicator_id) then raise exception 'Indicatore non collegato al risultato o agli obiettivi della attività'; end if;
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
revoke all on function app_private.write_report from public,anon,authenticated,service_role;
create or replace function public.save_operational_report(p_project uuid, p_report uuid, p_version integer, p_previous uuid,
 p_title text, p_type text, p_text text, p_start date, p_end date, p_activities uuid[], p_values jsonb, p_register boolean)
returns uuid language plpgsql security definer set search_path='' as $$ begin
 if not app_private.can_access_project(p_project) then raise insufficient_privilege; end if;
 return app_private.write_report(p_project,p_report,p_version,p_previous,p_title,p_type,p_text,p_start,p_end,p_activities,p_values,p_register);
end $$;

create or replace function public.save_report_record(p_project uuid,p_report uuid,p_version integer,p_previous uuid,p_title text,p_text text,p_start date,p_end date,p_activities uuid[],p_indicator uuid,p_values jsonb,p_files uuid[],p_register boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved uuid; fid uuid; f app_private.report_files; kind text;
begin
 if public.report_workflow_role(p_project) is null then raise insufficient_privilege; end if;
 if cardinality(p_activities) is distinct from 1 or p_files is null then raise exception 'Seleziona una attività del progetto'; end if;
 perform 1 from public.indicators where project_id=p_project and id=p_indicator and status='active' for share;
 if not found then raise exception 'Seleziona un indicatore attivo del progetto'; end if;
 if exists(select from jsonb_array_elements(p_values) v where (v->>'indicator_id')::uuid is distinct from p_indicator) then raise exception 'Rilevazione incoerente'; end if;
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
create or replace function public.stage_report_file(p_project uuid,p_id uuid,p_filename text,p_size integer,p_part integer,p_data text)
returns void language plpgsql security definer set search_path='' as $$
declare f app_private.report_files; b bytea;
begin
 if public.report_workflow_role(p_project) is null or not exists(select from public.projects where id=p_project and status<>'archived') then raise insufficient_privilege; end if;
 if length(p_data)>1398104 then raise exception 'Blocco troppo grande'; end if;
 delete from app_private.report_files where not sealed and created_at<now()-interval '1 day';
 insert into app_private.report_files(id,project_id,uploader,filename,size) values(p_id,p_project,auth.uid(),p_filename,p_size) on conflict do nothing;
 select * into strict f from app_private.report_files where id=p_id for update;
 if f.sealed or f.uploader<>auth.uid() or f.project_id<>p_project or f.filename<>p_filename or f.size<>p_size then raise insufficient_privilege; end if;
 b:=decode(p_data,'base64');
 if p_part<0 or p_part*1048576>=p_size or octet_length(b)<>least(1048576,p_size-p_part*1048576) then raise exception 'Blocco incompleto'; end if;
 insert into app_private.report_file_parts values(p_id,p_part,b) on conflict(file_id,part) do update set bytes=excluded.bytes;
end $$;
create or replace function public.read_report_file_part(p_project uuid,p_report uuid,p_file uuid,p_part integer)
returns text language sql stable security definer set search_path='' as $$
 select encode(b.bytes,'base64') from public.report_attachments a join app_private.report_file_parts b on b.file_id=a.file_id
 where a.project_id=p_project and a.report_id=p_report and a.file_id=p_file and b.part=p_part and (app_private.can_access_project(p_project) or (app_private.report_operator(p_project) and exists(select from public.reports r where r.id=p_report and r.author_id=auth.uid())));
$$;
create function public.review_report(p_project uuid,p_report uuid,p_version integer,p_approve boolean) returns void language plpgsql security definer set search_path='' as $$
declare r public.reports;
begin
 if not app_private.has_project_role(p_project) then raise insufficient_privilege; end if;
 perform 1 from public.projects where id=p_project and status<>'archived' for update;
 if not found then raise exception 'Progetto archiviato'; end if;
 select * into strict r from public.reports where project_id=p_project and id=p_report for update;
 if r.status<>'submitted' or r.author_id=auth.uid() or r.row_version<>p_version or p_approve is null then raise exception 'Rapporto non disponibile per la revisione'; end if;
 if p_approve and exists(select from public.indicator_measurements m join public.indicators i on i.id=m.indicator_id where m.source_report_id=r.id and (i.status<>'active' or (i.type='absolute')<>(m.value is not null))) then raise exception 'Indicatore modificato: restituisci la bozza'; end if;
 update public.reports set status=case when p_approve then 'validated' else 'draft' end,validated_at=case when p_approve then now() end,validated_by=case when p_approve then auth.uid() end,updated_by=auth.uid(),updated_at=now(),row_version=row_version+1 where id=r.id;
 insert into public.audit_log(project_id,actor_id,actor_kind,action,entity_table,entity_id,new_values) values(p_project,auth.uid(),'user','UPDATE','reports',r.id::text,jsonb_build_object('status',case when p_approve then 'validated' else 'draft' end));
end $$;
revoke all on function public.review_report from public,anon,service_role; grant execute on function public.review_report to authenticated;
notify pgrst,'reload schema';
commit;
