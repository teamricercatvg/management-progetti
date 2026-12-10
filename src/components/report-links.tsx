export type LinkOption = { id: string; code: string; title: string };
export type ReportLinks = { results: LinkOption[]; budget: LinkOption[] };
export function ReportLinkFields({
  links,
  source,
}: {
  links: ReportLinks;
  source?: { result_id: string | null; budget_line_id: string | null };
}) {
  return (
    <>
      <p>
        Tutti i collegamenti sono facoltativi. Puoi aggiungerli anche durante la
        validazione.
      </p>
      <div className="project-fields">
        {(
          [
            [
              "result",
              "Risultato del progetto",
              links.results,
              source?.result_id,
            ],
            [
              "budget",
              "Linea del piano finanziario",
              links.budget,
              source?.budget_line_id,
            ],
          ] as const
        ).map(([name, label, options, current]) => (
          <label key={name}>
            {label}
            <select name={name} defaultValue={current ?? ""}>
              <option value="">Nessun collegamento</option>
              {options.map((o) => (
                <option value={o.id} key={o.id}>
                  {o.code} — {o.title}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
    </>
  );
}
