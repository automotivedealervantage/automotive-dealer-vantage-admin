import type { Metadata } from "next";
import { PrintToolbar } from "@/components/wpr/PrintToolbar";
import { WarrantyLetter } from "@/components/WarrantyLetter";
import { requireModule } from "@/server/auth/dal";
import { readSP } from "@/server/common";
import { ensureVisible } from "@/server/scope";
import { getStore } from "@/server/store";

export const metadata: Metadata = { title: "Warranty letter" };

/** A saved warranty letter, printed from its snapshot (Print, or Save as PDF in the print dialog; nothing is uploaded). */
export default async function WarrantyLetterPrint({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("warrantyLetters");
  const { id } = await params;
  const sp = await readSP(searchParams);
  const l = ensureVisible(user, await getStore().get("warrantyLetters", id));
  return (
    <div className="print-page print-letter">
      <PrintToolbar backHref="/warranty-letters" backLabel="Warranty Letters" paper="Paper A4, portrait." auto={sp.print === "1"} />
      <WarrantyLetter l={l} />
    </div>
  );
}
