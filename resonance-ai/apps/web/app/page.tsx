import Link from 'next/link';
import {
  ArrowRight,
  BarChart3,
  Briefcase,
  CheckCircle2,
  FileSearch,
  Layers,
  ShieldCheck,
  Target,
} from 'lucide-react';

const FEATURES = [
  {
    icon: FileSearch,
    title: 'Structured PDF & DOCX Parsing',
    desc: 'Layout-aware extraction with PyMuPDF, pdfplumber, and python-docx separates contact info, experience timelines, projects, skills, and education.',
  },
  {
    icon: Layers,
    title: 'NLP Skill Taxonomy & Normalization',
    desc: 'spaCy phrase matching maps variants like ReactJS, React.js, and Postgres into canonical skill groups and distinguishes required vs. preferred job criteria.',
  },
  {
    icon: Target,
    title: 'Sentence Transformer Semantic Matching',
    desc: 'Dense embeddings (all-MiniLM-L6-v2) align experience bullets and project descriptions with job requirements even when exact phrasing differs.',
  },
  {
    icon: BarChart3,
    title: 'Supervised ML Compatibility Scoring',
    desc: 'Trained and cross-validated scikit-learn/gradient-boosted models predict compatibility on a 0–100 scale with transparent feature contributions.',
  },
  {
    icon: ShieldCheck,
    title: 'Independent ATS Compatibility Audit',
    desc: 'Separately checks heading structure, table/column risks, text readability, font hygiene, and keyword coverage without conflating formatting with role fit.',
  },
  {
    icon: Briefcase,
    title: 'Live Job Discovery & Batch Matching',
    desc: 'Search curated public listings, filter by location, work model, skills, and seniority, and rank opportunities directly against your uploaded resume.',
  },
];

const STEPS = [
  {
    step: '01',
    title: 'Upload PDF or DOCX Resume',
    desc: 'Upload your resume once. Our parser extracts normalized skills, work history, calculated years of experience, projects, and layout signals.',
  },
  {
    step: '02',
    title: 'Automatic Profiling & Job Matching',
    desc: 'Our NLP & ML pipeline automatically identifies your career domain, recommends fitted roles, and scores live openings—or compare against a custom JD anytime.',
  },
  {
    step: '03',
    title: 'Inspect Explainable Scores & Gaps',
    desc: 'Review your ML job compatibility score, separate ATS score, missing skills, feature impacts, and actionable fixes—ready to export or print.',
  },
];

