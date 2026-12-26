import type { Metadata } from "next";
import { ListLayout } from "@/components/ListLayout";
import { ButtonLink } from "@/components/ui";
import { WARRANTY_LETTER_TYPES } from "@/lib/warrantyLetter";
import { requireModule } from "@/server/auth/dal";
import { formScope, readSP } from "@/server/common";
import { letterColumns, listLetters } from "@/server/modules/warrantyLetters";

export const metadata: Metadata = { title: "Warranty Letters" };

/** History of vendor warranty letters; a row opens the letter to print or save as PDF again. */
export default async function WarrantyLettersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const user = await requireModule("warrantyLetters");
  const sp = await readSP(searchParams);
  const [rows, scope] = await Promise.all([listLetters(user, sp), formScope(user)]);
  return (
    <ListLayout
      title="Warranty Letters"
      description="Tyre and Aux Battery warranty request letters to vendors. Open a letter to print it or save it as PDF again. To correct a letter, make a new one."
      path="/warranty-letters"
      sp={sp}
      newHref="/warranty-letters/new"
      newLabel="New letter"
      extraActions={
        <ButtonLink href="/warranty-letters/recipients" icon="user">
          Recipients
        </ButtonLink>
      }
      scopeMode={scope.mode}
      scope={scope.options}
      search="Letter no., recipient, customer, mobile, frame, registration"
      date="Letter date"
      selects={[{ name: "type", label: "Type", options: WARRANTY_LETTER_TYPES.map((t) => t.type) }]}
      columns={letterColumns}
      rows={rows}
      emptyText="No warranty letters yet. Make one with New letter."
    />
  );
}
