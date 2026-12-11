"""Curated skill taxonomy, canonical normalization, and category mapping."""

from typing import Literal

SkillCategory = Literal[
    "programming_languages",
    "frameworks",
    "databases",
    "cloud",
    "tools",
    "soft_skills",
    "domain_skills",
]

# Each entry maps canonical skill -> (category, list_of_aliases)
# Aliases are matched case-insensitively with strict token boundaries.
SKILL_TAXONOMY: dict[str, tuple[SkillCategory, list[str]]] = {
    # ── Programming Languages ────────────────────────────────────────────────
    "Python": ("programming_languages", ["python", "python3", "py"]),
    "JavaScript": ("programming_languages", ["javascript", "js", "ecmascript", "es6", "es2015"]),
    "TypeScript": ("programming_languages", ["typescript", "ts"]),
    "Java": ("programming_languages", ["java", "java 8", "java 11", "java 17", "java 21", "jdk"]),
    "C++": ("programming_languages", ["c++", "cpp", "c/c++"]),
    "C": ("programming_languages", ["c language", "ansi c"]),
    "C#": ("programming_languages", ["c#", "csharp", "c sharp"]),
    "Go": ("programming_languages", ["golang", "go language"]),
    "Rust": ("programming_languages", ["rust", "rustlang"]),
    "Ruby": ("programming_languages", ["ruby"]),
    "PHP": ("programming_languages", ["php"]),
    "Swift": ("programming_languages", ["swift"]),
    "Kotlin": ("programming_languages", ["kotlin"]),
    "Scala": ("programming_languages", ["scala"]),
    "R": ("programming_languages", ["r programming", "r language", "rstudio"]),
    "SQL": ("programming_languages", ["sql", "t-sql", "pl/sql", "plsql", "tsql"]),
    "Bash": ("programming_languages", ["bash", "shell scripting", "shell script", "zsh", "sh"]),
    "PowerShell": ("programming_languages", ["powershell", "pwsh"]),
    "MATLAB": ("programming_languages", ["matlab"]),
    "Dart": ("programming_languages", ["dart"]),
    "HTML": ("programming_languages", ["html", "html5"]),
    "CSS": ("programming_languages", ["css", "css3", "scss", "sass"]),

    # ── Frameworks & Libraries ───────────────────────────────────────────────
    "React": ("frameworks", ["react", "react.js", "reactjs", "react js"]),
    "Next.js": ("frameworks", ["next.js", "nextjs", "next js"]),
    "Vue.js": ("frameworks", ["vue", "vue.js", "vuejs", "nuxt", "nuxt.js"]),
    "Angular": ("frameworks", ["angular", "angularjs", "angular.js"]),
    "Svelte": ("frameworks", ["svelte", "sveltekit"]),
    "Node.js": ("frameworks", ["node.js", "nodejs", "node js"]),
    "Express.js": ("frameworks", ["express", "express.js", "expressjs"]),
    "NestJS": ("frameworks", ["nestjs", "nest.js"]),
    "FastAPI": ("frameworks", ["fastapi", "fast api"]),
    "Django": ("frameworks", ["django", "django rest framework", "drf"]),
    "Flask": ("frameworks", ["flask"]),
    "Spring Boot": ("frameworks", ["spring boot", "spring", "spring framework", "spring mvc"]),
    ".NET": ("frameworks", [".net", "dotnet", ".net core", "asp.net", "asp.net core"]),
    "Ruby on Rails": ("frameworks", ["ruby on rails", "rails", "ror"]),
    "Laravel": ("frameworks", ["laravel"]),
    "Tailwind CSS": ("frameworks", ["tailwind", "tailwind css", "tailwindcss"]),
    "Bootstrap": ("frameworks", ["bootstrap"]),
    "GraphQL": ("frameworks", ["graphql", "apollo graphql"]),
    "Redux": ("frameworks", ["redux", "redux toolkit"]),
    "React Native": ("frameworks", ["react native"]),
    "Flutter": ("frameworks", ["flutter"]),
    "PyTorch": ("frameworks", ["pytorch", "torch"]),
    "TensorFlow": ("frameworks", ["tensorflow", "tf", "keras"]),
    "Scikit-learn": ("frameworks", ["scikit-learn", "sklearn", "scikit learn"]),
    "XGBoost": ("frameworks", ["xgboost"]),
    "LightGBM": ("frameworks", ["lightgbm"]),
    "spaCy": ("frameworks", ["spacy"]),
    "Hugging Face Transformers": ("frameworks", ["transformers", "hugging face", "huggingface"]),
    "LangChain": ("frameworks", ["langchain", "langgraph"]),
    "Pandas": ("frameworks", ["pandas"]),
    "NumPy": ("frameworks", ["numpy"]),
    "Apache Spark": ("frameworks", ["spark", "apache spark", "pyspark"]),
    "Apache Kafka": ("frameworks", ["kafka", "apache kafka"]),
    "Hadoop": ("frameworks", ["hadoop", "hdfs", "mapreduce"]),
    "Playwright": ("frameworks", ["playwright"]),
    "Cypress": ("frameworks", ["cypress"]),
    "Selenium": ("frameworks", ["selenium"]),
    "Jest": ("frameworks", ["jest", "vitest"]),
    "Pytest": ("frameworks", ["pytest"]),

    # ── Databases ────────────────────────────────────────────────────────────
    "PostgreSQL": ("databases", ["postgresql", "postgres", "psql", "pgvector"]),
    "MySQL": ("databases", ["mysql", "mariadb"]),
    "SQLite": ("databases", ["sqlite", "sqlite3"]),
    "MongoDB": ("databases", ["mongodb", "mongo", "mongoose"]),
    "Redis": ("databases", ["redis"]),
    "Elasticsearch": ("databases", ["elasticsearch", "elastic search", "opensearch"]),
    "DynamoDB": ("databases", ["dynamodb", "dynamo db"]),
    "Cassandra": ("databases", ["cassandra", "apache cassandra"]),
    "Oracle DB": ("databases", ["oracle", "oracle db", "oracle database"]),
    "SQL Server": ("databases", ["sql server", "mssql", "microsoft sql server"]),
    "Snowflake": ("databases", ["snowflake"]),
    "BigQuery": ("databases", ["bigquery", "google bigquery"]),
    "Redshift": ("databases", ["redshift", "amazon redshift"]),
    "Firebase": ("databases", ["firebase", "firestore"]),
    "Supabase": ("databases", ["supabase"]),
    "Neo4j": ("databases", ["neo4j"]),
    "Pinecone": ("databases", ["pinecone", "vector database", "vector db"]),

    # ── Cloud & Infrastructure ───────────────────────────────────────────────
    "AWS": ("cloud", ["aws", "amazon web services", "ec2", "s3", "aws lambda", "ecs", "eks", "rds", "cloudfront", "cloudformation"]),
    "Google Cloud": ("cloud", ["gcp", "google cloud", "google cloud platform", "gke", "cloud run"]),
    "Microsoft Azure": ("cloud", ["azure", "microsoft azure", "aks", "azure devops"]),
    "Docker": ("cloud", ["docker", "dockerfile", "docker compose", "docker-compose", "containers"]),
    "Kubernetes": ("cloud", ["kubernetes", "k8s", "helm", "kubectl"]),
    "Terraform": ("cloud", ["terraform", "iac", "infrastructure as code"]),
    "Ansible": ("cloud", ["ansible"]),
    "Serverless": ("cloud", ["serverless", "lambda", "cloud functions"]),
    "Cloudflare": ("cloud", ["cloudflare", "cloudflare workers"]),
    "Vercel": ("cloud", ["vercel"]),
    "Heroku": ("cloud", ["heroku"]),
    "Nginx": ("cloud", ["nginx"]),
    "Linux": ("cloud", ["linux", "ubuntu", "centos", "debian", "unix"]),

    # ── Tools & DevOps ───────────────────────────────────────────────────────
    "Git": ("tools", ["git", "github", "gitlab", "bitbucket"]),
    "CI/CD": ("tools", ["ci/cd", "ci cd", "continuous integration", "continuous deployment", "github actions", "jenkins", "circleci", "gitlab ci"]),
    "Jira": ("tools", ["jira", "confluence"]),
    "Postman": ("tools", ["postman", "insomnia", "swagger", "openapi"]),
    "Figma": ("tools", ["figma"]),
    "Adobe XD": ("tools", ["adobe xd", "xd"]),
    "Sketch": ("tools", ["sketch", "sketch app"]),
    "InVision": ("tools", ["invision"]),
    "Adobe Photoshop": ("tools", ["photoshop", "adobe photoshop"]),
    "Adobe Illustrator": ("tools", ["illustrator", "adobe illustrator"]),
    "Tableau": ("tools", ["tableau"]),
    "Power BI": ("tools", ["power bi", "powerbi"]),
    "Looker": ("tools", ["looker"]),
    "Airflow": ("tools", ["airflow", "apache airflow"]),
    "dbt": ("tools", ["dbt", "data build tool"]),
    "MLflow": ("tools", ["mlflow"]),
    "Weights & Biases": ("tools", ["weights & biases", "wandb"]),
    "Prometheus": ("tools", ["prometheus", "grafana"]),
    "Datadog": ("tools", ["datadog"]),
    "Sentry": ("tools", ["sentry"]),
    "Webpack": ("tools", ["webpack", "vite", "esbuild"]),
    "Maven": ("tools", ["maven", "gradle"]),
    "Excel": ("tools", ["excel", "microsoft excel"]),

    # ── Soft Skills ──────────────────────────────────────────────────────────
    "Communication": ("soft_skills", ["communication", "written communication", "verbal communication", "stakeholder communication"]),
    "Leadership": ("soft_skills", ["leadership", "team leadership", "mentoring", "mentorship", "tech lead"]),
    "Problem Solving": ("soft_skills", ["problem solving", "problem-solving", "analytical thinking", "critical thinking", "troubleshooting"]),
    "Collaboration": ("soft_skills", ["collaboration", "teamwork", "cross-functional", "cross functional"]),
    "Agile": ("soft_skills", ["agile", "scrum", "kanban", "sprint planning"]),
    "Project Management": ("soft_skills", ["project management", "program management", "roadmap"]),
    "Adaptability": ("soft_skills", ["adaptability", "fast learner"]),
    "Presentation": ("soft_skills", ["presentation", "public speaking", "storytelling"]),
    "Time Management": ("soft_skills", ["time management", "prioritization"]),

    # ── Domain-Specific Skills ───────────────────────────────────────────────
    "Machine Learning": ("domain_skills", ["machine learning", "ml", "supervised learning", "unsupervised learning", "feature engineering"]),
    "Deep Learning": ("domain_skills", ["deep learning", "neural networks", "cnn", "rnn", "lstm", "attention"]),
    "Natural Language Processing": ("domain_skills", ["nlp", "natural language processing", "text classification", "named entity recognition", "ner", "embeddings", "llm", "llms", "large language models"]),
    "Computer Vision": ("domain_skills", ["computer vision", "opencv", "object detection", "image classification"]),
    "Data Science": ("domain_skills", ["data science", "statistical modeling", "hypothesis testing", "a/b testing", "ab testing"]),
    "Data Engineering": ("domain_skills", ["data engineering", "etl", "elt", "data pipeline", "data pipelines", "data warehousing"]),
    "MLOps": ("domain_skills", ["mlops", "model deployment", "model monitoring", "model serving"]),
    "REST APIs": ("domain_skills", ["rest api", "rest apis", "restful", "restful apis", "api design", "http apis"]),
    "Microservices": ("domain_skills", ["microservices", "distributed systems", "event-driven", "service mesh"]),
    "System Design": ("domain_skills", ["system design", "software architecture", "scalability", "high availability"]),
    "Frontend Development": ("domain_skills", ["frontend", "front-end", "responsive design", "web accessibility", "wcag", "ui/ux"]),
    "Backend Development": ("domain_skills", ["backend", "back-end", "server-side"]),
    "Full-Stack Development": ("domain_skills", ["full-stack", "full stack", "fullstack"]),
    "DevOps": ("domain_skills", ["devops", "site reliability", "sre", "observability"]),
    "Cybersecurity": ("domain_skills", ["cybersecurity", "owasp", "oauth", "oauth2", "jwt", "rbac", "penetration testing", "encryption"]),
    "Unit Testing": ("domain_skills", ["unit testing", "integration testing", "tdd", "test-driven development", "automated testing"]),
    "Cloud Architecture": ("domain_skills", ["cloud architecture", "cloud native", "cloud-native"]),
    "Generative AI": ("domain_skills", ["generative ai", "gen ai", "rag", "retrieval augmented generation", "prompt engineering"]),
    "Product Management": ("domain_skills", ["product management", "product strategy", "user research", "kpis", "okr"]),
    "UX/UI Design": ("domain_skills", ["ux design", "ui design", "ux designer", "ui/ux", "interaction design", "prototyping", "wireframing", "usability testing", "design systems"]),
    "Financial Modeling": ("domain_skills", ["financial modeling", "forecasting", "valuation"]),
}

