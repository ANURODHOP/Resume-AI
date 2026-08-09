-- =============================================================================
-- Resonance AI — Seed Data
-- File   : 002_seed.sql
-- Author : Database Architect (auto-generated)
-- Date   : 2026-06-13
--
-- Inserts 5 representative job postings covering different roles, companies,
-- location types, and salary ranges.
--
-- NOTE: embeddings are intentionally NULL here.  The Node.js cron job that
--       calls the JSearch / Adzuna APIs will compute and store embeddings via
--       the text-embedding-004 model at runtime.  The match_jobs_for_resume()
--       function skips jobs with NULL embeddings automatically.
-- =============================================================================

BEGIN;

INSERT INTO public.jobs (
    id,
    external_id,
    source,
    title,
    company,
    description,
    location,
    location_type,
    salary_min,
    salary_max,
    salary_currency,
    apply_url,
    embedding,       -- NULL: to be filled by Node.js cron at runtime
    is_active,
    expires_at,
    fetched_at
)
VALUES

-- ── Job 1: Senior Full-Stack Engineer (Remote) ──────────────────────────────
(
    gen_random_uuid(),
    'jsearch-seed-001',
    'jsearch',
    'Senior Full-Stack Engineer',
    'Stripe',
    E'We are looking for a Senior Full-Stack Engineer to join our Payments Infrastructure '
    'team at Stripe. In this role you will design, build, and maintain highly available '
    'distributed systems that power payments for millions of businesses worldwide.\n\n'
    'Responsibilities:\n'
    '• Architect and develop RESTful APIs and event-driven microservices in Node.js / TypeScript\n'
    '• Build performant React front-ends consumed by internal and external developers\n'
    '• Own the full software lifecycle from design through production monitoring\n'
    '• Collaborate with product, design, and data science teams\n'
    '• Mentor junior engineers and conduct thorough code reviews\n\n'
    'Requirements:\n'
    '• 5+ years of professional software engineering experience\n'
    '• Strong proficiency in TypeScript, Node.js, and React\n'
    '• Experience with PostgreSQL or similar relational databases\n'
    '• Familiarity with cloud infrastructure (AWS / GCP) and containerisation (Docker / K8s)\n'
    '• Excellent written and verbal communication skills',
    'Remote — United States',
    'remote',
    150000,
    200000,
    'USD',
    'https://stripe.com/jobs/listing/senior-full-stack-engineer/seed-001',
    NULL,
    TRUE,
    NOW() + INTERVAL '90 days',
    NOW()
),

-- ── Job 2: Machine Learning Engineer (Hybrid, NYC) ──────────────────────────
(
    gen_random_uuid(),
    'jsearch-seed-002',
    'jsearch',
    'Machine Learning Engineer',
    'OpenAI',
    E'OpenAI is seeking a Machine Learning Engineer to accelerate our research-to-production '
    'pipeline. You will work alongside world-class researchers to take cutting-edge models '
    'from prototype to reliable, scalable inference systems.\n\n'
    'Responsibilities:\n'
    '• Implement and optimise ML training pipelines in PyTorch / JAX at scale\n'
    '• Design serving infrastructure for low-latency model inference\n'
    '• Collaborate with researchers to translate experimental code into production-grade systems\n'
    '• Instrument and monitor model performance, data drift, and system health\n\n'
    'Requirements:\n'
    '• 3+ years of ML engineering or applied research experience\n'
    '• Proficiency in Python, PyTorch or JAX\n'
    '• Experience with distributed training (FSDP, DeepSpeed, or similar)\n'
    '• Strong understanding of LLM fine-tuning, RLHF, or retrieval-augmented generation\n'
    '• BS/MS in Computer Science, Mathematics, or a related field',
    'New York, NY',
    'hybrid',
    180000,
    250000,
    'USD',
    'https://openai.com/careers/machine-learning-engineer/seed-002',
    NULL,
    TRUE,
    NOW() + INTERVAL '60 days',
    NOW()
),

