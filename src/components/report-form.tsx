"use client";
import { ReportLinkFields, type ReportLinks } from "./report-links";
import { useActionState, useState, useEffect, useRef } from "react";
import { saveReport } from "@/app/(workspace)/projects/[id]/rapporti/actions";
import type { Report, Attachment } from "@/lib/report-data";
type Option = { id: string; code: string; title: string };
export function ReportForm({
  links,
  project,
  activities,
  indicators,
  source,
  correct = false,
  review = false,
  operator = false,
}: {
  links: ReportLinks;
  project: string;
  activities: Option[];
  indicators: (Option & { type: string; unit: string })[];
  source?: Report;
  correct?: boolean;
  review?: boolean;
  operator?: boolean;
}) {
  const [message, action, saving] = useActionState(
    saveReport.bind(null, project),
    "",
  );
  const [activity, setActivity] = useState(source?.activities[0] ?? "");
  const [indicator, setIndicator] = useState(
    source?.indicator_id ?? source?.values[0]?.indicator_id ?? "",
  );
  const chosen = indicators.find((i) => i.id === indicator);
  const [files, setFiles] = useState<Attachment[]>(source?.files ?? []);
  useEffect(() => {
    function remove(event: Event) {
      const { report, file } = (
        event as CustomEvent<{ report: string; file: string }>
      ).detail;
      if (source?.id === report)
        setFiles((current) => current.filter((f) => f.file_id !== file));
    }
    window.addEventListener("report-remove-attachment", remove);
    return () => window.removeEventListener("report-remove-attachment", remove);
  }, [source?.id]);
  const [progress, setProgress] = useState("");
  const [uploadError, setUploadError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const locked = correct || Boolean(source?.supersedes_report_id);
  const observed = source?.values.find((v) => v.indicator_id === indicator);
  async function* expandSelection(list: File[]) {
    for (const file of list) {
      if (
        /\.zip$/i.test(file.name) ||
        ["application/zip", "application/x-zip-compressed"].includes(file.type)
      ) {
        setProgress("Estrazione di " + file.name);
        const { extractReportZip } = await import("@/lib/report-zip");
        yield* extractReportZip(file);
      } else yield file;
    }
  }
  async function upload(list: File[]) {
    setUploadError("");
    const uploaded: Attachment[] = [];
    setProgress("Preparazione allegati…");
    try {
      for await (const file of expandSelection(list)) {
        if (!file.size || file.size > 25 * 1024 * 1024)
          throw new Error(
            file.name + " deve essere compreso tra 1 byte e 25 MiB.",
          );
        const id = crypto.randomUUID();
        for (let offset = 0; offset < file.size; offset += 1048576) {
          setProgress(
            "Caricamento di " +
              file.name +
              " · " +
              Math.floor((offset / file.size) * 100) +
              "%",
          );
          const query = new URLSearchParams({
            id,
            size: String(file.size),
            part: String(offset / 1048576),
          });
          const res = await fetch(
            "/projects/" + project + "/rapporti/allegati?" + query,
            {
              method: "POST",
              headers: {
                "Content-Type": "application/octet-stream",
                "X-Report-Filename": encodeURIComponent(file.name),
              },
              body: file.slice(offset, offset + 1048576),
            },
          );
          if (res.status !== 204)
            throw new Error(
              "Caricamento di " +
                file.name +
                " interrotto. Seleziona di nuovo il file.",
            );
        }
        uploaded.push({ file_id: id, filename: file.name, size: file.size });
      }
      setFiles((previous) => [...previous, ...uploaded]);
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "Caricamento interrotto");
    } finally {
      setProgress("");
      if (input.current) input.current.value = "";
    }
  }
  return (
    <form
      className="admin-card"
      action={action}
      onReset={(e) => e.preventDefault()}
    >
      <h2>
        {review
          ? "Verifica i collegamenti e approva"
          : correct
            ? "Rettifica rapporto"
            : source
              ? "Modifica bozza"
              : "Nuovo rapporto"}
      </h2>
      <input
        type="hidden"
        name="id"
        value={correct ? "" : (source?.id ?? "")}
      />
      <input
        type="hidden"
        name="previous"
        value={(correct ? source?.id : source?.supersedes_report_id) ?? ""}
      />
      <input type="hidden" name="version" value={source?.row_version ?? 0} />
      <label>
        Titolo del rapporto
        <input
          name="title"
          readOnly={review}
          required
          maxLength={240}
          defaultValue={source?.title}
        />
      </label>
      <ReportLinkFields links={links} source={source} />
      <div className="project-fields">
        <label>
          Attività del progetto
          <select
            aria-label="Attività del progetto"
            value={activity}
            disabled={locked}
            onChange={(e) => setActivity(e.target.value)}
          >
            <option value="">Nessuna attività</option>
            {activities.map((a) => (
              <option value={a.id} key={a.id}>
                {a.code} — {a.title}
              </option>
            ))}
          </select>
        </label>
        <input type="hidden" name="activities" value={activity} />
        <input type="hidden" name="activity" value={activity} />
        <label>
          Indicatore del progetto
          <select
            aria-label="Indicatore del progetto"
            name="linked_indicator"
            value={indicator}
            onChange={(e) => setIndicator(e.target.value)}
          >
            <option value="">Nessun indicatore</option>
            {indicators.map((i) => (
              <option value={i.id} key={i.id}>
                {i.code} — {i.title}
              </option>
            ))}
          </select>
        </label>
        <input type="hidden" name="indicator" value={indicator} />
        <label>
          Dal
          <input
            name="start"
            type="date"
            required
            readOnly={locked || review}
            defaultValue={source?.period_start}
          />
        </label>
        <label>
          Al
          <input
            name="end"
            type="date"
            required
            readOnly={locked || review}
            defaultValue={source?.period_end}
          />
        </label>
      </div>
      <label>
        Breve descrizione
        <textarea
          name="narrative"
          readOnly={review}
          rows={3}
          maxLength={30000}
          defaultValue={source?.narrative}
        />
      </label>
      {chosen && (
        <fieldset key={chosen.id}>
          <legend>Rilevazione facoltativa · {chosen.unit}</legend>
          {chosen.type === "ratio" ? (
            <div className="project-fields">
              <label>
                Numeratore
                <input
                  type="number"
                  step="0.000001"
                  name="numerator"
                  defaultValue={observed?.numerator ?? ""}
                />
              </label>
              <label>
                Denominatore
                <input
                  type="number"
                  step="0.000001"
                  min="0.000001"
                  name="denominator"
                  defaultValue={observed?.denominator ?? ""}
                />
              </label>
            </div>
          ) : (
            <label>
              Valore osservato
              <input
                type="number"
                step="0.000001"
                name="value"
                defaultValue={observed?.value ?? ""}
              />
            </label>
          )}
        </fieldset>
      )}
      {!review && (
        <fieldset>
          <legend>Allegati</legend>
          <label>
            Foto e documenti (25 MiB per file). Puoi selezionare anche uno ZIP:
            ogni file estratto apparirà come allegato separato.
            <input
              ref={input}
              type="file"
              multiple
              disabled={!!progress || saving}
              onChange={(e) => void upload(Array.from(e.target.files ?? []))}
            />
          </label>
          {progress && <p role="status">{progress}</p>}
          {uploadError && (
            <div role="alert">
              {uploadError}{" "}
              <button type="button" onClick={() => setUploadError("")}>
                Continua con i file già caricati
              </button>
            </div>
          )}
          {files.map((f) => (
            <div className="actions" key={f.file_id}>
              <input type="hidden" name="file_id" value={f.file_id} />
              <span>{f.filename}</span>
              <button
                type="button"
                onClick={() =>
                  setFiles(files.filter((x) => x.file_id !== f.file_id))
                }
              >
                Rimuovi
              </button>
            </div>
          ))}
        </fieldset>
      )}
      {message && <p role="alert">{message}</p>}
      <div className="actions">
        {!review && (
          <button
            name="intent"
            value="draft"
            disabled={saving || !!progress || !!uploadError}
          >
            Salva bozza
          </button>
        )}
        <button
          name="intent"
          value={review ? "approve" : operator ? "submit" : "register"}
          disabled={saving || !!progress || !!uploadError}
        >
          {review
            ? "Approva rapporto"
            : operator
              ? "Invia al Manager"
              : "Registra e valida"}
        </button>
      </div>
    </form>
  );
}