export default function LandingPage() {
  return (
    <div className="min-h-screen bg-[#f8fafc] text-[#0f172a]">
      {/* ── Navigation ─────────────────────────────────────────────────────── */}
      <header className="sticky top-0 z-30 border-b border-[#e2e8f0] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3.5 sm:px-6">
          <Link href="/" className="flex items-center gap-2.5 no-underline">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#059669] text-white font-bold text-sm">
              R
            </div>
            <span className="text-base font-bold tracking-tight text-[#0f172a]">
              Resonance<span className="text-[#059669]">AI</span>
            </span>
          </Link>

          <nav className="hidden items-center gap-7 md:flex">
            <a href="#features" className="text-sm font-medium text-[#475569] hover:text-[#0f172a]">
              Capabilities
            </a>
            <a href="#how-it-works" className="text-sm font-medium text-[#475569] hover:text-[#0f172a]">
              How It Works
            </a>
            <a href="#sample-report" className="text-sm font-medium text-[#475569] hover:text-[#0f172a]">
              Sample Report
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <Link href="/dashboard" className="btn btn-secondary btn-sm">
              Dashboard
            </Link>
            <Link href="/dashboard/upload" className="btn btn-primary btn-sm">
              Analyze Resume
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {/* ── Hero ───────────────────────────────────────────────────────────── */}
      <section className="border-b border-[#e2e8f0] bg-white">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-24">
          <div className="grid items-center gap-12 lg:grid-cols-12">
            <div className="lg:col-span-7">
              <div className="mb-5 inline-flex items-center gap-2 rounded-full border border-[#a7f3d0] bg-[#ecfdf5] px-3 py-1 text-xs font-semibold text-[#065f46]">
                Supervised ML + Sentence Transformers + ATS Auditing
              </div>
              <h1 className="text-3xl font-extrabold tracking-tight text-[#0f172a] sm:text-5xl sm:leading-[1.1]">
                Explainable ML resume analysis and job matching built for clarity.
              </h1>
              <p className="mt-5 max-w-2xl text-base leading-relaxed text-[#475569] sm:text-lg">
                Evaluate how your resume stacks up against real job descriptions using a trained,
                cross-validated machine learning pipeline—combining structured NLP skill extraction,
                semantic embeddings, and an independent ATS compatibility audit.
              </p>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Link href="/dashboard/upload" className="btn btn-primary btn-lg">
                  Upload &amp; Analyze Resume
                  <ArrowRight className="h-4 w-4" />
                </Link>
                <Link href="/dashboard/matches" className="btn btn-secondary btn-lg">
                  Explore Job Matches
                </Link>
              </div>

              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 text-xs font-medium text-[#64748b]">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-[#059669]" />
                  PDF &amp; DOCX parsing
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-[#059669]" />
                  Zero LLM dependency for scoring
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-[#059669]" />
                  Leak-free model validation
                </span>
              </div>
            </div>

            {/* Right: Clean illustrative scorecard preview */}
            <div id="sample-report" className="lg:col-span-5">
              <div className="card p-6">
                <div className="flex items-center justify-between border-b border-[#e2e8f0] pb-4">
                  <div>
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-[#64748b]">
                      Sample Analysis Preview
                    </span>
                    <h2 className="mt-0.5 text-base font-bold text-[#0f172a]">
                      Senior Backend Engineer
                    </h2>
                  </div>
                  <span className="badge badge-emerald">ML Verified Pipeline</span>
                </div>

                <div className="mt-5 grid grid-cols-2 gap-4">
                  <div className="rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-4">
                    <div className="text-xs font-medium text-[#64748b]">Overall Job Match</div>
                    <div className="mt-1 font-mono text-2xl font-bold text-[#0f172a]">
                      86<span className="text-sm font-normal text-[#64748b]">/100</span>
                    </div>
                  </div>
                  <div className="rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-4">
                    <div className="text-xs font-medium text-[#64748b]">ATS Compatibility</div>
                    <div className="mt-1 font-mono text-2xl font-bold text-[#059669]">
                      92<span className="text-sm font-normal text-[#64748b]">/100</span>
                    </div>
                  </div>
                </div>

                <div className="mt-5 space-y-3">
                  {[
                    { label: 'Skill Match', val: 85 },
                    { label: 'Experience Match', val: 80 },
                    { label: 'Project Relevance', val: 90 },
                    { label: 'Education Match', val: 95 },
                  ].map((item) => (
                    <div key={item.label}>
                      <div className="mb-1 flex justify-between text-xs font-medium">
                        <span className="text-[#475569]">{item.label}</span>
                        <span className="font-mono font-semibold text-[#0f172a]">{item.val}%</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#e2e8f0]">
                        <div
                          className="h-full rounded-full bg-[#059669]"
                          style={{ width: `${item.val}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-5 border-t border-[#e2e8f0] pt-4">
                  <div className="grid grid-cols-2 gap-3 text-xs">
                    <div>
                      <div className="mb-1.5 font-semibold text-[#0f172a]">Matched Skills</div>
                      <div className="flex flex-wrap gap-1">
                        {['Python', 'FastAPI', 'PostgreSQL', 'SQL'].map((s) => (
                          <span key={s} className="badge badge-emerald">{s}</span>
                        ))}
                      </div>
                    </div>
                    <div>
                      <div className="mb-1.5 font-semibold text-[#0f172a]">Missing Skills</div>
                      <div className="flex flex-wrap gap-1">
                        {['Docker', 'Kubernetes', 'AWS'].map((s) => (
                          <span key={s} className="badge badge-error">{s}</span>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ── Features ───────────────────────────────────────────────────────── */}
      <section id="features" className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
        <div className="max-w-2xl">
          <h2 className="text-2xl font-bold tracking-tight text-[#0f172a] sm:text-3xl">
            Built on reproducible NLP &amp; supervised machine learning
          </h2>
          <p className="mt-3 text-sm text-[#475569] sm:text-base">
            Every compatibility assessment is traceable to extracted skills, semantic similarity
            scores, parsed experience timelines, and validated model weights.
          </p>
        </div>

        <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => {
            const Icon = f.icon;
            return (
              <div key={f.title} className="card p-6">
                <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-lg border border-[#a7f3d0] bg-[#ecfdf5] text-[#059669]">
                  <Icon className="h-5 w-5" />
                </div>
                <h3 className="text-base font-bold text-[#0f172a]">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#475569]">{f.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* ── How It Works ───────────────────────────────────────────────────── */}
      <section id="how-it-works" className="border-y border-[#e2e8f0] bg-white">
        <div className="mx-auto max-w-6xl px-4 py-16 sm:px-6 lg:py-20">
          <h2 className="text-2xl font-bold tracking-tight text-[#0f172a] sm:text-3xl">
            How the analysis pipeline works
          </h2>
          <div className="mt-10 grid gap-6 md:grid-cols-3">
            {STEPS.map((s) => (
              <div key={s.step} className="rounded-xl border border-[#e2e8f0] bg-[#f8fafc] p-6">
                <span className="font-mono text-xs font-bold text-[#059669]">STEP {s.step}</span>
                <h3 className="mt-2 text-base font-bold text-[#0f172a]">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-[#475569]">{s.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ── Job Matching CTA ───────────────────────────────────────────────── */}
      <section className="mx-auto max-w-6xl px-4 py-16 sm:px-6">
        <div className="card flex flex-col items-start justify-between gap-6 p-8 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-xl font-bold text-[#0f172a] sm:text-2xl">
              Ready to benchmark your resume against real roles?
            </h2>
            <p className="mt-1.5 text-sm text-[#475569]">
              Upload a PDF or DOCX resume to get instant ML compatibility scores, ATS checks, and live job matches.
            </p>
          </div>
          <div className="flex shrink-0 gap-3">
            <Link href="/dashboard/upload" className="btn btn-primary">
              Start Free Analysis
              <ArrowRight className="h-4 w-4" />
            </Link>
          </div>
        </div>
      </section>

      {/* ── Footer ─────────────────────────────────────────────────────────── */}
      <footer className="border-t border-[#e2e8f0] bg-white">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-4 py-8 text-xs text-[#64748b] sm:flex-row sm:items-center sm:px-6">
          <div className="font-semibold text-[#0f172a]">
            ResonanceAI — ML Resume Intelligence &amp; Career Matching
          </div>
          <div>
            Scores are analytical decision-support estimates and do not guarantee interviews or hiring outcomes.
          </div>
        </div>
      </footer>
    </div>
  );
}
