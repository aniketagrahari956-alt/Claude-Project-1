import { Activity, Boxes, Building2, Globe2, LineChart, ShieldCheck, Users, Workflow } from 'lucide-react';
import Link from 'next/link';
import { Wordmark } from '@/components/Logo';
import { HeroCanvas } from './HeroCanvas';

const FEATURES = [
  { icon: Boxes, title: 'Environment builder', text: 'Compose districts in a real-time 3D editor: buildings with footprints and floors, road networks, vegetation, zones, imported glTF models — with layers, undo/redo and transactional saves.' },
  { icon: Globe2, title: 'Geospatial core', text: 'Every environment is anchored to WGS84. Import GeoJSON, CSV points and ESRI ASCII elevation grids; features are stored in PostGIS and converted into 3D geometry.' },
  { icon: Workflow, title: 'Simulation engine', text: 'Deterministic, seeded models: IDM car-following on a routed road graph, social-force pedestrians with Fruin density levels, and PM2.5 dispersion driven by traffic emissions.' },
  { icon: Activity, title: 'Live monitoring', text: 'Register sensors, stream readings over WebSockets, track thresholds and alerts. Start with clearly-labelled simulated signals, then point real devices at the ingestion API.' },
  { icon: LineChart, title: 'Analytics & reports', text: 'Environmental statistics, trends, sensor uptime, simulation outcomes — exportable as CSV or JSON for your own tooling.' },
  { icon: ShieldCheck, title: 'Secure by design', text: 'Role-based access per organization and project, audit logging, rotating refresh tokens, upload sniffing and per-device ingestion keys.' },
];

export default function Landing() {
  return (
    <div className="min-h-screen">
      <header className="absolute inset-x-0 top-0 z-10 flex items-center justify-between px-8 py-5">
        <Wordmark />
        <nav className="flex items-center gap-3 text-sm">
          <Link href="/login" className="text-fog-300 hover:text-fog-100">
            Sign in
          </Link>
          <Link href="/register" className="rounded-md bg-signal px-3.5 py-2 font-medium text-ink-950 hover:bg-[#5ff0e3]">
            Create workspace
          </Link>
        </nav>
      </header>

      <section className="relative h-[86vh] min-h-[560px] overflow-hidden">
        <div className="absolute inset-0">
          <HeroCanvas />
        </div>
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-ink-950 via-ink-950/70 to-transparent" />
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-ink-950 to-transparent" />
        <div className="relative flex h-full max-w-3xl flex-col justify-center px-8 md:px-16">
          <div className="label mb-4 text-signal">Digital twin platform</div>
          <h1 className="text-4xl font-semibold leading-tight tracking-tight md:text-6xl">
            Model the city.
            <br />
            <span className="text-fog-400">Run it forward.</span>
          </h1>
          <p className="mt-5 max-w-xl text-lg text-fog-300">
            TwinForge turns geographic data into an editable 3D twin of your campus, district or facility — then lets you simulate traffic, crowds and air quality, and monitor it live.
          </p>
          <div className="pointer-events-auto mt-8 flex gap-3">
            <Link href="/register" className="rounded-md bg-signal px-5 py-2.5 font-medium text-ink-950 hover:bg-[#5ff0e3]">
              Start building
            </Link>
            <Link href="/login" className="rounded-md border border-ink-600 bg-ink-800/80 px-5 py-2.5 text-fog-100 hover:border-ink-500">
              Sign in
            </Link>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-8 py-20">
        <div className="label mb-2">Capabilities</div>
        <h2 className="max-w-2xl text-2xl font-semibold tracking-tight">One workspace from geodata to decisions</h2>
        <div className="mt-10 grid gap-px overflow-hidden rounded-xl border hairline bg-ink-700/40 md:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <div key={title} className="bg-ink-900 p-6">
              <Icon className="h-5 w-5 text-signal" />
              <h3 className="mt-4 font-medium">{title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-fog-400">{text}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border-y hairline bg-ink-900/60">
        <div className="mx-auto grid max-w-6xl gap-10 px-8 py-16 md:grid-cols-3">
          {[
            { icon: Building2, n: '01', t: 'Anchor & import', d: 'Create a project at real coordinates. Import building footprints and roads from GeoJSON (e.g. OpenStreetMap extracts) and elevation from a DEM.' },
            { icon: Boxes, n: '02', t: 'Edit the twin', d: 'Refine geometry in the 3D editor, attach sensors to assets, upload glTF models and organise everything in layers.' },
            { icon: Users, n: '03', t: 'Simulate & share', d: 'Run reproducible scenarios, compare runs, watch live telemetry and invite collaborators with viewer or editor rights.' },
          ].map((s) => (
            <div key={s.n}>
              <div className="readout text-sm text-signal">{s.n}</div>
              <h3 className="mt-2 font-medium">{s.t}</h3>
              <p className="mt-2 text-sm text-fog-400">{s.d}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-8 py-14">
        <div className="panel p-6 text-sm text-fog-400">
          <span className="label mr-2 text-amber">Transparency</span>
          Simulation models are established research models with default parameters; they have not been calibrated against measured data for your site. Sensor data is simulated until you connect real devices. Both are labelled as such throughout the product.
        </div>
      </section>

      <footer className="border-t hairline px-8 py-6 text-xs text-fog-500">TwinForge · open, extensible digital twin platform</footer>
    </div>
  );
}
