import type { ReactNode } from "react";
import type { ActionState } from "@/lib/action-state";
import type { Column, Row, Stat } from "@/lib/table";
import { DataTable, type BulkAction } from "./DataTable";
import { FilterBar, queryString, type FilterSelect } from "./FilterBar";
import type { ScopeChoice } from "./ScopeSelects";
import { ButtonLink, Card, PageHeader, SavedNotice, Stats } from "./ui";

/** Standard list screen: header, KPI cards, filters, table, Excel export. */
export function ListLayout({
  title,
  description,
  path,
  sp,
  exportKey,
  newHref,
  newLabel = "Add new",
  extraActions,
  stats = [],
  scopeMode,
  scope,
  search,
  date,
  selects,
  columns,
  rows,
  deleteAction,
  deleteLabel,
  emptyText,
  before,
  hiddenFilters,
  bulkActions,
}: {
  title: string;
  description?: ReactNode;
  path: string;
  sp: Record<string, string | undefined>;
  exportKey?: string;
  newHref?: string;
  newLabel?: string;
  extraActions?: ReactNode;
  stats?: Stat[];
  scopeMode: "super" | "dealer" | "branch";
  scope: ScopeChoice;
  search?: string;
  date?: string;
  selects?: FilterSelect[];
  columns: Column[];
  rows: Row[];
  deleteAction?: (ids: string[]) => Promise<ActionState>;
  deleteLabel?: string;
  emptyText?: string;
  before?: ReactNode;
  hiddenFilters?: Record<string, string>;
  bulkActions?: BulkAction[];
}) {
  return (
    <>
      <PageHeader
        title={title}
        description={description}
        actions={
          <>
            {extraActions}
            {exportKey && (
              <ButtonLink href={`/api/export/${exportKey}${queryString(sp)}`} icon="download">
                Export Excel
              </ButtonLink>
            )}
            {newHref && (
              <ButtonLink href={newHref} icon="plus" variant="primary">
                {newLabel}
              </ButtonLink>
            )}
          </>
        }
      />
      <SavedNotice sp={sp} />
      <Stats items={stats} />
      {before}
      <Card flush>
        <FilterBar action={path} sp={sp} scopeMode={scopeMode} scope={scope} search={search} date={date} selects={selects} hidden={hiddenFilters} />
        <DataTable columns={columns} rows={rows} deleteAction={deleteAction} deleteLabel={deleteLabel} bulkActions={bulkActions} emptyText={emptyText} />
      </Card>
    </>
  );
}
