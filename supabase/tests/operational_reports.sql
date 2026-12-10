-- Isolated database with bootstrap.sql and all migrations.
\set ON_ERROR_STOP on
begin;
set local app.system_reason='Operational report test';
insert into auth.users(id,email_confirmed_at) values ('14000000-0000-4000-8000-000000000001',now()),('14000000-0000-4000-8000-000000000002',now()),('14000000-0000-4000-8000-000000000003',now());
insert into public.global_user_roles(user_id) values ('14000000-0000-4000-8000-000000000001');
set local request.jwt.claim.sub='14000000-0000-4000-8000-000000000001';
set local role authenticated;
insert into public.projects(code,title,start_date,end_date,currency_code) values ('M14-TEST','Progetto di prova','2026-01-01','2026-12-31','EUR') returning id as project \gset
insert into public.logical_framework_items(project_id,type,code,title) values (:'project','general_objective','OG1','Accesso alla formazione') returning id as objective \gset
insert into public.logical_framework_items(project_id,type,code,title,parent_id) values (:'project','specific_objective','OS1','Formazione continua',:'objective') returning id as specific \gset
insert into public.logical_framework_items(project_id,type,code,title,parent_id) values (:'project','expected_result','R1','Personale formato',:'specific') returning id as result \gset
insert into public.activities(project_id,result_id,code,title) values (:'project',:'result','A1','Corso di aggiornamento') returning id as activity \gset
insert into public.indicators(project_id,framework_item_id,code,title,type,unit,aggregation_method,direction,verification_source,baseline_date,baseline_value,target_date,target_value,status)
values (:'project',:'result','I1','Partecipanti formati','absolute','persone','sum','increase','Registro presenze','2026-01-01',0,'2026-12-31',100,'active') returning id as indicator \gset
select jsonb_build_array(jsonb_build_object('activity_id',:'activity','indicator_id',:'indicator','value',12)) as measures \gset
select public.save_operational_report(:'project',null,0,null,'Corso di novembre','mixed','Prima edizione','2026-11-01','2026-11-29',array[:'activity'::uuid],:'measures',false) as report \gset
create function pg_temp.check_true(ok boolean,label text) returns void language plpgsql as $$ begin
 if ok is distinct from true then raise exception 'FAIL: %',label; end if;
end $$;
select pg_temp.check_true(not exists(select from public.report_indicator_totals),'Draft excluded');
select public.save_operational_report(:'project',:'report',1,null,'Corso di novembre','mixed','Prima edizione','2026-11-01','2026-11-29',array[:'activity'::uuid],:'measures',true);
select pg_temp.check_true((select current_value=12 from public.report_indicator_totals),'Registered total');
select jsonb_build_array(jsonb_build_object('activity_id',:'activity','indicator_id',:'indicator','value',10)) as corrected \gset
select public.save_operational_report(:'project',null,0,:'report','Rettifica presenze','mixed','Verifica firme','2026-11-01','2026-11-29',array[:'activity'::uuid],:'corrected',false) as correction \gset
select pg_temp.check_true((select current_value=12 from public.report_indicator_totals),'Draft correction excluded');
select public.save_operational_report(:'project',:'correction',1,:'report','Rettifica presenze','mixed','Verifica firme','2026-11-01','2026-11-29',array[:'activity'::uuid],:'corrected',true);
select pg_temp.check_true((select current_value=10 from public.report_indicator_totals),'Correction replaces previous');
insert into public.indicators(project_id,framework_item_id,code,title,type,unit,aggregation_method,direction,verification_source,ratio_scale,baseline_date,baseline_numerator,baseline_denominator,target_date,target_numerator,target_denominator,status)
values (:'project',:'result','I2','Superamento prova','ratio','%','ratio_of_sums','increase','Test',100,'2026-01-01',0,1,'2026-12-31',8,10,'active') returning id as ratio \gset
select public.save_operational_report(:'project',null,0,null,'Prima sessione','quantitative','','2026-10-01','2026-10-01',array[:'activity'::uuid],
jsonb_build_array(jsonb_build_object('activity_id',:'activity','indicator_id',:'ratio','numerator',20,'denominator',100)),true);
insert into public.project_memberships(project_id,user_id) values (:'project','14000000-0000-4000-8000-000000000002');
set local request.jwt.claim.sub='14000000-0000-4000-8000-000000000002';
select public.save_operational_report(:'project',null,0,null,'Seconda sessione','quantitative','','2026-10-02','2026-10-02',array[:'activity'::uuid],
jsonb_build_array(jsonb_build_object('activity_id',:'activity','indicator_id',:'ratio','numerator',30,'denominator',50)),true);
select pg_temp.check_true((select round(current_value,2)=33.33 from public.report_indicator_totals where indicator_id=:'ratio'),'Weighted ratio and assigned manager write');
set local request.jwt.claim.sub='14000000-0000-4000-8000-000000000003';
select pg_temp.check_true(not exists(select from public.reports) and not exists(select from public.report_indicator_totals),'Unassigned account has no access');
create function pg_temp.deny_write(p uuid,a uuid) returns void language plpgsql as $$ begin
 perform public.save_operational_report(p,null,0,null,'Tentativo','narrative','Test',current_date,current_date,array[a],'[]',true);
 raise exception 'Unauthorized write accepted';
 exception when insufficient_privilege then return;
