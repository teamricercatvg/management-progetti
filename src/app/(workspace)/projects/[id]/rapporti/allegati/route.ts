import { getProject } from "@/lib/project-data";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  if (
    request.headers.get("sec-fetch-site") !== "same-origin" ||
    !request.headers.get("origin") ||
    new URL(request.headers.get("origin")!).host !== request.headers.get("host")
  )
    return new Response(null, { status: 403 });
  const { client, project } = await getProject((await params).id);
  const q = new URL(request.url).searchParams;
  if (
    request.headers.get("content-type") !== "application/octet-stream" ||
    Number(request.headers.get("content-length") ?? Infinity) > 1048576
  )
    return new Response(null, { status: 413 });
  const bytes = Buffer.from(await request.arrayBuffer());
  const { error } = await client.rpc("stage_report_file", {
    p_project: project.id,
    p_id: q.get("id"),
    p_filename: decodeURIComponent(
      request.headers.get("x-report-filename") ?? "",
    ),
    p_size: Number(q.get("size")),
    p_part: Number(q.get("part")),
    p_data: bytes.toString("base64"),
  });
  return new Response(null, { status: error ? 400 : 204 });
}
