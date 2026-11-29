import { getProject } from "@/lib/project-data";
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; report: string; file: string }> },
) {
  const { id, report, file } = await params;
  const { client } = await getProject(id);
  const { data } = await client
    .from("report_attachments")
    .select("filename,size")
    .eq("project_id", id)
    .eq("report_id", report)
    .eq("file_id", file)
    .maybeSingle();
  if (!data) return new Response(null, { status: 404 });
  let part = 0;
  const stream = new ReadableStream({
    async pull(controller) {
      const { data: encoded, error } = await client.rpc(
        "read_report_file_part",
        { p_project: id, p_report: report, p_file: file, p_part: part },
      );
      if (error || !encoded) {
        controller.error(new Error("Download interrotto"));
        return;
      }
      controller.enqueue(Buffer.from(encoded, "base64"));
      if (++part * 1048576 >= data.size) controller.close();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Cache-Control": "private, no-store",
      "Content-Length": String(data.size),
      "Content-Disposition":
        "attachment; filename*=UTF-8''" +
        encodeURIComponent(data.filename).replace(/'/g, "%27"),
    },
  });
}