end $$;
select pg_temp.deny_write(:'project',:'activity');
set local request.jwt.claim.sub='14000000-0000-4000-8000-000000000001';
select public.save_linked_report(:'project',null,0,null,'Evento','Incontro libero','2026-05-01','2026-05-01','{}',null,'[]','{}',true,null,null,null) as free \gset
select pg_temp.check_true((select status='validated' and result_id is null and indicator_id is null and budget_line_id is null from reports where id=:'free') and not exists(select from report_activities where report_id=:'free'),'Unlinked event');
select public.save_linked_report(:'project',null,0,null,'Risultato','Avanzamento','2026-05-01','2026-05-01','{}',null,'[]','{}',false,:'result',null,null) as single_result \gset
select pg_temp.check_true((select result_id=:'result' and status='draft' from reports where id=:'single_result'),'Result only');
select edit_financial_plan(:'project','create_revision',null,'{"title":"Prova","reason":"Simulazione"}') as rev \gset
select edit_financial_plan(:'project','save_line',1,jsonb_build_object('revision_id',:'rev','code','A1','category_code','A','category_name','Formazione','description','Docenze','planned_amount','100'));
select id as line from budget_lines where revision_id=:'rev' \gset
select edit_financial_plan(:'project','save_allocation',2,jsonb_build_object('revision_id',:'rev','budget_line_id',:'line','result_id',:'result','amount','100'));
select edit_financial_plan(:'project','publish',3,jsonb_build_object('revision_id',:'rev','title','Prova','reason','Simulazione'));
insert into projects(code,title,start_date,end_date,currency_code) values ('OTHER-14','Altro progetto','2026-01-01','2026-12-31','EUR') returning id as other_project \gset
create function pg_temp.reject_links(p uuid,foreign_result uuid,foreign_line uuid) returns void language plpgsql as $$
begin
 perform public.save_linked_report(p,null,0,null,'Non consentito','Test','2026-05-01','2026-05-01','{}',null,'[]','{}',true,foreign_result,foreign_line,null);
 raise exception using errcode='23514',message='Cross-project link accepted';
exception when raise_exception then
 if sqlerrm not in ('Risultato non disponibile','Linea di budget non disponibile') then raise; end if;
end $$;
select pg_temp.reject_links(:'other_project',:'result',null);
select pg_temp.reject_links(:'other_project',null,:'line');
select pg_temp.check_true(not exists(select from reports where project_id=:'other_project'),'Invalid links roll back report');
insert into report_operators values(:'project','14000000-0000-4000-8000-000000000003');
set local request.jwt.claim.sub='14000000-0000-4000-8000-000000000003';
select pg_temp.check_true((select count(*)=1 from report_budget_options(:'project')),'Operator sees labels');
select public.save_linked_report(:'project',null,0,null,'Evento inviato','Convegno','2026-05-01','2026-05-01','{}',null,'[]','{}',true,null,:'line',null) as sent \gset
set local request.jwt.claim.sub='14000000-0000-4000-8000-000000000002';
create function pg_temp.reject_stale(p uuid,r uuid) returns void language plpgsql as $$
begin
 perform public.approve_linked_report(p,r,0,null,null,null,null,'[]');
 raise exception using errcode='23514',message='Stale approval accepted';
exception when raise_exception then
 if sqlerrm<>'Rapporto non disponibile' then raise; end if;
end $$;
select pg_temp.reject_stale(:'project',:'sent');
select public.approve_linked_report(:'project',:'sent',1,null,:'indicator',:'result',:'line','[{"value":5}]');
select pg_temp.check_true((select status='validated' and result_id=:'result' and budget_line_id=:'line' and author_id='14000000-0000-4000-8000-000000000003' from reports where id=:'sent') and (select current_value=15 from report_indicator_totals where indicator_id=:'indicator'),'Manager links and measures without activity');
rollback;
