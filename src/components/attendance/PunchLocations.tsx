import { Icon } from "@/components/Icon";
import { formatDistance, istTime, locationText, locationTone, mapUrl } from "@/lib/attendance";
import type { EmployeeAttendance, GpsEvidence } from "@/lib/types";
import "./calendar.css";

function One({ title, at, gps, qr, selfie }: { selfie: string; title: string; at: string | null; gps: GpsEvidence | null; qr: boolean | null | undefined }) {
  const url = mapUrl(gps);
  const text = locationText(gps);
  return (
    <div className="loc">
      <div className="loc-top">
        <span className="loc-time">{at ? istTime(at) : "—"}</span>
        {text && <span className={`mark t-${locationTone(gps)}`}>{text}</span>}
      </div>
      <strong>{title}</strong>
      {selfie && (
        <a href={selfie} target="_blank" rel="noopener noreferrer">
          {/* eslint-disable-next-line @next/next/no-img-element -- private, short-lived signed URL */}
          <img className="loc-selfie" src={selfie} alt={`${title} selfie`} />
        </a>
      )}
      {gps && gps.lat !== null ? (
        <dl>
          {gps.distanceM !== null && (
            <>
              <dt>From branch</dt>
              <dd>{formatDistance(gps.distanceM)}</dd>
            </>
          )}
          <dt>Accuracy</dt>
          <dd>{gps.accuracyM !== null ? `within ${formatDistance(gps.accuracyM)}` : "—"}</dd>
          <dt>Coordinates</dt>
          <dd>
            {gps.lat.toFixed(6)}, {gps.lng?.toFixed(6)}
          </dd>
          {qr && (
            <>
              <dt>Branch QR</dt>
              <dd>Scanned</dd>
            </>
          )}
        </dl>
      ) : (
        <p className="text-mute">{!at ? "No punch." : gps?.result === "Location denied" ? "The employee did not share the location, or the phone could not find it." : "No location was saved for this punch."}</p>
      )}
      {url && (
        <a className="btn btn-secondary btn-sm" href={url} target="_blank" rel="noopener noreferrer">
          <Icon name="pin" size={15} /> Open in Google Maps
        </a>
      )}
    </div>
  );
}

/** Where the employee was at punch in and punch out. */
export function PunchLocations({ rec, selfies }: { selfies: { in: string; out: string }; rec: Pick<EmployeeAttendance, "punchInAt" | "punchOutAt" | "gpsIn" | "gpsOut" | "qrIn" | "qrOut"> }) {
  return (
    <div className="loc-grid">
      <One title="Punch in" at={rec.punchInAt} gps={rec.gpsIn} qr={rec.qrIn} selfie={selfies.in} />
      <One title="Punch out" at={rec.punchOutAt} gps={rec.gpsOut} qr={rec.qrOut} selfie={selfies.out} />
    </div>
  );
}
