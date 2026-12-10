import { ReportAttachments } from "@/components/report-attachments";
import { reviewReport } from "./actions";
import { UiIcon } from "@/components/ui-icon";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ProjectNavigation } from "@/components/project-navigation";
import { LegacyReportForm } from "@/components/legacy-report-form";
import { ReportForm } from "@/components/report-form";
import { getProject } from "@/lib/project-data";
import { getFramework } from "@/lib/framework-data";
import { getActivities } from "@/lib/activity-data";
import { getIndicators } from "@/lib/indicator-data";
import { getReportBudget, getReports } from "@/lib/report-data";

const date = (s: string) => s.split("-").reverse().join("/");
export default async function ReportRegister({
  historyPage = false,
  params,
  searchParams,
}: {
  historyPage?: boolean;
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { client, project, user } = await getProject((await params).id);
  const { data: role, error: roleError } = await client.rpc(
    "report_workflow_role",
    { p: project.id },
  );
  if (roleError || !role) notFound();
  const operator = role === "operator";
  const query = await searchParams;
  const [reports, activities, indicators, framework, budget] =
    await Promise.all([
      getReports(client, project.id),
      getActivities(client, project.id, true),
      getIndicators(client, project.id),
      getFramework(client, project.id),
      getReportBudget(client, project.id),
    ]);
  const path = "/projects/" + project.id + "/rapporti";
  const selected = reports.find(
    (r) => r.id === (query.review ?? query.edit ?? query.correct),
  );
  if (
    query.review &&
    (query.edit ||
      query.correct ||
      role !== "manager" ||
      selected?.status !== "submitted" ||
      selected.author_id === user.id ||
      selected.activities.length > 1 ||
      selected.values.length > 1)
  )
    notFound();
  const successors = new Map(reports.map((r) => [r.supersedes_report_id, r]));
  if (
    (selected?.operator_report &&
      query.edit &&
      selected.author_id !== user.id) ||
    (query.edit && selected?.status !== "draft") ||
    (query.correct &&
      (selected?.status !== "validated" || successors.has(query.correct)))
  )
    notFound();
  const activityOptions = activities
    .filter((a) => !a.deleted_at || selected?.activities.includes(a.id))
    .map((a) => {
      const ancestry: string[] = [];
      let item =
        a.result_id ??
        activities.find((parent) => parent.id === a.parent_activity_id)
          ?.result_id;
      while (item) {
        ancestry.push(item);
        item = framework.find((f) => f.id === item)?.parent_id;
      }
      return { id: a.id, code: a.code, title: a.title, ancestry };
    });
  const Form =
    selected && (selected.activities.length > 1 || selected.values.length > 1)
      ? LegacyReportForm
      : ReportForm;
  const writable = project.status !== "archived";
  const editing = writable && (selected || query.new === "1");
  const byId = new Map(reports.map((r) => [r.id, r]));
  const currentReports = reports.filter(
    (r) =>
      successors.get(r.id)?.status !== "validated" &&
      r.status !== "submitted" &&
      !(r.status === "draft" && r.supersedes_report_id),
  );
  const chains = currentReports
    .map((current) => {
      const previous: typeof reports = [];
      let id = current.supersedes_report_id;
      while (id) {
        const version = byId.get(id);
        if (!version) break;
        previous.push(version);
        id = version.supersedes_report_id;
      }
      return { current, previous };
    })
    .filter((chain) => chain.previous.length);
  function renderTable(
    rows: typeof reports,
    caption: string,
    history: boolean,
  ) {
    return (
      <div className="report-register">
        <table className="admin-table">
          <caption>{caption}</caption>
          <thead>
            <tr>
              {[
                "Rapporto",
                "Periodo",
                "Collegamenti",
                "Indicatore",
                "Valore",
                "Allegati",
                ...(history ? [] : ["Azioni"]),
              ].map((h) => (
                <th key={h} scope="col">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const successor = successors.get(r.id);
              const linked = new Set([
                ...r.values.map((v) => v.indicator_id),
                r.indicator_id,
              ]);
              return (
                <tr key={r.id}>
                  <th scope="row">
                    <div className="report-title">
                      <strong>{r.title}</strong>
                      <span
                        className="report-status"
                        data-status={history ? "superseded" : r.status}
                      >
                        {history
                          ? "Sostituito"
                          : r.status === "draft"
                            ? "Bozza"
                            : r.status === "submitted"
                              ? "In attesa di approvazione"
                              : "Validato"}
                      </span>
                    </div>
                    {r.narrative && <p className="prose-text">{r.narrative}</p>}
                  </th>
                  <td>
                    {date(r.period_start)} – {date(r.period_end)}
                  </td>
                  <td>
                    {framework
                      .filter((f) => f.id === r.result_id)
                      .map((f) => (
                        <div key={f.id}>
                          Risultato · {f.code} — {f.title}
                        </div>
                      ))}
                    {budget
                      .filter((b) => b.id === r.budget_line_id)
                      .map((b) => (
                        <div key={b.id}>
                          Budget · {b.code} — {b.title}
                        </div>
                      ))}
                    {!r.activities.length &&
                      !r.result_id &&
                      !r.budget_line_id &&
                      "—"}
                    {activities
                      .filter((a) => r.activities.includes(a.id))
                      .map((a) => (
                        <div key={a.id}>
                          {a.code} — {a.title}
                        </div>
                      ))}
                  </td>
                  <td>
                    {indicators
                      .filter((i) => linked.has(i.id))
                      .map((i) => (
                        <div key={i.id}>
                          {i.code} — {i.title}
                        </div>
                      ))}
                  </td>
                  <td>
                    {r.values.length
                      ? r.values.map((v) => (
                          <div key={v.indicator_id + v.activity_id}>
                            {v.value ?? v.numerator + " / " + v.denominator}{" "}
                            {v.value !== null &&
                              indicators.find((i) => i.id === v.indicator_id)
                                ?.unit}
                          </div>
                        ))
                      : "—"}
                  </td>
                  <td>
                    <ReportAttachments
                      project={project.id}
                      report={r.id}
                      title={r.title}
                      version={r.row_version}
                      files={r.files}
                      mode={
                        !writable ||
                        history ||
                        r.status === "submitted" ||
                        (r.operator_report &&
                          r.status === "draft" &&
                          r.author_id !== user.id)
                          ? "view"
                          : editing
                            ? selected?.id === r.id
                              ? "editor"
                              : "view"
                            : r.status === "draft"
                              ? "draft"
                              : successor
                                ? "view"
                                : "correct"
                      }
                    />
                  </td>
                  {!history && (
                    <td>
                      {writable &&
                        (r.status === "submitted"
                          ? role === "manager" &&
                            r.author_id !== user.id && (
                              <form
                                action={reviewReport.bind(
                                  null,
                                  project.id,
                                  r.id,
                                  r.row_version,
                                )}
                              >
                                {r.activities.length > 1 ||
                                r.values.length > 1 ? (
                                  <button name="decision" value="approve">
                                    Approva rapporto
                                  </button>
                                ) : (
                                  <Link href={path + "?review=" + r.id}>
                                    Verifica e approva
                                  </Link>
                                )}
                                <button name="decision" value="return">
                                  Restituisci in bozza
                                </button>
                              </form>
                            )
                          : r.status === "draft"
                            ? (!r.operator_report ||
                                r.author_id === user.id) && (
                                <Link
                                  href={path + "?edit=" + r.id}
                                  className="report-edit"
                                  title="Modifica bozza"
                                  aria-label={"Modifica bozza · " + r.title}
                                >
                                  <UiIcon name="edit" />
                                </Link>
                              )
                            : successor?.status === "draft"
                              ? (!successor.operator_report ||
                                  successor.author_id === user.id) && (
                                  <Link
                                    href={path + "?edit=" + successor.id}
                                    className="report-edit"
                                    title="Riprendi rettifica in bozza"
                                    aria-label={
                                      "Riprendi rettifica in bozza · " + r.title
                                    }
                                  >
                                    <UiIcon name="edit" />
                                  </Link>
                                )
                              : !successor && (
                                  <Link
                                    href={path + "?correct=" + r.id}
                                    className="report-edit"
                                    title="Rettifica rapporto"
                                    aria-label={
                                      "Rettifica rapporto · " + r.title
                                    }
                                  >
                                    <UiIcon name="edit" />
                                  </Link>
                                ))}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  }
  const context = new URLSearchParams();
  for (const key of ["new", "edit", "correct", "omit"]) {
    if (typeof query[key] === "string") context.set(key, query[key]);
  }
  const suffix = context.size ? "?" + context.toString() : "";
  if (historyPage)
    return (
      <>
        <div className="page-heading">
          <Link className="button-link" href={path + suffix}>
            ← Torna ai rapporti
          </Link>
          <h1>Cronologia dei rapporti</h1>
          <p>
            {project.code} — {project.title}
          </p>
        </div>
        {chains.length ? (
          chains.map(({ current, previous }) => (
            <section key={current.id}>
              <h3>{current.title}</h3>
              {renderTable(
                previous,
                "Versioni precedenti · dalla più recente",
                true,
              )}
            </section>
          ))
        ) : (
          <p>Nessuna versione sostituita.</p>
        )}
      </>
    );
  return (
    <>
      <div className="page-heading">
        <Link href={"/projects/" + project.id}>
          ← {project.code} — {project.title}
        </Link>
        <h1>Rapporti operativi</h1>
        <p>
          Documenta attività, risultati o eventi anche senza collegamenti. Le
          rilevazioni registrate aggiornano gli indicatori del progetto.
        </p>
      </div>
      {!operator && (
        <ProjectNavigation projectId={project.id} current="rapporti" />
      )}
      {query.saved && (
        <p role="status" className="notice">
          {query.saved === "review_error"
            ? "Revisione non riuscita. Verifica lo stato del rapporto e degli indicatori."
            : query.saved === "approved"
              ? "Rapporto approvato."
              : query.saved === "returned"
                ? "Rapporto restituito in bozza."
                : query.saved === "submitted"
                  ? "Rapporto inviato al Manager."
                  : query.saved === "draft"
                    ? "Bozza salvata."
                    : "Rapporto registrato e validato."}
        </p>
      )}
      {writable && (
        <div className="actions">
          {editing ? (
            <Link href={path}>Torna all’elenco</Link>
          ) : (
            <Link className="button-link" href={path + "?new=1"}>
              Nuovo rapporto
            </Link>
          )}
        </div>
      )}
      {editing && (
        <Form
          key={(selected?.id ?? "new") + (query.omit ?? "")}
          project={project.id}
          review={Boolean(query.review)}
          links={{
            results: framework.filter(
              (f) =>
                f.type === "expected_result" &&
                (f.status === "active" || f.id === selected?.result_id),
            ),
            budget: budget.filter(
              (b) => b.current_line || b.id === selected?.budget_line_id,
            ),
          }}
          activities={activityOptions}
          indicators={indicators.filter((i) => i.status === "active")}
          operator={operator || selected?.operator_report}
          source={
            selected && query.correct && query.omit
              ? {
                  ...selected,
                  files: selected.files.filter((f) => f.file_id !== query.omit),
                }
              : selected
          }
          correct={Boolean(query.correct)}
        />
      )}
      <section>
        {reports.some((r) => r.status === "submitted") && (
          <section>
            <h2>In attesa di approvazione</h2>
            {renderTable(
              reports.filter((r) => r.status === "submitted"),
              "Rapporti inviati al Manager",
              false,
            )}
          </section>
        )}
        <h2 className="report-register-heading">
          Rapporti del progetto
          <Link
            className="report-edit"
            href={path + "/cronologia" + suffix}
            aria-label="Cronologia dei rapporti"
            title="Cronologia dei rapporti"
          >
            <UiIcon name="history" />
          </Link>
        </h2>
        {!reports.length && <p>Nessun rapporto inserito.</p>}

        {renderTable(currentReports, "Registro dei rapporti operativi", false)}
      </section>
    </>
  );
}
