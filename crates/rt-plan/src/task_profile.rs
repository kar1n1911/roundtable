use rt_protocol::*;
pub fn sensitive(spec: &PlanGraphSpec) -> bool {
    spec.tasks
        .iter()
        .flat_map(|t| t.files.iter().chain(&t.inputs))
        .any(|file| sensitive_path(file))
}
fn sensitive_path(file: &str) -> bool {
    let lower = file.to_ascii_lowercase();
    lower.split('/').any(|p| {
        matches!(
            p,
            "ci" | ".github" | ".circleci" | ".buildkite" | "helm" | "k8s" | "terraform" | ".husky" | "kubernetes"
        ) || [
            "deploy",
            "release",
            "publish",
            "pipeline",
            "jenkinsfile",
            "gitlab-ci",
            "dockerfile",
            "docker-compose",
            "cloudbuild",
            "vercel.",
            "netlify.",
            "fastlane",
            "buildkite",
            "travis.",
            "appveyor",
        ]
        .iter()
        .any(|key| p.contains(key))
            || p.ends_with(".tf")
    })
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WorkClass {
    Design,
    Docs,
    Tests,
    Configuration,
    Interface,
    Integration,
    Core,
}
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Size {
    S,
    M,
    L,
}
#[derive(Clone, Copy)]
pub struct Features {
    pub class: WorkClass,
    pub size: Size,
    pub weight: f64,
    pub risk: bool,
}
fn critical(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or_default();
    sensitive_path(path)
        || matches!(
            name,
            "package.json"
                | "cargo.toml"
                | "go.mod"
                | "go.sum"
                | "pyproject.toml"
                | "package.swift"
                | "package.resolved"
                | "pom.xml"
                | "gemfile"
                | "composer.json"
                | "requirements.txt"
                | "pubspec.yaml"
                | "build.gradle"
                | "build.gradle.kts"
        )
        || name.ends_with(".lock")
        || name.ends_with(".lockb")
        || name.contains("-lock.")
        || name.contains(".lock.")
        || matches!(
            name,
            "npm-shrinkwrap.json"
                | "pnpm-workspace.yaml"
                | "deno.json"
                | "deno.jsonc"
                | "mix.lock"
                | "mix.exs"
                | "setup.py"
                | "setup.cfg"
                | "pipfile"
                | "environment.yml"
                | "packages.config"
                | "pubspec.lock"
                | "build.sbt"
                | "build.zig.zon"
        )
        || name.ends_with(".csproj")
        || name.ends_with(".fsproj")
        || name.ends_with(".gemspec")
        || name.starts_with("tsconfig") && name.ends_with(".json")
        || path.split('/').any(|p| {
            matches!(
                p.split('.').next(),
                Some("auth" | "security" | "permissions" | "secrets" | "credentials" | "sandbox")
            )
        })
}
fn classify(path: &str) -> WorkClass {
    use WorkClass::*;
    let name = path.rsplit('/').next().unwrap_or_default();
    let ext = name.rsplit('.').next().unwrap_or_default();
    if matches!(ext, "md" | "mdx" | "txt" | "rst") {
        Docs
    } else if path
        .split('/')
        .any(|p| matches!(p, "test" | "tests" | "__tests__" | "spec" | "fixtures") || p.ends_with("tests"))
        || name.starts_with("test_")
        || [".test.", ".spec.", "_test.", "tests.swift"]
            .iter()
            .any(|k| name.contains(k))
    {
        Tests
    } else if matches!(
        ext,
        "json" | "yaml" | "yml" | "toml" | "ini" | "csv" | "strings" | "xcstrings"
    ) || path.split('/').any(|p| matches!(p, "i18n" | "locales"))
    {
        Configuration
    } else if matches!(ext, "css" | "scss" | "svg" | "tsx" | "jsx" | "vue" | "svelte")
        || name.ends_with("view.swift")
    {
        Interface
    } else if path
        .split('/')
        .any(|p| matches!(p, "bridge" | "protocol" | "rt-protocol" | "adapters" | "integration"))
    {
        Integration
    } else {
        Core
    }
}
impl Features {
    pub fn new(task: &PlanTaskSpec) -> Self {
        use WorkClass::*;
        let files = task.files.len();
        let chars: usize = task.checks.iter().map(|c| c.script.chars().count()).sum();
        let weight = (0.6 + 0.2 * files as f64 + chars as f64 / 2500.).clamp(0.75, 3.);
        let size = if files >= 5 || chars > 1600 {
            Size::L
        } else if files <= 2 && chars <= 800 {
            Size::S
        } else {
            Size::M
        };
        let risk = task.files.iter().any(|f| critical(&f.to_ascii_lowercase()));
        let class = if files == 0 {
            Design
        } else if risk {
            Core
        } else {
            let mut classes = task
                .files
                .iter()
                .map(|f| classify(&f.to_ascii_lowercase()))
                .filter(|c| *c != Docs);
            let first = classes.next().unwrap_or(Docs);
            classes.fold(first, |a, b| {
                if a == b {
                    a
                } else if a == Core || b == Core {
                    Core
                } else {
                    Integration
                }
            })
        };
        Self {
            class,
            size,
            weight,
            risk,
        }
    }
    pub fn kind(self) -> TaskKind {
        match self.class {
            WorkClass::Design => TaskKind::Design,
            WorkClass::Docs => TaskKind::Docs,
            _ => TaskKind::Implement,
        }
    }
    pub fn gap(self) -> i64 {
        if self.risk || self.size == Size::L {
            15
        } else if self.size == Size::M || self.class == WorkClass::Integration {
            25
        } else {
            40
        }
    }
    pub fn skill(self, runtime: &str, kind: TaskKind) -> i64 {
        use WorkClass::*;
        let p = rt_providers::profile(runtime);
        let [d, i, w, r] = TaskKind::ALL.map(|k| p.skill[&k] * 100.);
        let skill = if kind == TaskKind::Review {
            r
        } else {
            match self.class {
                Design => d,
                Docs => w,
                Core => i,
                Integration => 0.7 * i + 0.3 * d,
                Interface => 0.6 * i + 0.2 * d + 0.2 * w,
                Tests => 0.5 * i + 0.3 * r + 0.2 * d,
                Configuration => 0.5 * i + 0.25 * d + 0.25 * w,
            }
        };
        skill.round() as i64
    }
}
