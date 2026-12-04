import Image from "next/image";

const features = [
  { title: "Multi-Dealer Management", text: "Centralized dealer operations" },
  { title: "Claims & TAT Management", text: "Track cases and turnaround" },
  { title: "Reports & Analytics", text: "Operational visibility" },
  { title: "Branch Control", text: "Role-based operations" },
];

export function LoginHero() {
  return (
    <section className="login-hero" aria-hidden="false">
      <Image src="/brand/adv-logo.webp" alt="Automotive Dealer Vantage Management" width={640} height={235} priority />
      <div className="login-hero-copy">
        <p className="eyebrow">Manage · Track · Analyze · Grow</p>
        <h1>
          Complete Dealership <span>Management Solution</span>
        </h1>
        <p>
          Manage dealership operations with clear controls for claims, service tracking, TAT management, financials and
          reporting, all from one secure platform.
        </p>
        <div className="login-features">
          {features.map((f) => (
            <div key={f.title}>
              <strong>{f.title}</strong>
              <span>{f.text}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
