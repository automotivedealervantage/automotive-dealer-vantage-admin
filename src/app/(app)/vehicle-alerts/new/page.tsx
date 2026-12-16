import type { Metadata } from "next";
import { randomUUID } from "node:crypto";
import { PageHeader } from "@/components/ui";
import { CreateAlertForm } from "@/components/VehicleAlertForms";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";

export const metadata: Metadata = { title: "Create alert" };

export default async function NewVehicleAlertPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("vehicleAlerts");
  const sp = await readSP(searchParams);
  return (
    <>
      <PageHeader title="Create alert" description="A pending issue of one customer and vehicle, e.g. fund or documents pending." back={{ href: "/vehicle-alerts", label: "Customer Vehicle Alerts" }} />
      <CreateAlertForm
        requestId={randomUUID()}
        dealerName={user.role === "SUPER_ADMIN" ? "Super Admin login (dealer of the vehicle)" : (user.dealerName ?? "")}
        branchName={user.role === "BRANCH" ? (user.branchName ?? "") : user.role === "DEALER" ? "Dealer login (branch of the vehicle)" : "Branch of the vehicle"}
        initialFrame={(sp.frame ?? "").toUpperCase().slice(0, 40)}
      />
    </>
  );
}
