import type { Metadata } from "next";
import { ActionButton } from "@/components/ActionButton";
import { EntityForm } from "@/components/EntityForm";
import { SectionTabs } from "@/components/SectionTabs";
import { Badge, Card, Details, PageHeader, SavedNotice } from "@/components/ui";
import { formatDate, formatTimestamp, todayIST } from "@/lib/dates";
import { money } from "@/lib/format";
import { valuesFrom } from "@/lib/forms";
import { creditBillView } from "@/lib/rules";
import { requireModule } from "@/server/auth/dal";
import { customerTypeOptions, readSP } from "@/server/common";
import { creditBillSections, paymentSections } from "@/server/modules/finance";
import { addPaymentAction, removePaymentAction, updateCreditBillAction } from "@/server/modules/finance.actions";
import { ensureVisible, nameMaps } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Credit bill" };

export default async function CreditBillPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("creditBills");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const bill = ensureVisible(user, await getStore().get("creditBills", id));
  const [names, customerTypes] = await Promise.all([nameMaps(), customerTypeOptions(user)]);
  const today = todayIST();
  const v = creditBillView(bill, today);
  const isSuper = user.role === "SUPER_ADMIN";
  return (
    <>
      <PageHeader
        title={`Credit bill ${bill.invoiceNo}`}
        description={
          <>
            <Badge value={v.status} /> · {bill.customerName} · {names.branch.get(bill.branchId)} ({names.dealer.get(bill.dealerId)})
          </>
        }
        back={{ href: "/credit-bills", label: "Credit Bills" }}
      />
      <SavedNotice sp={sp} text="Credit bill created. Record payments below as they are received." />
      <SectionTabs
        tabs={[
          {
            key: "balance",
            label: "Balance",
            content: (
              <>
                <Card title="Balance">
                  <Details
                    items={[
                      { label: "Bill amount", value: bill.billAmount, type: "money" },
                      { label: "Received", value: v.creditAmount, type: "money" },
                      { label: "Due", value: v.dueAmount, type: "money" },
                      { label: "Cash", value: v.cashAmount, type: "money" },
                      { label: "UPI", value: v.upiAmount, type: "money" },
                      { label: "Days", value: String(v.totalDays) },
                      { label: "Bill type", value: bill.billType },
                      { label: "Invoice date", value: bill.invoiceDate, type: "date" },
                    ]}
                  />
                </Card>
              </>
            ),
          },
          {
            key: "payments",
            label: "Payments",
            count: bill.payments.length,
            content: (
              <>
                <div className="grid-2">
                  <Card title="Record payment">
                    {v.dueAmount > 0 ? (
                      <EntityForm sections={paymentSections} defaults={{ date: today, amount: String(v.dueAmount), mode: "Cash" }} action={addPaymentAction.bind(null, bill.id)} submitLabel="Save payment" />
                    ) : (
                      <p className="text-green fw-bold">This bill is fully credited.</p>
                    )}
                  </Card>
                  <Card title={`Payments (${bill.payments.length})`} flush>
                    <div className="table-wrap">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Date</th>
                            <th>Mode</th>
                            <th className="num">Amount</th>
                            <th>Recorded</th>
                            {isSuper && <th />}
                          </tr>
                        </thead>
                        <tbody>
                          {bill.payments.length === 0 && (
                            <tr>
                              <td colSpan={isSuper ? 5 : 4} className="text-mute">
                                No payments yet.
                              </td>
                            </tr>
                          )}
                          {[...bill.payments]
                            .sort((a, b) => b.date.localeCompare(a.date))
                            .map((p) => (
                              <tr key={p.id}>
                                <td>{formatDate(p.date)}</td>
                                <td>
                                  {p.mode}
                                  {p.reference && (
                                    <>
                                      <br />
                                      <small className="text-mute">
                                        {p.bankName} · UTR {p.reference}
                                      </small>
                                    </>
                                  )}
                                </td>
                                <td className="num">{money(p.amount)}</td>
                                <td>
                                  {p.recordedBy}
                                  <br />
                                  <small className="text-mute">{formatTimestamp(p.recordedAt)}</small>
                                </td>
                                {isSuper && (
                                  <td>
                                    <ActionButton action={removePaymentAction.bind(null, bill.id, p.id)} label="Remove" variant="ghost" confirm={`Remove the ${p.mode} payment of ${money(p.amount)}?`} />
                                  </td>
                                )}
                              </tr>
                            ))}
                        </tbody>
                      </table>
                    </div>
                  </Card>
                </div>
              </>
            ),
          },
          {
            key: "edit",
            label: "Edit bill",
            content: (
              <>
                <Card title="Edit bill">
                  <EntityForm
                    sections={creditBillSections}
                    dynamicOptions={{ customerType: customerTypes }}
                    defaults={{ ...valuesFrom(creditBillSections, bill), branchId: bill.branchId }}
                    action={updateCreditBillAction.bind(null, bill.id)}
                    submitLabel="Save bill"
                  />
                </Card>
              </>
            ),
          },
        ]}
      />
    </>
  );
}