-- ── Job 3: Data Analyst (On-site, Austin TX) ────────────────────────────────
(
    gen_random_uuid(),
    'adzuna-seed-003',
    'adzuna',
    'Data Analyst',
    'Tesla',
    E'Tesla''s Energy Analytics team is hiring a Data Analyst to transform terabytes of '
    'vehicle telemetry and energy-grid data into actionable insights.\n\n'
    'Responsibilities:\n'
    '• Write complex SQL queries against large-scale data warehouses (Snowflake / BigQuery)\n'
    '• Build and maintain self-service Tableau / Looker dashboards for operations and leadership\n'
    '• Partner with engineering and product teams to define KPIs and instrumentation requirements\n'
    '• Conduct ad-hoc analyses to support strategic decisions\n'
    '• Document data models and maintain a shared analytics knowledge base\n\n'
    'Requirements:\n'
    '• 2+ years of experience in data analysis or business intelligence\n'
    '• Advanced SQL skills; experience with dbt is a plus\n'
    '• Proficiency with at least one BI tool (Tableau, Looker, Power BI)\n'
    '• Working knowledge of Python (pandas, matplotlib) for exploratory analysis\n'
    '• Strong storytelling ability — able to translate data into clear business narratives',
    'Austin, TX',
    'onsite',
    90000,
    120000,
    'USD',
    'https://tesla.com/careers/data-analyst/seed-003',
    NULL,
    TRUE,
    NOW() + INTERVAL '45 days',
    NOW()
),

-- ── Job 4: DevOps / Platform Engineer (Remote, EU) ──────────────────────────
(
    gen_random_uuid(),
    'jsearch-seed-004',
    'jsearch',
    'DevOps / Platform Engineer',
    'Spotify',
    E'Spotify''s Platform Engineering team is looking for a DevOps / Platform Engineer '
    'to build and evolve the internal developer platform used by 3,000+ engineers globally.\n\n'
    'Responsibilities:\n'
    '• Design and operate CI/CD pipelines (GitHub Actions / Buildkite)\n'
    '• Manage Kubernetes clusters across GCP regions; implement autoscaling and cost optimisation\n'
    '• Develop Terraform modules for infrastructure-as-code provisioning\n'
    '• Build internal tooling and self-service portals using Go and Python\n'
    '• Drive reliability engineering practices: SLOs, error budgets, blameless post-mortems\n\n'
    'Requirements:\n'
    '• 4+ years of DevOps, SRE, or platform engineering experience\n'
    '• Strong Linux systems knowledge and scripting (Bash, Python, Go)\n'
    '• Hands-on experience with Kubernetes and Helm\n'
    '• Infrastructure-as-code expertise (Terraform / Pulumi)\n'
    '• Experience with observability stacks (Prometheus, Grafana, Datadog)',
    'Remote — Europe',
    'remote',
    120000,
    160000,
    'EUR',
    'https://spotify.com/jobs/platform-engineer/seed-004',
    NULL,
    TRUE,
    NOW() + INTERVAL '75 days',
    NOW()
),

-- ── Job 5: Product Manager — AI Features (Hybrid, San Francisco) ────────────
(
    gen_random_uuid(),
    'jsearch-seed-005',
    'jsearch',
    'Product Manager — AI Features',
    'Notion',
    E'Notion is searching for a Product Manager to lead our AI-powered editing and '
    'summarisation features used by over 30 million people.\n\n'
    'Responsibilities:\n'
    '• Define the product vision, roadmap, and success metrics for AI features\n'
    '• Work closely with ML engineers, designers, and data scientists to ship high-quality AI experiences\n'
    '• Conduct user research and analyse behavioural data to inform prioritisation\n'
    '• Write crisp product requirement documents (PRDs) and drive cross-functional alignment\n'
    '• Own the launch plan: beta programmes, release notes, and go-to-market coordination\n\n'
    'Requirements:\n'
    '• 4+ years of product management experience; 1+ year working on AI/ML products preferred\n'
    '• Ability to understand technical trade-offs and communicate them to non-technical stakeholders\n'
    '• Strong analytical skills; comfortable with SQL and product analytics tools (Amplitude, Mixpanel)\n'
    '• Proven track record of shipping 0-to-1 features at scale\n'
    '• Excellent written communication — Notion values clear, concise writing above all',
    'San Francisco, CA',
    'hybrid',
    160000,
    210000,
    'USD',
    'https://notion.so/jobs/product-manager-ai/seed-005',
    NULL,
    TRUE,
    NOW() + INTERVAL '30 days',
    NOW()
)

ON CONFLICT (external_id) DO NOTHING;  -- idempotent: safe to re-run migration

-- ---------------------------------------------------------------------------
-- END OF SEED DATA
-- ---------------------------------------------------------------------------

COMMIT;
