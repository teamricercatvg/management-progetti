// Local UI contract fixture only. This does not validate Supabase security/RLS.
import { createServer } from "node:http";
import {financeFixture,resetFinance} from './finance-fixture.mjs';
const id = "00000000-0000-4000-8000-000000000006";
function session(role) {
  const user = {
    id,
    aud: "authenticated",
    role: "authenticated",
    email: `${role}@example.test`,
    app_metadata: {},
    user_metadata: {},
    created_at: "2026-01-01T00:00:00Z",
  };
  const payload = {
    sub: id,
    aud: "authenticated",
    role: "authenticated",
    exp: Math.floor(Date.now() / 1000) + 3600,
    fixture_role: role,
  };
  const access_token = [
    Buffer.from('{"alg":"HS256"}').toString("base64url"),
    Buffer.from(JSON.stringify(payload)).toString("base64url"),
    "fixture",
  ].join(".");
  return {
    access_token,
    refresh_token: "fixture-refresh",
    token_type: "bearer",
    expires_in: 3600,
    user,
  };
}
const consumedInvites = new Set();
const passwordEvidence = new Map();
const adminProfiles = new Map();
const adminRoles = new Set();
const adminMemberships = new Map();
const targetId = "00000000-0000-4000-8000-000000000099";
const projects = new Map();
const associations = [];
const framework = new Map();
const activities = new Map();
const indicators = new Map();
const revisions = new Map(), periods = new Map(), scheduleStates = new Map();
let failProjectReads = false;
let failAdminChange = false;
const entity = {
  id: "00000000-0000-4000-8000-000000000010",
  code: "ORG",
  name: "Ente di prova",
};
const seedId = "00000000-0000-4000-8000-000000000007";
const otherId = "00000000-0000-4000-8000-000000000008";
function resetProjects() {
  resetFinance();
  failAdminChange = false;
  passwordEvidence.clear();
  adminProfiles.clear(); adminRoles.clear(); adminMemberships.clear();
  adminProfiles.set(targetId, { id: targetId, display_name: "Utente invitato", is_active: true, row_version: 1 });
  adminProfiles.set(id, { id, display_name: "Admin collaudo", is_active: true, row_version: 1 });
  adminRoles.add(id);
  failProjectReads = false;
  framework.clear();
  activities.clear();
  indicators.clear(); revisions.clear(); periods.clear(); scheduleStates.clear();
  projects.clear();
  associations.length = 0;
  for (const [projectId, code, title] of [
    [seedId, "DEMO", "Progetto dimostrativo"],
    [otherId, "OTHER", "Progetto riservato"],
  ])
    projects.set(projectId, {
      id: projectId,
      code,
      title,
      status: "draft",
      start_date: "2026-01-01",
      end_date: "2026-12-31",
      currency_code: "EUR",
      description: "Descrizione del progetto",
      donor: null,
      notes: null,
      row_version: 1,
    });
}
resetProjects();
createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json");
  let role;
  try {
    role = JSON.parse(
      Buffer.from(req.headers.authorization.split(".")[1], "base64url"),
    ).fixture_role;
  } catch {}
  if (req.url === "/auth/v1/verify") {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { token_hash } = JSON.parse(body);
    if (!token_hash.startsWith("valid-fixture-") || consumedInvites.has(token_hash)) {
      res.statusCode = 403;
      return res.end(JSON.stringify({code:"otp_expired", msg:"One-time token not found"}));
    }
    consumedInvites.add(token_hash);
    await new Promise(resolve => setTimeout(resolve, 300));
    return res.end(JSON.stringify(session("manager")));
  }
  if (req.url.startsWith("/auth/v1/recover")) return res.end("{}");
  if (req.url.startsWith("/auth/v1/token")) {
    let body = "";
    for await (const chunk of req) body += chunk;
    const { email } = JSON.parse(body);
    const requested = email?.split("@")[0];
    if (!["admin", "manager", "unassigned", "inactive"].includes(requested)) {
      res.statusCode = 400;
      return res.end("{}");
    }
    return res.end(JSON.stringify(session(requested)));
  }
  if (req.url === "/auth/v1/user") {
    if (!role) {
      res.statusCode = 401;
      return res.end("{}");
    }
    return res.end(JSON.stringify(session(role).user));
  }
  if (req.url === "/rest/v1/rpc/current_profile")
    return res.end(
      JSON.stringify(
        role && role !== "inactive"
          ? [
              {
                id,
                display_name: `Profilo ${role}`,
                is_admin: role === "admin",
              },
            ]
          : [],
      ),
    );
  const url = new URL(req.url, "http://localhost");
  if (await financeFixture(req,res,url,role,projects.get(seedId))) return;
  if (url.pathname === "/auth/v1/admin/users") {
    if (req.headers.authorization !== "Bearer local-ui-service") { res.statusCode = 403; return res.end("{}"); }
    return res.end(JSON.stringify({ users: [{ id: targetId, email: "duplicate@example.test", invited_at: "2026-01-01" }, { id, email: "admin@example.test", email_confirmed_at: "2026-01-01", app_metadata: passwordEvidence.get(id) || {} }], aud: "authenticated" }));
  }
  if (url.pathname.startsWith("/auth/v1/admin/users/")) {
    if (req.headers.authorization !== "Bearer local-ui-service") { res.statusCode = 403; return res.end("{}"); }
    if (req.method === "PUT") {
      let raw = ""; for await (const chunk of req) raw += chunk;
      const args = JSON.parse(raw);
      const userId = url.pathname.split("/").pop();
      passwordEvidence.set(userId, args.app_metadata);
      return res.end(JSON.stringify({ id: userId, app_metadata: args.app_metadata }));
    }
    return res.end(JSON.stringify({ id: targetId, email: "invited@example.test", invited_at: "2026-01-01T00:00:00Z", confirmation_sent_at: "2026-01-01T00:00:00Z" }));
  }
  if (url.pathname === "/auth/v1/invite") {
    if (req.headers.authorization !== "Bearer local-ui-service") { res.statusCode = 403; return res.end("{}"); }
    let raw = ""; for await (const chunk of req) raw += chunk;
    const args = JSON.parse(raw);
    if (args.email === "duplicate@example.test") { res.statusCode = 422; return res.end(JSON.stringify({ msg: "already registered" })); }
    return res.end(JSON.stringify({ id: targetId, email: args.email }));
  }
  if (["/rest/v1/profiles", "/rest/v1/global_user_roles", "/rest/v1/project_memberships", "/rest/v1/rpc/set_profile_active", "/rest/v1/rpc/set_admin_role"].includes(url.pathname)) {
    if (role !== "admin") { res.statusCode = 403; return res.end(JSON.stringify({ code: "42501" })); }
    let raw = ""; for await (const chunk of req) raw += chunk;
    const args = raw ? JSON.parse(raw) : {};
    const single = req.headers.accept?.includes("vnd.pgrst.object");
    if (url.pathname.includes("/rpc/")) {
      if (failAdminChange) { res.statusCode = 403; return res.end(JSON.stringify({ code: "42501" })); }
      if (args.target_user === id && (args.active === false || args.enabled === false)) { res.statusCode = 400; return res.end(JSON.stringify({ code: "23514" })); }
      if ("active" in args) adminProfiles.get(args.target_user).is_active = args.active;
      else if (args.enabled) adminRoles.add(args.target_user); else adminRoles.delete(args.target_user);
      return res.end("null");
    }
    let rows;
    if (url.pathname.endsWith("profiles")) {
      rows = [...adminProfiles.values()];
      if (url.searchParams.has("id")) rows = rows.filter(p => "eq." + p.id === url.searchParams.get("id"));
      if (url.searchParams.has("display_name")) rows = rows.filter(p => p.display_name.includes(url.searchParams.get("display_name").slice(7, -1)));
      if (req.method === "PATCH") { rows = rows.filter(p => "eq." + p.row_version === url.searchParams.get("row_version")); rows.forEach(p => { p.display_name = args.display_name; p.row_version++; }); }
    } else if (url.pathname.endsWith("global_user_roles")) rows = [...adminRoles].filter(user_id => !url.searchParams.get("user_id")?.startsWith("eq.") || "eq." + user_id === url.searchParams.get("user_id")).map(user_id => ({ user_id }));
    else {
      if (req.method === "POST") for (const item of Array.isArray(args) ? args : [args]) adminMemberships.set(item.project_id, { ...item, id: "00000000-0000-4000-8000-000000000088", row_version: 1 });
      rows = [...adminMemberships.values()];
      if (url.searchParams.get("status") === "eq.active") rows = rows.filter(m => m.status === "active");
      if (url.searchParams.has("project_id") && url.searchParams.get("project_id").startsWith("eq.")) rows = rows.filter(m => "eq." + m.project_id === url.searchParams.get("project_id"));
      if (req.method === "PATCH") rows.forEach(m => { m.status = args.status; m.row_version++; });
    }
    res.setHeader("Content-Range", `0-${Math.max(0, rows.length-1)}/${rows.length}`);
    return res.end(JSON.stringify(single ? rows[0] || null : rows));
  }
  if (url.pathname === "/fixture/reset") {
    resetProjects();
    resetFinance(url.searchParams.get('scenario') ?? '');
    failAdminChange = url.searchParams.get("scenario") === "role_failure";
    if (url.searchParams.get("scenario") === "pagination") {
      const template = projects.get(seedId);
      projects.clear();
      for (let index = 1; index <= 25; index++) {
        const suffix = String(index).padStart(3, "0");
        const projectId = `00000000-0000-4000-8001-${String(index).padStart(12, "0")}`;
        projects.set(projectId, { ...template, id: projectId, code: `PAGE-${suffix}`, title: `Collaudo pagina ${suffix}` });
      }
    }
    if (url.searchParams.get('scenario') === 'activities') {
      for (const [suffix,type,code,parent] of [
        ['101','general_objective','OG1',null],['102','specific_objective','OS1','101'],
        ['103','expected_result','R1','102'],['104','expected_result','R2','102']
      ]) {
        const itemId='00000000-0000-4000-8000-000000000'+suffix;
        framework.set(itemId,{id:itemId,project_id:seedId,type,code,title:'Titolo '+code,parent_id:parent?'00000000-0000-4000-8000-000000000'+parent:null,status:'active',sort_order:0,row_version:1,description:null,assumptions:null});
      }
    }
    failProjectReads = url.searchParams.get("scenario") === "error";
    return res.end("{}");
  }
  if (url.pathname === "/rest/v1/rpc/archive_framework_branch") {
    let raw = ''; for await (const chunk of req) raw += chunk;
    const args = JSON.parse(raw);
    const root = framework.get(args.target_item);
    if (!root || root.project_id !== args.target_project || !(role === 'admin' || (role === 'manager' && root.project_id === seedId))) { res.statusCode=403; return res.end(JSON.stringify({code:'42501'})); }
    if (root.row_version !== args.expected_version || root.status !== 'active') return res.end('false');
    const ids = new Set([root.id]);
    for (let n=0;n<3;n++) for (const item of framework.values()) if (ids.has(item.parent_id)) ids.add(item.id);
    for (const item of framework.values()) if (ids.has(item.id) && item.status !== 'archived') { item.status='archived'; item.row_version++; }
    for (const item of indicators.values()) if (ids.has(item.framework_item_id) && item.status !== 'archived') { item.status='archived'; item.row_version++; }
    for (const item of activities.values()) if (ids.has(item.result_id) && item.status !== 'archived') { item.status='archived'; item.row_version++; }
    return res.end('true');
  }
  if (url.pathname === "/rest/v1/logical_framework_items") {
    const visible = p => role === 'admin' || (role === 'manager' && p.project_id === seedId);
    let rows = [...framework.values()].filter(visible);
    for (const key of ['id','project_id','row_version','status']) {
      const filter = url.searchParams.get(key);
      if (filter?.startsWith('eq.')) rows = rows.filter(p => String(p[key]) === filter.slice(3));
      if (filter?.startsWith('neq.')) rows = rows.filter(p => String(p[key]) !== filter.slice(4));
    }
    const fail = code => { res.statusCode=409; res.end(JSON.stringify({code})); };
    if (req.method === 'POST' || req.method === 'PATCH') {
      let raw=''; for await (const chunk of req) raw+=chunk;
      const body=JSON.parse(raw);
      const current=rows[0];
      const next={...(req.method==='PATCH' ? current : {id:crypto.randomUUID(),status:'active',row_version:0}),...body};
      if(req.method==='PATCH' && !current) return res.end('null');
      if(!visible(next)) return fail('42501');
      if(projects.get(next.project_id)?.status==='archived') return fail('23514');
      if([...framework.values()].some(p=>p.id!==next.id && p.project_id===next.project_id && p.code===next.code)) return fail('23505');
      const parent=framework.get(next.parent_id);
      if(next.parent_id && (!parent || parent.type!==({specific_objective:'general_objective',expected_result:'specific_objective'})[next.type] || (next.status==='active' && parent.status!=='active'))) return fail('23514');
      if(next.status==='archived' && [...framework.values()].some(p=>p.parent_id===next.id && p.status==='active')) return fail('23514');
      if(next.status==='archived' && [...activities.values()].some(a=>a.result_id===next.id && a.status!=='archived')) return fail('23514');
      next.row_version++; framework.set(next.id,next); rows=[next];
    }
    rows.sort((a,b)=>a.sort_order-b.sort_order || a.id.localeCompare(b.id));
    if (req.headers.accept?.includes('vnd.pgrst.object')) return res.end(JSON.stringify(rows[0]??null));
    const offset=Number(url.searchParams.get('offset')??0), limit=Number(url.searchParams.get('limit')??rows.length);
    return res.end(JSON.stringify(rows.slice(offset,offset+limit)));
  }
  if (['/rest/v1/schedule_revisions','/rest/v1/activity_schedule_periods','/rest/v1/project_schedule_state'].includes(url.pathname)) {
    const map=url.pathname.endsWith('schedule_revisions')?revisions:url.pathname.endsWith('activity_schedule_periods')?periods:scheduleStates;
    const rows=[...map.values()].filter(r=>role==='admin'||(role==='manager'&&r.project_id===seedId));
    if(req.headers.accept?.includes('vnd.pgrst.object'))return res.end(JSON.stringify(rows[0]??null));
    return res.end(JSON.stringify(rows));
  }
  if(url.pathname==='/rest/v1/rpc/edit_schedule') {
    let raw='';for await(const chunk of req)raw+=chunk;
    const {target_project:pid,command,expected_version,payload}=JSON.parse(raw);
    const fail=code=>{res.statusCode=409;res.end(JSON.stringify({code}));};
    if(!(role==='admin'||role==='manager'&&pid===seedId))return fail('42501');
    const draft=[...revisions.values()].find(r=>r.project_id===pid&&r.status==='draft');
    const state=scheduleStates.get(pid);
    if(command==='create') {
      if(draft)return fail('40001');
      const id=crypto.randomUUID();revisions.set(id,{id,project_id:pid,revision_number:revisions.size+1,status:'draft',row_version:1,...payload});
      for(const p of [...periods.values()])if(p.revision_id===state?.current_revision_id){const key=crypto.randomUUID();periods.set(key,{...p,id:key,revision_id:id});}
      return res.end(JSON.stringify(id));
    }
    if(!draft||draft.row_version!==expected_version)return fail('40001');
    if(command==='period') {
      const old=[...periods.values()].find(p=>p.revision_id===draft.id&&p.period_key===payload.period_key);
      const id=old?.id??crypto.randomUUID();periods.set(id,{id,project_id:pid,revision_id:draft.id,period_key:crypto.randomUUID(),status:'planned',...payload});draft.row_version++;
    } else if(command==='publish') {
      draft.status='approved';draft.row_version++;draft.reason=payload.reason;draft.activity_snapshot=structuredClone([...activities.values()]);draft.project_snapshot=projects.get(pid);draft.approved_at=new Date().toISOString();
      scheduleStates.set(pid,{project_id:pid,initial_revision_id:state?.initial_revision_id??draft.id,current_revision_id:draft.id});
    }
    return res.end(JSON.stringify(draft.id));
  }
  if (url.pathname === '/rest/v1/rpc/change_activity_deletion') {
    let raw='';for await(const chunk of req)raw+=chunk;
    const {target_project:pid,target_activity:aid,expected_version,command}=JSON.parse(raw);
    const a=activities.get(aid);
    const fail=code=>{res.statusCode=409;res.end(JSON.stringify({code}));};
    if(!a||a.project_id!==pid||!(role==='admin'||role==='manager'&&pid===seedId)||command==='purge'&&role!=='admin')return fail('42501');
    if(a.row_version!==expected_version)return fail('40001');
    if(command==='purge') {
      if([...activities.values()].some(x=>x.parent_activity_id===aid)||[...revisions.values()].some(r=>r.status==='approved'&&r.activity_snapshot?.some(x=>x.id===aid)))return fail('23503');
      for(const [id,p] of periods)if(p.activity_id===aid)periods.delete(id);
      activities.delete(aid);
    } else {
      a.deleted_at=command==='trash'?new Date().toISOString():null;
      a.deleted_by=command==='trash'?'fixture-user':null;a.row_version++;
      if(command==='trash')for(const p of periods.values())if(p.activity_id===aid&&revisions.get(p.revision_id)?.status==='draft')p.status='cancelled';
    }
    return res.end('null');
  }
  if (url.pathname === '/rest/v1/activities') {
    const visible=a=>role==='admin'||(role==='manager'&&a.project_id===seedId);
    let rows=[...activities.values()].filter(visible);
    for(const key of ['id','project_id','row_version','status']) {
      const f=url.searchParams.get(key);
      if(f?.startsWith('eq.')) rows=rows.filter(a=>String(a[key])===f.slice(3));
      if(f?.startsWith('neq.')) rows=rows.filter(a=>String(a[key])!==f.slice(4));
    }
    const fail=code=>{res.statusCode=409;res.end(JSON.stringify({code}));};
    if(req.method==='POST'||req.method==='PATCH') {
      let raw='';for await(const chunk of req)raw+=chunk;
      const body=JSON.parse(raw);
      const current=rows[0];
      if(req.method==='PATCH'&&!current)return res.end('null');
      const next={...(req.method==='PATCH'?current:{id:crypto.randomUUID(),status:'planned',row_version:0}),...body};
      if(!visible(next))return fail('42501');
      if(projects.get(next.project_id)?.status==='archived')return fail('23514');
      const result=framework.get(next.result_id);
      if(next.result_id && (!result||result.type!=='expected_result'||result.project_id!==next.project_id||(next.status!=='archived'&&result.status!=='active')))return fail('23514');
      if([...activities.values()].some(a=>a.id!==next.id&&a.project_id===next.project_id&&a.code===next.code))return fail('23505');
      if(next.status!=='archived')next.status=next.cancellation_reason?'cancelled':next.actual_end_date?'completed':next.actual_start_date?'in_progress':'planned';
      next.row_version++;activities.set(next.id,next);rows=[next];
    }
    rows.sort((a,b)=>a.sort_order-b.sort_order||a.id.localeCompare(b.id));
    if(req.headers.accept?.includes('vnd.pgrst.object'))return res.end(JSON.stringify(rows[0]??null));
    const offset=Number(url.searchParams.get('offset')??0),limit=Number(url.searchParams.get('limit')??rows.length);
    return res.end(JSON.stringify(rows.slice(offset,offset+limit)));
  }
  if (url.pathname === '/rest/v1/report_operators') return res.end('[]');
  if (url.pathname === '/rest/v1/report_indicator_totals') return res.end('[]');
  if (url.pathname === '/rest/v1/indicators') {
    const visible=a=>role==='admin'||(role==='manager'&&a.project_id===seedId);
    let rows=[...indicators.values()].filter(visible);
    for(const key of ['id','project_id','row_version','status']) {
      const f=url.searchParams.get(key);
      if(f?.startsWith('eq.')) rows=rows.filter(a=>String(a[key])===f.slice(3));
      if(f?.startsWith('neq.')) rows=rows.filter(a=>String(a[key])!==f.slice(4));
    }
    const fail=code=>{res.statusCode=409;res.end(JSON.stringify({code}));};
    if(req.method==='POST'||req.method==='PATCH') {
      let raw='';for await(const chunk of req)raw+=chunk;
      const body=JSON.parse(raw);
      const current=rows[0];
      if(req.method==='PATCH'&&!current)return res.end('null');
      const next={...(req.method==='PATCH'?current:{id:crypto.randomUUID(),status:'draft',row_version:0}),...body};
      if(!visible(next))return fail('42501');
      if(projects.get(next.project_id)?.status==='archived')return fail('23514');
      const result=framework.get(next.framework_item_id);
      if(!result||result.project_id!==next.project_id||(next.status!=='archived'&&result.status!=='active'))return fail('23514');
      if([...indicators.values()].some(a=>a.id!==next.id&&a.project_id===next.project_id&&a.code===next.code))return fail('23505');

      next.row_version++;indicators.set(next.id,next);rows=[next];
    }
    rows.sort((a,b)=>a.code.localeCompare(b.code)||a.id.localeCompare(b.id));
    if(req.headers.accept?.includes('vnd.pgrst.object'))return res.end(JSON.stringify(rows[0]??null));
    const offset=Number(url.searchParams.get('offset')??0),limit=Number(url.searchParams.get('limit')??rows.length);
    return res.end(JSON.stringify(rows.slice(offset,offset+limit)));
  }
  if (url.pathname === "/rest/v1/projects") {
    if (req.method === "GET" && failProjectReads) {
      res.statusCode = 503;
      return res.end(JSON.stringify({ code: "fixture_unavailable", message: "Synthetic backend failure" }));
    }
    const visible = (p) =>
      role === "admin" || (role === "manager" && p.id === seedId);
    let rows = [...projects.values()].filter(visible);
    const idsFilter = url.searchParams.get("id");
    if (idsFilter?.startsWith("in.(")) rows = rows.filter(project => idsFilter.slice(4, -1).split(",").includes(project.id));
    for (const key of ["id", "status", "row_version"]) {
      const filter = url.searchParams.get(key);
      if (filter?.startsWith("eq."))
        rows = rows.filter((p) => String(p[key]) === filter.slice(3));
      if (filter?.startsWith("neq."))
        rows = rows.filter((p) => String(p[key]) !== filter.slice(4));
    }
    if (req.method === "POST" || req.method === "PATCH") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      const body = JSON.parse(raw);
      if (req.method === "POST") {
        if (role !== "admin") {
          res.statusCode = 403;
          return res.end(JSON.stringify({ code: "42501" }));
        }
        if ([...projects.values()].some((p) => p.code === body.code)) {
          res.statusCode = 409;
          return res.end(JSON.stringify({ code: "23505" }));
        }
        const project = {
          ...body,
          id: "00000000-0000-4000-8000-000000000009",
          row_version: 1,
        };
        projects.set(project.id, project);
        rows = [project];
      } else {
        rows = rows.map((p) => ({
          ...p,
          ...body,
          row_version: p.row_version + 1,
        }));
        for (const p of rows) projects.set(p.id, p);
      }
    }
    const filter = url.searchParams.get("or");
    if (filter) {
      const match = filter.match(/ilike\."%(.*?)%"/);
      if (match)
        rows = rows.filter((p) =>
          (p.code + p.title).toLowerCase().includes(match[1].toLowerCase()),
        );
    }
    res.setHeader(
      "Content-Range",
      `0-${Math.max(0, rows.length - 1)}/${rows.length}`,
    );
    if (req.headers.accept?.includes("vnd.pgrst.object"))
      return res.end(JSON.stringify(rows[0] ?? null));
    if (req.method === "GET") {
      rows.sort((a, b) => a.code.localeCompare(b.code) || a.id.localeCompare(b.id));
      const offset = Number(url.searchParams.get("offset") ?? 0);
      const limit = Number(url.searchParams.get("limit") ?? rows.length);
      rows = rows.slice(offset, offset + limit);
    }
    return res.end(JSON.stringify(rows));
  }
  if (url.pathname === "/rest/v1/rpc/search_organizations")
    return res.end(JSON.stringify([entity]));
  if (url.pathname === "/rest/v1/rpc/project_manager_names")
    return res.end("[]");
  if (url.pathname === "/rest/v1/project_organizations") {
    if (req.method === "POST") {
      let raw = "";
      for await (const chunk of req) raw += chunk;
      associations.push({
        ...JSON.parse(raw),
        id: "00000000-0000-4000-8000-000000000011",
        organizations: entity,
      });
      res.statusCode = 201;
      return res.end();
    }
    return res.end(
      JSON.stringify(
        associations.filter(
          (a) => "eq." + a.project_id === url.searchParams.get("project_id"),
        ),
      ),
    );
  }
  if (url.pathname === "/rest/v1/rpc/remove_draft_project_organization") {
    associations.length = 0;
    return res.end("null");
  }
  if (req.url === "/auth/v1/logout?scope=local") {
    res.statusCode = 204;
    return res.end();
  }
  if (req.url === "/") return res.end("{}");
  res.statusCode = 404;
  res.end("{}");
}).listen(54329, "127.0.0.1");