# Skills that require case-sensitive or special short-token handling so we don't
# create false positives on common English words.
STRICT_SHORT_TOKENS: dict[str, str] = {
    "C": r"(?<![A-Za-z0-9_+#/])C(?![A-Za-z0-9_+#])",
    "R": r"(?<![A-Za-z0-9_])R(?![A-Za-z0-9_])",
    "Go": r"(?<![A-Za-z0-9_])(?:Go|Golang)(?![A-Za-z0-9_])",
}

# Related skill clusters used ONLY for transparent "partial/adjacent" skill reporting
# (never counted as 100% satisfied exact requirement).
RELATED_SKILL_CLUSTERS: list[set[str]] = [
    {"PostgreSQL", "MySQL", "SQLite", "SQL Server", "Oracle DB", "SQL"},
    {"AWS", "Google Cloud", "Microsoft Azure", "Cloud Architecture"},
    {"Docker", "Kubernetes"},
    {"React", "Next.js", "Vue.js", "Angular", "Svelte"},
    {"Node.js", "Express.js", "NestJS"},
    {"FastAPI", "Flask", "Django"},
    {"PyTorch", "TensorFlow", "Scikit-learn", "XGBoost", "LightGBM", "Machine Learning"},
    {"REST APIs", "GraphQL", "Microservices", "Backend Development"},
    {"Git", "CI/CD", "DevOps"},
    {"Natural Language Processing", "spaCy", "Hugging Face Transformers", "Generative AI"},
]


def build_alias_lookup() -> dict[str, tuple[str, SkillCategory]]:
    """Returns lowercase alias -> (canonical_name, category)."""
    lookup: dict[str, tuple[str, SkillCategory]] = {}
    for canonical, (category, aliases) in SKILL_TAXONOMY.items():
        lookup[canonical.lower()] = (canonical, category)
        for alias in aliases:
            lookup[alias.lower()] = (canonical, category)
    return lookup


ALIAS_LOOKUP = build_alias_lookup()


def get_related_skills(skill: str) -> set[str]:
    """Returns adjacent skills in the same cluster (excluding the skill itself)."""
    related: set[str] = set()
    for cluster in RELATED_SKILL_CLUSTERS:
        if skill in cluster:
            related.update(cluster)
    related.discard(skill)
    return related
