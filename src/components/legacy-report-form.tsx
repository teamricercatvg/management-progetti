"use client";
import { ReportLinkFields, type ReportLinks } from "./report-links";
import { useActionState, useRef, useState } from "react";
import { saveReport } from "@/app/(workspace)/projects/[id]/rapporti/actions";
import type { Report } from "@/lib/report-data";
type Option = { id: string; code: string; title: string };
export function LegacyReportForm({
  links,
  project,
  activities,
  indicators,
  source,
  correct = false,
}: {
  links: ReportLinks;
  project: string;
  activities: (Option & { ancestry: string[] })[];
  indicators: (Option & {
    type: string;
    unit: string;
    framework_item_id: string;
  })[];
  source?: Report;
  correct?: boolean;
}) {
  const [error, action, pending] = useActionState(
    saveReport.bind(null, project),
    "",
  );
  const [kind, setKind] = useState(source?.type ?? "narrative");
  const [selected, setSelected] = useState(source?.activities ?? []);
  const locked = correct || Boolean(source?.supersedes_report_id);
  const [values, setValues] = useState(
    (source?.values ?? []).map((v, key) => ({ ...v, key })),
  );
  const sequence = useRef(values.length);
  const measurable = activities.filter(
    (a) =>
      selected.includes(a.id) &&
      indicators.some((i) => a.ancestry.includes(i.framework_item_id)),
  );
  return (
    <form
      action={action}
      onReset={(event) => event.preventDefault()}
      className="admin-card"
    >
      <ReportLinkFields links={links} source={source} />
      <input type="hidden" name="legacy" value="1" />
      <h2>
        {correct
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
      <div className="project-fields">
        <label>
          Titolo
          <input
            name="title"
            maxLength={240}
            required
            defaultValue={source?.title}
          />
        </label>
        <label>
          Tipo
          <select
            name="type"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
          >
            <option value="narrative">Narrativo</option>
            <option value="quantitative">Quantitativo</option>
            <option value="mixed">Misto</option>
          </select>
        </label>
        <label>
          Dal
          <input
            type="date"
            required
            name="start"
            readOnly={locked}
            defaultValue={source?.period_start}
          />
        </label>
        <label>
          Al
          <input
            type="date"
            required
            name="end"
            readOnly={locked}
            defaultValue={source?.period_end}
          />
        </label>
      </div>
      <fieldset className="invite-projects">
        <legend>Attività documentate</legend>
        {activities.map((a) => (
          <label key={a.id}>
            <input
              type="checkbox"
              checked={selected.includes(a.id)}
              disabled={locked}
              onChange={(e) =>
                setSelected(
                  e.target.checked
                    ? [...selected, a.id]
                    : selected.filter((id) => id !== a.id),
                )
              }
            />{" "}
            {a.code} — {a.title}
          </label>
        ))}
        {selected.map((id) => (
          <input key={id} type="hidden" name="activities" value={id} />
        ))}
      </fieldset>
      <label>
        Descrizione del lavoro svolto
        <textarea
          name="narrative"
          maxLength={30000}
          defaultValue={source?.narrative}
        />
      </label>
      {kind !== "narrative" && (
        <fieldset>
          <legend>Rilevazioni</legend>
          {selected.length > 0 && !measurable.length && (
            <p>
              Seleziona un’attività con un indicatore attivo nel suo risultato o
              nei suoi obiettivi per aggiungere una rilevazione.
            </p>
          )}
          {values.map((v) => {
            const indicator = indicators.find((i) => i.id === v.indicator_id);
            const ratio = indicator?.type === "ratio";
            return (
              <div className="admin-card" key={v.key}>
                <div className="project-fields">
                  <label>
                    Attività
                    <select
                      name="activity"
                      value={v.activity_id ?? ""}
                      onChange={(e) =>
                        setValues(
                          values.map((x) =>
                            x.key === v.key
                              ? {
                                  ...x,
                                  activity_id: e.target.value,
                                  indicator_id: "",
                                }
                              : x,
                          ),
                        )
                      }
                      required
                    >
                      <option value="">Seleziona</option>
                      {activities
                        .filter((a) => selected.includes(a.id))
                        .map((a) => (
                          <option key={a.id} value={a.id}>
                            {a.code} — {a.title}
                          </option>
                        ))}
                    </select>
                  </label>
                  <label>
                    Indicatore
                    <select
                      name="indicator"
                      required
                      value={v.indicator_id}
                      onChange={(e) =>
                        setValues(
                          values.map((x) =>
                            x.key === v.key
                              ? { ...x, indicator_id: e.target.value }
                              : x,
                          ),
                        )
                      }
                    >
                      <option value="">Seleziona</option>
                      {indicators
                        .filter((i) =>
                          activities
                            .find((a) => a.id === v.activity_id)
                            ?.ancestry.includes(i.framework_item_id),
                        )
                        .map((i) => (
                          <option key={i.id} value={i.id}>
                            {i.code} — {i.title} ({i.unit})
                          </option>
                        ))}
                    </select>
                  </label>
                  {(["value", "numerator", "denominator"] as const).map(
                    (field, index) =>
                      (field === "value" ? !ratio : ratio) ? (
                        <label key={field}>
                          {["Valore", "Numeratore", "Denominatore"][index]}
                          <input
                            name={field}
                            type="number"
                            step="0.000001"
                            min={field === "denominator" ? 0.000001 : undefined}
                            required
                            defaultValue={v[field] ?? ""}
                          />
                        </label>
                      ) : (
                        <input
                          key={field}
                          type="hidden"
                          name={field}
                          value=""
                        />
                      ),
                  )}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setValues(values.filter((x) => x.key !== v.key))
                  }
                >
                  Rimuovi rilevazione
                </button>
              </div>
            );
          })}
          <button
            type="button"
            disabled={!measurable.length}
            onClick={() =>
              setValues([
                ...values,
                {
                  key: sequence.current++,
                  activity_id: measurable[0].id,
                  indicator_id: "",
                  value: null,
                  numerator: null,
                  denominator: null,
                },
              ])
            }
          >
            Aggiungi rilevazione
          </button>
        </fieldset>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button disabled={pending} name="intent" value="draft">
          Salva bozza
        </button>
        <button disabled={pending} name="intent" value="register">
          Registra e valida
        </button>
      </div>
    </form>
  );
}
