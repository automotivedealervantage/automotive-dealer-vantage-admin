import { Spinner } from "@/components/loader/GlobalLoader";

/** Shown while a printable report is being prepared. */
export default function Loading() {
  return (
    <div className="adv-page-loading" aria-busy="true">
      <Spinner large label="Preparing the report" />
      Preparing the report…
    </div>
  );
}
