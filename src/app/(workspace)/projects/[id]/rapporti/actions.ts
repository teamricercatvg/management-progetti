"use server";
import { getReports } from "@/lib/report-data";
import { getProject } from "@/lib/project-data";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";

export async function saveReport(
  projectId: string,
  _state: string,
  form: FormData,
) {
  const { client } = await getProject(projectId);
  const field = (key: string) => String(form.get(key) ?? "");
  const values = form.getAll("indicator").map((indicator, index) => {
    const at = (name: string) =>
      String(form.getAll(name)[index] ?? "").trim() || null;
    return {
      indicator_id: indicator,
      activity_id: at("activity"),
      value: at("value"),
      numerator: at("numerator"),
      denominator: at("denominator"),
    };
  });
  const legacy = field("legacy") === "1";
  const approving = field("intent") === "approve";
  const common = {
    p_project: projectId,
    p_report: field("id") || null,
    p_version: Number(field("version")),
    p_result: field("result") || null,
    p_budget: field("budget") || null,
    p_indicator: field("linked_indicator") || null,
    p_values: values.filter(
      (v) => v.value !== null || v.numerator !== null || v.denominator !== null,
    ),
  };
  const { error } = approving
    ? await client.rpc("approve_linked_report", {
        ...common,
        p_activity: field("activity") || null,
      })
    : await client.rpc("save_linked_report", {
        ...common,
        p_previous: field("previous") || null,
        p_title: field("title"),
        p_legacy_type: legacy ? field("type") : null,
        p_files: form.getAll("file_id"),
        p_text: field("narrative"),
        p_start: field("start"),
        p_end: field("end"),
        p_activities: form.getAll("activities").filter(Boolean),
        p_register: ["submit", "register"].includes(field("intent")),
      });
  if (error) {
    if (error.code === "P0001") return error.message;
    if (error.code === "23505")
      return "Esiste già una rettifica oppure hai ripetuto lo stesso indicatore per la stessa attività.";
    return "Salvataggio non riuscito. Controlla periodo, attività, valori numerici e permessi.";
  }
  const base = "/projects/" + projectId;
  revalidatePath(base + "/indicatori");
  revalidatePath(base + "/rapporti");
  redirect(
    base +
      "/rapporti?saved=" +
      (approving
        ? "approved"
        : field("intent") === "submit"
          ? "submitted"
          : field("intent") === "register"
            ? "validated"
            : "draft"),
  );
}

export async function reviewReport(
  projectId: string,
  reportId: string,
  version: number,
  form: FormData,
) {
  const { client } = await getProject(projectId);
  const approve = form.get("decision") === "approve";
  const { error } = await client.rpc("review_report", {
    p_project: projectId,
    p_report: reportId,
    p_version: version,
    p_approve: approve,
  });
  const path = "/projects/" + projectId;
  revalidatePath(path + "/rapporti");
  revalidatePath(path + "/indicatori");
  redirect(
    path +
      "/rapporti?saved=" +
      (error ? "review_error" : approve ? "approved" : "returned"),
  );
}

export async function removeDraftAttachment(
  projectId: string,
  reportId: string,
  version: number,
  fileId: string,
) {
  const { client } = await getProject(projectId);
  const r = (await getReports(client, projectId)).find(
    (row) => row.id === reportId,
  );
  if (
    !r ||
    r.status !== "draft" ||
    r.row_version !== version ||
    !r.files.some((f) => f.file_id === fileId)
  )
    return "La bozza è cambiata. Aggiorna la pagina.";
  const { error } = await client.rpc("save_report_record", {
    p_project: projectId,
    p_report: r.id,
    p_version: version,
    p_previous: r.supersedes_report_id,
    p_title: r.title,
    p_text: r.narrative,
    p_start: r.period_start,
    p_end: r.period_end,
    p_activities: r.activities,
    p_indicator: r.indicator_id,
    p_values: r.values,
    p_files: r.files.filter((f) => f.file_id !== fileId).map((f) => f.file_id),
    p_register: false,
  });
  if (error)
    return "Rimozione non riuscita. Verifica i permessi e la versione della bozza.";
  revalidatePath("/projects/" + projectId + "/rapporti");
  return "";
}
