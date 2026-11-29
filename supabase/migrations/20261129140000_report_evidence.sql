begin;
-- Eligibility now follows the project, independently of the framework branch.
drop trigger report_structure on public.indicators;
drop trigger report_structure on public.activities;
drop trigger report_structure on public.logical_framework_items;
drop function app_private.check_report_structure();
create or replace function app_private.report_indicator_matches(activity uuid, indicator uuid) returns boolean
language sql stable set search_path='' as $$
 select exists(select from public.activities a join public.indicators i on i.project_id=a.project_id where a.id=activity and i.id=indicator)
$$;
alter table public.reports add column indicator_id uuid,
 add foreign key(project_id,indicator_id) references public.indicators(project_id,id);
update public.reports r set indicator_id=(select (array_agg(distinct indicator_id))[1] from public.indicator_measurements where source_report_id=r.id having count(distinct indicator_id)=1);
create table app_private.report_files(
 id uuid primary key, project_id uuid not null references public.projects, uploader uuid not null references public.profiles,
 created_at timestamptz not null default now(), filename text not null check(length(filename) between 1 and 255),
 size integer not null check(size between 1 and 26214400), sealed boolean not null default false, unique(project_id,id)
);
create table app_private.report_file_parts(
 file_id uuid references app_private.report_files on delete cascade, part integer not null check(part between 0 and 24),
 bytes bytea not null,primary key(file_id,part)
);
create table public.report_attachments(
 project_id uuid not null,report_id uuid not null,file_id uuid not null,filename text not null,size integer not null,
 primary key(project_id,report_id,file_id),
 foreign key(project_id,report_id) references public.reports(project_id,id),
 foreign key(project_id,file_id) references app_private.report_files(project_id,id)
);
alter table public.report_attachments enable row level security;
revoke all on public.report_attachments from public,anon,authenticated,service_role;
grant select on public.report_attachments to authenticated;
create policy project_read on public.report_attachments for select to authenticated using(app_private.can_access_project(project_id));

create function public.stage_report_file(p_project uuid,p_id uuid,p_filename text,p_size integer,p_part integer,p_data text)
returns void language plpgsql security definer set search_path='' as $$
declare f app_private.report_files; b bytea;
begin
 if not app_private.can_access_project(p_project) or not exists(select from public.projects where id=p_project and status<>'archived') then raise insufficient_privilege; end if;
 if length(p_data)>1398104 then raise exception 'Blocco troppo grande'; end if;
 delete from app_private.report_files where not sealed and created_at<now()-interval '1 day';
 insert into app_private.report_files(id,project_id,uploader,filename,size) values(p_id,p_project,auth.uid(),p_filename,p_size) on conflict do nothing;
 select * into strict f from app_private.report_files where id=p_id for update;
 if f.sealed or f.uploader<>auth.uid() or f.project_id<>p_project or f.filename<>p_filename or f.size<>p_size then raise insufficient_privilege; end if;
 b:=decode(p_data,'base64');
 if p_part<0 or p_part*1048576>=p_size or octet_length(b)<>least(1048576,p_size-p_part*1048576) then raise exception 'Blocco incompleto'; end if;
 insert into app_private.report_file_parts values(p_id,p_part,b) on conflict(file_id,part) do update set bytes=excluded.bytes;
end $$;

create function public.save_report_record(p_project uuid,p_report uuid,p_version integer,p_previous uuid,p_title text,p_text text,p_start date,p_end date,p_activities uuid[],p_indicator uuid,p_values jsonb,p_files uuid[],p_register boolean)
returns uuid language plpgsql security definer set search_path='' as $$
declare saved uuid; fid uuid; f app_private.report_files; kind text;
begin
 if not app_private.can_access_project(p_project) then raise insufficient_privilege; end if;
 if cardinality(p_activities) is distinct from 1 or p_files is null then raise exception 'Seleziona una attività del progetto'; end if;
 perform 1 from public.indicators where project_id=p_project and id=p_indicator and status='active' for share;
 if not found then raise exception 'Seleziona un indicatore attivo del progetto'; end if;
 if exists(select from jsonb_array_elements(p_values) v where (v->>'indicator_id')::uuid is distinct from p_indicator) then raise exception 'Rilevazione incoerente'; end if;
 kind:=case when jsonb_array_length(p_values)=0 then 'narrative' when btrim(p_text)='' then 'quantitative' else 'mixed' end;
 saved:=public.save_operational_report(p_project,p_report,p_version,p_previous,p_title,kind,p_text,p_start,p_end,p_activities,p_values,p_register);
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

create function public.read_report_file_part(p_project uuid,p_report uuid,p_file uuid,p_part integer)
returns text language sql stable security definer set search_path='' as $$
 select encode(b.bytes,'base64') from public.report_attachments a join app_private.report_file_parts b on b.file_id=a.file_id
 where a.project_id=p_project and a.report_id=p_report and a.file_id=p_file and b.part=p_part and app_private.can_access_project(p_project);
$$;
revoke all on function public.stage_report_file, public.save_report_record, public.read_report_file_part from public,anon,service_role;
grant execute on function public.stage_report_file,public.save_report_record,public.read_report_file_part to authenticated;
notify pgrst,'reload schema';
commit;
