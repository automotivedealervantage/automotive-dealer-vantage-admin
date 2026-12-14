import type { ReactNode } from "react";
import { formatDate } from "@/lib/dates";
import { money } from "@/lib/format";
import { npsLabel } from "@/lib/psf";
import { monthLabel } from "@/lib/wpr";
import type { ServiceReport } from "@/server/wpr/serviceReport";

const short = (m: string) => monthLabel(m);
const pctText = (v: number | null) => (v === null ? "—" : `${v}%`);
const n = (v: number) => (v ? String(v) : "—");

function Section({ title, note, children, print }: { title: string; note?: string; children: ReactNode; print?: boolean }) {
  return print ? (
    <section className="print-section">
      <h2>{title}</h2>
      {children}
      {note && <p className="fine-print">{note}</p>}
    </section>
  ) : (
    <section className="card">
      <div className="card-header">
        <div>
          <h2>{title}</h2>
          {note && <p>{note}</p>}
        </div>
      </div>
      {children}
    </section>
  );
}

/** Monthly service report (TVS S401 style), from this DMS's own data. Same markup on screen and in the PDF. */
export function ServiceReportView({ r, print = false }: { r: ServiceReport; print?: boolean }) {
  const lpTotal = r.labourParts.reduce((t, x) => ({ labour: t.labour + x.labour, parts: t.parts + x.parts, invoices: t.invoices + x.invoices }), { labour: 0, parts: 0, invoices: 0 });
  const claimTotal = (t: "Warranty" | "FSC") => r.claims.filter((c) => c.type === t).reduce((s, c) => s + c.value, 0);
  return (
    <div className={print ? undefined : "stack"}>
      <Section print={print} title="1. Vehicle sales (last 13 months)" note="Retail = sold by this dealer, by registration date. Other dealer = vehicles sold through another dealer.">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Sales</th>
                {r.sales.months.map((m) => (
                  <th key={m} className="num">
                    {short(m)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Retail</td>
                {r.sales.retail.map((v, i) => (
                  <td key={i} className="num">
                    {v}
                  </td>
                ))}
              </tr>
              <tr>
                <td>Other dealer</td>
                {r.sales.otherDealer.map((v, i) => (
                  <td key={i} className="num">
                    {v}
                  </td>
                ))}
              </tr>
              <tr className="row-total">
                <td>Total</td>
                {r.sales.retail.map((v, i) => (
                  <td key={i} className="num">
                    {v + r.sales.otherDealer[i]}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </Section>

      <Section print={print} title="2. Service inflow (last 6 months)" note="Job cards by job card date; cancelled job cards are not counted. Others = Running Repair, PDI and Accident.">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th>Job category</th>
                {r.inflow6.months.map((m) => (
                  <th key={m} className="num">
                    {short(m)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {r.inflow6.rows.map((row) => (
                <tr key={row.group}>
                  <td>{row.group}</td>
                  {row.counts.map((v, i) => (
                    <td key={i} className="num">
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
              <tr className="row-total">
                <td>Total</td>
                {r.inflow6.totals.map((v, i) => (
                  <td key={i} className="num">
                    {v}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      </Section>

      <div className={print ? undefined : "grid-2"}>
        <Section print={print} title={`3. Service inflow of ${monthLabel(r.month, true)}`}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Service type</th>
                  <th>Job type</th>
                  <th className="num">Job cards</th>
                </tr>
              </thead>
              <tbody>
                {r.inflowByType.length === 0 && (
                  <tr>
                    <td colSpan={3} className="text-mute">
                      No job cards this month.
                    </td>
                  </tr>
                )}
                {r.inflowByType.map((x) => (
                  <tr key={x.jobType}>
                    <td>{x.group}</td>
                    <td>{x.jobType}</td>
                    <td className="num">{x.count}</td>
                  </tr>
                ))}
                <tr className="row-total">
                  <td colSpan={2}>Total</td>
                  <td className="num">{r.inflowByType.reduce((s, x) => s + x.count, 0)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Section>

        <Section
          print={print}
          title="4. Service due & done (Service Tracker)"
          note="Due = vehicles whose service window starts in the month (sale date + service norms). Done of due = those services completed. Done in month = services completed in the month, whenever they were due."
        >
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Service</th>
                  <th className="num">Due</th>
                  <th className="num">Done of due</th>
                  <th className="num">%</th>
                  <th className="num">Done in month</th>
                </tr>
              </thead>
              <tbody>
                {r.freeService.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-mute">
                      No services due or done this month.
                    </td>
                  </tr>
                )}
                {r.freeService.map((x) => (
                  <tr key={x.service}>
                    <td>{x.service}</td>
                    <td className="num">{n(x.due)}</td>
                    <td className="num">{n(x.doneOfDue)}</td>
                    <td className="num">{pctText(x.donePct)}</td>
                    <td className="num">{n(x.doneInMonth)}</td>
                  </tr>
                ))}
                <tr className="row-total">
                  <td>Total</td>
                  <td className="num">{r.freeServiceTotal.due}</td>
                  <td className="num">{r.freeServiceTotal.doneOfDue}</td>
                  <td className="num">{pctText(r.freeServiceTotal.donePct)}</td>
                  <td className="num">{r.freeServiceTotal.doneInMonth}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Section>
      </div>

      <div className={print ? undefined : "grid-2"}>
        <Section
          print={print}
          title="5. Labour / parts in workshop (without tax)"
          note="Job card invoices (S301) of the month, split by the job type of the job card with the same JC No. Not matched = no job card with that number in the DMS."
        >
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th className="num">Labour</th>
                  <th className="num">Parts</th>
                  <th className="num">Total</th>
                  <th className="num">Invoices</th>
                </tr>
              </thead>
              <tbody>
                {r.labourParts.map((x) => (
                  <tr key={x.group}>
                    <td>{x.group}</td>
                    <td className="num">{money(x.labour)}</td>
                    <td className="num">{money(x.parts)}</td>
                    <td className="num">{money(x.labour + x.parts)}</td>
                    <td className="num">{x.invoices}</td>
                  </tr>
                ))}
                <tr className="row-total">
                  <td>Total</td>
                  <td className="num">{money(lpTotal.labour)}</td>
                  <td className="num">{money(lpTotal.parts)}</td>
                  <td className="num">{money(lpTotal.labour + lpTotal.parts)}</td>
                  <td className="num">{lpTotal.invoices}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Section>

        <Section print={print} title="6. Parts business (without tax)" note="Counter = counter invoices (P101) taxable amount; workshop = job card invoices (S301) parts amount.">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th className="num">Counter</th>
                  <th className="num">Workshop</th>
                  <th className="num">Total</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="num">
                    {money(r.parts.counter)} <span className="text-mute">({r.parts.counterInvoices})</span>
                  </td>
                  <td className="num">
                    {money(r.parts.workshop)} <span className="text-mute">({r.parts.workshopInvoices})</span>
                  </td>
                  <td className="num fw-bold">{money(r.parts.total)}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Section>
      </div>

      <div className={print ? undefined : "grid-2"}>
        <Section print={print} title={`7. Warranty & FSC claims of ${monthLabel(r.month, true)}`} note="Claims by claim date, with their current status.">
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Claim no.</th>
                  <th>Claim date</th>
                  <th className="num">Claim value</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {r.claims.length === 0 && (
                  <tr>
                    <td colSpan={5} className="text-mute">
                      No warranty or FSC claims this month.
                    </td>
                  </tr>
                )}
                {r.claims.map((c, i) => (
                  <tr key={`${c.number}-${i}`}>
                    <td>{c.type}</td>
                    <td>{c.number}</td>
                    <td>{formatDate(c.date)}</td>
                    <td className="num">{money(c.value)}</td>
                    <td>{c.status}</td>
                  </tr>
                ))}
                {r.claims.length > 0 && (
                  <tr className="row-total">
                    <td colSpan={3}>Total: Warranty {money(claimTotal("Warranty"))} · FSC {money(claimTotal("FSC"))}</td>
                    <td className="num">{money(claimTotal("Warranty") + claimTotal("FSC"))}</td>
                    <td />
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Section>

        <Section print={print} title="8. Technician details" note={`Vehicles whose work was completed in the month. Vehicles still in the workshop for more than 3 days (as of ${formatDate(r.asOf)}): ${r.pendingOver3Days}.`}>
          <div className="table-wrap">
            <table className="table">
              <thead>
                <tr>
                  <th>No.</th>
                  <th>Technician</th>
                  <th className="num">Vehicles done</th>
                </tr>
              </thead>
              <tbody>
                {r.technicians.length === 0 && (
                  <tr>
                    <td colSpan={3} className="text-mute">
                      No job completed this month.
                    </td>
                  </tr>
                )}
                {r.technicians.map((t, i) => (
                  <tr key={t.name}>
                    <td>{i + 1}</td>
                    <td>{t.name}</td>
                    <td className="num">{t.done}</td>
                  </tr>
                ))}
                <tr className="row-total">
                  <td colSpan={2}>Pending more than 3 days</td>
                  <td className="num">{r.pendingOver3Days}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </Section>
      </div>

      <Section print={print} title="9. PSF summary" note="PSF of the Free / Paid Service job cards closed in the month. Contacted = rated 0-10; Satisfied = Promoters (9-10); Dissatisfied = Detractors (0-6); Attended = dissatisfied PSF that are Closed.">
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th className="num">Due (closed JC)</th>
                <th className="num">Contacted</th>
                <th className="num">Contact %</th>
                <th className="num">Satisfied</th>
                <th className="num">Satisfied %</th>
                <th className="num">Passives</th>
                <th className="num">Dissatisfied</th>
                <th className="num">Dissatisfied attended</th>
                <th className="num">Dissatisfied pending</th>
                <th className="num">Avg rating</th>
                <th className="num">NPS</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="num">{r.psf.due}</td>
                <td className="num">{r.psf.contacted}</td>
                <td className="num">{pctText(r.psf.contactPct)}</td>
                <td className="num">{r.psf.satisfied}</td>
                <td className="num">{pctText(r.psf.satisfiedPct)}</td>
                <td className="num">{r.psf.passives}</td>
                <td className="num">{r.psf.dissatisfied}</td>
                <td className="num">{r.psf.dissatisfiedAttended}</td>
                <td className="num">{r.psf.dissatisfiedPending}</td>
                <td className="num">{r.psf.avgRating ?? "—"}</td>
                <td className="num fw-bold">{npsLabel(r.psf.nps)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}
