import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

export type Measurement = {
  activity_id: string | null;
  indicator_id: string;
  value: number | null;
  numerator: number | null;
  denominator: number | null;
};
export type Attachment = { file_id: string; filename: string; size: number };
export type Report = {
  result_id: string | null;
  budget_line_id: string | null;
  author_id: string;
  operator_report: boolean;
  id: string;
  title: string;
  type: string;
  narrative: string;
  period_start: string;
  period_end: string;
  status: string;
  row_version: number;
  supersedes_report_id: string | null;
  validated_at: string | null;
  indicator_id: string | null;
  files: Attachment[];
  activities: string[];
  values: Measurement[];
};

async function rows<T>(
  client: SupabaseClient,
  table: string,
  project: string,
  columns: string,
  order: string[],
) {
  const result: T[] = [];
  for (let start = 0; ; start += 500) {
    let query = client.from(table).select(columns).eq("project_id", project);
    for (const field of order) query = query.order(field);
    const { data, error } = await query.range(start, start + 499);
    if (error) throw new Error("Impossibile leggere i rapporti del progetto.");
    result.push(...(data as unknown as T[]));
    if (data.length < 500) return result;
  }
}
export async function getReports(
  client: SupabaseClient,
  project: string,
): Promise<Report[]> {
  const [reports, activities, values, files] = await Promise.all([
    rows<Omit<Report, "activities" | "values" | "files">>(
      client,
      "reports",
      project,
      "id,result_id,budget_line_id,author_id,operator_report,indicator_id,title,type,narrative,period_start,period_end,status,row_version,supersedes_report_id,validated_at",
      ["id"],
    ),
    rows<{ report_id: string; activity_id: string }>(
      client,
      "report_activities",
      project,
      "report_id,activity_id",
      ["report_id", "activity_id"],
    ),
    rows<Measurement & { source_report_id: string }>(
      client,
      "indicator_measurements",
      project,
      "source_report_id,activity_id,indicator_id,value,numerator,denominator",
      ["id"],
    ),
    rows<Attachment & { report_id: string }>(
      client,
      "report_attachments",
      project,
      "report_id,file_id,filename,size",
      ["report_id", "file_id"],
    ),
  ]);
  return reports
    .map((r) => ({
      ...r,
      files: files.filter((f) => f.report_id === r.id),
      activities: activities
        .filter((a) => a.report_id === r.id)
        .map((a) => a.activity_id),
      values: values.filter((v) => v.source_report_id === r.id),
    }))
    .sort((a, b) => b.period_end.localeCompare(a.period_end));
}
export async function getReportTotals(client: SupabaseClient, project: string) {
  const totals = await rows<{ indicator_id: string; current_value: number }>(
    client,
    "report_indicator_totals",
    project,
    "indicator_id,current_value",
    ["indicator_id"],
  );
  return new Map(totals.map((row) => [row.indicator_id, row.current_value]));
}

export async function getReportBudget(client: SupabaseClient, project: string) {
  const options: {
    id: string;
    code: string;
    title: string;
    current_line: boolean;
  }[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await client
      .rpc("report_budget_options", { p_project: project })
      .order("code")
      .order("id")
      .range(offset, offset + 499);
    if (error)
      throw new Error("Impossibile leggere le linee del piano finanziario.");
    options.push(...data);
    if (data.length < 500) return options;
  }
}
