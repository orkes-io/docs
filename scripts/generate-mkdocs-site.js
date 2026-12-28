const fs = require("fs");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
const SOURCE_DOCS = path.join(ROOT, "docs");
const STATIC_DIR = path.join(ROOT, "static");
const OUT_DIR = path.join(ROOT, "mkdocs_content");
const OVERRIDES_DIR = path.join(ROOT, "mkdocs_overrides");
const DEFAULT_LOCAL_OSS_DOCS = "/Users/viren/workspace/github/conductoross/conductor/docs";
const SHARED_DOCS_CACHE = path.join(ROOT, ".cache", "conductor-oss", "docs");
const OSS_DOCS = resolveOssDocsDir();
const SHARED_DOCS_MAP = loadSharedDocsMap();
const LEGACY_BASE_URL = "/content";
const LEGACY_SITE_URLS = ["https://orkes.io/content/", "http://orkes.io/content/"];
const BASE_URL = normalizeBaseUrl(process.env.DOCS_BASE_URL || "/content");
const SITE_URL = normalizeSiteUrl(process.env.DOCS_SITE_URL || "https://orkes.io/content/");
const SITE_DESCRIPTION =
  "Orkes Conductor is the enterprise platform for Conductor OSS, available fully managed or in your own environment, a durable workflow engine for production AI agents and distributed systems.";
const DOCS_LAST_MODIFIED = process.env.DOCS_LAST_MODIFIED || "2026-05-14";
const DEVELOPER_EDITION_URL =
  "https://developer.orkescloud.com/?ga_id=GA1.1.114307086.1749276711&amp;utm_source=google&amp;utm_medium=organic&amp;_gl=1*mi3s3s*_gcl_au*MTU0NDU1MTQuMTc3ODM5MTkyMw..";
// Analytics is GTM-only by design. The container already owns GA4
// (G-4400JPTLRF) and Google Ads (AW-10838690947), so the site deliberately does
// not load gtag.js directly the way the legacy Docusaurus build did — that setup
// configured the same GA4 property both on-page and again inside the container,
// duplicating page_view. Keep the container as the single tag source.
const GTM_CONTAINER_ID = process.env.DOCS_GTM_ID || "GTM-M4Q6Z3R2";
// Off unless a deploy opts in, so local dev servers, the non-prod S3 build, and
// the GitHub Pages preview never send page_view into the production property.
// Only .github/workflows/deploy-docs-prod-s3.yml sets it. That workflow is
// manual-dispatch only and does not serve orkes.io/content yet (production is
// still the Docusaurus build, deployed outside this repo), so in practice every
// build today ships unmeasured. See deploy/SETUP-s3-cloudfront.md.
const ANALYTICS_ENABLED = /^(1|true|yes)$/i.test(process.env.DOCS_ENABLE_ANALYTICS || "");
const AGENT_RUNTIME_RELATIONSHIP_COPY =
  "Conductor OSS is the durable workflow engine with a built-in agent runtime. Orkes Conductor is the enterprise platform built on it, available as a fully managed cloud or deployed in your own environment.";

// Home page only — Sora + JetBrains Mono, scoped to .home-wrapper via CSS (rest of the site keeps the OSS base font).
// Loaded with a <link> on the home page only (see fontLinksBlock), not an @import in the shared custom.css.
const HOME_PAGE_FONT_URL =
  "https://fonts.googleapis.com/css2?family=Sora:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;500;600&display=swap";

// Google Fonts @imports in the OSS custom.css. An @import inside a stylesheet is only
// discovered after that stylesheet downloads, chaining a render-blocking request; we
// strip them and emit the same URLs as <link> tags in <head> so they load in parallel.
const GOOGLE_FONT_IMPORT_RE = /@import\s+url\(\s*['"]?(https:\/\/fonts\.googleapis\.com\/[^'")\s]+)['"]?\s*\)\s*;?[ \t]*\n?/g;

function extractGoogleFontImports(css) {
  const urls = [];
  const stripped = css.replace(GOOGLE_FONT_IMPORT_RE, (_all, url) => {
    urls.push(url);
    return "";
  });
  return { css: stripped, urls };
}

function fontLinksBlock(ossFontUrls) {
  const link = (url) => `<link rel="stylesheet" href="${url.replace(/&/g, "&amp;")}">`;
  return [
    ...ossFontUrls.map((url) => `  ${link(url)}`),
    // Root index.md only. page.is_homepage is false here: the nav nests it under a section.
    `  {% if page and page.url in ["", ".", "./", "index.html"] %}`,
    `    ${link(HOME_PAGE_FONT_URL)}`,
    `  {% endif %}`,
  ].join("\n");
}

const ORKES_COLOR_REPLACEMENTS = [
  [/Zinc \+ Orange Theme/g, "Zinc + Orkes Purple Theme"],
  [/#f97316/gi, "#6c37bd"],
  [/#ea580c/gi, "#492687"],
  [/#fb923c/gi, "#835edd"],
  [/rgba\(249,\s*115,\s*22,\s*([0-9.]+)\)/gi, "rgba(108, 55, 189, $1)"],
];

function normalizeBaseUrl(value) {
  const clean = String(value || "").trim().replace(/\/+$/, "");
  if (!clean || clean === "/") return "";
  return clean.startsWith("/") ? clean : `/${clean}`;
}

function normalizeSiteUrl(value) {
  const clean = String(value || "").trim();
  if (!clean) return "https://orkes.io/content/";
  return clean.endsWith("/") ? clean : `${clean}/`;
}

function rewriteLegacySiteUrl(value) {
  for (const legacySiteUrl of LEGACY_SITE_URLS) {
    if (legacySiteUrl === SITE_URL) continue;
    if (value.startsWith(legacySiteUrl)) return `${SITE_URL}${value.slice(legacySiteUrl.length)}`;
    if (value === legacySiteUrl.slice(0, -1)) return SITE_URL;
  }
  return null;
}

const ROUTE_METADATA_OVERRIDES = {
  "agentic-workflow-engine": {
    title: "Agentic Workflow Engine",
    description:
      "Use Orkes Conductor as an agentic workflow engine for durable AI agents, reliable tool execution, human approvals, retries, and audit history.",
  },
  "category/tutorials": {
    title: "Cookbook",
    description:
      "Orkes Conductor cookbook with workflow recipes for microservices, dynamic parallelism, retries, timers, scheduling, gateways, and human review.",
  },
  "category/developer-guides": {
    title: "Developer Guides",
    description:
      "Developer guides for building, running, monitoring, and operating Orkes Conductor workflows, workers, AI agents, eventing, gateways, and security.",
  },
  "category/cookbook/event-driven": {
    title: "Event-Driven Orchestration",
    description:
      "Build event-driven workflows with webhooks, event handlers, event publishing tasks, and message broker integrations.",
  },
  "category/access-control-and-security": {
    title: "Role Based Access Control",
    description:
      "Configure role based access control in Orkes Conductor for users, groups, applications, roles, permissions, and tag-based access.",
  },
  "conductor-skills": {
    title: "Build with AI Agents",
    description:
      "Use Conductor Skills to teach AI coding agents to create, run, monitor, debug, and manage Orkes Conductor workflows and workers.",
  },
  "category/integrations": {
    title: "Integration Catalog",
  },
  "reference-docs/api/integrations": {
    title: "Integrations API Reference",
    description:
      "Use the Orkes Conductor Integrations API to manage AI models, vector databases, message brokers, cloud providers, email, Git, and database connections.",
  },
  "developer-guides/mcp-api-gateway": {
    title: "API and MCP Gateway",
  },
  "tutorials/mcp": {
    title: "Gateway Tutorials",
    description:
      "Orkes Conductor tutorials for exposing workflows as HTTP APIs and MCP tools backed by durable workflow execution.",
  },
  "cookbook/dynamic-parallelism": {
    title: "Dynamic parallelism",
    description:
      "Cookbook recipes for dynamic fork patterns, runtime fan-out, same-task parallelism, and parallel sub-workflows in Orkes Conductor.",
  },
  "cookbook/wait-and-timers": {
    title: "Wait and timer patterns",
    description:
      "Cookbook recipes for fixed delays, scheduled waits, external signals, and human approval pauses in Orkes Conductor workflows.",
  },
  "cookbook/task-timeouts-and-retries": {
    title: "Task timeouts and retries",
    description:
      "Cookbook recipes for response timeouts, total timeouts, retry policies, exponential backoff, and lease extension in Orkes Conductor.",
  },
  "cookbook/workflow-scheduling": {
    title: "Scheduled Workflows",
    description:
      "Cookbook recipes for cron schedules, catchup windows, bounded execution windows, schedule inputs, and concurrent scheduled workflows.",
  },
  "eventing": {
    title: "Event Publishing Recipes",
    description:
      "Examples for publishing events to Kafka, NATS, RabbitMQ, SQS, and other event sinks from Orkes Conductor workflows.",
  },
  "cookbook/dynamic-workflows": {
    title: "Dynamic Workflows as Code",
    description:
      "Cookbook recipes for code-first workflows, conditional branches, loops, parallel execution, sub-workflows, and runtime-generated definitions.",
  },
  "remote-services": {
    title: "Remote Services",
  },
  "reference-docs/api/remote-services": {
    title: "Remote Services API Reference",
  },
  "reference-docs/api/schema": {
    title: "Schemas API Reference",
  },
  "reference-docs/api/task": {
    title: "Tasks API Reference",
  },
  "reference-docs/api/workflow": {
    title: "Workflows API Reference",
  },
  "reference-docs/operators/terminate-workflow": {
    title: "Terminate Workflow",
  },
  "reference-docs/operators/human": {
    title: "Human",
  },
  "quickstarts/workflows": {
    title: "Workflow Concepts",
  },
  "quickstarts/tasks": {
    title: "Tasks",
  },
  "quickstarts/workers": {
    title: "Workers",
  },
};

const CATEGORY_PAGE_COPY = {
  "category/getting-started": {
    audience: "Use these pages when you are new to Orkes Conductor or need a reliable path from concepts to a running workflow.",
    outcome:
      "Start with the core model, set up your environment, then move through the quickstarts to write a worker, create a workflow, and monitor an execution.",
  },
  "category/developer-guides": {
    audience:
      "Use these guides when you are designing, operating, or scaling production workflows and agentic applications.",
    outcome:
      "The section follows the main implementation path: build with AI agents, understand why Conductor fits production orchestration, design workflows, configure tasks, expose gateways, govern access, and add human review.",
  },
  "category/conceptual-guides": {
    audience: "Use these pages to understand how Conductor evaluates workflow state, schedules tasks, and coordinates workers.",
    outcome:
      "They are the best foundation before making design decisions about queues, retries, task domains, DAGs, and long-running execution.",
  },
  "category/integrations": {
    audience: "Use this catalog when you need Conductor to connect workflows to models, queues, databases, cloud services, email, or Git.",
    outcome:
      "Choose an integration by system type, configure credentials once, then reuse it from workflows, AI tasks, system tasks, and remote services.",
  },
  "category/integrations/ai-llm": {
    audience: "Use these integrations when workflows need to call LLM providers for chat, completion, extraction, classification, or agents.",
    outcome:
      "Configure model providers such as OpenAI, Anthropic, Bedrock, Vertex AI, Gemini, Mistral, Cohere, Grok, Perplexity, Hugging Face, or Ollama.",
  },
  "category/integrations/vector-databases": {
    audience: "Use these integrations when agentic workflows need embeddings, indexing, retrieval, or RAG over external knowledge.",
    outcome:
      "Connect vector stores such as Pinecone, Postgres pgvector, MongoDB Atlas Vector Search, or Weaviate and call them from AI tasks.",
  },
  "category/integrations/message-broker": {
    audience: "Use these integrations when workflows need event-driven triggers, async messaging, or external queue coordination.",
    outcome:
      "Connect brokers such as Kafka, Confluent, SQS, Azure Service Bus, Pub/Sub, NATS, AMQP, or IBM MQ for reliable event orchestration.",
  },
  "category/integrations/cloud-provider": {
    audience: "Use these pages when workflow tasks need managed cloud credentials, identity, or provider-specific access.",
    outcome:
      "Configure cloud provider connections once and reuse them across workflows and integrations that need authenticated cloud operations.",
  },
  "category/integrations/rdbms": {
    audience: "Use these pages when workflows need to query relational databases or route structured data through database-backed steps.",
    outcome:
      "Set up reusable database connections and combine them with JDBC tasks, schemas, and worker tasks for production data orchestration.",
  },
  "category/integrations/email": {
    audience: "Use these pages when workflows need notification, approval, or lifecycle emails.",
    outcome:
      "Configure email and Git integrations so workflows can send messages, publish status, and connect operational processes to source systems.",
  },
  "category/ref-docs/api": {
    audience: "Use the API reference when you are automating Orkes Conductor from scripts, CI/CD, backend services, or custom tooling.",
    outcome:
      "Each endpoint page should give you the method, path, parameters, request body, response shape, and related workflow or task concepts.",
  },
  "category/reference-docs": {
    audience: "Use the task reference when you need exact behavior for worker tasks, operators, system tasks, and AI task types.",
    outcome:
      "Reference pages explain what each task does, how to configure it, what it returns, and which related primitives to use with it.",
  },
  "category/sdks": {
    audience: "Use SDK pages when you want to define workflows as code, run workers, authenticate clients, or automate workflow operations.",
    outcome:
      "Choose the SDK for your language and start with authentication, workflow registration, task workers, and execution examples.",
  },
  "category/tutorials": {
    audience: "Use tutorials when you want an end-to-end pattern you can adapt, including workflow definitions and operational setup.",
    outcome:
      "Tutorials cover production workflow recipes, gateway-based integrations, human approvals, retries, timers, scheduling, and dynamic workflows.",
  },
  "category/event-driven-orchestration/webhook-examples": {
    audience:
      "Use these examples when you need a concrete webhook implementation for a custom client or SaaS provider.",
    outcome:
      "Start with custom cURL or Postman examples, then use provider-specific examples for GitHub, Stripe, SendGrid, Microsoft Teams, or Slack.",
  },
  "category/event-driven-orchestration/api-reference": {
    audience:
      "Use these API references when you need to automate webhook configuration.",
    outcome:
      "Use the Webhook API for webhook definitions, verification, and tags.",
  },
  "general-templates": {
    audience:
      "Use these recipes when you need common workflow shapes: service orchestration, long-running APIs, branching, loops, dynamic fan-out, scheduling, and workflows as code.",
    outcome:
      "Start with a pattern that matches the execution shape you need, then move into the linked guide or reference page for the exact task and operator details.",
  },
  "tutorials/mcp": {
    audience:
      "Use these tutorials when you want an end-to-end example for exposing a workflow as an HTTP API or as an MCP tool.",
    outcome:
      "Pick the API Gateway tutorial for application-facing HTTP endpoints, or the MCP Gateway tutorial when an AI agent should invoke a governed workflow tool.",
  },
  "webhook-templates": {
    audience:
      "Use these recipes when workflows should start, resume, or deduplicate work from external events, webhooks, or message brokers.",
    outcome:
      "Start with custom webhook setup, then add provider-specific payload handling, idempotency keys, and event handlers as your integration matures.",
  },
  "document-templates": {
    audience:
      "Use these recipes when workflows need to classify, retrieve, approve, or route documents through AI and human review steps.",
    outcome:
      "Start with the document workflow closest to your use case, then adapt the AI model, vector database, approval, and notification steps.",
  },
  "finance-templates": {
    audience:
      "Use these recipes when workflows coordinate financial approvals, fraud disputes, payment checks, or exception handling.",
    outcome:
      "Use the examples as production patterns for combining AI tasks, human review, notifications, and durable failure handling.",
  },
  "category/templates/alerting": {
    audience: "Use these recipes when workflows need to monitor endpoints, detect failures, and trigger operational alerts.",
    outcome:
      "Start with a monitoring or notification workflow, configure the alert provider, then adapt retry and escalation behavior for your production environment.",
  },
};

const API_RESOURCE_LABELS = {
  applications: "applications",
  authorization: "authorization",
  "environment-variables": "environment variables",
  groups: "groups",
  "human-tasks": "human tasks",
  integrations: "integrations",
  metadata: "metadata",
  prompts: "prompts",
  "remote-services": "remote services",
  schedule: "schedules",
  schema: "schemas",
  secrets: "secrets",
  tags: "tags",
  task: "tasks",
  tokens: "tokens",
  users: "users",
  webhooks: "webhooks",
  workflow: "workflows",
};

const sidebars = require(path.join(ROOT, "sidebars.js"));

const topSections = [
  ["Quickstart", "quickstartSidebar"],
  ["Developer Guides", "guidesSidebar"],
  ["AI Agents", "aiSidebar"],
  ["AI Cookbook", "aiCookbookSidebar"],
  ["Event Orchestration", "eventingSidebar"],
  ["Security", "rbacSidebar"],
  ["Cookbook", "cookbookSidebar"],
  ["SDKs", "sdksSidebar"],
  ["Deploy", "deploySidebar"],
  ["Reference", "referenceSidebar"],
  ["Contribute", "contributeSidebar"],
];

const routeBySource = new Map();
const outByDocId = new Map();
const titleByRoute = new Map();
const generatedPages = new Map();
const docIdBySource = new Map();
const sourceFileByRel = new Map();
const sourceRelByRoute = new Map();
const warnings = [];

// Auto-generated "Related pages" support — populated from the nav tree once
// buildNav() runs, then read per-page in convertEntry(). Skips pages that
// already hand-author a related/next-steps section of their own.
const RELATED_HEADING_RE = /^#{1,3}\s*(Related( pages| topics)?|See also|Next steps|Next pages|In this section|What'?s next)\b/im;
const RELATED_LINKS_MAX = 6;
// Routes that already link every sibling doc via their own content table —
// an auto-generated "Related pages" list of the same siblings would just
// repeat those links a second time, undescribed.
const NO_AUTO_RELATED_ROUTES = new Set([
  "category/reference-docs/operators",
  "category/reference-docs/system-tasks",
  "category/reference-docs/alerting-tasks",
  "category/reference-docs/ai-tasks",
]);
let siblingsByRoute = new Map();

function collectNavLeafGroups(node, groups) {
  if (!Array.isArray(node)) return;
  const leaves = [];
  for (const item of node) {
    if (!item || typeof item !== "object") continue;
    for (const [label, value] of Object.entries(item)) {
      if (typeof value === "string" && value.endsWith(".md")) {
        leaves.push({ label, route: value.slice(0, -3) });
      }
    }
  }
  if (leaves.length > 1) groups.push(leaves);
  for (const item of node) {
    if (!item || typeof item !== "object") continue;
    for (const value of Object.values(item)) {
      if (Array.isArray(value)) collectNavLeafGroups(value, groups);
    }
  }
}

function buildSiblingMap(nav) {
  const groups = [];
  collectNavLeafGroups(nav, groups);
  const map = new Map();
  for (const group of groups) {
    for (const leaf of group) {
      const others = group.filter((sibling) => sibling.route !== leaf.route);
      map.set(leaf.route, (map.get(leaf.route) || []).concat(others));
    }
  }
  for (const [route, list] of map.entries()) {
    const seen = new Set();
    map.set(
      route,
      list.filter((sibling) => (seen.has(sibling.route) ? false : (seen.add(sibling.route), true))),
    );
  }
  return map;
}

function relatedPagesBlock(route, body) {
  if (NO_AUTO_RELATED_ROUTES.has(route)) return "";
  if (RELATED_HEADING_RE.test(body)) return "";
  const siblings = siblingsByRoute.get(route);
  if (!siblings || !siblings.length) return "";
  const lines = siblings.slice(0, RELATED_LINKS_MAX).map((sibling) => {
    const title = titleByRoute.get(sibling.route) || sibling.label;
    return `- [${title}](${BASE_URL}/${sibling.route})`;
  });
  return `\n## Related pages\n\n${lines.join("\n")}\n`;
}

function resolveOssDocsDir() {
  const configured = process.env.OSS_DOCS_DIR;
  if (configured) {
    const resolved = path.resolve(configured);
    if (fs.existsSync(path.join(resolved, "overrides"))) return resolved;
    if (fs.existsSync(path.join(resolved, "docs", "overrides"))) {
      return path.join(resolved, "docs");
    }
    return resolved;
  }
  if (fs.existsSync(SHARED_DOCS_CACHE)) return SHARED_DOCS_CACHE;
  return DEFAULT_LOCAL_OSS_DOCS;
}

function loadSharedDocsMap() {
  const mapPath = path.join(ROOT, "shared-docs-map.json");
  if (!fs.existsSync(mapPath)) return { pages: [], aliases: {} };
  return JSON.parse(fs.readFileSync(mapPath, "utf8"));
}

function posixPath(filePath) {
  return filePath.split(path.sep).join("/");
}

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function read(file) {
  return fs.readFileSync(file, "utf8");
}

function write(file, contents) {
  ensureDir(path.dirname(file));
  fs.writeFileSync(file, contents);
}

function copyRecursive(src, dest) {
  if (!fs.existsSync(src)) return;
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    ensureDir(dest);
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
    return;
  }
  ensureDir(path.dirname(dest));
  fs.copyFileSync(src, dest);
}

// Copy every non-markdown file under OSS_DOCS into OUT_DIR at the same relative
// path so cross-directory asset references in OSS pages resolve. Skips css/
// (regenerated) and overrides/ (theme dir); never overwrites existing files so
// static/ and Orkes branding copied earlier win.
function mirrorOssAssets(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    const rel = posixPath(path.relative(OSS_DOCS, abs));
    if (entry.isDirectory()) {
      if (rel === "css" || rel === "overrides") continue;
      mirrorOssAssets(abs);
    } else if (!/\.(md|mdx)$/i.test(entry.name)) {
      const dest = path.join(OUT_DIR, rel);
      if (!fs.existsSync(dest)) {
        ensureDir(path.dirname(dest));
        fs.copyFileSync(abs, dest);
      }
    }
  }
}

function listMarkdownFiles(dir) {
  const files = [];
  function walk(current) {
    for (const entry of fs.readdirSync(current)) {
      const full = path.join(current, entry);
      const stat = fs.statSync(full);
      if (stat.isDirectory()) {
        walk(full);
      } else if (/\.(mdx|md)$/.test(entry)) {
        files.push(full);
      }
    }
  }
  walk(dir);
  return files.sort();
}

function normalizeSharedSource(source) {
  return String(source || "").replace(/^docs\//, "").replace(/^\.\//, "");
}

function localEntry(file) {
  return {
    file,
    sourceRel: sourceRelFromFile(file),
    docId: null,
    route: null,
    shared: false,
  };
}

function sharedEntry(page) {
  const sourceRel = normalizeSharedSource(page.source);
  return {
    file: path.join(OSS_DOCS, sourceRel),
    sourceRel,
    docId: page.docId || docIdFromRel(sourceRel),
    route: page.route,
    shared: true,
  };
}

function sourceDocId(sourceRel) {
  return docIdBySource.get(sourceRel) || docIdFromRel(sourceRel);
}

// Auto-discovered OSS pages that must not ship on the Orkes site: server-internal
// design/build docs. Mirrors the upstream OSS mkdocs.yml not_in_nav curation.
const EXCLUDED_OSS_SOURCES = new Set([
  "wmq/workflow-message-queue.md",
  "wmq/workflow-message-queue-architecture.md",
  "documentation/advanced/annotation-processor.md",
  // Superseded by the restored reference-docs/operators/human page; leaving
  // this unmapped would surface it as an orphan with a title collision.
  "documentation/configuration/workflowdef/systemtasks/human-task.md",
  // Superseded by the restored reference-docs/api/workflow/start-workflow-execution.mdx
  // (Execute Workflow Asynchronously), which documents both POST /api/workflow and
  // POST /api/workflow/{name} with enterprise-accurate consistency/idempotency details.
  "documentation/api/startworkflow.md",
  // OSS-only system tasks: KAFKA_PUBLISH, NOOP, and PULL_WORKFLOW_MESSAGES have no
  // Orkes Enterprise Conductor counterpart.
  "documentation/configuration/workflowdef/systemtasks/kafka-publish-task.md",
  "documentation/configuration/workflowdef/systemtasks/noop-task.md",
  "documentation/configuration/workflowdef/systemtasks/pull-workflow-messages-task.md",
  // Duplicate content: these OSS pages are also aliased (see
  // shared-docs-map.json aliases) to an Orkes-facing route, but aliases only
  // rewrite internal links — they don't stop the native full-tree path from
  // also being generated. Excluding the native source here lets the
  // docs-redirects.json entry for the native route actually take effect.
  "documentation/configuration/eventhandlers.md",
  "documentation/api/eventhandlers.md",
  "documentation/configuration/workflowdef/operators/index.md",
  "documentation/configuration/workflowdef/systemtasks/index.md",
  // Superseded by the restored enterprise developer-guides/webhook-integration.mdx
  // (step-by-step Orkes webhook setup). Incoming webhooks and WAIT_FOR_WEBHOOK
  // are Orkes Enterprise features; conductor-oss has no backend for them.
  "devguide/how-tos/incoming-webhooks.md",
  // "Use Orkes cloud" page, circular on the Orkes site; redirected to
  // get-orkes-conductor in docs-redirects.json.
  "devguide/running/hosted.md",
]);

function collectSourceEntries() {
  if (!fs.existsSync(OSS_DOCS)) {
    throw new Error(
      `OSS docs source not found at ${OSS_DOCS}. Run scripts/fetch-oss-docs.sh or set OSS_DOCS_DIR to a conductor/docs checkout.`,
    );
  }

  const entries = listMarkdownFiles(SOURCE_DOCS).map(localEntry);
  const sharedEntries = (SHARED_DOCS_MAP.pages || []).map(sharedEntry);
  const missing = sharedEntries.filter((entry) => !fs.existsSync(entry.file));
  if (missing.length) {
    const list = missing.map((entry) => `- ${entry.sourceRel}`).join("\n");
    throw new Error(`Missing shared OSS docs. Run scripts/fetch-oss-docs.sh or set OSS_DOCS_DIR.\n${list}`);
  }

  // Full-tree merge: surface EVERY OSS page not explicitly mapped above, at its
  // native OSS route, so all of conductor-oss/docs appears under /content/.
  // Skip the site-root index (would clobber the homepage) and any route that
  // collides with a mapped OSS page or a kept Orkes page.
  const mappedSources = new Set(sharedEntries.map((e) => e.sourceRel));
  const usedRoutes = new Set([
    ...entries.map((e) => docIdFromRel(e.sourceRel)),
    ...sharedEntries.map((e) => e.route),
  ]);
  const fullTree = [];
  for (const file of listMarkdownFiles(OSS_DOCS)) {
    const sourceRel = posixPath(path.relative(OSS_DOCS, file));
    if (mappedSources.has(sourceRel)) continue;
    if (EXCLUDED_OSS_SOURCES.has(sourceRel)) continue;
    // Never surface the OSS site-root index — the Orkes homepage is generated
    // separately and written to index.md; letting OSS's index.md through here
    // would clobber it.
    if (sourceRel === "index.md" || sourceRel === "index.mdx") continue;
    const route = docIdFromRel(sourceRel);
    if (!route || route === "index" || usedRoutes.has(route)) continue;
    usedRoutes.add(route);
    fullTree.push({ file, sourceRel, docId: route, route, shared: true });
  }
  return [...entries, ...sharedEntries, ...fullTree];
}

function splitFrontMatter(contents) {
  if (!contents.startsWith("---\n")) {
    return { frontMatter: {}, frontMatterLines: [], body: contents };
  }
  const end = contents.indexOf("\n---", 4);
  if (end === -1) {
    return { frontMatter: {}, frontMatterLines: [], body: contents };
  }
  const raw = contents.slice(4, end);
  const body = contents.slice(contents.indexOf("\n", end + 1) + 1);
  const frontMatter = {};
  const frontMatterLines = raw.split(/\r?\n/);
  for (const line of frontMatterLines) {
    const match = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!match) continue;
    const key = match[1];
    let value = match[2].trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    frontMatter[key] = value;
  }
  return { frontMatter, frontMatterLines, body };
}

function yamlString(value) {
  return JSON.stringify(String(value));
}

function pageTitleForRoute(route, fallbackTitle) {
  const override = ROUTE_METADATA_OVERRIDES[route];
  return (override && override.title) || fallbackTitle;
}

function stripLearnPrefix(value) {
  return String(value || "")
    .replace(/^Learn how to\s+/i, "")
    .replace(/^Learn\s+/i, "")
    .replace(/\.$/, "")
    .trim();
}

function sentenceCase(value) {
  const clean = String(value || "").trim();
  if (!clean) return clean;
  return clean.charAt(0).toLowerCase() + clean.slice(1);
}

// Words that must not be left dangling at the end of a truncated description
// (e.g. "...AI agent orchestration, and." reads as a broken sentence). Also
// covers the first half of the two-word "Orkes Conductor" brand name, since a
// cut can otherwise land between them and leave an orphaned "...in Orkes."
const DANGLING_TRAILING_WORD = /\b(and|or|but|with|for|in|on|to|of|the|a|an|at|by|from|as|is|are|via|Orkes)$/i;

// scripts/audit-docs-build.js hard-fails the build if a meta description is
// shorter than 70 chars or longer than 170 — stay well inside that window.
const META_DESC_MIN = 70;
const META_DESC_MAX = 160;

function fitMetaDescription(value) {
  const clean = String(value || "").replace(/\s+/g, " ").trim();
  if (clean.length <= META_DESC_MAX) return clean;

  const candidates = [];

  // Candidate: last complete sentence that still fits the limit.
  const withinLimit = clean.slice(0, META_DESC_MAX + 1);
  const lastSentenceEnd = Math.max(
    withinLimit.lastIndexOf(". "),
    withinLimit.lastIndexOf("! "),
    withinLimit.lastIndexOf("? "),
  );
  if (lastSentenceEnd > 0) {
    candidates.push(withinLimit.slice(0, lastSentenceEnd + 1).trim());
  }

  // Candidate: last clause boundary (comma) that still fits — a clause ending
  // in a comma is almost always a grammatically complete unit, unlike an
  // arbitrary word-boundary cut which can land mid-verb-phrase.
  const lastComma = clean.slice(0, META_DESC_MAX).lastIndexOf(",");
  if (lastComma > 0) {
    candidates.push(`${clean.slice(0, lastComma).trim()}.`);
  }

  // Candidate: last whole word within the limit, with trailing filler word(s)
  // stripped so it never ends on a dangling conjunction/preposition.
  let wordCut = clean.slice(0, META_DESC_MAX).replace(/\s+\S*$/, "").replace(/[,:\-;]\s*$/, "").trim();
  while (DANGLING_TRAILING_WORD.test(wordCut)) {
    wordCut = wordCut.replace(/\s*\S+$/, "").replace(/[,:\-;]\s*$/, "").trim();
  }
  candidates.push(`${wordCut}.`);

  // Prefer the longest candidate that still meets the minimum length (a
  // shorter-but-earlier boundary like a comma near the start of the sentence
  // would otherwise win even when a longer, still-clean cut is available).
  // Fall back to the longest candidate at all if none clear the minimum.
  const longEnough = candidates.filter((c) => c.length >= META_DESC_MIN);
  const pool = longEnough.length ? longEnough : candidates;
  return pool.reduce((best, c) => (c.length > best.length ? c : best));
}

function hasProductContext(value) {
  return /(Orkes|Conductor|workflow|API|SDK|task|integration|agent|worker|operator|orchestration|MCP|webhook|service|security|access control|prompt)/i.test(
    value,
  );
}

function apiResourceLabel(route) {
  const parts = route.split("/");
  const segment = parts[2];
  if (API_RESOURCE_LABELS[segment]) return API_RESOURCE_LABELS[segment];
  // Falls back to a derived label instead of a generic constant so a new
  // reference-docs/api/<resource> folder never silently collides with
  // another resource's description (audit-docs-build.js hard-fails on
  // duplicate meta descriptions) — see commit 913a2d41's CI failure.
  return segment ? segment.replace(/-/g, " ") : "Conductor";
}

function isApiIndexRoute(route) {
  return route.startsWith("reference-docs/api/");
}

function endpointForRoute(route) {
  const sourceRel = sourceRelByRoute.get(route);
  const file = sourceRel && sourceFileByRel.get(sourceRel);
  if (!file || !fs.existsSync(file)) return "";
  const match = read(file).match(/\*\*Endpoint\*?\*?:\*?\*?\s*`([^`]+)`/i);
  return match ? match[1].trim() : "";
}

function apiIndexQuickReferenceLines(route, flatChildren) {
  if (!isApiIndexRoute(route)) return [];

  const rows = flatChildren
    .map((child) => {
      const endpoint = endpointForRoute(routeFromOutRel(child.outRel));
      if (!endpoint) return null;
      return { label: child.label, outRel: child.outRel, endpoint };
    })
    .filter(Boolean);
  if (!rows.length) return [];

  const resource = apiResourceLabel(route);
  const lines = [
    "## Quick reference",
    "",
    `Use this ${resource} API when you need to manage ${resource} from automation scripts, CI/CD jobs, backend services, or internal tools rather than the Conductor UI.`,
    "",
    "| Endpoint | Description |",
    "| --- | --- |",
  ];
  for (const row of rows) {
    lines.push(`| \`${row.endpoint}\` | [${row.label}](${BASE_URL}/${routeFromOutRel(row.outRel)}) |`);
  }
  lines.push("");
  lines.push(
    "Authentication: every endpoint above requires Orkes Conductor API credentials with permission for the target resource. See individual pages for path/query parameters, request bodies, and response examples.",
    "",
  );
  return lines;
}

function pageDescriptionForRoute(route, fallbackDescription, title, isIndex) {
  const override = ROUTE_METADATA_OVERRIDES[route];
  if (override && override.description) return override.description;

  const description = String(fallbackDescription || "").trim();
  if (route.startsWith("reference-docs/api/")) {
    const resource = apiResourceLabel(route);
    if (isIndex) {
      return fitMetaDescription(
        `Reference documentation for the Orkes Conductor ${resource} API. Covers all available endpoints — method, path, parameters, request bodies, and response behavior.`,
      );
    }
    const action = sentenceCase(stripLearnPrefix(title));
    return fitMetaDescription(
      `Use the Orkes Conductor ${resource} API to ${action}. Includes endpoint details, authentication, parameters, request bodies, response behavior, and examples.`,
    );
  }

  const contextual = description && !/(Orkes|Conductor)/i.test(description)
    ? `${description.replace(/\.$/, "")} in Orkes Conductor.`
    : description;
  if (!contextual) return contextual;

  const fitted = fitMetaDescription(contextual);
  if (!hasProductContext(fitted)) {
    return fitMetaDescription(`${title} in Orkes Conductor: ${description}`);
  }
  return fitted;
}

// Plain .includes() on route+title false-triggers constantly (e.g. "wait" contains
// "ai", "domain" contains "ai", "email" contains "ai") — match whole words only.
function hasWord(haystack, word) {
  return new RegExp(`\\b${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(haystack);
}

function keywordsForRoute(route, title) {
  const haystack = `${route} ${title}`.toLowerCase();
  const cleanTitle = String(title || "").trim();

  // Small universal anchor — page-specific terms below do the real targeting
  // work instead of every page repeating the same long boilerplate list.
  const keywords = ["Orkes Conductor", "workflow orchestration"];

  // Every page's own title is always its most specific, most relevant keyword.
  if (cleanTitle) keywords.push(cleanTitle);

  // Natural phrasing derived from the route's category, paired with the page's
  // own title so the keyword is unique per page instead of a shared category tag.
  if (cleanTitle && route.startsWith("integrations/")) {
    keywords.push(`${cleanTitle} integration`, `${cleanTitle} workflow automation`);
  }
  if (cleanTitle && (route.startsWith("reference-docs/operators/") || route.startsWith("reference-docs/system-tasks/"))) {
    keywords.push(`${cleanTitle} task`);
  }
  if (cleanTitle && route.startsWith("reference-docs/ai-tasks/")) {
    keywords.push(`${cleanTitle} AI task`);
  }
  if (cleanTitle && route.startsWith("reference-docs/api/")) {
    keywords.push(`${cleanTitle} API`);
  }
  if (cleanTitle && route.startsWith("sdks/")) {
    keywords.push(`${cleanTitle} SDK`);
  }
  if (cleanTitle && (route.startsWith("tutorials/") || route.startsWith("cookbook/") || route.startsWith("_routes/templates/"))) {
    keywords.push(`${cleanTitle} tutorial`);
  }

  if (hasWord(haystack, "sdk") || hasWord(haystack, "client")) {
    keywords.push("Conductor SDKs", "workflow workers");
  }
  if (hasWord(haystack, "agent") || hasWord(haystack, "llm") || hasWord(haystack, "mcp") || hasWord(haystack, "ai-agent")) {
    keywords.push("AI orchestration", "LLM orchestration", "agent workflows");
  }
  if (hasWord(haystack, "tutorial") || hasWord(haystack, "cookbook") || hasWord(haystack, "template")) {
    keywords.push("workflow cookbook", "workflow recipes");
  }
  if (hasWord(haystack, "api") || hasWord(haystack, "gateway")) {
    keywords.push("API orchestration", "API gateway");
  }
  if (hasWord(haystack, "event") || hasWord(haystack, "webhook") || hasWord(haystack, "kafka") || hasWord(haystack, "rabbitmq")) {
    keywords.push("event-driven orchestration", "webhooks");
  }
  if (hasWord(haystack, "rbac") || hasWord(haystack, "access") || hasWord(haystack, "security") || hasWord(haystack, "secret")) {
    keywords.push("role based access control", "workflow security");
  }
  if (hasWord(haystack, "worker") || hasWord(haystack, "task")) {
    keywords.push("workflow tasks", "task queues");
  }

  return [...new Set(keywords)].join(", ");
}

function buildFrontMatter(frontMatter, route, title) {
  const lines = [];
  const baseTitle = frontMatter.title || frontMatter.sidebar_label || title;
  const cleanTitle = pageTitleForRoute(route, baseTitle);
  const description = pageDescriptionForRoute(route, frontMatter.description, cleanTitle);

  if (route === "") {
    lines.push("hide:");
    lines.push("  - navigation");
    lines.push("  - toc");
  }

  if (cleanTitle && route !== "") {
    lines.push(`title: ${yamlString(cleanTitle)}`);
  }
  if (description) {
    lines.push(`description: ${yamlString(description)}`);
  }
  // Preserve the front-matter keys the OSS macros plugin (main.py) keys off of:
  // sdk_page drives the shared SDK "Start here"/"Featured examples" tables,
  // source_repo the summary-card source line, redirect_to the canonical URL.
  if (frontMatter.sdk_page) {
    lines.push(`sdk_page: ${yamlString(frontMatter.sdk_page)}`);
  }
  if (frontMatter.source_repo) {
    lines.push(`source_repo: ${yamlString(frontMatter.source_repo)}`);
  }
  if (frontMatter.redirect_to) {
    lines.push(`redirect_to: ${yamlString(frontMatter.redirect_to)}`);
  }
  if (route !== "") {
    lines.push(`canonical_route: ${yamlString(route)}`);
  }
  lines.push(`updated: ${yamlString(DOCS_LAST_MODIFIED)}`);
  lines.push(`keywords: ${yamlString(keywordsForRoute(route, cleanTitle))}`);

  if (!lines.length) return "";
  return `---\n${lines.join("\n")}\n---\n\n`;
}

function sourceRelFromFile(file) {
  return posixPath(path.relative(SOURCE_DOCS, file));
}

function docIdFromRel(rel) {
  return rel.replace(/\.(mdx|md)$/, "").replace(/\/index$/, "");
}

function normalizeRouteFromSlug(slug, sourceRel) {
  let clean = String(slug || "").trim();
  if (
    (clean.startsWith('"') && clean.endsWith('"')) ||
    (clean.startsWith("'") && clean.endsWith("'"))
  ) {
    clean = clean.slice(1, -1);
  }
  clean = clean.trim();
  if (clean === "/" || clean === "") return "";

  let route;
  if (clean.startsWith("/")) {
    route = clean.slice(1);
  } else {
    const sourceDir = path.posix.dirname(docIdFromRel(sourceRel));
    route = path.posix.normalize(path.posix.join(sourceDir, clean));
  }
  route = route.replace(/^\.\//, "").replace(/\/$/, "");
  return route === "." ? "" : route;
}

function defaultRouteFromSource(sourceRel) {
  return docIdFromRel(sourceRel);
}

function routeToOutRel(route) {
  const sourceRoute = route.startsWith("templates/") ? `_routes/${route}` : route;
  return sourceRoute ? `${sourceRoute}.md` : "index.md";
}

function routeToUrl(route) {
  return route ? `${BASE_URL}/${route}` : `${BASE_URL}/`;
}

function routeFromSidebarHref(href) {
  let clean = String(href || "").trim();
  if (!clean || /^[a-z][a-z0-9+.-]*:/i.test(clean)) return null;
  if (clean.startsWith(`${BASE_URL}/`)) clean = clean.slice(BASE_URL.length + 1);
  else if (clean === BASE_URL) clean = "";
  else if (clean.startsWith(`${LEGACY_BASE_URL}/`)) clean = clean.slice(LEGACY_BASE_URL.length + 1);
  else if (clean === LEGACY_BASE_URL) clean = "";
  else clean = clean.replace(/^\//, "");
  clean = clean
    .replace(/\.html$/, "")
    .replace(/\/$/, "");
  return clean === "." ? "" : clean;
}

function routeFromOutRel(outRel) {
  return outRel
    .replace(/\.md$/, "")
    .replace(/^_routes\//, "")
    .replace(/\/index$/, "");
}

// Strip HTML tags, repeating until the string stabilises so malformed or nested
// markup cannot leave a partial tag behind. For extracting plain text from our
// own docs at build time — not a sanitizer for untrusted HTML output.
function stripHtmlTags(value, replacement = "") {
  let s = String(value);
  let prev;
  do {
    prev = s;
    s = s.replace(/<[^>]+>/g, replacement);
  } while (s !== prev);
  return s;
}

function extractTitle(body, frontMatter, fallback) {
  if (frontMatter.title) return frontMatter.title;
  if (frontMatter.sidebar_label) return frontMatter.sidebar_label;
  const h1 = body.match(/^#\s+(.+)$/m);
  if (h1) return stripHtmlTags(h1[1]).trim();
  return fallback
    .split("/")
    .pop()
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function collectRoutes(entries) {
  for (const entry of entries) {
    const file = entry.file || entry;
    const sourceRel = entry.sourceRel || sourceRelFromFile(file);
    const contents = read(file);
    const { frontMatter, body } = splitFrontMatter(contents);
    const route =
      entry.route !== null && entry.route !== undefined
        ? entry.route
        : frontMatter.slug !== undefined
        ? normalizeRouteFromSlug(frontMatter.slug, sourceRel)
        : defaultRouteFromSource(sourceRel);
    const outRel = routeToOutRel(route);
    const docId = entry.docId || docIdFromRel(sourceRel);
    const title = pageTitleForRoute(route, extractTitle(body, frontMatter, docId));

    routeBySource.set(sourceRel, route);
    outByDocId.set(docId, outRel);
    titleByRoute.set(route, title);
    docIdBySource.set(sourceRel, docId);
    sourceFileByRel.set(sourceRel, file);
    sourceRelByRoute.set(route, sourceRel);
  }
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function routeOrExternalUrl(value) {
  if (!value) return value;
  if (/^(https?:|mailto:|tel:)/.test(value)) return value;
  return routeToUrl(value);
}

function sourceTargetUrl(sourceKey, query, hash) {
  const clean = sourceKey
    .replace(/^\.\//, "")
    .replace(/^(\.\.\/)+/, "")
    .replace(/\/$/, "");
  const route = routeBySource.get(clean);
  if (route !== undefined) {
    return `${routeToUrl(route)}${query}${hash}`;
  }
  const alias = SHARED_DOCS_MAP.aliases && SHARED_DOCS_MAP.aliases[clean];
  if (alias) {
    const keepOriginalHash = /^(https?:|mailto:|tel:)/.test(alias);
    return `${routeOrExternalUrl(alias)}${query}${keepOriginalHash ? hash : ""}`;
  }
  return null;
}

function transformUrl(rawUrl, sourceRel) {
  if (!rawUrl) return rawUrl;
  const legacySiteUrl = rewriteLegacySiteUrl(rawUrl);
  if (legacySiteUrl) return legacySiteUrl;
  if (/^(https?:|mailto:|tel:|javascript:|data:)/.test(rawUrl)) return rawUrl;
  if (rawUrl.startsWith("#")) return rawUrl;
  if (rawUrl.startsWith("//")) return rawUrl;
  if (rawUrl.startsWith(`${BASE_URL}/`) || rawUrl === BASE_URL || rawUrl === `${BASE_URL}/`) {
    return rawUrl;
  }
  if (
    BASE_URL !== LEGACY_BASE_URL &&
    (rawUrl.startsWith(`${LEGACY_BASE_URL}/`) || rawUrl === LEGACY_BASE_URL || rawUrl === `${LEGACY_BASE_URL}/`)
  ) {
    return `${BASE_URL}${rawUrl.slice(LEGACY_BASE_URL.length)}`;
  }

  let url = rawUrl;
  let hash = "";
  const hashIndex = url.indexOf("#");
  if (hashIndex >= 0) {
    hash = url.slice(hashIndex);
    url = url.slice(0, hashIndex);
  }
  let query = "";
  const queryIndex = url.indexOf("?");
  if (queryIndex >= 0) {
    query = url.slice(queryIndex);
    url = url.slice(0, queryIndex);
  }

  if (url.startsWith("/")) {
    return `${BASE_URL}${url}${query}${hash}`;
  }

  if (/\.html$/.test(url)) {
    const sourceDir = path.posix.dirname(sourceRel);
    const target = url.replace(/\.html$/, ".md");
    const sourceKey = path.posix.normalize(path.posix.join(sourceDir, target));
    const targetUrl = sourceTargetUrl(sourceKey, query, hash);
    if (targetUrl) return targetUrl;
  }

  if (/\.(mdx|md)$/.test(url)) {
    const sourceDir = path.posix.dirname(sourceRel);
    let target = url;
    if (target.startsWith("docs/")) {
      target = target.slice("docs/".length);
    } else {
      target = path.posix.normalize(path.posix.join(sourceDir, target));
    }
    const sourceKey = target.replace(/^\.\//, "");
    const targetUrl = sourceTargetUrl(sourceKey, query, hash);
    if (targetUrl) return targetUrl;
  }

  if (!/\.[A-Za-z0-9]+$/.test(url)) {
    const sourceDir = path.posix.dirname(docIdFromRel(sourceRel));
    const candidates = [];
    const normalizedUrl = url.replace(/^\.\//, "").replace(/\/$/, "");
    if (url.startsWith("./") || url.startsWith("../")) {
      candidates.push(path.posix.normalize(path.posix.join(sourceDir, url)));
    } else {
      candidates.push(path.posix.normalize(path.posix.join(sourceDir, url)));
      candidates.push(normalizedUrl);
    }

    for (const candidate of candidates) {
      const clean = candidate.replace(/^\.\//, "").replace(/\/$/, "");
      const outRel = outByDocId.get(clean);
      if (outRel) {
        return `${routeToUrl(routeFromOutRel(outRel))}${query}${hash}`;
      }
      if (titleByRoute.has(clean)) {
        return `${routeToUrl(clean)}${query}${hash}`;
      }
    }
  }

  return rawUrl;
}

// Links that point at a URL listed in docs-redirects.json are rewritten to the
// final URL, so pages do not link through a redirect hop.
let redirectTargets = null;
function loadRedirectTargets() {
  if (redirectTargets) return redirectTargets;
  redirectTargets = new Map();
  const file = path.join(ROOT, "docs-redirects.json");
  if (fs.existsSync(file)) {
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const [from, to] of Object.entries(raw)) {
      redirectTargets.set(from.replace(/^\/+|\/+$/g, ""), to.replace(/^\/+|\/+$/g, ""));
    }
  }
  return redirectTargets;
}

function resolveRedirectedUrl(url) {
  const prefix = `${BASE_URL}/`;
  if (!url.startsWith(prefix)) return url;
  const match = url.slice(prefix.length).match(/^([^?#]*?)\/?([?#].*)?$/);
  if (!match) return url;
  let route = match[1];
  const rest = match[2] || "";
  const targets = loadRedirectTargets();
  for (let hops = 0; hops < 5 && targets.has(route); hops++) {
    const target = targets.get(route);
    if (target.includes("#") && rest.startsWith("#")) return url;
    route = target;
  }
  return `${prefix}${route}${rest}`;
}

function rewriteLinks(body, sourceRel) {
  let output = body.replace(/(!?\[[^\]]*\]\()([^)]+)(\))/g, (all, prefix, url, suffix) => {
    return `${prefix}${resolveRedirectedUrl(transformUrl(url.trim(), sourceRel))}${suffix}`;
  });
  output = output.replace(
    /\b(href|src)=["']([^"']+)["']/g,
    (all, attr, url) => `${attr}="${resolveRedirectedUrl(transformUrl(url, sourceRel))}"`,
  );
  return output;
}

function removeDocusaurusImports(body) {
  const lines = body.split(/\r?\n/);
  const out = [];
  let inFence = false;
  let removingExport = false;
  let bracketDepth = 0;

  for (const line of lines) {
    if (/^```/.test(line.trim())) {
      inFence = !inFence;
      out.push(line);
      continue;
    }
    if (inFence) {
      out.push(line);
      continue;
    }
    if (/^import\s+/.test(line.trim())) {
      continue;
    }
    if (/^export\s+const\s+/.test(line.trim())) {
      removingExport = true;
      bracketDepth =
        (line.match(/\[/g) || []).length +
        (line.match(/\{/g) || []).length -
        (line.match(/\]/g) || []).length -
        (line.match(/\}/g) || []).length;
      if (bracketDepth <= 0 && /[;\]]\s*$/.test(line)) {
        removingExport = false;
      }
      continue;
    }
    if (removingExport) {
      bracketDepth +=
        (line.match(/\[/g) || []).length +
        (line.match(/\{/g) || []).length -
        (line.match(/\]/g) || []).length -
        (line.match(/\}/g) || []).length;
      if (bracketDepth <= 0 && /[;\]]\s*$/.test(line.trim())) {
        removingExport = false;
      }
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

function convertTableNote(body) {
  return body.replace(
    /<TableNote\s+title=["']([^"']+)["']>([\s\S]*?)<\/TableNote>/g,
    (_all, title, content) => {
      const inline = stripHtmlTags(
        content.trim().replace(/<\/li>\s*<li>/g, ", "),
      ).trim();
      return `<span class="table-note"><strong>${escapeHtml(title)}:</strong> ${escapeHtml(inline)}</span>`;
    },
  );
}

function convertReactOnlySnippets(body) {
  return body
    .replace(
      /export const text = `([^`]+)`;\s*\n\s*<div className="passingDataReference">\{text\}<\/div>/g,
      (_all, value) => `\`\`\`json\n${value.replace(/\\\$/g, "$")}\n\`\`\``,
    )
    .replace(/\bclassName=/g, "class=");
}

function convertJsxStyles(body) {
  return body
    .replace(/style=\{\{([^}]+)\}\}/g, (_all, styleBody) => {
      const style = styleBody
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)
        .map((part) => {
          const [rawKey, ...rawValueParts] = part.split(":");
          const key = rawKey
            .trim()
            .replace(/([A-Z])/g, "-$1")
            .toLowerCase();
          let value = rawValueParts.join(":").trim().replace(/^["']|["']$/g, "");
          if (/^\d+$/.test(value)) value = `${value}px`;
          return `${key}: ${value}`;
        })
        .join("; ");
      return `style="${style};"`;
    })
    .replace(/^\s*style="\s*"\s*$/gm, "");
}

function convertCodeBlock(body) {
  const lines = body.split(/\r?\n/);
  const out = [];
  let inCodeBlock = false;
  let language = "";

  for (const line of lines) {
    if (!inCodeBlock && line.trim().startsWith("<CodeBlock")) {
      const langMatch = line.match(/language=["']([^"']+)["']/);
      language = langMatch ? langMatch[1] : "";
      const hrefMatch = line.match(/href=["']([^"']+)["']/);
      if (hrefMatch) {
        out.push(`*[Complete source file on GitHub](${hrefMatch[1]})*`);
        out.push("");
      }
      out.push(`\`\`\`${language}`);
      inCodeBlock = true;
      continue;
    }
    if (inCodeBlock) {
      if (line.trim().startsWith("</CodeBlock>")) {
        out.push("```");
        inCodeBlock = false;
        continue;
      }
      let next = line;
      next = next.replace(/^\s*\{\s*`/, "");
      next = next.replace(/`\s*\}\s*$/, "");
      out.push(next);
      continue;
    }
    out.push(line);
  }
  return out.join("\n");
}

function convertAdmonitions(body) {
  const lines = body.split(/\r?\n/);
  const out = [];
  let inFence = false;
  const stack = [];

  for (const line of lines) {
    if (/^```/.test(line.trim())) {
      inFence = !inFence;
      out.push(stack.length ? `${"    ".repeat(stack.length)}${line}` : line);
      continue;
    }
    if (!inFence) {
      const open = line.match(/^:{3,}\s*(note|info|tip|warning|caution|danger|important)\s*(.*)$/i);
      if (open) {
        const kind = open[1].toLowerCase() === "caution" ? "warning" : open[1].toLowerCase();
        const title = open[2].trim().replace(/:$/, "");
        const label = title ? ` "${title}"` : "";
        out.push(`${"    ".repeat(stack.length)}!!! ${kind}${label}`);
        stack.push(kind);
        continue;
      }
      if (stack.length && /^:{3,}\s*$/.test(line.trim())) {
        stack.pop();
        continue;
      }
    }
    out.push(stack.length ? `${"    ".repeat(stack.length)}${line}` : line);
  }
  return out.join("\n");
}

function getTabLabel(line) {
  const label =
    line.match(/\blabel=["']([^"']+)["']/) ||
    line.match(/\btitle\s*=\s*["']([^"']+)["']/) ||
    line.match(/\bvalue=["']([^"']+)["']/);
  return label ? label[1].trim() : "Tab";
}

function renderTabs(items) {
  const rendered = [];
  for (const item of items) {
    rendered.push(`=== ${JSON.stringify(item.label)}`);
    rendered.push("");
    const body = item.lines.join("\n").replace(/^\n+|\n+$/g, "");
    if (body) {
      for (const line of body.split("\n")) {
        rendered.push(line ? `    ${line}` : "");
      }
    } else {
      rendered.push("    ");
    }
    rendered.push("");
  }
  return rendered;
}

function convertTabs(body) {
  const lines = body.split(/\r?\n/);
  const output = [];
  const stack = [];
  let inFence = false;

  function append(line) {
    const currentGroup = stack[stack.length - 1];
    if (currentGroup && currentGroup.current) {
      currentGroup.current.lines.push(line);
    } else {
      output.push(line);
    }
  }

  for (const line of lines) {
    if (/^```/.test(line.trim())) {
      inFence = !inFence;
      append(line);
      continue;
    }
    if (!inFence && /^<Tabs\b/.test(line.trim())) {
      stack.push({ items: [], current: null });
      continue;
    }
    if (!inFence && /^<TabItem\b/.test(line.trim())) {
      const group = stack[stack.length - 1];
      if (!group) {
        warnings.push(`TabItem without Tabs: ${line}`);
        continue;
      }
      group.current = { label: getTabLabel(line), lines: [] };
      continue;
    }
    if (!inFence && /^<\/TabItem>/.test(line.trim())) {
      const group = stack[stack.length - 1];
      if (group && group.current) {
        group.items.push(group.current);
        group.current = null;
      }
      continue;
    }
    if (!inFence && /^<\/Tabs>/.test(line.trim())) {
      const group = stack.pop();
      const rendered = renderTabs(group ? group.items : []);
      if (stack.length && stack[stack.length - 1].current) {
        stack[stack.length - 1].current.lines.push(...rendered);
      } else {
        output.push(...rendered);
      }
      continue;
    }
    append(line);
  }

  if (stack.length) {
    warnings.push("Unclosed Tabs block found during conversion");
  }

  return output.join("\n");
}

function docCardPlaceholder(sourceRel) {
  const id = sourceDocId(sourceRel);
  let children = collectSidebarChildrenForDoc(id);
  if (!children.length) {
    children = autogeneratedItems(id).filter((child) => routeFromOutRel(child.outRel) !== routeBySource.get(sourceRel));
  }
  if (!children.length) return "";
  const lines = ["", "## In this section", ""];
  for (const child of children) {
    if (!child.outRel) continue;
    const route = routeFromOutRel(child.outRel);
    lines.push(`- [${child.label}](${routeToUrl(route)})`);
  }
  lines.push("");
  return lines.join("\n");
}

function replaceDocCardList(body, sourceRel) {
  return body.replace(/<DocCardList(?:\s+[^>]*)?\s*\/>/g, docCardPlaceholder(sourceRel));
}

function unwrapMdxCodeBlocks(body) {
  return body.replace(/```mdx-code-block\s*\n([\s\S]*?)\n```/g, (_all, content) => content.trim());
}

function collectSidebarChildrenForDoc(docId) {
  const children = [];

  function visit(items) {
    for (const item of items || []) {
      if (typeof item === "string") continue;
      if (!item || typeof item !== "object") continue;
      if (item.type === "category") {
        const link = item.link || {};
        if (link.type === "doc" && link.id === docId) {
          children.push(...flattenNavItems(item.items || []));
        } else {
          visit(item.items || []);
        }
      }
    }
  }

  for (const [_label, sidebarId] of topSections) {
    visit(sidebars[sidebarId]);
  }
  visit(sidebars.integrationsSidebar);
  return children;
}

function flattenNavItems(items) {
  const result = [];
  for (const item of items || []) {
    if (typeof item === "string") {
      const outRel = outByDocId.get(item);
      result.push({ label: titleForOutRel(outRel, item), outRel });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    if (item.type === "doc") {
      const outRel = outByDocId.get(item.id);
      result.push({ label: item.label || titleForOutRel(outRel, item.id), outRel });
    } else if (item.type === "link") {
      const route = routeFromSidebarHref(item.href);
      if (route !== null) result.push({ label: item.label, outRel: routeToOutRel(route) });
    } else if (item.type === "category") {
      const page = categoryPageForLink(item.link, item.label, item.items);
      result.push({ label: item.label, outRel: page && page.outRel });
    } else if (item.type === "autogenerated") {
      result.push(...autogeneratedItems(item.dirName));
    }
  }
  return result.filter((item) => item.outRel);
}

function titleForOutRel(outRel, fallback) {
  if (!outRel) return fallback;
  const route = routeFromOutRel(outRel);
  return titleByRoute.get(route) || fallback;
}

function convertFaqPage(contents) {
  const { frontMatter } = splitFrontMatter(contents);
  const h1Index = contents.indexOf("# General FAQs");
  if (h1Index < 0) return null;
  const scriptStart = contents.indexOf("export const");
  const script = contents
    .slice(scriptStart, h1Index)
    .replace(/export\s+const/g, "const");
  const names = [...script.matchAll(/const\s+([A-Za-z0-9_]+)\s*=/g)].map((match) => match[1]);
  let data = {};
  try {
    data = new Function(`${script}\nreturn { ${names.join(", ")} };`)();
  } catch (error) {
    warnings.push(`Could not evaluate FAQ structured data: ${error.message}`);
  }

  const order = [
    ["Project, maintenance, and product relationship", "projectFaqs"],
    ["Setup, environments, and compliance", "setupFaqs"],
    ["Authentication and access control", "authFaqs"],
    ["Workflow basics and building blocks", "workflowFaqs"],
    ["Workers and task routing", "workerFaqs"],
    ["Running, triggering, and scheduling workflows", "runWorkflowFaqs"],
    ["Data, secrets, and configuration", "dataFaqs"],
    ["Performance, scale, and orchestration patterns", "perfFaqs"],
    ["Workflow execution control and lifecycle", "workflowExecFaqs"],
  ];
  const route = normalizeRouteFromSlug(frontMatter.slug, "faqs/general-faqs.mdx");
  const lines = [buildFrontMatter(frontMatter, route, "General FAQs").trimEnd(), "", "# General FAQs", ""];
  for (const [heading, key] of order) {
    lines.push(`## ${heading}`, "");
    for (const faq of data[key] || []) {
      lines.push(`<details class="faq-item">`);
      lines.push(`<summary>${escapeHtml(faq.question)}</summary>`);
      lines.push("");
      lines.push(escapeHtml(faq.answer));
      lines.push("");
      lines.push(`</details>`, "");
    }
  }
  return lines.join("\n");
}

function cleanMdx(body, sourceRel) {
  let output = body;
  output = unwrapMdxCodeBlocks(output);
  output = convertReactOnlySnippets(output);
  output = convertJsxStyles(output);
  output = convertTableNote(output);
  output = convertCodeBlock(output);
  output = convertAdmonitions(output);
  output = removeDocusaurusImports(output);
  output = replaceDocCardList(output, sourceRel);
  output = output.replace(/<HomePageLanding\s*\/>/g, "");
  output = output.replace(/<FAQStructuredData\s+[^>]+\/>/g, "");
  output = output.replace(/^\s*\{\/\*[\s\S]*?\*\/\}\s*$/gm, "");
  output = convertTabs(output);
  output = rewriteLinks(output, sourceRel);
  return output.replace(/\n{4,}/g, "\n\n\n").trim() + "\n";
}

function insertAfterIntro(body, addition) {
  const cleanAddition = addition.trim();
  if (!cleanAddition) return body;
  const firstLine = cleanAddition.split(/\r?\n/)[0];
  if (body.includes(firstLine)) return body;
  const match = body.match(/^(# .+\n\n[\s\S]*?\n\n)/);
  if (!match) return `${cleanAddition}\n\n${body}`;
  return body.replace(match[0], `${match[0]}${cleanAddition}\n\n`);
}

function insertBeforeHeading(body, heading, addition) {
  const cleanAddition = addition.trim();
  if (!cleanAddition) return body;
  const firstLine = cleanAddition.split(/\r?\n/)[0];
  if (body.includes(firstLine)) return body;
  const marker = `\n## ${heading}`;
  const idx = body.indexOf(marker);
  if (idx === -1) return `${body.trim()}\n\n${cleanAddition}\n`;
  return `${body.slice(0, idx).trimEnd()}\n\n${cleanAddition}\n${body.slice(idx)}`;
}

function appendBeforeNextSteps(body, addition) {
  return insertBeforeHeading(body, "Next steps", addition);
}

function enhancePositioningPage(body, route) {
  let output = body;

  const platformVariant = platformCalloutVariant(route);
  if (platformVariant) {
    output = insertAfterIntro(
      output,
      platformVariant === "concept" ? PLATFORM_CONCEPT_CALLOUT : PLATFORM_OPS_CALLOUT,
    );
  }

  if (route === "devguide/how-tos/Workflows/searching-workflows") {
    output = insertBeforeHeading(
      output,
      "Limitations and next step",
      [
        "## Orkes Conductor: searching task executions",
        "",
        "On Orkes Conductor, **Executions > Workflow** is the search described above. Clusters",
        "with task indexing enabled also have **Executions > Task**, which searches task",
        "executions directly with these filters:",
        "",
        "| Filter | Description |",
        "|---|---|",
        "| Task definition name | One or more task definition names. |",
        "| Task type | One or more task types, such as `SIMPLE` or `HTTP`. |",
        "| Task execution id | A specific task execution ID. |",
        "| Task reference name | The task's reference name in the workflow definition. |",
        "| Workflow name | Only tasks that belong to these workflow definitions. |",
        "| Status | One or more task statuses. |",
        "| Free text search | Full-text query over indexed task data. |",
        "",
        "Turn on **SQL format** to write the query directly, for example",
        "`taskType = 'HTTP' AND status = 'FAILED'`.",
        "",
        '!!! note "Task indexing is enabled per cluster"',
        "",
        "    Task indexing is off by default. If **Executions > Task** is not in the left",
        "    navigation, it is not enabled on your cluster. Contact Orkes support to turn it",
        "    on, then hard-refresh the UI.",
      ].join("\n"),
    );
  }

  if (route === "devguide/how-tos/workflow-status-events") {
    output = insertAfterIntro(
      output,
      [
        '!!! note "Open-source server mechanism"',
        "    This page configures the open-source Conductor server's workflow status",
        "    listener. On Orkes Conductor, publish workflow state changes with CDC",
        "    instead - see [Enabling CDC on Conductor Workflows](/content/developer-guides/enabling-cdc-on-conductor-workflows).",
      ].join("\n"),
    );
  }

  if (route === "devguide/integrations") {
    // Appends an Orkes-only section that links every integration landing page.
    // Throws if the OSS page changes shape so the section cannot silently land in the wrong place.
    if (!output.includes("# Integrations")) {
      throw new Error("Integrations overview page: heading not found; update the Orkes-only patch.");
    }
    const oldIntro = "They come in three kinds. Event-driven orchestration moves messages between workflows and the outside world. MCP integration connects agents to tools. A2A integration connects Conductor to agents that run elsewhere.";
    if (!output.includes(oldIntro)) {
      throw new Error("Integrations overview page: intro paragraph not found; update the Orkes-only patch.");
    }
    output = output.replace(
      oldIntro,
      () => "Event-driven orchestration moves messages between workflows and the outside world. MCP integration connects agents to tools. A2A integration connects Conductor to agents that run elsewhere. Orkes Conductor also connects to AI providers, databases, cloud platforms, and third-party apps, listed below.",
    );
    // The three OSS bullets are replaced by the single Orchestration list below.
    const ossBullets = /^- \*\*\[Event-Driven Orchestration\]\([^)]*\)\*\*:.*\n- \*\*\[MCP Integration\]\([^)]*\)\*\*:.*\n- \*\*\[A2A Integration\]\([^)]*\)\*\*:.*(?:\n|$)/m;
    if (!ossBullets.test(output)) {
      throw new Error("Integrations overview page: OSS bullet list not found; update the Orkes-only patch.");
    }
    output = output.replace(ossBullets, () => "");
    const link = (label, slug, text) => `- [${label}](/content/${slug}): ${text}`;
    output = [
      output.trimEnd(),
      "",
      "## Orchestration",
      "",
      link("Event-Driven Orchestration", "devguide/how-tos/event-bus", "Receive broker events and webhooks, publish workflow events, or signal a workflow already blocked on a Wait task."),
      link("MCP Integration", "devguide/ai/mcp-guide", "Discover and call tools over the Model Context Protocol from workflows and agents."),
      link("A2A Integration", "devguide/ai/a2a-integration", "Call an independently deployed agent as a durable workflow step over the Agent2Agent protocol, or expose your own."),
      link("API Gateway & Service Orchestration", "developer-guides/mcp-api-gateway", "Give applications and AI agents an entry point to your workflows, and let workflows call external HTTP and gRPC services."),
      link("Message Brokers", "category/integrations/message-broker", "Configure Kafka, AMQP, NATS, SQS, Azure Service Bus, GCP Pub/Sub, IBM MQ, and managed Kafka providers for event-driven workflows."),
      "",
      "## Providers",
      "",
      link("AI / LLM", "category/integrations/ai-llm", "Connect your cluster to AI and LLM providers and configure models for AI-powered workflows."),
      link("Vector Databases", "category/integrations/vector-databases", "Connect vector databases to use embeddings and retrieval in AI workflows."),
      link("Cloud Providers", "category/integrations/cloud-provider", "Connect AWS and GCP so workflows can access cloud resources such as storage buckets and files."),
      link("RDBMS", "category/integrations/rdbms", "Connect relational databases so workflows can query and manage data."),
      link("Email/Git", "category/integrations/email", "Integrate email providers and Git repositories so workflows can send emails and access files stored in source control."),
      "",
      "## Connected Apps",
      "",
      link("Productivity", "category/integrations/productivity", "Connect productivity tools to automate tasks across your workflows."),
      link("Project Management", "category/integrations/project-management", "Connect project management tools to coordinate tasks and automate team workflows."),
      link("Analytics", "category/integrations/analytics", "Connect analytics platforms to retrieve data through workflows."),
      link("CMS", "category/integrations/cms", "Connect CMS platforms to manage and publish content through workflows."),
      link("Cloud", "category/integrations/cloud", "Connect cloud platforms such as AWS Lambda, Azure Functions, and Google Cloud Functions to run and manage cloud resources from workflows."),
      link("Source Control", "category/integrations/source-control", "Connect source control platforms and repositories to workflows."),
      link("Communication", "category/integrations/communication", "Connect communication platforms to send messages and notifications from workflows."),
      link("Community", "category/integrations/community", "Connect community platforms to automate engagement and outreach."),
      link("Social Media", "category/integrations/social-media", "Connect social media platforms to manage content from workflows."),
      link("CI/CD", "category/integrations/cicd", "Connect CI/CD platforms to manage pipelines from workflows."),
      link("CRM", "category/integrations/crm", "Connect CRM platforms to manage and automate customer relationships."),
      link("Database", "category/integrations/database", "Connect database platforms to manage and automate databases."),
      link("Data Warehouse", "category/integrations/data-warehouse", "Connect data warehouse platforms to query and manage your data."),
      link("DevOps", "category/integrations/devops", "Connect DevOps platforms to manage infrastructure runs."),
      link("Storage", "category/integrations/storage", "Connect file storage platforms to manage files and folders from workflows."),
      link("Support", "category/integrations/support", "Connect customer support platforms to manage tickets and conversations from workflows."),
      link("Incident Management", "category/integrations/incident-management", "Connect incident management platforms to create and manage incidents."),
      link("Infrastructure", "category/integrations/infrastructure", "Connect infrastructure platforms to manage zones, DNS records, and serverless resources."),
      link("Marketing", "category/integrations/marketing", "Connect marketing platforms to search and manage ad campaigns from workflows."),
      link("Messaging", "category/integrations/messaging", "Connect messaging services to publish notifications and manage subscriptions."),
      link("Monitoring", "category/integrations/monitoring", "Connect monitoring platforms to manage errors, issues, and releases."),
      link("Payment", "category/integrations/payment", "Connect payment platforms to automate payment related workflows."),
      "",
    ].join("\n");
  }

  if (route === "devguide/ai/a2a-integration") {
    output = output.replace(
      "## Call a remote agent from a workflow (client)",
      [
        "## Call a remote agent from a workflow (client)",
        "",
        '!!! note "Open-source server configuration"',
        "",
        "    The `conductor.*` properties shown on this page configure the open-source",
        "    Conductor server; they are not settable on Orkes Conductor clusters.",
      ].join("\n"),
    );
  }

  if (route === "faqs/general-faqs") {
    output = output.replace(
      "This is almost always caused by running multiple Conductor server instances",
      [
        '!!! note "Open-source Conductor"',
        "",
        "    This answer applies to running the open-source Conductor server yourself.",
        "    On an Orkes Conductor cluster these server properties are not user-settable.",
        "",
        "This is almost always caused by running multiple Conductor server instances",
      ].join("\n"),
    );
    output = output.replace(
      "In Conductor 3.x, ",
      "**Open-source Conductor servers only:** in Conductor 3.x, ",
    );
    output = output.replace(
      "## How do I configure a notification when my workflow completes or fails?",
      [
        "## How do I configure a notification when my workflow completes or fails?",
        "",
        '!!! note "Orkes Conductor"',
        "",
        "    On Orkes Conductor, stream workflow state changes with CDC - see",
        "    [Enabling CDC on Conductor Workflows](/content/developer-guides/enabling-cdc-on-conductor-workflows).",
      ].join("\n"),
    );
  }

  if (route === "ai-cookbook/ai-llm-recipes") {
    output = output.replace(
      "### AI provider configuration",
      [
        "### AI provider configuration",
        "",
        '!!! note "Open-source Conductor"',
        "",
        "    The environment variables and `application.properties` below configure the",
        "    open-source Conductor server. On Orkes Conductor, add your model provider and",
        "    vector database as integrations instead - see",
        "    [Vector Database Integrations](/content/category/integrations/vector-databases).",
      ].join("\n"),
    );
  }

  if (route === "error-handling") {
    output = output.replace(
      "## Implement a Workflow Status Listener",
      [
        "## Implement a Workflow Status Listener",
        "",
        '!!! note "Open-source Conductor"',
        "",
        "    Implementing this Java interface means building the open-source Conductor",
        "    server yourself. On Orkes Conductor, stream workflow state changes with CDC",
        "    instead - see [Enabling CDC on Conductor Workflows](/content/developer-guides/enabling-cdc-on-conductor-workflows).",
      ].join("\n"),
    );
  }

  if (route === "developer-guides/scheduling-workflows") {
    // Orkes-only version note after the cronSchedules paragraph. Throws if the
    // anchor disappears so an upstream rewrite cannot silently drop it.
    const cronSchedulesAnchor = "each entry has its own `zoneId` defaulting to UTC.";
    if (!output.includes(cronSchedulesAnchor)) {
      throw new Error("Scheduling workflows page: cronSchedules anchor not found; update the Orkes-only content.");
    }
    output = output.replace(
      cronSchedulesAnchor,
      [
        cronSchedulesAnchor,
        "",
        '!!! note "Multi-cron expression support is available since v5.6.0"',
        "",
        "    On Orkes Conductor, the `cronSchedules` form is available from v5.6.0.",
      ].join("\n"),
    );
  }

  if (route === "developer-guides/metrics-and-observability") {
    // Server Metrics (OSS page) on Orkes Conductor: drop the Feature Update box,
    // correct the tags the server emits (Monitors.java), and add the
    // *_by_category meters from v5.6.4. Throws if an anchor disappears so an
    // upstream rewrite cannot silently drop the changes.
    const featureUpdateBox = /^!!! info "Feature Update"\n(?:    .*\n)+\n*/im;
    const rowFor = (name) => new RegExp(`^\\| ${name} \\|.*$`, "m");
    const rowEdits = [
      ["workflow_failure", "| workflow_failure | The number of failed workflows. | workflowName, status, ownerApp |"],
      ["workflow_start_error", "| workflow_start_error | The number of workflows that fail to start. | workflowName, ownerApp, namespace |"],
      ["workflow_running", "| workflow_running | The number of running workflows. | workflowName, version, namespace |"],
      ["task_queue_depth", "| task_queue_depth | The queue depth for pending tasks. | taskType, ownerApp, namespace |"],
    ];
    const afterRow = rowFor("task_response_timeout");
    const enableParagraph = /^To enable metrics collection to a particular monitoring system.*$/m;
    if (
      !featureUpdateBox.test(output) ||
      !enableParagraph.test(output) ||
      !afterRow.test(output) ||
      rowEdits.some(([name]) => !rowFor(name).test(output)) ||
      !output.includes("\n## Supported monitoring systems")
    ) {
      throw new Error("Server Metrics page: anchors not found; update the Orkes-only content.");
    }
    output = output.replace(featureUpdateBox, "");
    output = output.replace(
      enableParagraph,
      "To enable metrics for your cluster, [get in touch with the Orkes team](https://orkes.io/talk-to-an-expert).",
    );
    for (const [name, row] of rowEdits) {
      output = output.replace(rowFor(name), () => row);
    }
    output = output.replace(afterRow, (row) =>
      [
        row,
        "| task_created_count_by_category <span class=\"table-note\"><strong>Available since:</strong> v5.6.4 and later</span> | The number of tasks created, by task category. | taskCategory, status |",
        "| task_start_count_by_category <span class=\"table-note\"><strong>Available since:</strong> v5.6.4 and later</span> | The number of tasks started, by task category. | taskCategory, status |",
        "| task_completed_count_by_category <span class=\"table-note\"><strong>Available since:</strong> v5.6.4 and later</span> | The number of tasks that finished, by task category. | taskCategory, status |",
        "| task_completed_by_category <span class=\"table-note\"><strong>Available since:</strong> v5.6.4 and later</span> | The time taken to complete a task, by task category. | taskCategory, status |",
      ].join("\n"),
    );
    output = output.replace(
      "\n## Supported monitoring systems",
      [
        "",
        "`taskCategory` is the system task type, such as `HTTP`. Tasks that run on your own workers are reported as `SIMPLE`.",
        "",
        "",
        "## Supported monitoring systems",
      ].join("\n"),
    );
  }

  if (route === "reference-docs/system-tasks/http") {
    // Orkes-only HTTP task content: a Remote Services paragraph before the
    // parameters table, and extra parameter rows after the last OSS table row.
    // Throws if an anchor disappears so an upstream rewrite cannot silently
    // drop them.
    const connectionTimeOutRow = /^\| connectionTimeOut .*$/m;
    const readTimeOutRow = /^\| readTimeOut .*$/m;
    if (!connectionTimeOutRow.test(output) || !readTimeOutRow.test(output) || !output.includes("\n## Task parameters") || !output.includes("\n## Examples")) {
      throw new Error("HTTP task page: anchors not found; update the Orkes-only content.");
    }
    output = output.replace(
      "\n## Task parameters",
      "\nYou can reuse an HTTP service registered in [Remote Services](/content/remote-services) to populate the HTTP task's endpoint details. Global service settings and circuit breaker settings apply to HTTP tasks.\n\n## Task parameters",
    );
    // The OSS rows describe OSS defaults. On Orkes Conductor both timeouts have a
    // 60000 ms minimum from v5.6.4 (HttpClientProperties.MIN_TIMEOUT_MILLIS).
    output = output.replace(
      connectionTimeOutRow,
      "| connectionTimeOut | Integer | The connection timeout in milliseconds. From v5.6.4, the minimum is 60000; a lower value is raised to 60000. A higher value is used as set. | Optional. |",
    );
    output = output.replace(readTimeOutRow, () =>
      [
        "| readTimeOut | Integer | The read timeout in milliseconds. From v5.6.4, the minimum is 60000; a lower value is raised to 60000. A higher value is used as set. | Optional. |",
        "| hedgingConfig.maxAttempts | Integer | The maximum number of parallel requests to send. The first successful response is used, which helps reduce tail latency in remote services. Hedging makes parallel requests, so use it only for idempotent services. | Optional. |",
        "| encode | Boolean | Whether Conductor encodes the query parameters of the URI before sending the request. Set to `false` if the URI is already encoded. The default value is `true`. | Optional. |",
        '| acceptedStatusCodes <span class="table-note"><strong>Available since:</strong> v5.2.97 and later</span> | List[String] | A list of HTTP status codes or families to treat as successful. Supports exact codes such as `"404"` and family wildcards such as `"4xx"`. If not set, only 2xx responses are treated as successful. If set, only the listed codes are accepted, so add `"2xx"` explicitly to accept it as well. | Optional. |',
      ].join("\n"),
    );
    output =
      output.trimEnd() +
      [
        "",
        "",
        "### Accepting non-2xx status codes",
        "",
        "Use `acceptedStatusCodes` when your workflow should continue even if the HTTP response is not a 2xx status code.",
        "",
        "```json",
        "{",
        '  "name": "http",',
        '  "taskReferenceName": "http_ref",',
        '  "type": "HTTP",',
        '  "inputParameters": {',
        '    "uri": "https://example.com/api/resource/123",',
        '    "method": "GET",',
        '    "accept": "application/json",',
        '    "contentType": "application/json",',
        '    "acceptedStatusCodes": ["2xx", "404"]',
        "  }",
        "}",
        "```",
        "",
        'When `acceptedStatusCodes` is set, "2xx" is not automatically included. Add it explicitly if you want both 2xx and other codes to be accepted.',
        "",
      ].join("\n");
  }

  if (route === "reference-docs/system-tasks/event") {
    // The OSS provider paragraph lists OSS providers. Replace it with the
    // Orkes sink prefixes and format. Throws if the OSS wording changes.
    const providerParagraph = /^In OSS, registered provider identifiers are .*$/m;
    const introParagraph = /^`EVENT` publishes a JSON message through a registered event-queue provider\. It is the generic publishing task: .*$/m;
    if (!providerParagraph.test(output) || !introParagraph.test(output)) {
      throw new Error("Event task page: intro or provider paragraph not found; update the Orkes-only content.");
    }
    // Kafka Publish has no Orkes page, so drop the pointer to it.
    output = output.replace(introParagraph, "`EVENT` publishes a JSON message through a registered event-queue provider.");
    // Kafka example, inserted after the OSS conductor sink example.
    const walkthroughLine = /^For a practical first-use walkthrough/m;
    if (!walkthroughLine.test(output)) {
      throw new Error("Event task page: example anchor not found; update the Orkes-only content.");
    }
    output = output.replace(
      walkthroughLine,
      (line) =>
        [
          "### Publish to a Kafka topic",
          "",
          "In this example, the Event task publishes the order status to a Kafka topic. Replace `<INTEGRATION-NAME>` with the name of your Kafka integration and `<TOPIC-NAME>` with the name of the topic.",
          "",
          "```json",
          "{",
          '  "name": "publish_order_status",',
          '  "taskReferenceName": "publish_order_status",',
          '  "type": "EVENT",',
          '  "sink": "kafka:<INTEGRATION-NAME>:<TOPIC-NAME>",',
          '  "inputParameters": {',
          '    "orderId": "${workflow.input.orderId}",',
          '    "status": "READY"',
          "  },",
          '  "asyncComplete": false',
          "}",
          "```",
          "",
          "The sink is written as the message broker type, the integration name and the topic. For the other brokers, only the prefix and the destination change.",
          "",
          line,
        ].join("\n"),
    );
    output = output.replace(
      providerParagraph,
      "In Orkes Conductor, the sink format is `message-broker-type:integration-name:topic/queue-name`. The `message-broker-type` is the message broker where the payload is sent: `amqp`, `sqs`, `azure`, `kafka`, `nats`, `gcp_pubsub`, or `ibm_mq`. The `integration-name` is the name of the [message broker integration](/content/category/integrations/message-broker) added to the cluster. The `topic/queue-name` is the name of the queue or topic where the payload is sent.",
    );
  }

  if (route === "reference-docs/system-tasks/jq-transform") {
    // Orkes-only queryOutput parameter row after the last OSS table row, and a
    // secret masking note after the parameters table.
    // Throws if the anchor disappears so an upstream rewrite cannot silently
    // drop it.
    const lastParamRow = /^\| inputParameters .*$/m;
    if (!lastParamRow.test(output) || !output.includes("\n## JSON configuration")) {
      throw new Error("JSON JQ Transform page: anchors not found; update the Orkes-only content.");
    }
    output = output.replace(lastParamRow, (row) =>
      [
        row,
        '| queryOutput <span class="table-note"><strong>Available since:</strong> v5.2.72 and later</span> | String | Controls which output fields are populated. Set to `single` to return the first value in `result`, with `resultList` empty. Set to `list` to return all values in `resultList`, with `result` null. If not set, both `result` and `resultList` are populated. | Optional. |',
      ].join("\n"),
    );
    output = output.replace(
      "\n## JSON configuration",
      "\n!!! note\n    If your JSON JQ Transform expression references a workflow secret (such as `${workflow.secrets.<secret-name>}`), the resolved value is automatically masked in the task output. For details on masking behavior, see [Masking Parameters](/content/developer-guides/masking-parameters#masking-secret-references-and-secret-values).\n\n## JSON configuration",
    );
  }

  if (route === "quickstart/tasks") {
    // maxRetryDelaySeconds, backoffJitterMs and totalTimeoutSeconds are
    // accepted by the server but not implemented, so drop them from the
    // example and the list. Throws if the OSS text changes.
    for (const field of ["maxRetryDelaySeconds", "backoffJitterMs", "totalTimeoutSeconds"]) {
      const exampleLine = new RegExp(`^  "${field}": .*\\n`, "m");
      const bulletLine = new RegExp(`^- \\*\\*${field}\\*\\* .*\\n`, "m");
      if (!exampleLine.test(output) || !bulletLine.test(output)) {
        throw new Error(`Tasks page: ${field} not found; update the Orkes-only content.`);
      }
      output = output.replace(exampleLine, "").replace(bulletLine, "");
    }
  }

  if (route === "reference-docs/system-tasks/inline") {
    // Orkes supports only the graaljs evaluator. Throws if the OSS rows
    // change so an upstream rewrite cannot silently drop the patch.
    const evaluatorRow = /^\| evaluatorType .*$/m;
    const expressionRow = /^\| expression .*$/m;
    if (!evaluatorRow.test(output) || !expressionRow.test(output)) {
      throw new Error("Inline task page: parameter rows not found; update the Orkes-only content.");
    }
    output = output.replace(
      evaluatorRow,
      "| evaluatorType | String | The type of evaluator used. Supported types: `graaljs` (recommended), `javascript`, `value-param`. | Required. |",
    );
    output = output.replace(
      expressionRow,
      "| expression | String | The expression to be evaluated by the evaluator. The expression must return a value. <br/><br/> The `graaljs` evaluator uses GraalVM JavaScript and supports modern ECMAScript. The `javascript` evaluator is a legacy option. The `value-param` evaluator returns a parameter value directly. | Required. |",
    );
    output = output.replace(/"evaluatorType": "javascript"/g, '"evaluatorType": "graaljs"');
    // Orkes-only sections after the parameters table.
    if (!output.includes("\n## JSON configuration")) {
      throw new Error("Inline task page: JSON configuration heading not found; update the Orkes-only content.");
    }
    output = output.replace(
      "\n## JSON configuration",
      () => [
        "",
        "## Variable access inside expressions",
        "",
        "Every key you add to `inputParameters`, other than `expression` and `evaluatorType`, is automatically available inside your JavaScript as a property of the `$` object.",
        "",
        "For example, given:",
        "",
        "```json",
        '"inputParameters": {',
        '  "expression": "...",',
        '  "evaluatorType": "graaljs",',
        '  "value1": "${workflow.input.x}",',
        '  "value2": 42',
        "}",
        "```",
        "",
        "You can read `$.value1` and `$.value2` inside the expression. This is why custom keys appear at the same indentation level as `expression` and `evaluatorType`. They are input variables, not configuration keys.",
        "",
        "If your Inline expression references a workflow secret (such as `${workflow.secrets.<secret-name>}`), the resolved value is masked in the task output. For details on masking behavior, see [Masking Parameters](/content/developer-guides/masking-parameters#masking-secret-references-and-secret-values).",
        "",
        "## Console logging",
        "",
        "The GraalJS evaluator does not expose a built-in console object, but Orkes Conductor provides a console bridge that makes `console.log`, `console.info`, and `console.error` available inside Inline task scripts.",
        "",
        "The console bridge accepts a single string argument. To include variable values, use string concatenation.",
        "",
        "```javascript",
        "// Correct",
        "console.log('Discount value: ' + $.discount);",
        "",
        "// Incorrect - will fail",
        "console.log('Discount value:', $.discount);",
        "```",
        "",
        "The output appears in the task's execution logs.",
        "",
        "!!! note",
        "    As of v5.4.0, the `console.*` log destination is configurable. By default, logs appear in the task's execution logs in the UI, but can be redirected to server logs or discarded entirely. Contact the Orkes team to change this for your cluster.",
        "",
        "## JSON configuration",
      ].join("\n"),
    );
    // Orkes-only Retries section before JSON configuration: an Inline task is retried
    // only with a task definition, and the server applies no retry delay. On OSS
    // a script error is a terminal failure, so this is not in the shared page.
    if (!output.includes("\n## JSON configuration")) {
      throw new Error("Inline task page: JSON configuration heading not found; update the Orkes-only content.");
    }
    const retryLoopWorkflow = {
      name: "inline_retry_with_wait",
      version: 1,
      tasks: [
        {
          name: "retry_loop",
          taskReferenceName: "loop_ref",
          type: "DO_WHILE",
          inputParameters: { lastStatus: "${inline_ref.status}" },
          loopCondition:
            "if ($.loop_ref['iteration'] < 5 && $.lastStatus != 'COMPLETED') { true; } else { false; }",
          loopOver: [
            {
              name: "flaky_inline",
              taskReferenceName: "inline_ref",
              type: "INLINE",
              optional: true,
              inputParameters: {
                evaluatorType: "graaljs",
                expression: "(function () { return callExternalLogic($.input); })();",
                input: "${workflow.input.value}",
              },
            },
            {
              name: "wait_between_attempts",
              taskReferenceName: "wait_ref",
              type: "WAIT",
              inputParameters: { duration: "3 seconds" },
            },
          ],
        },
      ],
    };
    output = output.replace(
      "\n## JSON configuration",
      () => [
        "",
        "## Retries",
        "",
        "To retry an Inline task, register a task definition with the same name as the task and set `retryCount` there. Without a task definition, the task is not retried, even if `retryCount` is set on the task configuration in the workflow.",
        "",
        "Inline tasks are executed by Conductor, so retries happen immediately. The `retryDelaySeconds` and `retryLogic` settings in the task definition are not applied. To add a delay between attempts, use one of these options:",
        "",
        "* Run the logic as a Worker task (SIMPLE). Retry delays and backoff are applied to Worker tasks.",
        "* Build the retry into the workflow. Put the Inline task in a DO_WHILE loop with `optional` set to true, and after each failed attempt run a WAIT task before the next one. A failed optional task ends as COMPLETED_WITH_ERRORS. See [Retrying with a wait](#retrying-with-a-wait).",
        "",
        "## JSON configuration",
      ].join("\n"),
    );
    // Console logging example, appended after the last OSS example.
    if (!output.includes("### Formatting data")) {
      throw new Error("Inline task page: Formatting data example not found; update the Orkes-only content.");
    }
    output = output.trimEnd() + "\n" + (
      [
        "",
        "### Using console logging",
        "",
        "In this example, the Inline task validates a discount percentage and uses `console.log` to write the input and the result to the task logs.",
        "",
        "```json",
        "{",
        '  "name": "validate_discount",',
        '  "taskReferenceName": "validate_discount_ref",',
        '  "type": "INLINE",',
        '  "inputParameters": {',
        '    "evaluatorType": "graaljs",',
        '    "expression": "(function () { console.log(\'Validating discount: \' + $.discount); var isValid = $.discount >= 0 && $.discount <= 100; console.log(\'Result: \' + isValid); return isValid; })();",',
        '    "discount": "${workflow.input.discount}"',
        "  }",
        "}",
        "```",
        "",
        'If the workflow input is `{"discount": 15}`, the task output is `result: true`, and the Logs tab of the task shows two entries: `[Log] "Validating discount: 15"` and `[Log] "Result: true"`.',
        "",
        "### Retrying with a wait",
        "",
        "A failed optional Inline task ends as COMPLETED_WITH_ERRORS. This workflow runs the Inline task again after a 3 second wait until it completes, up to 5 attempts.",
        "",
        "```json",
        JSON.stringify(retryLoopWorkflow, null, 2),
        "```",
      ].join("\n")
    ) + "\n";
  }

  if (route === "reference-docs/system-tasks/jdbc") {
    const integrationLink =
      "[Relational Database integration](/content/integrations/rdbms/relational-database)";
    // Throws if an anchor disappears so an upstream rewrite cannot silently drop this.
    if (
      !/^\| connectionId .*\n/m.test(output) ||
      !/^\| integrationName .*$/m.test(output) ||
      !/^\| expectedUpdateCount .*$/m.test(output) ||
      !/## Connection configuration[\s\S]*?(?=## Execution)/.test(output) ||
      !output.includes("The `connectionId` doesn't match any configured instance.")
    ) {
      throw new Error("JDBC task page: anchors not found; update the Orkes-only patch.");
    }
    output = output.replace(/^\| connectionId .*\n/m, "");
    output = output.replace(
      /"connectionId": "mysql-prod"/g,
      '"integrationName": "postgres-prod"',
    );
    output = output.replace(
      /"connectionId": "postgres-analytics"/g,
      '"integrationName": "postgres-analytics"',
    );
    output = output.replace(
      "The `connectionId` doesn't match any configured instance.",
      "The `integrationName` doesn't match any configured integration.",
    );
    output = output.replace(
      /^\| integrationName .*$/m,
      `| integrationName | String | The name of the configured ${integrationLink}. | Required. |`,
    );
    output = output.replace(
      /^\| expectedUpdateCount .*$/m,
      "| expectedUpdateCount | Integer | For `UPDATE` type only. The number of rows the statement is expected to change. If the actual count is different, the transaction is rolled back and the task fails. Must be greater than 0. If not set, or set to 0, the update count is not checked. | Optional. |",
    );
    output = output.replace(/## Connection configuration[\s\S]*?(?=## Execution)/, "");
  }

  if (route === "documentation/configuration/workflowdef/operators/exclusive-join-task") {
    // Orkes-verified corrections to the OSS wording: joinOn is evaluated in list order,
    // the output is the joined task's output, the default list applies whenever the
    // picked task has not completed, and the join waits indefinitely if nothing ran.
    // Throws if an anchor disappears so an upstream rewrite cannot silently drop it.
    const intro =
      "`EXCLUSIVE_JOIN` waits for the first task among `joinOn` to complete, rather than waiting for every branch as `JOIN` does. It is useful for race or fallback patterns.";
    const defaultRow =
      "| `defaultExclusiveJoinTask` | No | Fallback task-reference list used when no listed task is selected. |";
    const afterExample = "\n\nThe mapper passes `joinOn`";
    if (!output.includes(intro) || !output.includes(defaultRow) || !output.includes(afterExample)) {
      throw new Error("Exclusive Join page: anchors not found; update the Orkes-only content.");
    }
    output = output.replace(
      intro,
      () =>
        "`EXCLUSIVE_JOIN` waits for one task from `joinOn` to complete, rather than waiting for every branch as `JOIN` does. It checks `joinOn` in the order listed and joins on the first task that was scheduled and not skipped. It is useful for rejoining the branches of a Switch, or for fallback patterns.\n\nThe output of `EXCLUSIVE_JOIN` is the output of the task it joined on.",
    );
    output = output.replace(
      defaultRow,
      () =>
        "| `defaultExclusiveJoinTask` | No | Task reference names to join on instead when the task picked from `joinOn` has not completed. |",
    );
    output = output.replace(
      afterExample,
      () =>
        "\n\nIf none of the tasks in `joinOn` ran and no default task ran either, `EXCLUSIVE_JOIN` stays in progress and the workflow does not continue.\n\nThe mapper passes `joinOn`",
    );
  }

  if (route === "reference-docs/operators/wait") {
    // Orkes-only yield parameter, added after the last OSS table row (until).
    // Throws if the anchor disappears so an upstream rewrite cannot silently drop it.
    const untilRow = /^\| until .*$/m;
    if (!untilRow.test(output) || !output.includes("\n## JSON configuration") || !output.includes("\n## Examples") || !output.includes("\n## Overriding the Wait task")) {
      throw new Error("Wait page: anchors not found; update the Orkes-only patch.");
    }
    const oldIntro =
      "The Wait task (`WAIT`) is used to pause the workflow until a certain duration or timestamp. It is a a no-op task that will remain IN_PROGRESS until the configured time has passed, at which point it will be marked as COMPLETED.";
    if (!output.includes(oldIntro)) {
      throw new Error("Wait page: intro paragraph not found; update the Orkes-only patch.");
    }
    output = output.replace(
      oldIntro,
      () =>
        "The Wait task (`WAIT`) is used to pause the workflow until a certain duration, until a timestamp, or until an external signal is received. It is a no-op task that remains IN_PROGRESS until the configured time has passed or the task is completed externally, at which point it is marked as COMPLETED.",
    );
    output = output.replace(untilRow, (row) =>
      [
        row,
        '| yield <span class="table-note"><strong>Available since:</strong> v5.2.95 and later</span> | Boolean | When set to `true`, the [synchronous API](/content/reference-docs/api/workflow/synchronous-workflow-execution) returns immediately instead of holding the HTTP connection open until the Wait task completes or `waitForSeconds` is reached. The duration timer still runs in the background, and the workflow is not skipped. The default value is `false`. | Optional. |',
      ].join("\n"),
    );
    output = output.replace(
      "\n## JSON configuration",
      "\n!!! note \"When to use `yield: true`\"\n    If you are [executing a workflow synchronously](/content/reference-docs/api/workflow/synchronous-workflow-execution) or [sending a signal to a running task synchronously](/content/reference-docs/api/task/signal-running-task-synchronously), and the next task is a long-running WAIT with a duration (for example, 1 hour), your HTTP client would normally be blocked until the Wait task completes or `waitForSeconds` is reached. Set `yield: true` to receive an immediate response while the WAIT continues running in the background.\n\n## JSON configuration",
    );
    output = output.replace(
      "\n## Examples",
      [
        "",
        "### Using signal",
        "",
        "```json",
        "{",
        '  "name": "wait",',
        '  "taskReferenceName": "wait_ref",',
        '  "type": "WAIT",',
        '  "inputParameters": {',
        "  }",
        "}",
        "```",
        "",
        "## Examples",
      ].join("\n"),
    );
    output = output.replace(
      "\n## Overriding the Wait task",
      [
        "",
        "### Using `yield: true` with a duration wait",
        "",
        "This example configures a Wait task to pause execution for 1 hour while allowing the synchronous API to return immediately.",
        "",
        "```json",
        "{",
        '  "name": "wait",',
        '  "taskReferenceName": "wait_ref",',
        '  "type": "WAIT",',
        '  "inputParameters": {',
        '    "duration": "1 hour",',
        '    "yield": true',
        "  }",
        "}",
        "```",
        "",
        "When the workflow reaches this task, the 1-hour timer starts in the background. If you are [executing the workflow synchronously](/content/reference-docs/api/workflow/synchronous-workflow-execution) or [sending a signal to a running task synchronously](/content/reference-docs/api/task/signal-running-task-synchronously), the response is returned immediately instead of holding the HTTP connection open until `waitForSeconds` is reached.",
        "",
        "## Overriding the Wait task",
      ].join("\n"),
    );
  }

  if (route === "reference-docs/operators/set-variable") {
    // The OSS payload-size check (256KB) lives in the OSS SetVariable class, which Orkes
    // excludes in favor of OrkesSetVariable, so the limit does not apply on Orkes.
    // Throws if the anchor disappears so an upstream rewrite cannot silently drop this.
    const payloadBullet = /^\* \*\*Payload limit\*\*.*\n/m;
    if (!payloadBullet.test(output)) {
      throw new Error("Set Variable page: payload limit bullet not found; update the Orkes-only patch.");
    }
    output = output.replace(payloadBullet, "");
    output = output.replace("Here are some limitation when using", "Here is a limitation when using");
  }

  if (route === "reference-docs/operators/terminate") {
    // Clarifies the output shape: an object workflowOutput is returned as is, any other
    // type is wrapped under `output`. Also notes that the failure workflow runs for TERMINATED
    // as well as FAILED. Throws if an anchor disappears after an upstream rewrite.
    const failureAnchor = "For FAILED workflows, this reason is passed to any configured `failureWorkflow`.";
    if (!output.includes(failureAnchor)) {
      throw new Error("Terminate page: failureWorkflow sentence not found; update the patch.");
    }
    output = output.replace(
      failureAnchor,
      "For FAILED or TERMINATED workflows, this reason is passed to any configured `failureWorkflow`.",
    );
    const outputAnchor = "as defined in `workflowOutput`.";
    if (!output.includes(outputAnchor)) {
      throw new Error("Terminate page: output row anchor not found; update the patch.");
    }
    output = output.replace(
      outputAnchor,
      () =>
        outputAnchor +
        " If `workflowOutput` is an object, its keys become the output. For any other type, such as a string, number, or array, the value is returned under the `output` key.",
    );
  }

  if (route === "reference-docs/operators/switch") {
    // Adds the Orkes-only console bridge section before the Output section, and a sentence on
    // referencing selectedCase after the Output table.
    // Throws if the anchor disappears so an upstream rewrite cannot silently drop this.
    const outputHeading = /^## Output$/m;
    if (!outputHeading.test(output)) {
      throw new Error("Switch page: Output heading not found; update the Orkes-only patch.");
    }
    output = output.replace(outputHeading, (match) =>
      [
        "## Console logging",
        "",
        "When using the JavaScript evaluator, Orkes Conductor provides a console bridge that makes `console.log`, `console.info`, and `console.error` available inside the expression. The messages are written to the task's Logs tab.",
        "",
        "The console bridge accepts a single string argument. To include variable values, use string concatenation, for example `console.log('Status: ' + $.status)`.",
        "",
        match,
      ].join("\n"),
    );
    // Output access sentence, added after the Output table.
    const selectedCaseRow = /^\| selectedCase \|.*$/m;
    if (!selectedCaseRow.test(output)) {
      throw new Error("Switch page: selectedCase output row not found; update the Orkes-only patch.");
    }
    output = output.replace(selectedCaseRow, (match) =>
      [
        match,
        "",
        "You can access the output of the Switch task in subsequent tasks using `${switchTaskName.output.selectedCase}`, replacing `switchTaskName` with the task reference name.",
      ].join("\n"),
    );
  }

  if (route === "reference-docs/operators/fork-join") {
    // The OSS example forks three branches but its Join waits on only two, so the next task
    // can start before the HTTP branch finishes (tested on content-team v5.5.6).
    // Throws if the anchor disappears so an upstream rewrite cannot silently drop this.
    const joinOnAnchor = '"email_notification_ref",\n      "sms_notification_ref"\n    ]';
    if (!output.includes(joinOnAnchor)) {
      throw new Error("Fork page: example joinOn list not found; update the Orkes-only patch.");
    }
    output = output.replace(
      joinOnAnchor,
      () => '"email_notification_ref",\n      "sms_notification_ref",\n      "http_notification_ref"\n    ]',
    );
  }

  if (route === "reference-docs/operators/join") {
    // Orkes-only join script: expression + evaluatorType. The script runs only when both are set;
    // expression alone is ignored (tested on content-team v5.5.6). Text adapted from the old
    // Enterprise page. Throws if an anchor disappears so an upstream rewrite cannot drop this.
    const replaceOnce = (pattern, replacement, label) => {
      const found = typeof pattern === "string" ? output.includes(pattern) : pattern.test(output);
      if (!found) {
        throw new Error(`Join page: ${label} not found; update the Orkes-only patch.`);
      }
      output = output.replace(pattern, () => replacement);
    };
    const joinOnRow = /^\| joinOn +\|.*\n/m;
    if (!joinOnRow.test(output)) {
      throw new Error("Join page: joinOn row not found; update the Orkes-only patch.");
    }
    output = output.replace(
      joinOnRow,
      (row) =>
        row +
        "| expression | String | The join script, which controls how the Join task completes if specified. | Optional. |\n" +
        "| evaluatorType | String | The language of the join script. Use `graaljs`, `js`, or `javascript`. The join script runs only when both `evaluatorType` and `expression` are set. | Optional. |\n",
    );
    // Switch note from the old Enterprise page; both halves tested on content-team v5.5.6
    // (runs ca116ecd and caf21d92).
    replaceOnce(
      "\n## JSON configuration\n",
      [
        "",
        "When a Join task is used after a Switch task, the Join task can complete when the Switch task completes, even if the tasks within the switch branches have not finished. To handle this, add a task such as Set Variable at the end of the outermost Switch task and configure the Join task to join on that task. This ensures the Join task waits until all switch branch execution is complete before the workflow continues.",
        "",
        "## JSON configuration",
        "",
      ].join("\n"),
      "Switch note anchor",
    );
    replaceOnce(
      "\n## JSON configuration\n",
      [
        "",
        "## Join script configuration",
        "",
        "A join script is optional and allows custom control over when the Join task completes. Script parameters can be passed through the Join task's input parameters. For predictable behavior, tasks referenced by the join script should be marked as optional.",
        "",
        "Example join script:",
        "",
        "```javascript",
        "(function(){",
        "  let results = {};",
        "  let pendingJoinsFound = false;",
        "  // $.joinOn is an array of task reference name strings, as configured in joinOn.",
        "  // $[element] is the task data object for that reference, containing status and output.",
        "  if($.joinOn){",
        "    $.joinOn.forEach((element)=>{",
        "      if($[element] && !['COMPLETED', 'COMPLETED_WITH_ERRORS'].includes($[element].status)){",
        "        results[element] = $[element].status;",
        "        pendingJoinsFound = true;",
        "      }",
        "    });",
        "    if(pendingJoinsFound){",
        "      return {",
        '        "status":"IN_PROGRESS",',
        '        "reasonForIncompletion":"Pending",',
        '        "outputData":{',
        '          "scriptResults": results',
        "        }",
        "      };",
        "    }",
        "    return true;",
        "  }",
        "})();",
        "```",
        "",
        "In the example script, `$.joinOn` is an array of task reference name strings, matching the `joinOn` configuration. For each reference name, `$[element]` provides the corresponding task data object, including its status and output. The script checks whether each task to be joined has finished, meaning its status is COMPLETED or COMPLETED_WITH_ERRORS. An optional task that fails finishes with COMPLETED_WITH_ERRORS. If any task is still pending, the script returns the IN_PROGRESS status and the Join task keeps waiting. The example script can be modified to suit your use case.",
        "",
        "## JSON configuration",
        "",
      ].join("\n"),
      "JSON configuration heading",
    );
    replaceOnce(
      '  "joinOn": [\n    // List of task reference names that the join should wait for\n  ]\n}',
      '  "joinOn": [\n    // List of task reference names that the join should wait for\n  ],\n  "evaluatorType": "graaljs",\n  "expression": ""\n}',
      "static fork JSON block",
    );
    // Join script example adapted from the old Enterprise page, with evaluatorType added (the script
    // is ignored without it). Tested on content-team v5.5.6, runs 2bbd7075 (with evaluatorType) and
    // 2ae0a3ce (without: script ignored).
    if (!output.includes("### Ignoring one fork")) {
      throw new Error("Join page: Ignoring one fork example not found; update the Orkes-only patch.");
    }
    const joinScript = [
      "(function(){",
      "  let pending = false;",
      "  let results = {};",
      "",
      "  $.joinOn.forEach((ref) => {",
      "    if ($[ref] && !['COMPLETED', 'COMPLETED_WITH_ERRORS'].includes($[ref].status)) {",
      "      pending = true;",
      "      results[ref] = $[ref].status;",
      "    }",
      "  });",
      "",
      "  if (pending) {",
      "    return {",
      "      status: 'IN_PROGRESS',",
      "      reasonForIncompletion: 'Waiting for forked tasks',",
      "      outputData: {",
      "        pendingTasks: results",
      "      }",
      "    };",
      "  }",
      "",
      "  return true;",
      "})();",
    ].join("\n");
    const joinScriptTasks = [
      {
        name: "fork_tasks",
        taskReferenceName: "fork_tasks_ref",
        inputParameters: {},
        type: "FORK_JOIN",
        forkTasks: [
          [
            {
              name: "wait_short",
              taskReferenceName: "wait_short_ref",
              inputParameters: { duration: "5 seconds" },
              type: "WAIT",
              optional: true,
            },
          ],
          [
            {
              name: "wait_long",
              taskReferenceName: "wait_long_ref",
              inputParameters: { duration: "30 seconds" },
              type: "WAIT",
              optional: true,
            },
          ],
        ],
      },
      {
        name: "join_with_script",
        taskReferenceName: "join_with_script_ref",
        inputParameters: {},
        type: "JOIN",
        joinOn: ["wait_short_ref", "wait_long_ref"],
        evaluatorType: "graaljs",
        expression: joinScript,
      },
    ];
    output =
      output.replace(/\s*$/, "\n") +
      [
        "",
        "### Using a join script",
        "",
        "In this example, a Fork task runs two branches in parallel. One branch waits for 5 seconds and the other waits for 30 seconds. Both Wait tasks are marked as `optional`. The Join task uses a join script to control when the workflow can proceed, by explicitly checking the status of the forked tasks.",
        "",
        "```json",
        JSON.stringify(joinScriptTasks, null, 2),
        "```",
        "",
        "The join script is:",
        "",
        "```javascript",
        joinScript,
        "```",
        "",
        "This script completes the Join task only when all the forked tasks have finished, either COMPLETED or COMPLETED_WITH_ERRORS for an optional task that failed. If any forked task is still pending, the script returns the IN_PROGRESS status and the Join task keeps waiting.",
        "",
        "When the workflow runs:",
        "",
        "1. The branch with the 5 second Wait task (`wait_short`) completes first.",
        "2. The Join task stays IN_PROGRESS while the 30 second Wait task is still running.",
        "3. After the 30 second Wait task completes, the join script returns true and the Join task completes.",
        "",
      ].join("\n");
    // With a script the output holds the full task data of each joined task, not just its output
    // (tested on content-team v5.5.6, runs e5df7148 and 3e557864).
    replaceOnce(
      "\n## Examples\n",
      [
        "",
        "### With a join script",
        "",
        "If a join script is used, the Join task output is different. It contains `joinOn`, the list of task reference names being joined, and under each reference name the full task data of that task (such as its status, input, and output), not only its output. Any `outputData` returned by the script is also added to the Join task output.",
        "",
        "```json",
        "{",
        '  "joinOn": [',
        '    "taskReferenceName",',
        '    "anotherTaskReferenceName"',
        "  ],",
        '  "taskReferenceName": {',
        '    "referenceTaskName": "taskReferenceName",',
        '    "taskType": "SIMPLE",',
        '    "status": "COMPLETED",',
        '    "input": {},',
        '    "output": {',
        '      "outputKey": "outputValue"',
        "    }",
        "  },",
        '  "anotherTaskReferenceName": {',
        '    "referenceTaskName": "anotherTaskReferenceName",',
        '    "taskType": "SIMPLE",',
        '    "status": "COMPLETED",',
        '    "input": {},',
        '    "output": {',
        '      "outputKey": "outputValue"',
        "    }",
        "  }",
        "}",
        "```",
        "",
        "## Examples",
        "",
      ].join("\n"),
      "Examples heading",
    );
  }

  if (route === "reference-docs/operators/dynamic-fork") {
    // On Orkes, forkTaskName (or forkTaskWorkflow) is required with forkTaskInputs: saving a
    // workflow with only forkTaskType is rejected by server validation (tested on content-team
    // v5.5.6 via CLI and POST /api/metadata/workflow). forkTaskType is optional; it defaults to the
    // system task type named by forkTaskName, otherwise SIMPLE.
    // Throws if an anchor disappears so an upstream rewrite cannot silently drop this.
    const replaceOnce = (pattern, replacement, label) => {
      const found = typeof pattern === "string" ? output.includes(pattern) : pattern.test(output);
      if (!found) {
        throw new Error(`Dynamic Fork page: ${label} not found; update the Orkes-only patch.`);
      }
      output = output.replace(pattern, () => replacement);
    };
    replaceOnce(
      "Use `forkTaskType` and `forkTaskInputs` for any task type",
      "Use `forkTaskName` and `forkTaskInputs` for any task type",
      "intro bullet",
    );
    replaceOnce(
      /^\| forkTaskType +\|.*$/m,
      '| forkTaskType | String (enum) | The type of task that will be executed in each fork. For example, "HTTP", or "SIMPLE". If omitted, the type is taken from `forkTaskName` when it is a system task type such as HTTP, otherwise SIMPLE. | Optional. |',
      "forkTaskType row",
    );
    replaceOnce(
      /^\| forkTaskName\s+\|.*$/m,
      "| forkTaskName | String | The name of the task that will be executed in each fork. For a system task, use the task type, for example HTTP. | Required. |",
      "forkTaskName row",
    );
    replaceOnce(
      '"inputParameters": {\n    "forkTaskType": "HTTP",',
      '"inputParameters": {\n    "forkTaskName": "",\n    "forkTaskType": "HTTP",',
      "JSON configuration block",
    );
    // When forkTaskInputs is a list it takes precedence over dynamicForkTasksParam (tested on
    // content-team v5.5.6).
    replaceOnce(
      "When using `forkTaskInputs` with `forkTaskType` (or `forkTaskWorkflow`), the `dynamicForkTasksParam` and `dynamicForkTasksInputParamName` fields are not required.",
      "When using `forkTaskInputs` with `forkTaskName` (or `forkTaskWorkflow`), the `dynamicForkTasksParam` and `dynamicForkTasksInputParamName` fields are not required. If they are also present in the task, `forkTaskInputs` takes precedence and they are ignored.",
      "Worker example note",
    );
    replaceOnce(
      '        "forkTaskType": "HTTP",\n        "forkTaskInputs": [\n          {\n            "http_request"',
      '        "forkTaskName": "HTTP",\n        "forkTaskType": "HTTP",\n        "forkTaskInputs": [\n          {\n            "http_request"',
      "HTTP task example",
    );
    // __index and the `input` wrapper are OSS behavior that the OSS page never documents; text is
    // adapted from the old Enterprise page, placed after the Worker task example.
    replaceOnce(
      '"output": "${join_task_ref.output}"\n  },\n  "schemaVersion": 2,\n  "ownerEmail": "example@email.com"\n}\n```\n',
      [
        '"output": "${join_task_ref.output}"\n  },\n  "schemaVersion": 2,\n  "ownerEmail": "example@email.com"\n}\n```\n',
        "During execution, Conductor adds a parameter called `__index` to each `forkTaskInputs` element. It holds the position of the element in the source array, starting at 0. For example, if the third element of `forkTaskInputs` is an object with `fruit` set to \"kiwi\" and `inventoryNo` set to 3, the forked task receives this input:",
        "",
        "```json",
        "{",
        '  "fruit": "kiwi",',
        '  "inventoryNo": 3,',
        '  "__index": 2',
        "}",
        "```",
        "",
        'If `forkTaskInputs` contains plain values, for example ["apple", "orange", "kiwi"], Conductor sets each value in a parameter called `input` and still adds `__index`. The first fork receives this input:',
        "",
        "```json",
        "{",
        '  "input": "apple",',
        '  "__index": 0',
        "}",
        "```",
        "",
      ].join("\n"),
      "Worker task example end",
    );
  }

  if (route === "reference-docs/operators/do-while") {
    // On Orkes, `items` is read from inputParameters (a top-level `items` is ignored) and the
    // current item is exposed as output.item; loopItem and loopIndex do not exist.
    // Throws if an anchor disappears so an upstream rewrite cannot silently drop this.
    const replaceOnce = (pattern, replacement, label) => {
      const found = typeof pattern === "string" ? output.includes(pattern) : pattern.test(output);
      if (!found) {
        throw new Error(`Do While page: ${label} not found; update the Orkes-only patch.`);
      }
      output = output.replace(pattern, () => replacement);
    };
    // loopCondition is required on Orkes even for list iteration (a save without it is rejected).
    replaceOnce(
      "When using `items` for list iteration, this is optional. | Required (for counter-based iteration). <br/>Optional (for list iteration). |",
      "When using `items` for list iteration, the condition does not stop the loop, but this parameter must still be set. | Required. |",
      "loopCondition row",
    );
    // The OSS "Orkes Conductor compatibility" section (_items alias) is OSS migration text; the
    // Orkes code reads only `items`.
    replaceOnce(
      /^## Orkes Conductor compatibility\n[\s\S]*?recommended approach for new workflows\.\n\n/m,
      "",
      "Orkes Conductor compatibility section",
    );
    // The OSS Nashorn claim does not hold on Orkes: the default evaluator runs on GraalJS
    // (ES6 supported, no Nashorn globals), and value-param conditions are an input key, not JS.
    replaceOnce(
      "This is a JavaScript expression, evaluated using the Nashorn engine.",
      "The expression format depends on the evaluator type. For the `value-param` evaluator, the expression is the input parameter key. Otherwise, it is an ES6-compatible JavaScript expression.",
      "Nashorn sentence",
    );
    // Script expression section (graaljs syntax, boolean return requirement), before JSON configuration.
    replaceOnce(
      /^## JSON configuration$/m,
      [
        "### Script expression",
        "",
        "When using the `graaljs` evaluator, the `loopCondition` can be written as an ES6-compatible JavaScript function:",
        "",
        "```javascript",
        "(function () {",
        "  // statements",
        "})();",
        "```",
        "",
        "Or:",
        "",
        "```javascript",
        "(() => {",
        "  // statements",
        "})();",
        "```",
        "",
        "The expression must return a boolean value. If it returns any other type, such as a number or a string, the Do While task stays in progress and the workflow does not continue. To reference other input parameters or task outputs in the script, use the `$` prefix, for example `$.do_while_ref['iteration']`.",
        "",
        "### Console logging",
        "",
        "When using the `graaljs` evaluator, you can use `console.log`, `console.info`, and `console.error` inside the `loopCondition` script for debugging. The output appears in the Do While task's Logs tab. The console bridge accepts a single string argument. To include variable values, use string concatenation. For example:",
        "",
        "```json",
        "{",
        '  "name": "do_while",',
        '  "taskReferenceName": "do_while_ref",',
        '  "type": "DO_WHILE",',
        '  "evaluatorType": "graaljs",',
        '  "inputParameters": {',
        '    "number": 3,',
        '    "iteration": "${do_while_ref.output.iteration}"',
        "  },",
        '  "loopCondition": "(function () { console.log(\'Iteration: \' + $.iteration + \', limit: \' + $.number); return $.iteration < $.number; })();",',
        '  "loopOver": [',
        "    {",
        '      "name": "http",',
        '      "taskReferenceName": "http_ref",',
        '      "type": "HTTP",',
        '      "inputParameters": {',
        '        "uri": "https://api.example.com/status",',
        '        "method": "GET"',
        "      }",
        "    }",
        "  ]",
        "}",
        "```",
        "",
        "Console logging is available only when `evaluatorType` is set to `graaljs`. If `evaluatorType` is not set, `console` is not defined and the task fails.",
        "",
        "## JSON configuration",
      ].join("\n"),
      "JSON configuration heading",
    );
    // With captureOutput false no per-iteration map is created, so the sentence needs "By default".
    replaceOnce(
      "In addition, a map will be created for each iteration, keyed by its iteration number (e.g., 1, 2, 3), and will contain the task outputs for all of the `loopOver` tasks.",
      "By default, a map is created for each iteration, keyed by its iteration number (e.g., 1, 2, 3), and contains the task outputs for all of the `loopOver` tasks.",
      "per-iteration map sentence",
    );
    // Downstream references to loop output (tested on Orkes), placed before Execution.
    replaceOnce(
      /^## Execution$/m,
      [
        "### Using loop output in downstream tasks",
        "",
        "After the Do While task completes, a downstream task can read the output of a loop task in two ways.",
        "",
        "**Last iteration:** use the loop task's reference name without the iteration suffix. For example, `${task_ref.output.someField}` returns the value from the last iteration.",
        "",
        "**Specific iteration:** use the Do While task's output, keyed by iteration number. For example, `${do_while_ref.output['2'].task_ref.someField}` returns the value from iteration 2. Replace `do_while_ref` with the Do While task's reference name, `2` with the iteration number, and `task_ref` with the loop task's reference name.",
        "",
        "If `keepLastN` is set, only the last n iterations are available, and a reference to an earlier iteration returns `null`.",
        "",
        "## Execution",
      ].join("\n"),
      "Execution heading",
    );
    // loopCondition evaluation errors fail the workflow with the script error as the reason.
    replaceOnce(
      "and upon retry, the iteration number will restart from 1.",
      "and upon retry, the iteration number will restart from 1. If an exception occurs while evaluating the `loopCondition`, the workflow fails and the reason for incompletion contains the script error.",
      "Execution failure sentence",
    );
    // Task parameters table: drop the top-level items row.
    replaceOnce(/^\| items +\| String .*\n/m, "", "items task parameter row");
    // Task parameters table: add evaluatorType before loopCondition.
    replaceOnce(
      /^\| loopCondition /m,
      "| evaluatorType | String | The type of evaluator used. Supported types:<ul><li>`value-param`: Evaluates a boolean input parameter in the Do While task.</li><li>`graaljs`: Evaluates JavaScript expressions and computes the value. Allows you to use ES6-compatible JavaScript.</li></ul>If not specified, defaults to a built-in JavaScript evaluator. | Optional. |\n| loopCondition ",
      "loopCondition row for evaluatorType",
    );
    // keepLastN: Orkes treats values below 2 as 2.
    replaceOnce("Minimum value: 1.", "Minimum value: 2. Lower values are treated as 2.", "keepLastN minimum");
    // Input parameters table: add items after keepLastN.
    const keepLastNRow = output.match(/^\| keepLastN .*$/m);
    if (!keepLastNRow) {
      throw new Error("Do While page: keepLastN row not found; update the Orkes-only patch.");
    }
    output = output.replace(
      keepLastNRow[0],
      () =>
        keepLastNRow[0] +
        "\n| items | List | An array of items to iterate over in the loop. The number of iterations equals the list size, and no loop condition is needed to stop the loop. The current item is available in each iteration as `${do_while_ref.output.item}`. If `items` is an empty list, the Do While task completes without executing the loop tasks. | Optional. |\n| captureOutput <span class=\"table-note\"><strong>Available since:</strong> v5.3.0 and later</span> | Boolean | Whether to capture and store per-iteration task outputs in the Do While task's output. Defaults to `true`. When set to `false`, iteration outputs are not aggregated and only `iteration` (and `item`, if applicable) is returned. Useful for large loops where storing every iteration's output would cause memory or performance issues. | Optional. |",
    );
    // Output table: replace loopItem and loopIndex with item.
    replaceOnce(
      /^\| loopItem \|.*\n/m,
      "| item | Any | (If `items` is used as an input parameter) The value of the last item in the `items` array. |\n",
      "loopItem output row",
    );
    replaceOnce(/^\| loopIndex \|.*\n/m, "", "loopIndex output row");
    // JSON configuration, list iteration block.
    replaceOnce(
      '  "items": "${workflow.input.myList}",\n',
      '  "loopCondition": "false",\n  "inputParameters": {\n    "items": "${workflow.input.myList}"\n  },\n',
      "configuration items line",
    );
    replaceOnce(
      '        "item": "${do_while_ref.output.loopItem}",\n        "index": "${do_while_ref.output.loopIndex}"\n',
      '        "item": "${do_while_ref.output.item}"\n',
      "configuration loopItem references",
    );
    // Examples, list iteration (simplified approach).
    replaceOnce(
      '  "items": "${workflow.input.itemList}",\n',
      '  "loopCondition": "false",\n  "inputParameters": {\n    "items": "${workflow.input.itemList}"\n  },\n',
      "example items line",
    );
    replaceOnce(
      '            "item": "${process_items_ref.output.loopItem}",\n            "index": "${process_items_ref.output.loopIndex}"\n',
      '            "item": "${process_items_ref.output.item}"\n',
      "example loopItem references",
    );
    replaceOnce(
      /^- `loopItem` contains.*\n- `loopIndex` contains.*\n- No `loopCondition` needed.*\n/m,
      "- `item` contains the current item (for example, the first iteration gets `itemList[0]`)\n",
      "example bullets",
    );
    // A loopCondition cannot stop a list loop early on Orkes (the loop runs while the iteration
    // is below the list size OR the condition is true), so drop the early-termination example.
    replaceOnce(
      /\*\*Optional condition with list iteration:\*\*[\s\S]*?This loop will stop either[^\n]*\n\n/,
      "",
      "optional condition example",
    );
    replaceOnce(
      "- If the input list is empty (`[]`), the Do While task completes immediately without executing loop tasks\n",
      "- If the input list is empty (`[]`), the Do While task completes immediately without executing loop tasks\n- The loop runs once for each item. A `loopCondition` cannot stop it early.\n",
      "empty list bullet",
    );
  }

  if (route === "reference-docs/operators/start-workflow") {
    // Replaces the single OSS startWorkflow row (which defers to the OSS API page) with one row
    // per startWorkflow field, including the Orkes idempotency fields.
    // Throws if the anchor disappears so an upstream rewrite cannot silently drop this.
    const startWorkflowRow = /^\| startWorkflow .*$/m;
    if (!startWorkflowRow.test(output)) {
      throw new Error("Start Workflow page: startWorkflow row not found; update the Orkes-only patch.");
    }
    output = output.replace(startWorkflowRow, () =>
      [
        "| startWorkflow | Map[String, Any] | A map that includes the requested workflow’s configuration, such as the name and version. | Required. |",
        "| startWorkflow.name | String | The name of the workflow to be executed. This workflow should have a pre-existing definition in Conductor. | Required. |",
        "| startWorkflow.version | Integer | The version of the workflow to be executed. If not set, the latest version is used. | Optional. |",
        "| startWorkflow.correlationId | String | A unique identifier for the workflow execution, used to correlate the current workflow instance with other workflows. If not set, the started workflow uses the correlation ID of the current workflow. | Optional. |",
        "| startWorkflow.idempotencyKey | String | A unique, user-generated key to prevent duplicate workflow executions. Idempotency data is retained for the life of the workflow execution. | Optional. |",
        "| startWorkflow.idempotencyStrategy | String | The idempotency strategy for handling duplicate requests. Supported values:<ul><li>`RETURN_EXISTING`: Return the `workflowId` of the workflow instance with the same idempotency key.</li><li>`FAIL`: Start a new workflow instance only if there are no workflow executions with the same idempotency key.</li><li>`FAIL_ON_RUNNING`: Start a new workflow instance only if there are no RUNNING or PAUSED workflows with the same idempotency key. Completed workflows can run again.</li></ul> | Optional. If `idempotencyKey` is set and no strategy is given, `FAIL` is used. |",
        "| startWorkflow.input | Map[String, Any] | Defines the input parameters for the workflow being started. These values are passed directly to the invoked workflow. | Optional. |",
      ].join("\n"),
    );
  }

  if (route === "reference-docs/operators/dynamic") {
    // Adds Sub Workflow support (intro, configuration section, config example) from the Orkes page.
    // Throws if an anchor disappears so an upstream rewrite cannot silently drop this.
    const introSentence =
      "The Dynamic task accepts as input the name of a task, which can be a system task or a Worker task (`SIMPLE`) registered on Conductor.";
    if (!output.includes(introSentence)) {
      throw new Error("Dynamic page: intro sentence not found; update the Orkes-only patch.");
    }
    output = output.replace(
      introSentence,
      () => "The Dynamic task accepts as input the name of a task, which can be a system task, a Sub Workflow task, or a Worker task registered on Conductor.",
    );

    const jsonConfigHeading = /^## JSON configuration$/m;
    if (!jsonConfigHeading.test(output)) {
      throw new Error("Dynamic page: JSON configuration heading not found; update the Orkes-only patch.");
    }
    output = output.replace(jsonConfigHeading, () =>
      [
        "## Configuration for calling a sub-workflow",
        "",
        "If the Dynamic task calls a Sub Workflow task, set `taskToExecute` to `SUB_WORKFLOW`. Then add one of the following to `inputParameters`.",
        "",
        "Using the workflow name and version:",
        "",
        "```json",
        '"inputParameters": {',
        '  "taskToExecute": "SUB_WORKFLOW",',
        '  "subWorkflowName": "someName",',
        '  "subWorkflowVersion": 1',
        "}",
        "```",
        "",
        "If `subWorkflowVersion` is not set, the latest version of the sub-workflow is used.",
        "",
        "Using the workflow definition JSON:",
        "",
        "```json",
        '"inputParameters": {',
        '  "taskToExecute": "SUB_WORKFLOW",',
        '  "subWorkflowDefinition": { // sub-workflow JSON definition }',
        "}",
        "```",
        "",
        "Use the workflow definition when the sub-workflow is not registered on the Conductor server. If `subWorkflowDefinition` is set, `subWorkflowName` and `subWorkflowVersion` are ignored.",
        "",
        "## JSON configuration",
      ].join("\n"),
    );

    const outputHeading = /^#{1,2} Output$/m;
    if (!outputHeading.test(output)) {
      throw new Error("Dynamic page: Output heading not found; update the Orkes-only patch.");
    }
    output = output.replace(outputHeading, (heading) =>
      [
        "For a sub-workflow:",
        "",
        "```json",
        "{",
        '  "name": "dynamic",',
        '  "taskReferenceName": "dynamic_ref",',
        '  "inputParameters": {',
        '    "taskToExecute": "SUB_WORKFLOW",',
        '    "subWorkflowName": "${workflow.input.subWorkflowName}",',
        '    "subWorkflowVersion": 1',
        "  },",
        '  "type": "DYNAMIC",',
        '  "dynamicTaskNameParam": "taskToExecute"',
        "}",
        "```",
        "",
        heading,
      ].join("\n"),
    );

    // Orkes does not fail on an unregistered task name (OrkesDynamicTaskMapper falls back to an empty
    // task definition), so the OSS "Invalid task specified" sentence is dropped and the null-name
    // sentence is kept.
    const incorrectNameSentence =
      /At runtime, if an incorrect task name is provided and the task does not exist, the workflow will fail with the error "Invalid task specified\. Cannot find task by name in the task definitions\."\s*\n+Likewise, if null reference/;
    if (!incorrectNameSentence.test(output)) {
      throw new Error("Dynamic page: Execution paragraph not found; update the Orkes-only patch.");
    }
    output = output.replace(incorrectNameSentence, () => "At runtime, if null reference");
  }

  if (route === "reference-docs/operators/sub-workflow") {
    // Adds the Orkes-only priority and idempotency fields after the taskToDomain row.
    // Throws if the anchor disappears so an upstream rewrite cannot silently drop this.
    const taskToDomainRow = /^\| subWorkflowParam\.taskToDomain .*$/m;
    if (!taskToDomainRow.test(output)) {
      throw new Error("Sub Workflow page: subWorkflowParam.taskToDomain row not found; update the Orkes-only patch.");
    }
    output = output.replace(taskToDomainRow, (row) =>
      [
        row,
        "| subWorkflowParam.priority | Integer | The priority of the sub-workflow. Supports values from 0 to 99 and can be passed as a dynamic variable. If set, this priority overrides the parent workflow’s priority. If not set, the sub-workflow inherits the parent workflow’s priority. | Optional. |",
        "| subWorkflowParam.idempotencyKey | String | A unique, user-generated key to prevent duplicate workflow executions. Idempotency data is retained for the life of the workflow execution. | Optional. |",
        "| subWorkflowParam.idempotencyStrategy | String | The idempotency strategy for handling duplicate requests. Supported values:<ul><li>`RETURN_EXISTING`: Return the `workflowId` of the workflow instance with the same idempotency key.</li><li>`FAIL`: Start a new workflow instance only if there are no workflow executions with the same idempotency key.</li><li>`FAIL_ON_RUNNING`: Start a new workflow instance only if there are no RUNNING or PAUSED workflows with the same idempotency key. Completed workflows can run again.</li></ul>If `idempotencyKey` is not set and `idempotencyStrategy` is set, the sub-workflow uses the idempotency key of the parent workflow. | Optional. |",
      ].join("\n"),
    );

    // Adds the rerun note at the end of the Execution section, before Examples.
    const examplesHeading = /^## Examples$/m;
    if (!examplesHeading.test(output)) {
      throw new Error("Sub Workflow page: Examples heading not found; update the Orkes-only patch.");
    }
    output = output.replace(examplesHeading, () =>
      [
        "To retry a sub-workflow from a specific task, call the [rerun workflow API](/content/reference-docs/api/workflow#rerun) with the sub-workflow's execution ID and set `reRunFromTaskId` to the ID of the task to rerun from. For example:",
        "",
        "```bash",
        "curl -X POST 'https://<YOUR-CONDUCTOR-CLUSTER>/api/workflow/<SUBWORKFLOW-EXECUTION-ID>/rerun' \\",
        "  -H 'Content-Type: application/json' \\",
        "  -H 'x-authorization: <TOKEN>' \\",
        "  -d '{",
        '    "reRunFromTaskId": "<TASK-EXECUTION-ID>"',
        "  }'",
        "```",
        "",
        "## Examples",
      ].join("\n"),
    );
  }

  if (route === "devguide/running/deploy") {
    output = output.replace(
      "Conductor is open source and self-hosted: you run the server on your own infrastructure. This guide covers the deployment architecture, how to run the server with Docker, the backend configuration options, and how to scale and monitor a production installation.\n\n",
      "",
    );
  }

  if (route === "reference-docs/api/workflow") {
    output = output.replace(
      / See \[Workflow Message Queue\]\([^)]*\) and \[Pull Workflow Messages task\]\([^)]*\) for configuration and consumption\./,
      "",
    );
  }

  if (route === "documentation/configuration/workflowdef/systemtasks/pull-workflow-messages-task") {
    output = output.replace(
      / See \[Workflow Message Queue\]\([^)]*\) for feature configuration and delivery semantics\./,
      "",
    );
  }

  if (route === "documentation/configuration/workflowdef") {
    output = output.replace(
      /To add a custom implementation of the Workflow Status Listener\. Refer to the \[Workflow Status Listener extension guide\]\(([^)]+)\)\./,
      "To add a custom Java implementation on the open-source Conductor server, refer to the [Workflow Status Listener extension guide]($1). On Orkes Conductor, stream workflow state changes with [CDC](/content/developer-guides/enabling-cdc-on-conductor-workflows) instead.",
    );
  }

  if (route === "ai-orchestration/mcp-integration") {
    output = insertAfterIntro(
      output,
      [
        "## Where MCP fits with Conductor",
        "",
        "Conductor does not replace your agent runtime. It makes tool calls durable and auditable. Use MCP for the standard tool interface; use Conductor for retries, timeouts, state, human approval, compensation, permissions, and execution history behind the tool call.",
        "",
        "For production tools, prefer exposing governed workflows through MCP Gateway instead of giving agents raw access to internal APIs.",
      ].join("\n"),
    );
    output = output.replace(/any MCP server/g, "any MCP-compatible server");
  }

  if (route === "quickstarts/durable-execution") {
    output = insertBeforeHeading(
      output,
      "What persists",
      [
        "## Durability proof scenarios",
        "",
        "Use these scenarios to verify that Conductor is providing durable execution, not just task sequencing.",
        "",
        "| Scenario | Test | Expected result |",
        "| -------- | ---- | --------------- |",
        "| Process kill after LLM plan | Kill the worker or server after an LLM task completes. | The completed LLM output is reused after restart. |",
        "| Tool timeout and retry | Delay a tool beyond `responseTimeoutSeconds`. | Only the tool task retries; prior tasks are preserved. |",
        "| Human wait across deploy | Leave a `HUMAN` task open, deploy, then approve. | The workflow resumes with the approval payload. |",
        "| Worker restart | Stop a worker after polling and before completion. | The task is redelivered after timeout. |",
        "| Duplicate side effect prevention | Retry a side-effecting step with the same business idempotency key. | The external system deduplicates or the failure workflow compensates. |",
      ].join("\n"),
    );
  }

  if (route === "developer-guides/rate-limits") {
    output = output.replace(
      /### Using `inputTemplate`[\s\S]*?(?=\n## )/,
      [
        "### Using `inputTemplate`",
        "",
        "`inputTemplate` defines default input parameters on a task definition. Every workflow task that uses that task definition receives these defaults unless the workflow task's own `inputParameters` override them.",
        "",
        "Use it for defaults shared by many workflows, such as static service paths, default headers, common retry metadata, or feature flags used by the worker. Avoid using it for per-workflow data, secrets, or customer-specific values.",
        "",
        "Add `inputTemplate` to the task definition:",
        "",
        "```json",
        "{",
        '  "name": "send_notification",',
        '  "description": "Send a notification message",',
        '  "ownerEmail": "platform@example.com",',
        '  "retryCount": 3,',
        '  "timeoutSeconds": 300,',
        '  "responseTimeoutSeconds": 60,',
        '  "inputTemplate": {',
        '    "channel": "email",',
        '    "priority": "normal",',
        '    "headers": {',
        '      "source": "conductor"',
        "    }",
        "  }",
        "}",
        "```",
        "",
        "The template supports strings, numbers, booleans, nulls, arrays, and objects.",
        "",
        "When a task definition with an `inputTemplate` is added to a workflow, its default values are automatically included as the task's input. If the workflow task also defines the same key as an input parameter, that value overrides the template's default:",
        "",
        "```json",
        '"inputParameters": {',
        '  "channel": "${workflow.input.notification_channel}"',
        "}",
        "```",
        "",
        "!!! note",
        "",
        '    From the Conductor UI, go to **Definitions > Task**, select or create a task definition, and add key-value pairs under **Task input template**. Use **Override All** to replace all task input parameters with the template\'s values.',
        "",
      ].join("\n"),
    );
  }

  if (route === "quickstarts/concepts") {
    output = output.replace("## What can Conductor do?", "## What Conductor is best at");
    output = insertAfterIntro(
      output,
      [
        "## How to think about Conductor",
        "",
        "Conductor is a durable workflow engine for distributed applications and production AI agents. It is not limited to JSON-only or simple flows: workflow definitions describe orchestration, while workers and system tasks run real business logic in Python, Java, Go, .NET/C#, Ruby, Rust, TypeScript, or any service that can poll an API.",
      ].join("\n"),
    );
  }

  if (route === "quickstarts/json-code-native") {
    output = output.replace(
      /\*\*Every run is deterministic\.\*\* Given the same inputs, a Conductor workflow will schedule the same tasks in the same order, every time\. There is no ambient state, no thread-local context, no hidden mutation\. This is why \[replay\]\([^)]+\) works unconditionally — restart a workflow from three months ago and it re-executes the same graph\. Code-based workflow engines that embed orchestration logic alongside business logic cannot make this guarantee without imposing significant constraints on what your code is allowed to do \(no random numbers, no system clocks, no uncontrolled I\/O\)\./,
      `**Workflow scheduling is explicit.** Given the same workflow definition and inputs, Conductor schedules the same declared tasks in the same order. Side effects live in workers and system tasks, not in hidden process state. This is why [replay](${BASE_URL}/quickstarts/durable-execution#replay-and-recovery) can restart a workflow from a known definition and execution history. Code-first orchestration can make similar guarantees only when workflow code follows strict determinism rules around clocks, randomness, I/O, and external state.`,
    );
    output = output.replace(
      "Implementation logic (calling APIs, transforming data, running ML models) lives in workers written in any language.",
      "Implementation logic (calling APIs, transforming data, running ML models) lives in workers written with SDKs in Python, Java, Go, .NET/C#, Ruby, Rust, and TypeScript, or in any service that can poll the task API.",
    );
    output = output.replace(
      "The common assumption is that code-based workflows are more flexible. The opposite is true. Code-based definitions are static at deploy time — to change the workflow, you redeploy.",
      "The common assumption is that code-first workflows are always more flexible. Conductor takes a different approach: flexibility comes from treating the orchestration graph as data. Code-first definitions are often static at deploy time, so changing workflow topology usually means redeploying.",
    );
    output = output.replace(
      "Combined, these primitives make Conductor the most dynamic workflow engine available — not despite using JSON, but because of it. A JSON definition is data, and data is easy to generate, transform, and compose programmatically. Code is not.",
      "Together, these primitives let Conductor support highly dynamic workflows without turning generated source code into the deployment unit. JSON definitions are data, and data is easy to generate, transform, and compose programmatically.",
    );
    output = output.replace(
      "Code-based workflow engines require the workflow topology to be known at compile time.",
      "Code-first workflow engines often require more of the workflow topology to be known before deployment.",
    );
    output = output.replace(
      "Code-based workflow engines require generated code to be compiled, tested, and deployed before it runs — a friction that fundamentally limits how dynamically an AI system can operate.",
      "Code-first workflow approaches often require generated workflow code to be compiled, tested, and deployed before it runs, which adds friction when an AI system needs to create or change orchestration at runtime.",
    );
  }

  if (route === "category/sdks" || route.startsWith("sdks/")) {
    if (route === "category/sdks") {
      output = insertAfterIntro(
        output,
        [
          "## Maintenance and compatibility",
          "",
          "Conductor SDKs are open source under the Conductor OSS organization. Conductor OSS continues as an actively maintained open-source project, with Orkes contributing maintenance, engineering, documentation, and enterprise support.",
          "",
          "Use Orkes Conductor credentials when connecting these SDKs to Orkes clusters. Use local or OSS server configuration when connecting to Conductor OSS.",
        ].join("\n"),
      );
    } else if (route !== "sdks/authentication" && !output.includes("Is this project actively maintained?")) {
      output = insertAfterIntro(
        output,
        [
          '!!! note "Maintenance"',
          "    This SDK is part of the Conductor OSS ecosystem. Conductor OSS remains actively maintained under the Conductor OSS community, with Orkes contributing maintenance, engineering, documentation, and enterprise support.",
        ].join("\n"),
      );
    }
    output = output.replace(
      /Yes\. \[Orkes\]\(https:\/\/orkes\.io\) is the primary maintainer and offers an enterprise SaaS platform for Conductor across all major cloud providers\./g,
      "Yes. Conductor OSS continues as an actively maintained open-source project under the Conductor OSS community, with Orkes contributing maintenance, engineering, documentation, and enterprise support. The original Netflix project history is part of Conductor's origin story; the current project continues under the Conductor OSS organization.",
    );
    output = output.replace(
      /Yes\. This client works with Conductor OSS and Orkes Conductor\. Conductor originated at Netflix and was later contributed to the open-source foundation\./g,
      "Yes. This client works with Conductor OSS and Orkes Conductor. Conductor originated at Netflix and continues under the Conductor OSS community, with Orkes as a major contributor and enterprise maintainer.",
    );
  }

  return output;
}

function demoteExtraH1(body) {
  const lines = body.split(/\r?\n/);
  let seenH1 = false;
  let inFence = false;
  return lines
    .map((line) => {
      if (/^```/.test(line.trim())) {
        inFence = !inFence;
        return line;
      }
      if (inFence || !/^#\s+/.test(line)) return line;
      if (!seenH1) {
        seenH1 = true;
        return line;
      }
      return `#${line}`;
    })
    .join("\n");
}

function transformSharedBody(body, entry) {
  let output = body
    .replace(/\n## ⭐ Conductor OSS[\s\S]*?(?=\n## |\n# |$)/g, "\n")
    .replace(
      /https:\/\/orkes\.io\/content\/docs\/getting-started\/concepts\/access-control/g,
      "/content/category/access-control-and-security",
    )
    .replace(
      /https:\/\/orkes\.io\/content\/how-to-videos\/access-key-and-secret/g,
      "/content/sdks/authentication#retrieving-access-keys",
    )
    .replace(/\[https?:\/\/localhost:8080\]\(https?:\/\/localhost:8080\)/g, "<YOUR-CLUSTER-URL>")
    // OSS links into a local Conductor UI ("[Executions](http://localhost:8080/executions)")
    // can't stay links here: once the host becomes <YOUR-CLUSTER-URL> they are
    // relative hrefs that 404. Show the address as code instead.
    .replace(
      /(?<!!)\[([^\]]+)\]\(https?:\/\/localhost:8080(\/[^)\s]*)?\)/g,
      (_all, text, urlPath = "") => {
        const address = `\`<YOUR-CLUSTER-URL>${urlPath}\``;
        return /^https?:\/\/localhost:8080/.test(text) ? address : `${text} (${address})`;
      },
    )
    .replace(/https?:\/\/localhost:8080/g, "<YOUR-CLUSTER-URL>")
    .replace(/`localhost:8080`/g, "`<YOUR-CLUSTER-URL>`");

  output = demoteExtraH1(output);

  if (entry && entry.route === "reference-docs/system-tasks/noop") {
    output +=
      "\n\n## When to use NOOP\n\nUse `NOOP` when a workflow branch needs an explicit successful step but does not need to call a worker, system task, or external service. It is useful as a default branch in a `SWITCH`, a placeholder while building workflow definitions, or a safe join point for generated workflows.\n";
  }

  return output;
}

function convertEntry(entry) {
  const file = entry.file || entry;
  const sourceRel = entry.sourceRel || sourceRelFromFile(file);
  const contents = read(file);
  const faq = sourceRel === "faqs/general-faqs.mdx" ? convertFaqPage(contents) : null;
  if (faq) return faq;

  const { frontMatter, body } = splitFrontMatter(contents);
  const route = routeBySource.get(sourceRel);
  if (route === "") {
    return makeHomePage();
  }
  const title = extractTitle(body, frontMatter, route);
  const pageTitle = pageTitleForRoute(route, title);
  const sourceBody = entry.shared ? transformSharedBody(body, entry) : body;
  const cleaned = enhancePositioningPage(cleanMdx(sourceBody, sourceRel), route);
  const related = relatedPagesBlock(route, cleaned);
  return `${buildFrontMatter(frontMatter, route, pageTitle)}${cleaned}${related}`;
}

// Upstream owns the OSS home copy, so normalize the one claim the messaging
// audit enforces here rather than forking the page: the unbounded polyglot
// claim is a forbidden phrase, re-applied on every OSS refresh so an upstream
// reword can't silently reintroduce it.
function applyHomeMessaging(body) {
  return body
    .replace(
      "Write task workers in any language.",
      "Write task workers in Python, Java, Go, C#, JavaScript, and more.",
    )
    // Enterprise home diverges from the OSS home in one card: the OSS
    // "Self-hosting" get-started card becomes the Orkes Conductor install
    // card, pointing at the deployment-models page.
    .replace(
      /<a class="integration-action-card" href="[^"]*">\s*(?:(?!<\/a>)[\s\S])*?__title">Self-hosting<\/span>(?:(?!<\/a>)[\s\S])*?<\/a>/,
      `<a class="integration-action-card" href="/content/get-orkes-conductor">
      <span class="home-card-icon"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14a9 3 0 0 0 18 0V5"/><path d="M3 12a9 3 0 0 0 18 0"/></svg></span>
      <span class="integration-action-card__title">Install Orkes Conductor</span>
      <span>Run Conductor in your own environment or hosted by Orkes.</span>
      <span class="home-card-cta">Set up Orkes Conductor &rarr;</span>
    </a>`,
    );
}

// The homepage mirrors the OSS docs home (conductor-oss/conductor docs/index.md)
// so the merged site and the OSS site share one landing design. The body goes
// through the same cleanMdx/rewriteLinks pass as every other shared page so OSS
// routes resolve to their merged equivalents; only the frontmatter is replaced
// to keep the Orkes description and the full-width hide flags.
function makeHomePage() {
  const ossHome = read(path.join(OSS_DOCS, "index.md"));
  const body = applyHomeMessaging(cleanMdx(ossHome.replace(/^---[\s\S]*?---\s*/, ""), "index.md"));
  return `---
hide:
  - navigation
  - toc
title: "Orkes Conductor Documentation: Durable Workflows & AI Agents"
description: "Orkes Conductor documentation: guides, tutorials, SDK and API reference, and task and integration docs for developers."
---

<h1 id="orkes-conductor-documentation">Orkes Conductor Documentation</h1>

${body}`;
}

function generatedPageCopy(route, title, description, flatChildren) {
  if (route === "category/tutorials") {
    return cookbookPageCopy();
  }
  if (route === "tutorials/mcp") {
    return gatewayTutorialPageCopy();
  }
  if (route === "category/reference-docs") {
    return taskReferenceHubCopy();
  }
  if (route === "category/integrations") {
    return integrationsCatalogCopy();
  }

  const copy = CATEGORY_PAGE_COPY[route];
  const childLabels = flatChildren.slice(0, 5).map((child) => child.label).filter(Boolean);
  const intro =
    (copy && copy.audience) ||
    `Use this section when you need documentation about ${title.toLowerCase()} in Orkes Conductor.`;
  const outcome =
    (copy && copy.outcome) ||
    `Start with the overview pages, then move into the reference or tutorial that matches the workflow, worker, API, or integration you are implementing.`;
  const lines = [];

  if (description) lines.push(description, "");
  lines.push(intro, "");
  lines.push(outcome, "");
  lines.push(...apiIndexQuickReferenceLines(route, flatChildren));

  if (childLabels.length) {
    lines.push("## Recommended path", "");
    lines.push(
      `If you are unsure where to begin, start with ${childLabels
        .map((label) => `**${label}**`)
        .join(", ")}. These pages cover the most common entry points for this section.`,
      "",
    );
  }

  lines.push("## When to use this section", "");
  lines.push(
    `Use these pages to answer implementation questions, compare available primitives, and find the exact guide or reference page for the next step in your Orkes Conductor project.`,
    "",
  );

  return lines;
}

function gatewayTutorialPageCopy() {
  return [
    "Use these Orkes-specific tutorials when you want to expose a Conductor workflow as a callable endpoint.",
    "",
    "Pick API Gateway when an application or internal service should call a workflow over HTTP. Pick MCP Gateway when an AI agent should call a governed workflow as a tool.",
    "",
    "For concepts, configuration details, and production guidance, use **Guides > API Gateway & Service Orchestration**. The links below stay focused on buildable tutorials.",
    "",
  ];
}

function taskReferenceHubCopy() {
  return [
    "Use this section when you need the exact behavior, configuration, and output of a specific task type in a workflow, whether it's a task your own service implements, a built-in operator that controls flow or workflow state, or a system task Conductor runs natively.",
    "",
    "## Sections",
    "",
    "- **[Worker Task](/content/reference-docs/worker-task)**: The task type your own service implements; it polls for the task and runs the custom business logic.",
    "- **[Operators](/content/category/reference-docs/operators)**: Built-in tasks for control flow and workflow state: branching, loops, forks/joins, waits, sub-workflows, termination, human steps, and workflow variables.",
    "- **[System Tasks](/content/category/reference-docs/system-tasks)**: Built-in tasks Conductor executes directly on the server (HTTP, transforms, JDBC, alerting, AI tasks) with no worker required.",
    "",
  ];
}

function integrationsCatalogCopy() {
  return [
    "**An integration is a reusable, credential-backed connection from a Conductor workflow to an external system — a model provider, database, queue, or third-party app.**",
    "",
    "Use this catalog when a workflow needs to call an external system — a model provider, a queue, a database, a cloud service, or a third-party app. Configure the integration once, then reuse it from workflows, AI tasks, system tasks, and remote services.",
    "",
    "## Sections",
    "",
    "- **[AI / LLM](/content/category/integrations/ai-llm)** — model providers (OpenAI, Anthropic, Bedrock, Vertex AI, Gemini, Mistral, Cohere, Grok, Perplexity, Hugging Face, Ollama) for chat, completion, and agent tasks.",
    "- **[Vector Databases](/content/category/integrations/vector-databases)** — Pinecone, Weaviate, pgvector, or MongoDB Atlas for embeddings, indexing, and retrieval.",
    "- **[Message Broker](/content/category/integrations/message-broker)** — Kafka, Confluent, Amazon MSK, AMQP/RabbitMQ, NATS, SQS, Azure Service Bus, GCP Pub/Sub, or IBM MQ for event-driven orchestration.",
    "- **[Cloud Providers](/content/category/integrations/cloud-provider)** — AWS or GCP for cloud storage and resource access.",
    "- **[RDBMS](/content/category/integrations/rdbms)** — relational databases for querying and managing structured data.",
    "- **[Email/Git](/content/category/integrations/email)** — SendGrid for notification emails, Git for source-controlled files.",
    "- **[Connected Apps](/content/category/integrations/connected-apps)** — third-party productivity, project-management, and dev tools.",
    "",
  ];
}

function generatedPageListHeading(route) {
  if (route === "tutorials/mcp") return "Tutorials";
  return "Pages";
}

function generatedPageListIntro(route) {
  if (route === "tutorials/mcp") {
    return ["Choose the tutorial that matches the caller:", ""];
  }
  return [];
}

function generatedPageLabel(route, child) {
  if (route === "tutorials/mcp") {
    if (child.label === "Build a Feedback API using API Gateway") {
      return "Build a Feedback API using API Gateway";
    }
    if (child.label === "Build a Ticket Service using MCP Gateway") {
      return "Build a Ticket Service using MCP Gateway";
    }
  }
  return child.label;
}

function generatedPageListLine(route, child) {
  const routeForChild = routeFromOutRel(child.outRel);
  const label = generatedPageLabel(route, child);
  if (route === "tutorials/mcp" && label === "Build a Feedback API using API Gateway") {
    return `- [${label}](${routeToUrl(routeForChild)}) - expose a workflow as an HTTP API.`;
  }
  if (route === "tutorials/mcp" && label === "Build a Ticket Service using MCP Gateway") {
    return `- [${label}](${routeToUrl(routeForChild)}) - expose a workflow as an MCP tool for agents.`;
  }
  return `- [${label}](${routeToUrl(routeForChild)})`;
}

function generatedPageListCopy(route, flat) {
  if (!flat.length) return [];
  const lines = [`## ${generatedPageListHeading(route)}`, ""];
  lines.push(...generatedPageListIntro(route));
  for (const child of flat) {
    lines.push(generatedPageListLine(route, child));
  }
  lines.push("");
  return lines;
}

function cookbookPageCopy() {
  return [
    "Production-ready workflow recipes. Each recipe points to the workflow pattern, implementation path, and operational guidance you can adapt for Orkes Conductor.",
    "",
    "Use this cookbook when you want a working orchestration pattern instead of a reference description: microservice orchestration, dynamic parallelism, scheduled automation, retries, waits, gateways, and human review.",
    "",
    "## Recipe categories",
    "",
    `<div class="grid cards" markdown>`,
    "",
    "-   **[Microservice orchestration](/content/cookbook/microservice-orchestration)**",
    "",
    "    HTTP service chains, conditional branching, parallel HTTP calls with Fork/Join.",
    "",
    "-   **[Dynamic parallelism](/content/cookbook/dynamic-parallelism)**",
    "",
    "    Dynamic forks — different tasks per branch, fan-out with the same task, parallel sub-workflows.",
    "",
    "-   **[Wait and timer patterns](/content/cookbook/wait-and-timers)**",
    "",
    "    Fixed delays, scheduled execution, external signals, and human-in-the-loop approvals.",
    "",
    "-   **[Task timeouts and retries](/content/cookbook/task-timeouts-and-retries)**",
    "",
    "    Exponential backoff, lease extension for long-running workers, hard SLA with totalTimeoutSeconds, and concurrency limiting.",
    "",
    "-   **[Scheduled workflows](/content/cookbook/workflow-scheduling)**",
    "",
    "    Cron-triggered execution, catchup after downtime, bounded time windows, input parameterization, and concurrent execution handling.",
    "",
    "-   **[Gateway tutorials](/content/tutorials/mcp)**",
    "",
    "    Expose workflows as HTTP APIs and MCP tools backed by durable workflow execution.",
    "",
    "-   **[Dynamic workflows as code](/content/cookbook/dynamic-workflows)**",
    "",
    "    Workflow as code in Python — sequential chains, conditional branching, parallel execution, loops, sub-workflows, and runtime-generated definitions.",
    "",
    "-   **[Document Approval](/content/templates/examples/document-approvals)**",
    "",
    "    Route documents through review and approval steps with human-in-the-loop decisions.",
    "",
    "-   **[Long-Running APIs](/content/tutorials/long-running-apis)**",
    "",
    "    Asynchronous execution and state persistence patterns for APIs that outlive a single request/response cycle.",
    "",
    "-   **[PagerDuty Alert Workflow](/content/templates/alerting/scanning-an-endpoint-and-triggering-pagerduty-alert)**",
    "",
    "    Monitor an endpoint on a schedule and trigger a PagerDuty alert when failures occur.",
    "",
    "-   **[AI tutorials](/content/tutorials/ai)**",
    "",
    "    End-to-end AI and agentic workflow tutorials — translation, document classification, question answering, and fraud detection.",
    "",
    `</div>`,
    "",
    "## Recommended path",
    "",
    "1. Use **Microservice orchestration** or **Gateway tutorials** when coordinating APIs, services, and externally callable workflows.",
    "2. Use **Dynamic parallelism** and **Dynamic workflows as code** when the workflow shape depends on runtime input or application logic.",
    "3. Review **Task timeouts and retries** before production rollout so each workflow has explicit failure behavior.",
    "4. Use **AI tutorials** for end-to-end AI/agentic examples, or the standalone recipes above for a specific pattern like approvals, long-running APIs, or alerting.",
    "",
  ];
}

// These routes build their own full "Sections"/"Recipe categories" annotated
// list inside generatedPageCopy() — appending the generic auto-built ## Pages
// list on top would just repeat the same links a second time, undescribed.
const SELF_CONTAINED_CATEGORY_ROUTES = new Set([
  "category/tutorials",
  "category/reference-docs",
  "category/integrations",
]);

function createGeneratedPage(route, title, description, children) {
  if (generatedPages.has(route) || titleByRoute.has(route)) {
    return;
  }
  const pageTitle = pageTitleForRoute(route, title);
  const pageDescription = pageDescriptionForRoute(route, description, pageTitle, true);
  const flat = flattenNavItems(children || []);
  const lines = [
    "---",
    `title: ${yamlString(pageTitle)}`,
    pageDescription ? `description: ${yamlString(pageDescription)}` : "",
    "---",
    "",
    `# ${pageTitle}`,
    "",
  ].filter((line) => line !== "");
  lines.push(...generatedPageCopy(route, pageTitle, pageDescription, flat));
  if (!SELF_CONTAINED_CATEGORY_ROUTES.has(route)) {
    lines.push(...generatedPageListCopy(route, flat));
  }
  generatedPages.set(route, lines.join("\n"));
  titleByRoute.set(route, pageTitle);
}

function categoryPageForLink(link, fallbackLabel, children) {
  if (!link) return null;
  if (link.type === "doc") {
    const outRel = outByDocId.get(link.id);
    if (!outRel) warnings.push(`Missing doc link for category ${fallbackLabel}: ${link.id}`);
    return { outRel, label: fallbackLabel };
  }
  if (link.type === "generated-index") {
    const route = normalizeRouteFromSlug(link.slug, "index.md");
    createGeneratedPage(route, link.title || fallbackLabel, link.description || "", children);
    return { outRel: routeToOutRel(route), label: link.title || fallbackLabel };
  }
  return null;
}

function autogeneratedItems(dirName) {
  const prefix = `${dirName.replace(/\/$/, "")}/`;
  const items = [];
  const seenOutRels = new Set();
  for (const [sourceRel, route] of routeBySource.entries()) {
    const id = sourceDocId(sourceRel);
    if (!id.startsWith(prefix)) continue;
    const outRel = routeToOutRel(route);
    if (seenOutRels.has(outRel)) continue;
    seenOutRels.add(outRel);
    items.push({
      id,
      route,
      outRel,
      label: titleByRoute.get(route) || id.split("/").pop(),
      position: readPositionForSource(sourceRel),
    });
  }
  return items
    .sort((a, b) => {
      if (a.position !== b.position) return a.position - b.position;
      return a.label.localeCompare(b.label);
    })
    .map((item) => ({ label: item.label, outRel: item.outRel }));
}

function readPosition(file) {
  const { frontMatter } = splitFrontMatter(read(file));
  const value = Number(frontMatter.sidebar_position);
  return Number.isFinite(value) ? value : 10000;
}

function readPositionForSource(sourceRel) {
  const file = sourceFileByRel.get(sourceRel) || path.join(SOURCE_DOCS, sourceRel);
  if (!fs.existsSync(file)) return 10000;
  return readPosition(file);
}

// `seen` (optional) is a shared Set of output paths used to deduplicate the main
// navigation: the same page listed in multiple sidebar sections (some pre-existing,
// some from migration route-repointing) otherwise renders as duplicate menu items.
// First occurrence wins; a category left with no children after dedupe is dropped.
function navFromItems(items, seen) {
  const takeOnce = (outRel) => {
    if (!seen) return true;
    if (seen.has(outRel)) return false;
    seen.add(outRel);
    return true;
  };
  const nav = [];
  for (const item of items || []) {
    if (typeof item === "string") {
      const outRel = outByDocId.get(item);
      if (!outRel) warnings.push(`Missing doc id in nav: ${item}`);
      else if (takeOnce(outRel)) nav.push({ [titleForOutRel(outRel, item)]: outRel });
      continue;
    }
    if (!item || typeof item !== "object") continue;
    if (item.type === "doc") {
      const outRel = outByDocId.get(item.id);
      if (!outRel) warnings.push(`Missing doc id in nav: ${item.id}`);
      else if (takeOnce(outRel)) nav.push({ [item.label || titleForOutRel(outRel, item.id)]: outRel });
      continue;
    }
    if (item.type === "link") {
      const href = String(item.href || "").trim();
      const route = routeFromSidebarHref(href);
      if (route === null) {
        nav.push({ [item.label || href]: href });
      } else {
        const outRel = routeToOutRel(route);
        if (takeOnce(outRel)) nav.push({ [item.label || titleForOutRel(outRel, route)]: outRel });
      }
      continue;
    }
    if (item.type === "category") {
      const page = categoryPageForLink(item.link, item.label, item.items);
      const children = [];
      if (page && page.outRel && takeOnce(page.outRel)) {
        children.push({ [page.label || item.label]: page.outRel });
      }
      children.push(...navFromItems(item.items || [], seen));
      // Drop a category that has become empty after dedupe (e.g. a duplicate
      // group whose every page already appears in an earlier section).
      if (children.length) nav.push({ [item.label]: children });
      continue;
    }
    if (item.type === "autogenerated") {
      for (const generated of autogeneratedItems(item.dirName)) {
        if (takeOnce(generated.outRel)) nav.push({ [generated.label]: generated.outRel });
      }
    }
  }
  return nav;
}

function yamlNav(items, indent = 0) {
  const spaces = " ".repeat(indent);
  const lines = [];
  for (const entry of items) {
    const [[label, value]] = Object.entries(entry);
    if (Array.isArray(value)) {
      lines.push(`${spaces}- ${yamlKey(label)}:`);
      lines.push(...yamlNav(value, indent + 2));
    } else {
      lines.push(`${spaces}- ${yamlKey(label)}: ${value}`);
    }
  }
  return lines;
}

function yamlKey(label) {
  return /[:{}\[\],&*#?|\-<>=!%@`]/.test(label) ? yamlString(label) : label;
}

function createCookbookGeneratedPages() {
  const workflowPatternItems = [
    { type: "doc", id: "tutorials/long-running-apis", label: "Long-Running APIs" },
    { type: "doc", id: "tutorials/api-processing-usps-example", label: "API Orchestration" },
    { type: "doc", id: "tutorials/sequential-http-tasks", label: "Sequential HTTP Tasks" },
    {
      type: "doc",
      id: "tutorials/keep-worker-running-until-condition-true",
      label: "Worker Loops",
    },
    { type: "doc", id: "reference-docs/operators/dynamic-fork", label: "Dynamic Parallelism" },
    { type: "doc", id: "reference-docs/operators/wait", label: "Wait and Timer Patterns" },
    { type: "doc", id: "developer-guides/scheduling-workflows", label: "Scheduled Workflows" },
    { type: "doc", id: "developer-guides/error-handling", label: "Timeouts, Retries, and Compensation" },
    { type: "doc", id: "developer-guides/write-workflows-using-code", label: "Workflows as Code" },
  ];
  const gatewayItems = [
    { type: "doc", id: "tutorials/feedback-tutorial", label: "Build a Feedback API using API Gateway" },
    { type: "doc", id: "tutorials/ticket-service-tutorial", label: "Build a Ticket Service using MCP Gateway" },
  ];
  const eventItems = [
    { type: "doc", id: "developer-guides/webhook-integration", label: "Incoming Webhooks" },
    { type: "doc", id: "developer-guides/event-handler", label: "Using Event Handlers" },
    { type: "doc", id: "developer-guides/idempotency", label: "Idempotency" },
    { type: "doc", id: "tutorials/custom-conductor-webhook-using-curl", label: "Custom Webhook with cURL" },
    { type: "doc", id: "tutorials/incoming-webhook-using-postman", label: "Incoming Webhook with Postman" },
    {
      type: "doc",
      id: "tutorials/using-idempotency-keys-in-webhook-triggered-workflows",
      label: "Variable Idempotency Keys",
    },
    { type: "doc", id: "tutorials/github-webhook", label: "GitHub Webhook" },
    { type: "doc", id: "tutorials/stripe-webhook", label: "Stripe Webhook" },
    { type: "doc", id: "tutorials/daily-scrum-automation-using-standup-bot", label: "Slack Webhook" },
    { type: "doc", id: "tutorials/sendgrid-webhook", label: "SendGrid Webhook" },
    { type: "doc", id: "tutorials/microsoft-teams-webhook", label: "Microsoft Teams Webhook" },
  ];
  const documentItems = [
    { type: "doc", id: "tutorials/document-approvals", label: "Document Approval" },
    { type: "doc", id: "tutorials/document-classifier", label: "Document Classification" },
    { type: "doc", id: "tutorials/document-retrieval", label: "Document Retrieval Workflow" },
  ];
  const financeItems = [
    { type: "doc", id: "tutorials/finance", label: "Loan Approval Workflow" },
    { type: "doc", id: "tutorials/fraud-dispute", label: "Handling Fraud Disputes" },
  ];
  const alertItems = [
    {
      type: "doc",
      id: "tutorials/scanning-an-endpoint-and-triggering-pagerduty-alert",
      label: "PagerDuty Alert Workflow",
    },
    {
      type: "doc",
      id: "tutorials/availability-monitoring-for-http-endpoints",
      label: "Monitor HTTP Endpoints",
    },
  ];
  const cookbookSections = [
    { type: "doc", id: "cookbook/microservice-orchestration", label: "Microservice orchestration" },
    { type: "doc", id: "cookbook/dynamic-parallelism", label: "Dynamic parallelism" },
    { type: "doc", id: "cookbook/wait-and-timers", label: "Wait and timer patterns" },
    { type: "doc", id: "cookbook/task-timeouts-and-retries", label: "Task timeouts and retries" },
    { type: "doc", id: "cookbook/workflow-scheduling", label: "Scheduled workflows" },
    { type: "link", href: "/tutorials/mcp", label: "Gateway tutorials" },
    { type: "doc", id: "cookbook/dynamic-workflows", label: "Dynamic workflows as code" },
  ];

  createGeneratedPage(
    "category/tutorials",
    "Cookbook",
    "Orkes Conductor cookbook with workflow recipes for microservices, dynamic parallelism, retries, timers, scheduling, gateways, and human review.",
    cookbookSections,
  );
  createGeneratedPage(
    "general-templates",
    "Workflow Patterns",
    "Cookbook recipes for common Conductor workflow patterns, including API orchestration, long-running workflows, loops, timers, retries, scheduling, and workflows as code.",
    workflowPatternItems,
  );
  createGeneratedPage(
    "tutorials/mcp",
    "Gateway Tutorials",
    "Orkes Conductor tutorials for exposing workflows as HTTP APIs and MCP tools backed by durable workflow execution.",
    gatewayItems,
  );
  createGeneratedPage(
    "webhook-templates",
    "Events and Webhooks",
    "Cookbook recipes for triggering and resuming Conductor workflows from webhooks, message events, and external systems.",
    eventItems,
  );
  createGeneratedPage(
    "document-templates",
    "Documents",
    "Cookbook recipes for document approval, classification, retrieval, AI processing, and human review workflows.",
    documentItems,
  );
  createGeneratedPage(
    "finance-templates",
    "Finance",
    "Cookbook recipes for finance workflows, including loan approvals, fraud disputes, notifications, and review steps.",
    financeItems,
  );
  createGeneratedPage(
    "category/templates/alerting",
    "Alerts and Notifications",
    "Cookbook recipes for monitoring endpoints, detecting failures, and sending operational alerts from workflows.",
    alertItems,
  );
}

// Top-level navigation mirrors the OSS docs (conductor-oss/conductor
// mkdocs.yml) so both sites share one organization. Enterprise-only content is
// layered on top: a Security tab (rbacSidebar), the Integration Catalog inside
// the Integrations tab, and the curated enterprise Reference (referenceSidebar,
// which already blends OSS overviews with the kept per-endpoint pages). Items
// use OSS doc ids; navFromItems resolves them to merged output paths.
// Resolve an OSS docs-relative id to the docId it registered under. Shared
// pages that the merge serves at enterprise routes register a mapped docId, so
// look the source file up in docIdBySource before falling back to the raw id.
const resolveOssId = (id) => {
  if (outByDocId.has(id)) return id;
  for (const rel of [id + ".md", id + "/index.md"]) {
    const mapped = docIdBySource.get(rel);
    if (mapped && outByDocId.has(mapped)) return mapped;
  }
  return id;
};
const d = (id, label) => {
  const rid = resolveOssId(id);
  return label ? { type: "doc", id: rid, label } : rid;
};
const cat = (label, items) => ({ type: "category", label, items });

function ossNavTabs() {
  return [
  ["Getting Started", [
    d("quickstart", "Overview"),
    d("quickstart/connect", "Connect to Conductor"),
    d("devguide/how-tos/conductor-skills", "Build with Your AI Coding Agent"),
    d("quickstart/first-worker", "Your First Workflow & Worker"),
    d("quickstart/first-agent", "Your First Agent"),
    d("quickstart/framework-agents", "Bring Your Framework Agent"),
    d("quickstart/first-workflow", "Run a Workflow from JSON"),
    d("devguide/ai/conductor-for-ai-assistants", "Conductor for AI Assistants"),
  ]],
  ["Workflows", [
    d("devguide/workflows", "Overview"),
    d("devguide/concepts/workflows", "Workflows"),
    d("devguide/concepts/tasks", "Tasks"),
    d("devguide/concepts/workers", "Workers"),
    cat("Build", [
      d("devguide/how-tos/Workflows/creating-workflows", "Creating Workflows"),
      d("devguide/how-tos/Tasks/choosing-tasks", "Choosing Tasks"),
      d("devguide/how-tos/Tasks/creating-tasks", "Creating Tasks"),
      d("devguide/how-tos/Tasks/task-inputs", "Task Inputs"),
      d("devguide/how-tos/schema-validation", "Schema Validation"),
      d("devguide/how-tos/Workflows/versioning-workflows", "Managing Workflow Versions"),
      d("devguide/how-tos/Workflows/testing-workflows", "Testing Workflows"),
    ]),
    cat("Run", [
      d("devguide/how-tos/Workflows/starting-workflows", "Starting Workflows"),
      d("devguide/how-tos/Workflows/choosing-a-trigger", "Choosing a Trigger"),
      d("devguide/how-tos/Workflows/scheduling-workflows", "Scheduling Workflows"),
      d("devguide/cookbook/sending-signals", "Send Signals"),
      d("devguide/how-tos/Workflows/handling-errors", "Handling Errors"),
    ]),
    cat("Operate", [
      d("devguide/how-tos/Workflows/viewing-workflow-executions", "Viewing Executions"),
      d("devguide/how-tos/Workflows/searching-workflows", "Searching Workflows"),
      d("devguide/how-tos/Workflows/debugging-workflows", "Debugging Workflows"),
      // Restored pre-merge enterprise page (see Aug 24 #general thread).
      "conceptual-guides/workflow-and-task-status",
      d("devguide/how-tos/Workers/scaling-workers", "Guide to Scaling Workers"),
    ]),
  ]],
  ["Agents", [
    d("devguide/ai", "Overview"),
    d("devguide/concepts/agents", "Agent Concepts"),
    d("devguide/ai/durable-agents", "Durable Agents"),
    d("devguide/ai/why-conductor", "Why Conductor for Agents"),
    "agentic-workflow-engine",
    cat("Build", [
      d("devguide/ai/conductor-agents", "Conductor Agents"),
      d("devguide/ai/agent-framework-recipes", "Framework Agents"),
      d("devguide/ai/first-ai-agent", "Build Agentic Workflow Graph"),
      d("devguide/ai/llm-orchestration", "LLM Orchestration"),
      d("devguide/ai/dynamic-workflows", "Durable Adaptive Graphs"),
      d("devguide/ai/multi-agent-architecture", "Multi-Agent Architecture"),
    ]),
    cat("Operate", [
      d("devguide/ai/agent-configuration", "Agent Configuration"),
      d("devguide/ai/deploying-agents", "Deploying Agents"),
      d("devguide/ai/scheduling-agents", "Scheduling Agents"),
      d("devguide/ai/token-efficiency", "Token Efficiency"),
    ]),
    cat("Govern", [
      d("devguide/ai/agent-guardrails", "Agent Guardrails"),
      d("devguide/ai/agent-evals", "Agent Evals"),
      d("devguide/ai/human-in-the-loop", "Human-in-the-Loop"),
      d("devguide/ai/failure-semantics", "Failure Semantics"),
    ]),
    d("devguide/ai/production-agent-architecture", "Production Agent Architecture"),
  ]],
  ["AI Cookbook", [
    d("devguide/ai/cookbook", "Overview"),
    cat("Agentic Patterns", [
      d("devguide/ai/cookbook/rag-agent", "RAG Agent"),
      d("devguide/ai/cookbook/mcp-tool-calling", "MCP Tool Calling"),
      d("devguide/ai/cookbook/a2a-orchestration", "A2A Agent Orchestration"),
      d("devguide/ai/cookbook/hitl-approval", "HITL Workflow"),
      d("devguide/ai/cookbook/llm-guardrails", "LLM with Guardrails"),
      d("devguide/ai/cookbook/deep-research", "Deep Research Agent"),
      d("devguide/ai/cookbook/remote-a2a-delegation", "A2A Delegation"),
      d("devguide/cookbook/ai-llm", "LLM Workflows"),
      d("devguide/cookbook/ai-workflow-routing", "AI Workflow Routing"),
    ]),
    cat("Agent Recipes", [
      d("devguide/ai/cookbook/agent-tool-calling", "Tool Calling Agent"),
      d("devguide/ai/cookbook/agent-guardrails", "Agent with Guardrails"),
      d("devguide/ai/cookbook/agent-handoff", "Multi-Agent Handoff"),
      d("devguide/ai/cookbook/agent-memory", "Agent with Memory"),
      d("devguide/ai/cookbook/agent-cli-tools", "Agent with CLI Tools"),
      d("devguide/ai/cookbook/agent-scatter-gather", "Massively Parallel Agents"),
      d("devguide/ai/cookbook/reusable-conductor-agent", "Conductor Agent"),
      d("devguide/ai/cookbook/langchain-entitlement-investigator", "LangChain Investigator"),
      d("devguide/ai/cookbook/google-adk-order-triage", "ADK Triage"),
      d("devguide/ai/cookbook/parallel-specialist-review", "Specialist Review"),
      d("devguide/ai/cookbook/human-approved-action", "Agent Approval"),
      d("devguide/ai/cookbook/conductor-agent-cancellation", "Agent Cancellation"),
    ]),
  ]],
  ["Design Patterns", [
    d("devguide/cookbook", "Overview"),
    cat("Workflow Patterns", [
      d("devguide/cookbook/microservice-orchestration", "Microservice Orchestration"),
      d("devguide/cookbook/dynamic-parallelism", "Dynamic Parallelism"),
      d("devguide/cookbook/wait-and-timers", "Wait & Timer Patterns"),
      d("devguide/cookbook/task-timeouts-and-retries", "Task Timeouts & Retries"),
      d("devguide/cookbook/saga-compensation", "Saga & Compensation"),
      d("devguide/cookbook/http-poll-long-running-job", "Polling a Long-Running Job"),
      d("devguide/cookbook/workflow-scheduling", "Scheduled Workflows"),
      d("devguide/cookbook/dynamic-workflows", "Dynamic Workflows in Code"),
      d("devguide/cookbook/event-driven", "Event-Driven Patterns"),
    ]),
  ]],
  ["SDK", [
    d("documentation/clientsdks", "Overview"),
    d("documentation/clientsdks/java-sdk", "Java"),
    d("documentation/clientsdks/python-sdk", "Python"),
    d("documentation/clientsdks/go-sdk", "Go"),
    d("documentation/clientsdks/js-sdk", "JavaScript"),
    d("documentation/clientsdks/csharp-sdk", "C#"),
    d("documentation/clientsdks/ruby-sdk", "Ruby"),
    d("documentation/clientsdks/rust-sdk", "Rust"),
  ]],
  ];
}

// The enterprise Platform tab intentionally DIVERGES from the OSS Platform
// tab: everything operational is wrapped in a "Self-hosting (Conductor OSS)"
// group, and the OSS "Hosted" page (whose message is "use Orkes cloud") is
// unlisted here because it is circular on the Orkes site. Do not "fix" this
// back to a verbatim mirror during a parity sync. The id lists below also
// drive the per-page managed-vs-self-hosted callouts — keep them in step
// with the entries.
const PLATFORM_CONCEPT_IDS = [
  "devguide/concepts",
  "devguide/concepts/conductor",
  "devguide/architecture",
  "architecture/durable-execution",
  "architecture/json-native",
  "devguide/architecture/tasklifecycle",
];
const PLATFORM_OPS_IDS = [
  "devguide/running/deploy",
  "devguide/running/source",
  "devguide/how-tos/cicd-integration",
  "devguide/bestpractices",
  "documentation/configuration/appconf",
  "documentation/metrics/client",
  "documentation/advanced/extend",
  "documentation/advanced/isolationgroups",
  "documentation/advanced/archival-of-workflows",
  "documentation/advanced/externalpayloadstorage",
  "documentation/advanced/file-storage",
  "documentation/advanced/redis",
  "documentation/advanced/postgresql",
  "documentation/advanced/opensearch",
];

function platformTabItems() {
  return [
    d("devguide/concepts", "Core Concepts"),
    d("devguide/concepts/conductor", "Why Conductor"),
    d("devguide/architecture", "Architecture"),
    d("architecture/durable-execution", "Durable Execution"),
    d("architecture/json-native", "JSON + Code Native"),
    d("devguide/architecture/tasklifecycle", "Task Lifecycle"),
    cat("Self-hosting (Conductor OSS)", [
      cat("Deploy", [
        d("devguide/running/deploy", "Production Deployment"),
        d("devguide/running/source", "From Source"),
        d("devguide/how-tos/cicd-integration", "CI/CD Integration"),
        d("devguide/bestpractices", "Best Practices"),
      ]),
      d("documentation/configuration/appconf", "Configuration"),
      cat("Observability", [
        d("documentation/metrics/server", "Server Metrics"),
        d("documentation/metrics/client", "Client Metrics"),
      ]),
      cat("Advanced", [
        d("documentation/advanced/extend"),
        d("documentation/advanced/isolationgroups"),
        d("documentation/advanced/archival-of-workflows"),
        d("documentation/advanced/externalpayloadstorage"),
        d("documentation/advanced/file-storage"),
        d("documentation/advanced/redis"),
        d("documentation/advanced/postgresql"),
        d("documentation/advanced/opensearch"),
      ]),
    ]),
  ];
}

// Route → callout variant for every page in the enterprise Platform tab.
// Resolved lazily because routeBySource is populated during setup; several
// of these pages serve at mapped legacy routes (e.g. documentation/metrics/
// server.md → developer-guides/metrics-and-observability).
let platformCalloutRoutes = null;
function platformCalloutVariant(route) {
  if (!platformCalloutRoutes) {
    platformCalloutRoutes = new Map();
    const routeOf = (id) =>
      routeBySource.get(`${id}.md`) ?? routeBySource.get(`${id}/index.md`);
    for (const id of PLATFORM_CONCEPT_IDS) {
      const r = routeOf(id);
      if (r !== undefined) platformCalloutRoutes.set(r, "concept");
    }
    for (const id of PLATFORM_OPS_IDS) {
      const r = routeOf(id);
      if (r !== undefined) platformCalloutRoutes.set(r, "ops");
    }
  }
  return platformCalloutRoutes.get(route);
}

const PLATFORM_CONCEPT_CALLOUT = [
  '!!! note "Applies to both editions"',
  "",
  "    This page describes the Conductor engine that powers both open-source Conductor and Orkes Conductor. Operational defaults mentioned here, such as Redis or Elasticsearch, are specifics of the open-source distribution; Orkes Conductor deployments run the Orkes platform stack.",
].join("\n");

const PLATFORM_OPS_CALLOUT = [
  '!!! note "Open-source Conductor"',
  "",
  "    This page covers operating the open-source Conductor server yourself. Orkes Conductor, whether Orkes-hosted or customer-hosted in your own environment, is installed and operated differently; see [Install and Set Up Orkes Conductor](/content/get-orkes-conductor).",
].join("\n");

function buildNav() {
  createCookbookGeneratedPages();

  const nav = [];
  const navSeen = new Set(["index.md"]);
  nav.push({
    Home: [{ Home: "index.md" }, ...navFromItems([d("devguide/faq", "FAQ")], navSeen)],
  });

  const tabChildren = {};
  for (const [label, items] of ossNavTabs()) {
    tabChildren[label] = navFromItems(items, navSeen);
    nav.push({ [label]: tabChildren[label] });
  }

  // Reserve the Integrations tab's OSS entries before enterprise sidebars are
  // appended elsewhere, so pages like the A2A and MCP guides land here.
  const integrationsChildren = navFromItems(
    [
      d("devguide/integrations", "Overview"),
      cat("Event-Driven Orchestration", [
        d("devguide/how-tos/event-bus", "Overview"),
        d("devguide/how-tos/publish-events", "Publish Events"),
        d("devguide/how-tos/consume-route-events", "Consume and Route Events"),
        d("developer-guides/webhook-integration", "Incoming Webhooks"),
        d("devguide/how-tos/workflow-status-events", "Workflow Status Events"),
      ]),
      d("devguide/ai/mcp-guide", "MCP Integration"),
      d("devguide/ai/a2a-integration", "A2A Integration"),
    ],
    navSeen,
  );

  // Materialize every OSS tab template BEFORE appending any enterprise
  // sidebar. The global dedupe in navFromItems is first-claimant-wins, so a
  // later-built OSS tab (Platform, Learn) would otherwise lose pages to stale
  // enterprise sidebar entries that alias the same docs — that is exactly how
  // the old quickstartSidebar stole the Platform concepts pages into Getting
  // Started. Tabs are still pushed to nav in display order below.
  const platformChildren = navFromItems(platformTabItems(), navSeen);
  const learnChildren = navFromItems(
    [
      d("learn", "Overview"),
      cat("Contribute", [
        d("resources/contribute", "Overview"),
        d("resources/contribute/repositories", "Repositories"),
        d("resources/contributing", "Contribution Guide"),
        d("resources/contribute/best-practices", "Best Practices"),
        d("resources/contribute/code-of-conduct", "Code of Conduct"),
      ]),
      d("resources/contribute/get-help", "Get Help"),
    ],
    navSeen,
  );

  // Layer enterprise-only pages into the OSS tabs. After the reserve pass
  // above, appending a whole enterprise sidebar leaves only its
  // enterprise-only remainder. Developer Guides is routed per top-level group
  // by topic. Survivors are grouped under an "Orkes Enterprise" section so
  // the seam between shared OSS docs and enterprise-only docs stays visible.
  const labelOf = (item) =>
    (typeof item === "string" ? item : item.label || item.id || item.href || "").toLowerCase();
  const guideExtras = { Workflows: [], Agents: [], Integrations: [], Platform: [] };
  for (const item of sidebars.guidesSidebar) {
    const s = labelOf(item);
    let tab = "Workflows";
    if (/\bai\b|agent|prompt|llm|vector|rag/.test(s)) tab = "Agents";
    else if (/event|webhook|gateway|signal|cdc/.test(s)) tab = "Integrations";
    else if (/metric|monitor|cluster|environment|secret|deploy|observ/.test(s)) tab = "Platform";
    guideExtras[tab].push(item);
  }

  // Getting Started keeps its enterprise extras under a labeled "Enterprise"
  // section (Dilip's call); every other tab appends its enterprise-only
  // remainder inline, keeping the sidebar's own group labels.
  const pushEnterprise = (children, items) => {
    const extras = navFromItems(items, navSeen);
    if (extras.length) children.push({ Enterprise: extras });
  };
  const pushExtras = (children, items) => {
    children.push(...navFromItems(items, navSeen));
  };

  pushEnterprise(tabChildren["Getting Started"], sidebars.quickstartSidebar);
  pushExtras(tabChildren.Workflows, guideExtras.Workflows);
  pushExtras(tabChildren.Agents, [...guideExtras.Agents, ...sidebars.aiSidebar]);
  pushExtras(tabChildren["Design Patterns"], sidebars.cookbookSidebar);
  pushExtras(tabChildren["AI Cookbook"], sidebars.aiCookbookSidebar);
  pushExtras(tabChildren.SDK, sidebars.sdksSidebar);

  pushExtras(integrationsChildren, [
    ...guideExtras.Integrations,
    ...sidebars.eventingSidebar,
    cat("Integration Catalog", sidebars.integrationsSidebar),
  ]);
  nav.push({ Integrations: integrationsChildren });

  nav.push({ Security: navFromItems(sidebars.rbacSidebar, navSeen) });
  pushExtras(learnChildren, sidebars.contributeSidebar);
  nav.push({ Learn: learnChildren });
  nav.push({ Reference: navFromItems(sidebars.referenceSidebar, navSeen) });
  pushExtras(platformChildren, [...guideExtras.Platform, ...sidebars.deploySidebar]);
  nav.push({ Platform: platformChildren });
  nav.push({ "Orkes Cloud": navFromItems(sidebars.orkesCloudSidebar, navSeen) });

  // Keep legacy indexed category URLs even when their groups are intentionally
  // removed from the visible navigation.
  createGeneratedPage(
    "category/developer-guides",
    "Developer Guides",
    "Explore developer guides for building, running, and managing workflows in Orkes Conductor, covering workers, workflow execution, monitoring, eventing, and orchestration patterns.",
    sidebars.guidesSidebar,
  );

  createGeneratedPage(
    "category/conceptual-guides",
    "Conceptual Guides",
    "Understand the architecture and execution model behind Orkes Conductor workflows, task queues, workers, persistence, and durable orchestration.",
    [
      {
        type: "doc",
        id: "core-concepts",
        label: "Conductor Architecture and Worker Polling",
      },
      { type: "doc", id: "core-concepts" },
    ],
  );

  createGeneratedPage(
    "developer-guides/building-workflows",
    "Building Workflows",
    "Learn the fundamentals of building workflows in Orkes Conductor, including workflow structure, task configuration, parameter wiring, validation, secrets, error handling, and rate limits.",
    [
      { type: "doc", id: "quickstart/workflows" },
      { type: "doc", id: "developer-guides/write-workflows-using-code" },
      {
        type: "doc",
        id: "developer-guides/build-workflows-using-conductor-ui",
        label: "Build Workflows Using UI",
      },
      { type: "doc", id: "developer-guides/convert-bpmn-to-workflows" },
      { type: "doc", id: "quickstart/tasks" },
      {
        type: "doc",
        id: "developer-guides/passing-inputs-to-task-in-conductor",
        label: "Parameter Mapping",
      },
      { type: "doc", id: "developer-guides/rate-limits" },
      { type: "doc", id: "developer-guides/error-handling" },
    ],
  );

  createGeneratedPage(
    "workers",
    "Task Workers and Queues",
    "Learn how to configure and manage task workers and queues, including writing workers, scaling them, and routing tasks to the appropriate workers.",
    [
      { type: "doc", id: "quickstart/workers" },
      { type: "doc", id: "developer-guides/scaling-workers" },
      { type: "doc", id: "developer-guides/task-to-domain" },
    ],
  );

  createGeneratedPage(
    "developer-guides/deploying-workflows",
    "Testing, Monitoring, and Querying Workflows",
    "Learn best practices for testing, monitoring, and querying workflow executions, including unit and regression testing, observability metrics, execution search, and CI/CD integration.",
    [
      { type: "doc", id: "developer-guides/unit-and-regression-tests" },
      {
        type: "doc",
        id: "developer-guides/debugging-workflows",
        label: "Search / Query Executions",
      },
      { type: "doc", id: "developer-guides/metrics-and-observability" },
      { type: "doc", id: "developer-guides/integration-with-cicd" },
    ],
  );

  createGeneratedPage(
    "eventing",
    "Eventing",
    "Learn how workflows interact with external systems using event handlers, webhooks, and event publishing for event-driven automation.",
    [
      { type: "doc", id: "developer-guides/event-handler" },
      { type: "doc", id: "developer-guides/webhook-integration" },
    ],
  );

  // Preserve the old Docusaurus /search route even though Material uses a search overlay.
  generatedPages.set(
    "search",
    `---\ntitle: "Search"\ndescription: "Search Orkes Conductor documentation for workflow orchestration, AI agents, APIs, SDKs, integrations, tasks, workers, and operations guides."\n---\n\n# Search\n\nUse the search field in the header to search the Orkes Conductor documentation.\n\nSearch covers developer guides, quickstarts, API references, SDK guides, integration setup, workflow operators, system tasks, AI tasks, tutorials, and operational guidance. Use product terms, task names, endpoint names, SDK languages, or workflow concepts to find the page that matches the implementation detail you need.\n\nFor best results, search for the resource you are configuring, the task type shown in a workflow definition, the API endpoint name, or the operational behavior you are trying to control, such as retries, timeouts, schedules, webhooks, or human approvals.\n`,
  );
  titleByRoute.set("search", "Search");

  return nav;
}

function writeMkdocsConfig(nav) {
  const navLines = yamlNav(nav, 2).join("\n");
const mkdocs = `site_name: Orkes Conductor Documentation
site_description: ${SITE_DESCRIPTION}
site_url: ${SITE_URL}
repo_url: https://github.com/conductor-oss/conductor
edit_uri: ''
strict: false
use_directory_urls: false
docs_dir: mkdocs_content
site_dir: build

nav:
${navLines}

not_in_nav: |
  search.md
  integrations/ai-llm/aws-bedrock-llama2.md

theme:
  name: material
  logo: img/branding/orkes-logo-purple-4x.png
  favicon: img/branding/orkes-favicon-purple.png
  custom_dir: mkdocs_overrides
  palette:
    - scheme: default
      primary: custom
      toggle:
        icon: material/brightness-7
        name: Switch to dark mode
    - scheme: slate
      primary: custom
      toggle:
        icon: material/brightness-4
        name: Switch to light mode
  font: false
  features:
    - navigation.tabs
    - navigation.tabs.sticky
    - navigation.indexes
    - navigation.footer
    - navigation.sections
    - navigation.expand
    - navigation.top
    - search.highlight
    - search.suggest
    - content.code.copy
    - content.code.annotate
    - content.tabs.link
    - toc.follow

extra:
  generator: false
  homepage: https://orkes.io
  social:
    - icon: fontawesome/brands/github
      link: https://github.com/conductor-oss/conductor
    - icon: fontawesome/brands/slack
      link: https://join.slack.com/t/orkes-conductor/shared_invite/zt-4gilmdmpj-Fu_PxACC60BG4ctur8OeDg
    - icon: fontawesome/brands/youtube
      link: https://www.youtube.com/@orkesio

extra_css:
  - css/custom.css

plugins:
  - search
  - macros

markdown_extensions:
  - admonition
  - attr_list
  - md_in_html
  - meta
  - tables
  - pymdownx.highlight:
      anchor_linenums: true
  - pymdownx.inlinehilite
  - pymdownx.snippets:
      base_path:
        - ${path.dirname(OSS_DOCS)}
        - .
      check_paths: false
  - pymdownx.superfences:
      custom_fences:
        - name: mermaid
          class: mermaid
          format: !!python/name:main.mermaid_fence
  - pymdownx.tabbed:
      alternate_style: true
  - pymdownx.details

copyright: Orkes, Inc.
`;
  // Wire the mkdocs-redirects plugin from docs-redirects.json (old Orkes route
  // → canonical route, for the many:1 pages served from a single OSS page).
  let mkdocsOut = mkdocs;
  const redirectsFile = path.join(ROOT, "docs-redirects.json");
  if (fs.existsSync(redirectsFile)) {
    const redirects = JSON.parse(read(redirectsFile));
    const entries = Object.entries(redirects)
      .map(([from, to]) => {
        // A target may carry an anchor (page#section); the .md goes before it.
        const [toPage, toAnchor] = to.split("#");
        return `        ${from}.md: ${toPage}.md${toAnchor ? `#${toAnchor}` : ""}`;
      })
      .join("\n");
    if (entries) {
      mkdocsOut = mkdocsOut.replace(
        "plugins:\n  - search\n",
        `plugins:\n  - search\n  - redirects:\n      redirect_maps:\n${entries}\n`,
      );
    }
  }
  // The `macros` plugin (above) runs conductor-oss/main.py's on_pre_page_macros
  // hook at build time: it injects the per-page summary card after each H1 and
  // the shared SDK "Start here"/"Featured examples" tables. mkdocs-macros loads
  // `main.py` from the config dir (repo root), so vendor a copy of the OSS file
  // there on every build to stay in sync with the OSS source.
  const ossMainPy = path.join(OSS_DOCS, "..", "main.py");
  if (fs.existsSync(ossMainPy)) {
    let mainPy = read(ossMainPy);
    // "Run your first workflow" is served at the Orkes /quickstarts URL (1:1
    // remap in shared-docs-map.json), so point the SDK-intro link there.
    mainPy = mainPy.replace(/\.\.\/\.\.\/quickstart\/first-workflow\.md/g, "../quickstarts.md");
    // sdk_intro()'s remaining quickstart links assume the OSS 2-level path
    // (documentation/clientsdks/*.md), but we remap SDK pages to a 1-level route
    // (sdks/*.md). Adjust the relative depth so mkdocs resolves them from our
    // layout (mkdocs_content/sdks/<name>.md -> ../quickstart/...).
    mainPy = mainPy.replace(/\.\.\/\.\.\/quickstart\//g, "../quickstart/");
    write(path.join(ROOT, "main.py"), mainPy);
  } else {
    throw new Error(
      `macros plugin is enabled but OSS main.py was not found at ${ossMainPy}. ` +
        "It provides on_pre_page_macros (summary cards + SDK intro).",
    );
  }
  write(path.join(ROOT, "mkdocs.yml"), mkdocsOut);
}

// Server-rendered "Get a demo" button + modal for the docs header (CLOUD-1314).
// Same HubSpot form as the orkes.io header; GTM/LinkedIn aren't loaded on docs,
// so the conversion pushes are guarded no-ops here.
const ORKES_DEMO_CTA_BLOCK = `{% block header %}
  {{ super() }}
  <button type="button" class="orkes-demo-cta" data-orkes-demo>Get a demo</button>
  <style>
    /* Header button — hidden until moved into the header bar. */
    .orkes-demo-cta { display: none; }
    .md-header__inner .orkes-demo-cta {
      display: inline-flex; align-items: center; flex-shrink: 0;
      height: 36px; margin-left: 1rem; padding: 0 16px;
      border: 1px solid #835edd; border-radius: 6px; background: #fff; color: #27223d;
      font: inherit; font-size: 15px; font-weight: 600; white-space: nowrap; cursor: pointer;
      transition: background-color 0.2s;
    }
    .md-header__inner .orkes-demo-cta:hover { background: #f6f3fd; }
    [data-md-color-scheme="slate"] .md-header__inner .orkes-demo-cta { background: transparent; color: #e6defa; }
    /* Phones (Material's <720px breakpoint) — CLOUD-1330: the header row must
       fit the viewport (no horizontal scroll). Drop the header Slack/YouTube
       icons (they're in the footer), drop the empty title slot's margins, and
       use a compact button that can shrink rather than overflow. */
    @media screen and (max-width: 44.984375em) {
      .md-header__inner .md-header__social { display: none; }
      /* No dark-mode toggle in the phone header (CLOUD-1331) — wasted space.
         Desktop/tablet keep it; the saved scheme still applies on phones. */
      .md-header__inner [data-md-component="palette"] { display: none; }
      /* Logo, menu and search buttons: no margins, so the full label fits. */
      .md-header__inner .md-header__button { margin: 0; }
      /* Keep the title slot as a flexible spacer, but hide its text: on a phone
         there's only room for a truncated "A…". */
      .md-header__inner .md-header__title { margin-left: 0; margin-right: 0; visibility: hidden; }
      .md-header__inner .orkes-demo-cta {
        flex-shrink: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis;
        height: 32px; margin-left: 0.25rem; padding: 0 8px; font-size: 13px;
      }
    }

    /* Modal — ported from the orkes.io demo modal (marketing-site
       src/components/solution-landings/demoModal.css), scoped under
       .orkes-demo-modal so nothing leaks into the docs theme. */
    .orkes-demo-modal { position: fixed; inset: 0; z-index: 1000; overflow-y: auto; background: rgba(0, 0, 0, 0.5); }
    .orkes-demo-modal[hidden] { display: none; }
    .orkes-demo-modal__center { display: flex; min-height: 100%; align-items: center; justify-content: center; padding: 16px; }
    .orkes-demo-modal, .orkes-demo-modal * { box-sizing: border-box; }
    .orkes-demo-modal__card { position: relative; display: flex; width: 100%; max-width: 800px; overflow: hidden; border-radius: 16px; background: #fff; color: #313435; font-size: 16px; line-height: 1.5; text-align: left; }
    .orkes-demo-modal__close { position: absolute; inset: 10px 10px auto auto; z-index: 1; width: 32px; height: 32px; padding: 4px; border: 0; border-radius: 50vh; background: transparent; cursor: pointer; }
    .orkes-demo-modal__close img { display: block; width: 24px; height: 24px; }
    .orkes-demo-modal__content { display: flex; flex-direction: column; align-items: flex-start; width: 60%; padding: 30px; }
    .orkes-demo-modal__title { margin: 0 0 10px; color: #313435; font-size: 32px; font-weight: 600; line-height: 1.2; }
    .orkes-demo-modal__sub { margin: 0 0 12px; color: #333; font-size: 16px; font-weight: 300; line-height: 24px; }
    .orkes-demo-modal__spinner { width: 40px; height: 40px; margin: 80px auto; border: 3px solid #dddcf4; border-top-color: #6c37bd; border-radius: 50%; animation: orkes-demo-spin 0.7s linear infinite; }
    @keyframes orkes-demo-spin { to { transform: rotate(360deg); } }

    #orkes-demo-form { width: 100%; }
    #orkes-demo-form .hbspt-form { max-width: 450px; margin: 0 auto; background: #fff; }
    #orkes-demo-form .hs-form { margin: 10px 0; padding: 0; font-size: 14px; line-height: 20px; background: #fff; }
    #orkes-demo-form .hs-form-field { margin-bottom: 24px; }
    #orkes-demo-form .hs-form .input { margin-right: 0; }
    #orkes-demo-form .hs-form .hs-form-field label { display: none; }
    #orkes-demo-form fieldset { max-width: none !important; }
    #orkes-demo-form .hs-form input[type="text"],
    #orkes-demo-form .hs-form input[type="email"],
    #orkes-demo-form .hs-form input[type="tel"],
    #orkes-demo-form .hs-form select {
      width: 100% !important; height: 46px; padding: 12px 15px; border: 1px solid #ddd; border-radius: 8px;
      background-color: #fff; color: #333; font: inherit; font-size: 16px; outline: none;
    }
    #orkes-demo-form .hs-form select {
      appearance: none;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke='currentColor' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpolyline points='6 9 12 15 18 9'%3E%3C/polyline%3E%3C/svg%3E");
      background-repeat: no-repeat; background-position: right 10px center; background-size: 20px;
    }
    #orkes-demo-form .hs-form input::placeholder { color: #999; }
    #orkes-demo-form .form-columns-2 { display: flex; gap: 20px; }
    #orkes-demo-form .form-columns-2 .hs-form-field { flex: 1; width: auto !important; float: none !important; }
    #orkes-demo-form .form-columns-1 .hs-form-field { width: 100% !important; float: none !important; }
    #orkes-demo-form .hs-form input[type="submit"] {
      width: 100% !important; height: 46px; border: none; border-radius: 8px; cursor: pointer;
      background-image: linear-gradient(120deg, #835edd, #1dcaff); color: #fff; font: inherit; font-size: 18px;
      transition: box-shadow 0.2s, transform 0.2s;
    }
    #orkes-demo-form .hs-form input[type="submit"]:hover { transform: translate(2px, -2px); box-shadow: -1px 1px 16px 1px #0003; }
    #orkes-demo-form .hs-error-msgs { position: relative; margin: -10px 0 10px 5px; padding: 0; list-style: none; color: #f56c6c; font-size: 16px; }
    #orkes-demo-form fieldset .hs-error-msgs { display: none; }
    #orkes-demo-form .submitted-message { display: none !important; }

    .orkes-demo-modal__dev { display: flex; flex-direction: column; align-items: center; gap: 20px; width: 100%; text-align: center; color: #333; font-size: 16px; font-weight: 300; }
    .orkes-demo-modal__dev a {
      display: flex; align-items: center; justify-content: center; height: 44px; padding: 0 1.5rem;
      border: 2px solid transparent; border-radius: 6px; color: #313435; font-size: 14px; font-weight: 400; text-decoration: none;
      background: linear-gradient(#fff, #fff) padding-box, linear-gradient(120deg, #835edd, #1dcaff) border-box;
      transition: box-shadow 0.2s, transform 0.2s;
    }
    .orkes-demo-modal__dev a:hover { transform: translate(2px, -2px); box-shadow: -1px 1px 16px 1px #0003; }

    .orkes-demo-modal__done { display: flex; flex-direction: column; align-items: center; gap: 10px; width: 100%; max-width: 450px; margin: 20px auto; padding: 20px; text-align: center; }
    .orkes-demo-modal__done h3 { margin: 8px 0 0; color: #313435; font-size: 20px; font-weight: 600; }
    .orkes-demo-modal__done p { margin: 0; color: #57637f; }
    .orkes-demo-modal__done button { min-width: 120px; height: 46px; margin-top: 8px; border: none; border-radius: 8px; cursor: pointer; background-image: linear-gradient(120deg, #835edd, #1dcaff); color: #fff; font: inherit; font-size: 18px; }

    .orkes-demo-modal__aside {
      width: 40%; padding: 60px 30px; border: 1px solid #342960; border-top-right-radius: 15px; border-bottom-right-radius: 15px; color: #fff;
      background-image: linear-gradient(#27223d, #27223d00), url("{{ 'img/demo-modal/testimonial-patch.jpg' | url }}");
      background-position: 0 0, 50%; background-size: auto, cover;
    }
    .orkes-demo-modal__aside > img { margin-bottom: 20px; }
    .orkes-demo-modal__quote { margin: 0; font-size: 16px; font-weight: 300; line-height: 30px; }
    .orkes-demo-modal__credit { display: flex; align-items: center; gap: 10px; margin-top: 20px; }
    .orkes-demo-modal__credit img { height: 72px; border-radius: 50vw; }
    .orkes-demo-modal__credit div { display: flex; flex-direction: column; line-height: 26px; }

    @media screen and (max-width: 991px) {
      .orkes-demo-modal__aside { display: none; }
      .orkes-demo-modal__card { min-width: 80vw; }
      .orkes-demo-modal__content { width: 100%; }
      .orkes-demo-modal__title, .orkes-demo-modal__sub { width: 100%; text-align: center; }
      #orkes-demo-form { max-width: 500px; margin: auto; }
    }
    @media screen and (max-width: 420px) {
      .orkes-demo-modal__card { min-width: 95vw; }
      #orkes-demo-form .form-columns-2 { flex-direction: column; gap: 0; }
    }
  </style>
  <script>
    (function () {
      var btn = document.querySelector("[data-orkes-demo]");
      var inner = document.querySelector(".md-header__inner");
      if (!btn || !inner) return;
      inner.appendChild(btn);

      var IMG = "{{ 'img/demo-modal/' | url }}";
      var modal = null;

      function formView() {
        return (
          '<div id="orkes-demo-form"><div class="orkes-demo-modal__spinner"></div></div>' +
          '<div class="orkes-demo-modal__dev">Are you a student or working on a personal project?' +
            '<a href="https://developer.orkescloud.com/" target="_blank" rel="noopener">Check out our developer edition here</a>' +
          '</div>'
        );
      }
      function showSubmitted() {
        modal.querySelector(".orkes-demo-modal__title").textContent = "You\\u2019re all set!";
        modal.querySelector(".orkes-demo-modal__sub").textContent = "Form submitted successfully";
        modal.querySelector(".orkes-demo-modal__body").innerHTML =
          '<div class="orkes-demo-modal__done">' +
            '<svg width="64" height="64" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#10B981"/><path d="M9 12l2 2 4-4" stroke="white" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>' +
            '<h3>Thanks for submitting a demo request</h3>' +
            '<p>A team member will reach out shortly to schedule a time to connect.</p>' +
            '<button type="button" data-orkes-demo-done>Got it</button>' +
          '</div>';
        modal.querySelector("[data-orkes-demo-done]").addEventListener("click", close);
      }
      function createForm() {
        if (!window.hbspt) return;
        window.hbspt.forms.create({
          portalId: "20882608",
          formId: "e0553b12-5fe4-4b27-86a8-3e619c4f6319",
          target: "#orkes-demo-form",
          onFormReady: function () {
            var s = modal.querySelector(".orkes-demo-modal__spinner");
            if (s) s.remove();
          },
          onFormSubmit: function ($form, data) {
            // Same conversion signals as the orkes.io modal. GTM / LinkedIn
            // aren't loaded on docs, so these are no-ops here unless they are.
            var email = "";
            (data || []).forEach(function (f) { if (f.name === "email") email = f.value; });
            if (window.dataLayer) window.dataLayer.push({ event: "formSubmitted", leadsUserData: { email: email } });
            if (window.lintrk) window.lintrk("track", { conversion_id: 19206580 });
          },
          onFormSubmitted: showSubmitted,
        });
      }
      function loadHubSpot() {
        if (window.hbspt) return createForm();
        var s = document.createElement("script");
        s.src = "https://js.hsforms.net/forms/embed/v2.js";
        s.async = true;
        s.onload = createForm;
        s.onerror = function () {
          var f = modal.querySelector("#orkes-demo-form");
          if (f) f.innerHTML = '<p>Couldn\\u2019t load the form. <a href="https://orkes.io/demo">Request a demo on orkes.io</a>.</p>';
        };
        document.head.appendChild(s);
      }
      function close() {
        // Remove the modal so the next open starts with a fresh form.
        if (modal) modal.remove();
        modal = null;
        document.body.style.overflow = "";
        btn.focus();
      }
      function onKey(e) {
        if (e.key === "Escape" && modal) close();
      }
      function open() {
        if (modal) return;
        modal = document.createElement("div");
        modal.className = "orkes-demo-modal";
        modal.setAttribute("role", "dialog");
        modal.setAttribute("aria-modal", "true");
        modal.setAttribute("aria-labelledby", "orkes-demo-title");
        modal.innerHTML =
          '<div class="orkes-demo-modal__center">' +
            '<div class="orkes-demo-modal__card">' +
              '<button type="button" class="orkes-demo-modal__close" aria-label="Close"><img src="' + IMG + 'close-icon.svg" alt=""></button>' +
              '<div class="orkes-demo-modal__content">' +
                '<h2 id="orkes-demo-title" class="orkes-demo-modal__title">See Orkes in action</h2>' +
                '<p class="orkes-demo-modal__sub">Book a 30 minute demo and get access to an Enterprise Free Trial</p>' +
                '<div class="orkes-demo-modal__body" style="width:100%">' + formView() + '</div>' +
              '</div>' +
              '<div class="orkes-demo-modal__aside">' +
                '<img src="' + IMG + 'foxtel-logo.svg" alt="Foxtel" loading="lazy">' +
                '<p class="orkes-demo-modal__quote">\\u201COrkes has been instrumental in increasing developer agility, creating cost efficiencies, and building highly reliable and secure applications. We\\u2019re so impressed with the results that we are migrating more workflows from other platforms to Orkes and initiating all flows on Orkes.\\u201D</p>' +
                '<div class="orkes-demo-modal__credit">' +
                  '<img src="' + IMG + 'thisara.png" alt="Thisara Alawala" loading="lazy">' +
                  '<div><span>Thisara Alawala,</span><span class="orkes-demo-modal__quote">Lead Architect, Foxtel</span></div>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>';
        document.body.appendChild(modal);
        modal.addEventListener("click", function (e) {
          if (e.target === modal || e.target.classList.contains("orkes-demo-modal__center")) close();
        });
        modal.querySelector(".orkes-demo-modal__close").addEventListener("click", close);
        document.body.style.overflow = "hidden";
        modal.querySelector(".orkes-demo-modal__close").focus();
        loadHubSpot();
      }
      document.addEventListener("keydown", onKey);
      btn.addEventListener("click", open);
    })();
  </script>
{% endblock %}
`;

function writeOverrides() {
  copyRecursive(path.join(OSS_DOCS, "overrides"), OVERRIDES_DIR);

  write(
    path.join(OVERRIDES_DIR, "partials", "logo.html"),
    `<img class="md-logo__light" src="{{ 'img/branding/orkes-logo-purple-4x.png' | url }}" alt="Orkes">
<img class="md-logo__dark" src="{{ 'img/branding/orkes-logo-purple-inverted-4x.png' | url }}" alt="Orkes">
`,
  );

  // Footer override: keep Material's prev/next page navigation, drop the default
  // meta bar (copyright/social), and append the marketing-site footer so the docs
  // match orkes.io (a copy of marketing-site src/components/SiteFooter.astro;
  // keep the two in step). Links are root-absolute: docs is served at orkes.io/content.
  write(
    path.join(OVERRIDES_DIR, "partials", "footer.html"),
    `<footer class="md-footer">
  {% if "navigation.footer" in features %}
    {% if page.previous_page or page.next_page %}
      {% if page.meta and page.meta.hide %}
        {% set hidden = "hidden" if "footer" in page.meta.hide %}
      {% endif %}
      <nav class="md-footer__inner md-grid" aria-label="{{ lang.t('footer') }}" {{ hidden }}>
        {% if page.previous_page %}
          {% set direction = lang.t("footer.previous") %}
          <a href="{{ page.previous_page.url | url }}" class="md-footer__link md-footer__link--prev" aria-label="{{ direction }}: {{ page.previous_page.title | e }}">
            <div class="md-footer__button md-icon">
              {% set icon = config.theme.icon.previous or "material/arrow-left" %}
              {% include ".icons/" ~ icon ~ ".svg" %}
            </div>
            <div class="md-footer__title">
              <span class="md-footer__direction">{{ direction }}</span>
              <div class="md-ellipsis">{{ page.previous_page.title }}</div>
            </div>
          </a>
        {% endif %}
        {% if page.next_page %}
          {% set direction = lang.t("footer.next") %}
          <a href="{{ page.next_page.url | url }}" class="md-footer__link md-footer__link--next" aria-label="{{ direction }}: {{ page.next_page.title | e }}">
            <div class="md-footer__title">
              <span class="md-footer__direction">{{ direction }}</span>
              <div class="md-ellipsis">{{ page.next_page.title }}</div>
            </div>
            <div class="md-footer__button md-icon">
              {% set icon = config.theme.icon.next or "material/arrow-right" %}
              {% include ".icons/" ~ icon ~ ".svg" %}
            </div>
          </a>
        {% endif %}
      </nav>
    {% endif %}
  {% endif %}
</footer>

<footer class="sf">
  <div class="sf-inner">
    <div class="sf-top">
      <div class="sf-brand">
        <a class="sf-logo" href="/" aria-label="Orkes home"><img class="sf-mark" src="{{ 'img/footer/orkes-mark.svg' | url }}" alt="" width="29" height="28" loading="lazy" decoding="async"><img class="sf-wordmark" src="{{ 'img/footer/orkes-wordmark.svg' | url }}" alt="Orkes" width="69" height="22" loading="lazy" decoding="async"></a>
        <p>Orkes Conductor: the durable workflow and agent runtime.</p>
        <a class="sf-talk" href="/talk-to-an-expert">Talk to an engineer <span aria-hidden="true">↗</span></a>
        <a class="sf-soc" href="/security"><img src="{{ 'img/footer/aicpa-soc-badge-128.webp' | url }}" alt="AICPA SOC" width="64" height="64" loading="lazy" decoding="async"><span><strong>SOC 2 Type 2 compliant</strong>Report available on request</span></a>
      </div>
      <div>
        <h3>Orkes Conductor</h3>
        <a href="/#what">See it in action</a>
        <a href="/platform">Workflow orchestration</a>
        <a href="/use-cases/agentic-workflows">Agent orchestration</a>
        <a href="/durable-execution-platform-orkes-build-resilient-fault-tolerant-workflows">Durable execution</a>
        <a href="/#get-started">Get started</a>
        <a href="/#deployment">Deployment</a>
        <a href="/pricing">Pricing</a>
        <a href="/security">Security</a>
        <a href="/case-studies">Customers</a>
      </div>
      <div>
        <h3>Compare</h3>
        <a href="/compare/orkes-conductor-vs-temporal">vs Temporal</a>
        <a href="/compare/langgraph">vs LangGraph</a>
        <a href="/compare/restate">vs Restate</a>
        <a href="/compare/bpmn">vs BPMN</a>
        <a href="/compare/inngest">vs Inngest</a>
        <a href="/compare">All comparisons</a>
      </div>
      <div>
        <h3>Developers</h3>
        <a href="https://orkes.io/content/">Documentation</a>
        <a href="https://github.com/conductor-oss/python-sdk/tree/main/docs/agents">Agent SDK docs</a>
        <a href="https://github.com/conductor-oss/conductor">Conductor OSS ↗</a>
        <a href="https://github.com/conductor-oss/conductor-cli">Conductor OSS CLI ↗</a>
        <a href="https://join.slack.com/t/orkes-conductor/shared_invite/zt-4gilmdmpj-Fu_PxACC60BG4ctur8OeDg">Slack community ↗</a>
        <h3>Guides</h3>
        <a href="/blog/what-is-workflow-orchestration">What is workflow orchestration?</a>
        <a href="/blog/what-is-ai-agent-orchestration">What is AI agent orchestration?</a>
        <a href="/blog/what-is-durable-execution">What is durable execution?</a>
      </div>
      <div>
        <h3>Company</h3>
        <a href="/about-us">About us</a>
        <a href="/careers">Careers</a>
        <a href="/blog">Blog</a>
        <a href="/legal">Legal Hub</a>
        <a href="/privacy-policy">Privacy policy</a>
      </div>
    </div>
    <div class="sf-bottom">
      <span>© {{ build_date_utc.year }} Orkes. All rights reserved.</span>
      <div class="sf-social">
        <a href="https://twitter.com/orkesio" aria-label="X" target="_blank" rel="noopener noreferrer"><svg aria-hidden="true" focusable="false" width="28" height="28" viewBox="0 0 28 28" fill="none" ><path d="M14 28C21.732 28 28 21.732 28 14C28 6.26801 21.732 0 14 0C6.26801 0 0 6.26801 0 14C0 21.732 6.26801 28 14 28Z" class="sf-ring"></path><path transform="translate(7.5 7.5) scale(0.54)" d="M18.901 1.153h3.68l-8.04 9.19L24 22.846h-7.406l-5.8-7.584-6.638 7.584H.474l8.6-9.83L0 1.154h7.594l5.243 6.932ZM17.61 20.644h2.039L6.486 3.24H4.298Z" class="sf-glyph"></path></svg></a>
        <a href="https://www.youtube.com/channel/UCI7sk4DD6F6r9CWg9gHRlVg" aria-label="YouTube" target="_blank" rel="noopener noreferrer"><svg aria-hidden="true" focusable="false" width="28" height="28" viewBox="0 0 28 28" fill="none" ><path d="M14 28C21.732 28 28 21.732 28 14C28 6.26801 21.732 0 14 0C6.26801 0 0 6.26801 0 14C0 21.732 6.26801 28 14 28Z" class="sf-ring"></path><path d="M22 11.7625C22 9.68171 20.3311 8 18.2662 8H8.73378C6.66889 8 5 9.68171 5 11.7625V16.2375C5 18.3183 6.66889 20 8.73378 20H18.2662C20.3311 20 22 18.3183 22 16.2375V11.7625ZM16.3852 14.3278L12.114 16.4656C11.9443 16.5511 11.3785 16.4371 11.3785 16.2375V11.8622C11.3785 11.6627 11.9584 11.5487 12.114 11.6485L16.2013 13.9002C16.371 14 16.5549 14.2423 16.3852 14.342V14.3278Z" class="sf-glyph"></path></svg></a>
        <a href="https://www.linkedin.com/company/orkes-inc" aria-label="LinkedIn" target="_blank" rel="noopener noreferrer"><svg aria-hidden="true" focusable="false" width="28" height="28" viewBox="0 0 28 28" fill="none" ><path d="M14 28C21.732 28 28 21.732 28 14C28 6.26801 21.732 0 14 0C6.26801 0 0 6.26801 0 14C0 21.732 6.26801 28 14 28Z" class="sf-ring"></path><path d="M7.88697 11.1804H10.6351V19.9908H7.88697V11.1804ZM9.25411 6.80273C10.1379 6.80273 10.8422 7.52083 10.8422 8.39083C10.8422 9.26083 10.1379 9.97892 9.25411 9.97892C8.3703 9.97892 7.66602 9.26083 7.66602 8.39083C7.66602 7.52083 8.3703 6.80273 9.25411 6.80273Z" class="sf-glyph"></path><path d="M12.3477 11.1799H14.9715V12.3814H15.0129C15.3858 11.6909 16.2696 10.959 17.6091 10.959C20.3848 10.959 20.8958 12.7818 20.8958 15.1571V19.9904H18.1615V15.7095C18.1615 14.6876 18.1477 13.3757 16.7391 13.3757C15.3305 13.3757 15.0958 14.4942 15.0958 15.6404V20.0042H12.3615V11.1937L12.3477 11.1799Z" class="sf-glyph"></path></svg></a>
        <a href="https://join.slack.com/t/orkes-conductor/shared_invite/zt-4gilmdmpj-Fu_PxACC60BG4ctur8OeDg" aria-label="Slack" target="_blank" rel="noopener noreferrer"><svg aria-hidden="true" focusable="false" width="27" height="28" viewBox="0 0 27 28" fill="none" ><path d="M13.5 28C20.9558 28 27 21.732 27 14C27 6.26801 20.9558 0 13.5 0C6.04416 0 0 6.26801 0 14C0 21.732 6.04416 28 13.5 28Z" class="sf-ring"></path><path d="M8.40518 16.2124C8.40518 17.2757 7.54899 18.1181 6.49946 18.1181C5.44994 18.1181 4.59375 17.2619 4.59375 16.2124C4.59375 15.1628 5.44994 14.3066 6.49946 14.3066H8.40518V16.2124ZM9.35804 16.2124C9.35804 15.149 10.2142 14.3066 11.2637 14.3066C12.3133 14.3066 13.1695 15.1628 13.1695 16.2124V20.9905C13.1695 22.0538 12.3133 22.8962 11.2637 22.8962C10.2142 22.8962 9.35804 22.04 9.35804 20.9905V16.2124Z" class="sf-glyph"></path><path d="M11.2777 8.53408C10.2144 8.53408 9.37198 7.67789 9.37198 6.62837C9.37198 5.57885 10.2282 4.72266 11.2777 4.72266C12.3272 4.72266 13.1834 5.57885 13.1834 6.62837V8.53408H11.2777ZM11.2777 9.50075C12.341 9.50075 13.1834 10.3569 13.1834 11.4065C13.1834 12.456 12.3272 13.3122 11.2777 13.3122H6.48579C5.42246 13.3122 4.58008 12.456 4.58008 11.4065C4.58008 10.3569 5.43627 9.50075 6.48579 9.50075H11.2777Z" class="sf-glyph"></path><path d="M18.9283 11.4203C18.9283 10.3569 19.7845 9.51456 20.8341 9.51456C21.8836 9.51456 22.7398 10.3708 22.7398 11.4203C22.7398 12.4698 21.8836 13.326 20.8341 13.326H18.9283V11.4203ZM17.9755 11.4203C17.9755 12.4836 17.1193 13.326 16.0698 13.326C15.0203 13.326 14.1641 12.4698 14.1641 11.4203V6.62837C14.1641 5.56504 15.0203 4.72266 16.0698 4.72266C17.1193 4.72266 17.9755 5.57885 17.9755 6.62837V11.4203Z" class="sf-glyph"></path><path d="M16.0561 19.0846C17.1194 19.0846 17.9618 19.9408 17.9618 20.9903C17.9618 22.0398 17.1056 22.896 16.0561 22.896C15.0066 22.896 14.1504 22.0398 14.1504 20.9903V19.0846H16.0561ZM16.0561 18.1317C14.9928 18.1317 14.1504 17.2756 14.1504 16.226C14.1504 15.1765 15.0066 14.3203 16.0561 14.3203H20.848C21.9113 14.3203 22.7537 15.1765 22.7537 16.226C22.7537 17.2756 21.8975 18.1317 20.848 18.1317H16.0561Z" class="sf-glyph"></path></svg></a>
        <a href="https://github.com/conductor-oss/conductor" aria-label="GitHub" target="_blank" rel="noopener noreferrer"><svg aria-hidden="true" focusable="false" width="27" height="27" viewBox="0 0 27 27" fill="none" ><path fill-rule="evenodd" clip-rule="evenodd" d="M13.4933 0C6.03148 0 0 6.18645 0 13.8399C0 19.9572 3.85907 25.1333 9.22939 26.974C9.90405 27.0986 10.1604 26.6834 10.1604 26.3097C10.1604 25.9776 10.1469 24.898 10.1469 23.7355C6.76012 24.3721 5.88306 22.8913 5.61319 22.1024C5.46477 21.701 4.8036 20.4831 4.23688 20.1509C3.76462 19.888 3.08996 19.2513 4.22339 19.2375C5.28936 19.2237 6.04498 20.234 6.30135 20.6492C7.51574 22.739 9.45877 22.1577 10.2279 21.7979C10.3493 20.8983 10.7001 20.2893 11.0915 19.9433C8.09595 19.5973 4.95202 18.4071 4.95202 13.1064C4.95202 11.5979 5.47826 10.3523 6.32834 9.38348C6.1934 9.03748 5.72114 7.6258 6.46327 5.71589C6.46327 5.71589 7.5967 5.35605 10.1739 7.14141C11.2534 6.82309 12.4003 6.67085 13.5472 6.67085C14.6942 6.67085 15.8411 6.82309 16.9205 7.14141C19.4978 5.34221 20.6312 5.71589 20.6312 5.71589C21.3733 7.61196 20.901 9.03748 20.7661 9.38348C21.6297 10.3523 22.1424 11.584 22.1424 13.1064C22.1424 18.421 18.985 19.5973 15.9895 19.9433C16.4753 20.3724 16.8936 21.2028 16.8936 22.5037C16.8936 24.3583 16.8801 25.8392 16.8801 26.3097C16.8801 26.6696 17.1364 27.1124 17.8111 26.974C23.1409 25.1333 27 19.9433 27 13.8399C26.9865 6.18645 20.955 0 13.4933 0Z" class="sf-ring"></path></svg></a>
      </div>
    </div>
  </div>
</footer>

<!-- Cookie banner: a copy of marketing-site src/components/ConsentBanner.astro
     (settings in its src/data/consent.ts). Keep the two in step. Only Reo waits
     for consent; the banner never sets Google consent mode. The cookie is
     orkes.io-wide (Path=/), so a choice made here or on orkes.io counts on both.
     On "granted" it pushes orkes_consent_update to the data layer; GTM fires Reo. -->
<div id="consent-banner" class="cb" role="region" aria-label="Cookie preferences" hidden>
  <p class="cb-text">
    We use cookies to understand how developers use our site.
    <a class="cb-link" href="/privacy-policy">Privacy policy</a>
  </p>
  <div class="cb-actions">
    <button type="button" class="cb-btn cb-accept" data-consent="granted">Accept</button>
    <button type="button" class="cb-btn cb-decline" data-consent="denied">Decline</button>
  </div>
</div>
<script>
  (function () {
    var name = "orkes_consent";
    var days = 180;
    var el = document.getElementById("consent-banner");
    var match = document.cookie.match(new RegExp("(?:^|; )" + name + "=(granted|denied)"));
    var push = function (state) {
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({ event: "orkes_consent_update", orkesConsent: state });
    };
    if (match) {
      if (match[1] === "granted") push("granted");
      return;
    }
    if (!el) return;
    el.hidden = false;
    el.addEventListener("click", function (e) {
      var b = e.target.closest("[data-consent]");
      if (!b) return;
      var state = b.getAttribute("data-consent");
      document.cookie =
        name + "=" + state + "; Max-Age=" + days * 86400 + "; Path=/; SameSite=Lax" +
        (location.protocol === "https:" ? "; Secure" : "");
      el.hidden = true;
      push(state);
    });
  })();
</script>
`,
  );

  const mainPath = path.join(OVERRIDES_DIR, "main.html");
  let main = read(mainPath);
  const ossFontUrls = extractGoogleFontImports(read(path.join(OSS_DOCS, "css", "custom.css"))).urls;
  main = main.replace(
    /{% block extrahead %}/,
    `{% block site_meta %}
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  {% set site_meta_desc = page.meta.description if page and page.meta and page.meta.description else config.site_description %}
  {% if site_meta_desc %}
    <meta name="description" content="{{ site_meta_desc }}">
  {% endif %}
  {% if page and page.url %}
    {% if page.url == "index.html" or page.url.endswith("/index.html") %}
      {% set site_meta_path = page.url[:-10] %}
    {% elif page.url.endswith(".html") %}
      {% set site_meta_path = page.url[:-5] %}
    {% else %}
      {% set site_meta_path = page.url %}
    {% endif %}
    <link rel="canonical" href="{{ config.site_url }}{{ site_meta_path }}">
  {% else %}
    <link rel="canonical" href="{{ config.site_url }}">
  {% endif %}
  {% if page.previous_page %}
    <link rel="prev" href="{{ page.previous_page.url | url }}">
  {% endif %}
  {% if page.next_page %}
    <link rel="next" href="{{ page.next_page.url | url }}">
  {% endif %}
  <link rel="icon" href="{{ config.theme.favicon | url }}">
  <meta name="generator" content="mkdocs-{{ mkdocs_version }}, mkdocs-material-9.7.5">
{% endblock %}

{% block htmltitle %}
  {% if page and (page.is_homepage or page.url in ["", ".", "index.html"]) and page.meta and page.meta.title %}
    <title>{{ page.meta.title | striptags }}</title>
  {% elif page and not page.is_homepage %}
    {% set resolved_title = page.meta.title if page.meta and page.meta.title else page.title %}
    <title>{{ resolved_title | striptags }} | Orkes Docs</title>
  {% else %}
    <title>Orkes Conductor Docs</title>
  {% endif %}
{% endblock %}

{% block extrahead %}
${fontLinksBlock(ossFontUrls)}
  {% if page and page.url %}
    {% if page.url == "index.html" or page.url.endswith("/index.html") %}
      {% set page_path = page.url[:-10] %}
    {% elif page.url.endswith(".html") %}
      {% set page_path = page.url[:-5] %}
    {% else %}
      {% set page_path = page.url %}
    {% endif %}
  {% else %}
    {% set page_path = "" %}
  {% endif %}
  {% if page and page.meta and page.meta.canonical_route %}
    {% set page_path = page.meta.canonical_route %}
  {% endif %}`,
  );
  main = main.replace(
    /{% set page_title = page\.title ~ " — " ~ config\.site_name if page and page\.title else config\.site_name ~ " — Durable Execution Engine" %}/,
    `{% set resolved_title = page.meta.title if page and page.meta and page.meta.title else page.title if page and page.title else "" %}
  {% set page_title = resolved_title if page and (page.is_homepage or page.url in ["", ".", "index.html"]) and page.meta and page.meta.title else resolved_title ~ " | Orkes Docs" if resolved_title else "Orkes Conductor Docs" %}`,
  );
  // Define the schema/JSON-LD vars the TechArticle block needs. Anchored on the
  // page_url `{% set %}` line in whatever form the OSS main.html uses — the
  // agent_docs branch rewrote it to add redirect handling, which broke the old
  // exact-match anchor and left these vars undefined (empty @id/keywords/
  // dateModified → SEO audit failed on every page). We compute the schema @ids
  // from page_path (the canonical route, set above), so they resolve to
  // SITE_URL + route with no trailing slash — matching the audit's expectation.
  main = main.replace(
    /(\n\s*\{%\s*set page_url =[^\n]*%\})/,
    `$1
  {% set page_schema_id = config.site_url ~ page_path ~ "#webpage" %}
  {% set article_schema_id = config.site_url ~ page_path ~ "#techarticle" %}
  {% set source_code_schema_id = config.site_url ~ page_path ~ "#sourcecode" %}
  {% set page_keywords = page.meta.keywords if page and page.meta and page.meta.keywords else "Orkes Conductor, durable execution, workflow orchestration, agentic workflows, AI agents" %}
  {% set page_updated = page.meta.updated if page and page.meta and page.meta.updated else "${DOCS_LAST_MODIFIED}" %}`,
  );
  main = main.replace(
    /  <!-- SEO -->\n  <meta name="description" content="{{ page_desc }}" \/>\n  <link rel="canonical" href="{{ page_url }}" \/>/,
    `  <!-- SEO description and canonical are emitted in site_meta. -->`,
  );
  main = main.replace(/https:\/\/conductor-oss\.github\.io\/conductor/g, "https://orkes.io/content");
  main = main.replace(/"name": "Conductor"/g, `"name": "Orkes Conductor"`);
  main = main.replace(
    /"alternateName": \["Conductor OSS", "Netflix Conductor"\]/g,
    `"alternateName": ["Conductor OSS", "Netflix Conductor", "Orkes Conductor"]`,
  );
  main = main.replace(
    /<!-- Structured Data: SoftwareApplication -->[\s\S]*?<\/script>/,
    `<!-- Structured Data: Orkes Conductor -->
  {% if page and page.url != '404.html' %}
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": "https://orkes.io/#organization",
        "name": "Orkes",
        "url": "https://orkes.io",
        "logo": "{{ config.site_url }}img/branding/orkes-logo-purple-4x.png",
        "sameAs": [
          "https://github.com/orkes-io"
        ]
      },
      {
        "@type": "WebSite",
        "@id": "{{ config.site_url }}#website",
        "name": "Orkes Conductor Documentation",
        "url": "{{ config.site_url }}",
        "publisher": { "@id": "https://orkes.io/#organization" },
        "inLanguage": "en"
      },
      {
        "@type": "WebPage",
        "@id": "{{ page_schema_id }}",
        "url": "{{ page_url }}",
        "name": "{{ page_title }}",
        "description": "{{ page_desc }}",
        "isPartOf": { "@id": "{{ config.site_url }}#website" },
        "about": { "@id": "https://orkes.io/#orkes-conductor" },
        "dateModified": "{{ page_updated }}",
        "inLanguage": "en"
      },
      {
        "@type": "SoftwareApplication",
        "@id": "https://orkes.io/#orkes-conductor",
        "name": "Orkes Conductor",
        "alternateName": ["Conductor", "Conductor OSS", "Netflix Conductor"],
        "applicationCategory": "DeveloperApplication",
        "applicationSubCategory": "Agentic workflow engine",
        "operatingSystem": "Cloud, Kubernetes, Docker, JVM",
        "description": "{{ config.site_description }}",
        "url": "{{ config.site_url }}",
        "publisher": { "@id": "https://orkes.io/#organization" },
        "maintainer": { "@id": "https://orkes.io/#organization" },
        "programmingLanguage": ["Java", "Python", "Go", "JavaScript", "TypeScript", "C#", "Ruby", "Rust"],
        "keywords": ["agentic workflow engine", "durable execution", "AI agent orchestration", "LLM orchestration", "microservice orchestration", "workflow automation", "MCP", "human in the loop"],
        "isBasedOn": {
          "@type": "SoftwareSourceCode",
          "name": "Conductor OSS",
          "codeRepository": "https://github.com/conductor-oss/conductor",
          "license": "https://www.apache.org/licenses/LICENSE-2.0"
        }
      }
    ]
  }
  </script>
  {% endif %}`,
  );
  main = main.replace(
    /"item": "{{ config\.site_url }}{{ parts\[:loop\.index\] \| join\('\/'\) }}\/{{ part }}"/g,
    `"item": "{{ config.site_url }}{{ parts[:loop.index] | join('/') }}"`,
  );
  main = main.replace(
    /{% set parts = page\.url\.replace\("index\.html", ""\)\.rstrip\("\/"\)\.split\("\/"\) %}/,
    `{% set parts = page_path.rstrip("/").split("/") %}`,
  );
  main = main.replace(
    /<!-- Structured Data: FAQPage \(homepage only\) -->/,
    `<!-- Structured Data: TechArticle -->
  {% if page and page.url and page.url != 'index.html' and page.url != '404.html' %}
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "TechArticle",
    "@id": "{{ article_schema_id }}",
    "headline": "{{ resolved_title }}",
    "description": "{{ page_desc }}",
    "url": "{{ page_url }}",
    "mainEntityOfPage": { "@id": "{{ page_schema_id }}" },
    "isPartOf": { "@id": "{{ config.site_url }}#website" },
    "about": [
      { "@id": "https://orkes.io/#orkes-conductor" },
      { "@type": "Thing", "name": "durable execution" },
      { "@type": "Thing", "name": "workflow orchestration" },
      { "@type": "Thing", "name": "agentic workflows" }
    ],
    "keywords": "{{ page_keywords }}",
    "datePublished": "{{ page_updated }}",
    "dateModified": "{{ page_updated }}",
    "inLanguage": "en",
    "publisher": { "@id": "https://orkes.io/#organization" },
    "author": { "@id": "https://orkes.io/#organization" }
  }
  </script>
  {% endif %}

  <!-- Structured Data: SoftwareSourceCode (SDK and code examples) -->
  {% if page and page.url and page.url != '404.html' and (
    page_path.startswith("sdks/")
    or page_path.startswith("developer-guides/write-workflows")
    or page_path.startswith("quickstart/workers")
    or page_path.startswith("developer-guides/scaling-workers")
    or page_path == "developer-guides/tasks"
    or page_path.startswith("quickstarts/")
  ) %}
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "SoftwareSourceCode",
    "@id": "{{ source_code_schema_id }}",
    "name": "{{ resolved_title }} code examples",
    "description": "Code examples for building Orkes Conductor workflows, workers, and integrations.",
    "url": "{{ page_url }}",
    "isPartOf": { "@id": "{{ article_schema_id }}" },
    "targetProduct": { "@id": "https://orkes.io/#orkes-conductor" },
    "programmingLanguage": ["Python", "Java", "Go", "C#", "Ruby", "Rust", "TypeScript", "JavaScript"],
    "runtimePlatform": "Orkes Conductor",
    "publisher": { "@id": "https://orkes.io/#organization" }
  }
  </script>
  {% endif %}

  <!-- Structured Data: FAQPage (visible FAQ section only) -->`,
  );
  main = main.replace(
    /<!-- Structured Data: FAQPage \((?:homepage only|visible FAQ section only)\) -->[\s\S]*?<\/script>/,
    `<!-- Structured Data: FAQPage (visible FAQ section only) -->
  {% if page and page.url == 'index.html' %}
  <script type="application/ld+json">
  {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    "mainEntity": [
      {
        "@type": "Question",
        "name": "How do I run Orkes Conductor?",
        "acceptedAnswer": {
          "@type": "Answer",
          "text": "Use Developer Edition to start quickly, or follow the setup guide to connect to Orkes Cloud."
        }
      },
      {
        "@type": "Question",
        "name": "Can Orkes Conductor orchestrate AI agents and LLMs?",
        "acceptedAnswer": {
          "@type": "Answer",
          "text": "Yes. Orkes Conductor supports native AI tasks, LLM providers, vector databases, and human-in-the-loop workflows."
        }
      },
      {
        "@type": "Question",
        "name": "Can I replay or retry workflows?",
        "acceptedAnswer": {
          "@type": "Answer",
          "text": "Yes. Orkes Conductor preserves execution state so you can retry failed tasks, rerun from a task, or restart workflows."
        }
      },
      {
        "@type": "Question",
        "name": "Is Orkes Conductor compatible with Conductor OSS?",
        "acceptedAnswer": {
          "@type": "Answer",
          "text": "Yes. Orkes Conductor is built on Conductor and keeps compatibility with the core engine and APIs."
        }
      }
    ]
  }
  </script>`,
  );
  // Google Tag Manager, injected via Material's analytics block so it lands in
  // <head> ahead of the page content. Material's own partial is kept so a future
  // extra.analytics config still works. No <noscript> iframe: Material needs JS
  // to render at all, so a no-JS pageview is not measurable here anyway.
  if (ANALYTICS_ENABLED) {
    main = main.replace(
      "{% block extrahead %}",
      `{% block analytics %}
  {% include "partials/integrations/analytics.html" %}
  <!-- Google Tag Manager -->
  <script>(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':
  new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],
  j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src=
  'https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);
  })(window,document,'script','dataLayer','${GTM_CONTAINER_ID}');</script>
  <!-- End Google Tag Manager -->
{% endblock %}

{% block extrahead %}`,
    );
  }

  // "Get a demo" header CTA (CLOUD-1314). Appended as Material's `header`
  // block: super() keeps the theme's own header (no drift on theme upgrades),
  // the button is server-rendered on every page (crawlable), and a small script
  // moves it into the header bar and opens the same HubSpot demo form as the
  // orkes.io header (portal 20882608, form e0553b12-…).
  if (/{%\s*block header\s*%}/.test(main)) {
    throw new Error(
      "OSS main.html now defines {% block header %}; merge the Orkes demo CTA into it.",
    );
  }
  main = main.trimEnd() + "\n\n" + ORKES_DEMO_CTA_BLOCK;

  write(mainPath, main);

  const notFoundPath = path.join(OVERRIDES_DIR, "404.html");
  if (fs.existsSync(notFoundPath)) {
    let notFound = read(notFoundPath);
    notFound = notFound
      .replace(/{{ config\.site_url }}quickstart\//g, "{{ config.site_url }}quickstarts")
      .replace(/{{ config\.site_url }}devguide\/ai\//g, "{{ config.site_url }}developer-guides/ai-orchestration");
    write(notFoundPath, notFound);
  }
}

function copySharedAssets(entries) {
  const copied = new Set();
  for (const entry of entries) {
    if (!entry.shared) continue;
    const sourceDir = path.dirname(entry.file);
    const route = routeBySource.get(entry.sourceRel);
    if (route === undefined) continue;
    const routeDir = path.dirname(path.join(OUT_DIR, routeToOutRel(route)));
    if (!fs.existsSync(sourceDir)) continue;
    for (const fileName of fs.readdirSync(sourceDir)) {
      const src = path.join(sourceDir, fileName);
      if (!fs.statSync(src).isFile()) continue;
      if (/\.(md|mdx)$/i.test(fileName)) continue;
      const dest = path.join(routeDir, fileName);
      const key = `${src}\0${dest}`;
      if (copied.has(key)) continue;
      copied.add(key);
      copyRecursive(src, dest);
    }
  }
}

function prepareOutput() {
  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.rmSync(OVERRIDES_DIR, { recursive: true, force: true });
  ensureDir(OUT_DIR);
  write(
    path.join(OUT_DIR, "README.md"),
    [
      "# Generated output — do not edit",
      "",
      "Everything in this folder is generated by `scripts/generate-mkdocs-site.js` from the",
      "source files in `docs/` (plus shared content pulled from conductor-oss). It is deleted",
      "and rebuilt from scratch on every run of `npm run generate` / `build` / `serve`, so any",
      "manual edit made here will be silently lost on the next build.",
      "",
      "To change page content, edit the corresponding file under `docs/` instead.",
    ].join("\n") + "\n",
  );
  copyRecursive(STATIC_DIR, OUT_DIR);
  let customCss = read(path.join(OSS_DOCS, "css", "custom.css"));
  for (const [pattern, replacement] of ORKES_COLOR_REPLACEMENTS) {
    customCss = customCss.replace(pattern, replacement);
  }
  // Font @imports move to <head> <link>s (see fontLinksBlock in the main.html patch).
  customCss = extractGoogleFontImports(customCss).css;
  write(path.join(OUT_DIR, "css", "custom.css"), customCss);
  copyRecursive(path.join(OSS_DOCS, "img", "og-conductor.png"), path.join(OUT_DIR, "img", "og-conductor.png"));
  // Mirror every OSS non-markdown asset (images, svgs, json snippets, …) into the
  // docs dir at its original OSS-relative path. copySharedAssets() only colocates
  // files next to a page, so cross-directory references (e.g. deploy.md ->
  // ../architecture/conductor-architecture.png) and shared trees (assets/…,
  // img/logo.svg) otherwise render broken. Skip css/ (generated below) and
  // overrides/ (the theme dir), and never clobber files already written.
  mirrorOssAssets(OSS_DOCS);
  // The hero graphics reference img/logo.svg as the Conductor logo, but our
  // static/ dir ships a stale Docusaurus mascot at that path which the mirror
  // won't overwrite. Force the OSS Conductor logo to win.
  if (fs.existsSync(path.join(OSS_DOCS, "img", "logo.svg"))) {
    fs.copyFileSync(path.join(OSS_DOCS, "img", "logo.svg"), path.join(OUT_DIR, "img", "logo.svg"));
  }
  fs.appendFileSync(
    path.join(OUT_DIR, "css", "custom.css"),
    `

/* Orkes docs migration overrides */
:root {
  --c-accent: #6c37bd;
  --c-accent-hover: #492687;
  --c-accent-soft: #f5f4ff;
  --c-accent-border: #dddcf4;
  /* Align with the marketing site: purple links + cool-navy text/neutrals (light). */
  --c-blue: #6c37bd;
  --c-blue-hover: #492687;
  --c-text: #1e2941;
  --c-text-muted: #3b4a6f;
  --c-text-dim:rgb(108, 115, 134);
  --c-border: #dcdfe8;
  --c-border-dim: #eef0f4;
  --c-bg-secondary: #f7f7f9;
  --c-bg-tertiary: #f1f3f5;
  --c-secondary-accent: #1dcaff;
  /* Light nav to match the marketing site: transparent over the top gradient,
     navy text, becomes solid white on scroll (rule below). */
  --c-header-bg: transparent;
  --c-header-border: transparent;
  --c-header-text: #1e2941;
  --c-header-muted: #57637f;
  --c-header-subtle: #f1f3f5;
  --md-accent-fg-color: var(--c-accent);
}
[data-md-color-scheme="slate"] {
  --c-accent: #baaeff;
  --c-accent-hover: #dddcf4;
  --c-accent-soft: #27223d;
  --c-accent-border: #342960;
  /* Align with the marketing site: purple links (dark). */
  --c-blue: #baaeff;
  --c-blue-hover: #dddcf4;
  --c-secondary-accent: #1dcaff;
  --c-header-bg: #1b1730;
  --c-header-border: rgba(255, 255, 255, 0.08);
  --c-header-text: #ffffff;
  --c-header-muted: rgba(255, 255, 255, 0.74);
  --c-header-subtle: rgba(255, 255, 255, 0.08);
  --md-accent-fg-color: var(--c-accent);
}
.md-header,
.md-tabs {
  background: var(--c-header-bg) !important;
  color: var(--c-header-text) !important;
  border-bottom-color: var(--c-header-border) !important;
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
}
.md-header[data-md-state="shadow"] {
  box-shadow: none !important;
}
/* Marketing-site top gradient: lavender glow at top-right, flowing behind the
   transparent nav and into the page (light scheme only). data-md-color-scheme is
   set on <body>, so target the body element directly. */
body[data-md-color-scheme="default"] {
  background:
    radial-gradient(1100px 720px at 100% 0%, #efeafb 0%, rgba(239, 234, 251, 0) 62%) fixed no-repeat,
    var(--c-bg) !important;
}
/* The base paints .md-main / .md-content solid white, hiding the body gradient.
   Make the content wrappers transparent so the gradient flows through the page. */
body[data-md-color-scheme="default"] .md-main,
body[data-md-color-scheme="default"] .md-content {
  background: transparent !important;
}
/* Paint the gradient directly on the nav, viewport-fixed, so it shows on the bar
   itself and lines up seamlessly with the page gradient. */
body[data-md-color-scheme="default"] .md-header,
body[data-md-color-scheme="default"] .md-tabs {
  backdrop-filter: none !important;
  -webkit-backdrop-filter: none !important;
  border-bottom-color: transparent !important;
}
/* Once scrolled, the nav becomes a solid, blurred white bar (same specificity but
   later + the --shadow class, so it wins over the gradient rule above). */
body[data-md-color-scheme="default"] .md-header--shadow,
body[data-md-color-scheme="default"] .md-header--shadow ~ .md-tabs {
  backdrop-filter: blur(12px) !important;
  -webkit-backdrop-filter: blur(12px) !important;
  // border-bottom-color: var(--c-border) !important;
}
.md-header__title,
.md-header__topic,
.md-header__button,
.md-header .md-icon,
.md-header .md-source,
.md-header .md-source__repository,
.md-header .md-social__link {
  color: var(--c-header-text) !important;
}
/* "Enterprise" nav sections (tagged in postprocess): mark the seam between
   shared OSS docs and enterprise-only docs with the Orkes accent instead of a
   plain topical header. */
.md-nav__item--enterprise {
  margin-top: 1.1em;
  padding-top: 1em;
  border-top: 1px solid var(--md-default-fg-color--lightest);
}
.md-nav__item--enterprise > label.md-nav__link {
  color: var(--c-accent) !important;
}
.md-nav__item--enterprise > label.md-nav__link .md-ellipsis::before {
  content: "";
  display: inline-block;
  width: 0.45em;
  height: 0.45em;
  margin-right: 0.5em;
  border-radius: 1.5px;
  background: var(--c-accent);
  transform: rotate(45deg);
  vertical-align: 0.05em;
}
.md-tabs__item {
  padding: 0 0.15rem;
}
.md-tabs__link {
  color: var(--c-header-muted) !important;
  border: 1px solid transparent;
  border-radius: 0;
  display: inline-flex;
  align-items: center;
  min-height: 1.8rem;
  font-size: 0.66rem;
  padding: 0.25rem 0.5rem;
  transition: color 140ms ease, background 140ms ease, border-color 140ms ease, box-shadow 140ms ease;
}
.md-tabs__item--active > .md-tabs__link,
.md-tabs__link--active,
.md-tabs__link:hover {
  color: var(--c-header-text) !important;
}
.md-tabs__item--active > .md-tabs__link {
  background: rgba(255, 255, 255, 0.1);
  border-color: rgba(255, 255, 255, 0.16);
  border-bottom-color: var(--c-secondary-accent);
  box-shadow: none;
  font-weight: 700;
}
.md-tabs__link:hover {
  background: rgba(255, 255, 255, 0.08);
}
.md-tabs__item--active > .md-tabs__link:hover {
  background: rgba(255, 255, 255, 0.12);
}
.md-search__form {
  background: var(--c-header-subtle) !important;
  border: 1px solid var(--c-header-border) !important;
  box-shadow: none !important;
}
.md-search__form:hover,
.md-search__form:focus-within {
  background: rgba(255, 255, 255, 0.12) !important;
  border-color: rgba(255, 255, 255, 0.2) !important;
}
.md-search__input,
.md-search__input::placeholder,
.md-search__icon {
  color: var(--c-header-muted) !important;
}
.md-search__input:focus,
.md-search__input:focus::placeholder {
  color: var(--c-header-text) !important;
}
.md-header__button.md-logo {
  width: auto !important;
  height: 2.4rem !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: flex-start !important;
  margin-right: 0.8rem !important;
  padding: 0 !important;
}
.md-logo img {
  height: 44px !important;
  width: auto !important;
  max-width: 148px;
  object-fit: contain;
}
.md-logo .md-logo__light {
  display: block !important;
}
.md-logo .md-logo__dark {
  display: none !important;
}
[data-md-color-scheme="slate"] .md-logo img {
  filter: none !important;
}
[data-md-color-scheme="slate"] .md-logo .md-logo__light {
  display: none !important;
}
[data-md-color-scheme="slate"] .md-logo .md-logo__dark {
  display: block !important;
}
.section-label,
.install-rec {
  background: color-mix(in srgb, var(--c-accent) 10%, transparent) !important;
  border-color: color-mix(in srgb, var(--c-accent) 20%, transparent) !important;
}
.btn-primary:hover {
  box-shadow: 0 4px 14px color-mix(in srgb, var(--c-accent) 30%, transparent) !important;
}
a.repo-link:hover {
  box-shadow: var(--shadow-elevated), 0 0 20px color-mix(in srgb, var(--c-accent) 15%, transparent) !important;
}
.feature-card.feature-accent {
  background: linear-gradient(135deg, color-mix(in srgb, var(--c-accent) 6%, transparent) 0%, var(--c-bg-secondary) 100%) !important;
}
.lang-logos a:hover {
  background: color-mix(in srgb, var(--c-accent) 10%, transparent) !important;
}
.resources-section {
  padding: 32px 0;
}
.home-wrapper .section-header-inline h2 {
  font-family: var(--font-body) !important;
  font-size: 32px !important;
  font-weight: 700 !important;
  line-height: 1.25 !important;
  color: var(--c-text) !important;
  letter-spacing: 0;
  border: none !important;
  padding: 0 !important;
  margin: 0 !important;
}
.diagram-node,
.diagram-task {
  fill: var(--c-bg-tertiary);
}
.diagram-callout {
  fill: var(--c-bg);
  stroke: #9aa3a6;
  stroke-width: 3;
}
.diagram-text {
  fill: var(--c-text);
  font-family: var(--font-body);
  font-size: 22px;
}
.diagram-arrow,
.diagram-curve {
  fill: none;
  stroke: #9aa3a6;
  stroke-width: 3;
}
.diagram-warning {
  fill: #f6b64a;
}
.diagram-warning-text {
  fill: #fff;
  font-family: var(--font-body);
  font-size: 32px;
  font-weight: 700;
}
.diagram-clock-ring {
  fill: none;
  stroke: #9aa3a6;
  stroke-width: 3;
  stroke-dasharray: 26 9;
}
.diagram-tick {
  fill: none;
  stroke: var(--c-text);
  stroke-width: 5;
  stroke-linecap: round;
}
.diagram-failure-arrow {
  fill: none;
  stroke: #d8485a;
  stroke-width: 3;
}
.diagram-subflow rect:first-child {
  fill: transparent;
  stroke: #cbd5d8;
  stroke-width: 3;
  stroke-dasharray: 12 12;
}
.diagram-subflow circle,
.diagram-subflow rect:not(:first-child) {
  fill: #d8dddf;
}
.resources-grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 20px;
}
.resource-card {
  display: flex;
  flex-direction: column;
  min-height: 210px;
  padding: 22px;
  border: 1px solid var(--c-border-dim);
  border-radius: var(--r-lg);
  background: var(--c-bg-secondary);
  color: var(--c-text) !important;
  text-decoration: none !important;
  transition: border-color 0.2s ease, box-shadow 0.2s ease, transform 0.2s ease;
}
.resource-card:hover {
  border-color: var(--c-accent);
  box-shadow: var(--shadow-card);
  transform: translateY(-2px);
}
.resource-kicker {
  font-family: var(--font-mono);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--c-text-dim);
  margin-bottom: 16px;
}
.home-wrapper .resource-card h3 {
  font-family: var(--font-body) !important;
  font-size: 22px !important;
  font-weight: 700 !important;
  color: var(--c-text) !important;
  margin: 0 0 10px !important;
  padding: 0 !important;
}
.resource-card p {
  color: var(--c-text-muted);
  font-size: 15px;
  line-height: 1.6;
  margin: 0;
}
.resource-link {
  margin-top: auto;
  padding-top: 18px;
  color: var(--c-accent);
  font-family: var(--font-mono);
  font-size: 14px;
  font-weight: 600;
}
.md-sidebar {
  background: transparent !important;
}
.md-sidebar--primary .md-nav__title,
.md-sidebar--primary .md-nav__title[for],
.md-sidebar--primary .md-nav__item--section > .md-nav__link {
  background: var(--c-bg) !important;
  z-index: 3;
}
.md-sidebar__scrollwrap {
 scrollbar-color: var(--c-border) transparent !important;
}
.md-sidebar--primary .md-nav__title,
.md-sidebar--primary .md-nav__title[for] {
  display: block !important;
  position: sticky !important;
  top: 0 !important;
  min-height: 2rem;
  line-height: 1.4;
  padding-top: 0.45rem !important;
  padding-bottom: 0.35rem !important;
}
@media screen and (min-width: 76.25em) {
  .md-sidebar--primary .md-nav__title,
  .md-sidebar--primary .md-nav__title[for] {
    display: none !important;
  }
  .md-sidebar--primary .md-nav--lifted > .md-nav__list > .md-nav__item--active > .md-nav__link {
    display: none !important;
  }
  .md-sidebar--primary .md-nav--lifted > .md-nav__list > .md-nav__item--active > .md-nav {
    margin-top: 0 !important;
  }
}
@media (max-width: 760px) {
  .resources-grid {
    grid-template-columns: 1fr;
  }
  .home-wrapper .section-header-inline h2 {
    font-size: 24px !important;
  }
  .resource-card {
    min-height: 0;
  }
}

/* OSS .faq-section { padding: 32px 0 } comes after .home-section and drops its
   side padding, so the FAQ text touches the edges of its tinted card. */
.home-section.faq-section { padding: 48px 32px; }
@media (max-width: 900px) {
  .home-section.faq-section { padding: 36px 18px; }
}

/* ---------- Home page tokens (Sora + JetBrains Mono, scoped) ---------- */
.home-wrapper {
  font-family: 'Sora', system-ui, sans-serif;
  --bg: #FFFFFF; --surface: #FFFFFF; --panel-1: #F4F4F7; --panel-2: #F4EFFC;
  --border: #E7E4F0; --text: #17162B; --muted: #5A5872; --faint: #8E8CA3;
  --accent: #6c37bd; --accent-soft: rgba(109,40,217,0.09); --shadow: rgba(30,20,70,0.10); --accent-hover: #492687;
  --code-bg: #FFFFFF; --code-fg: #2B2A45; --chip-bg: #FFFFFF;
  --kw: #7C3AED; --str: #16A34A; --pun: #8E8CA3; --dec: #EA580C; --fn: #2563EB; --typ: #0891B2;
}
[data-md-color-scheme="slate"] .home-wrapper {
  --bg: #0E0D1C; --surface: #171533; --panel-1: #15142E; --panel-2: #1B1440;
  --border: #2A2748; --text: #ECEBF5; --muted: #A6A3C0; --faint: #6F6C90;
  --accent: #492687; --accent-soft: rgba(167,139,250,0.15); --shadow: rgba(0,0,0,0.4);
  --code-bg: #0B0A18; --code-fg: #D7D5EA; --chip-bg: #0F0D24;
  --kw: #C4A6FF; --str: #5FD48A; --pun: #6F6C90; --dec: #FB923C; --fn: #7AA6FF; --typ: #4CC7DE;
}
.home-wrapper a { color: var(--accent); text-decoration: none; }
@keyframes cdpulse { 0%, 100% { opacity: 1; } 50% { opacity: .3; } }

/* ---------- Page title + Hero ---------- */
.hp-section { padding: 52px 40px 8px; background: transparent; }
.hp-wrap { max-width: 960px; margin: 0 auto; }
.hp-eyebrow-hero {
  font-family: 'JetBrains Mono', monospace; font-size: 12px; font-weight: 600; letter-spacing: .16em;
  text-transform: uppercase; color: var(--accent); margin-bottom: 14px;
}
.home-wrapper h1.hp-title {
  font-size: 42px; font-weight: 700; letter-spacing: -.03em; color: var(--text); margin: 0 0 18px;
}
.hp-hero-sub { font-size: 18px; line-height: 1.6; color: var(--muted); margin: 0 0 26px; max-width: 640px; }
.hp-cta-pill {
  display: inline-flex; align-items: center; gap: 8px; font-size: 14px; font-weight: 600;
  color: #fff !important; background: var(--accent); padding-left: 22px; padding-right: 22px; border-radius: 6px; min-height: 40px;
}
.hp-cta-pill:hover { background: var(--accent-hover); }

/* ---------- Section headers (shared) ---------- */
.hp-eyebrow-section {
  font-family: 'JetBrains Mono', monospace; font-size: 11px; font-weight: 600; letter-spacing: .14em;
  text-transform: uppercase; color: var(--faint); margin-bottom: 10px;
}
.home-wrapper h2.hp-section-title {
  font-size: 28px; font-weight: 700; letter-spacing: -.02em; color: var(--text); margin: 0 0 8px;
}
.hp-section-sub { font-size: 16px; line-height: 1.6; color: var(--muted); margin: 0 0 26px; max-width: 620px; }
.hp-text-cta { font-size: 14px; font-weight: 700; color: var(--accent); display: inline-flex; align-items: center; gap: 7px; }

/* ---------- Choose how you build ---------- */
.hp-choose-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 20px; margin-bottom: 66px; }
.hp-choose-card {
  display: flex; flex-direction: column; min-width: 0; background: var(--surface); border: 1px solid var(--border);
  border-radius: 16px; padding: 28px; color: inherit; transition: border-color .15s, box-shadow .15s;
}
.hp-choose-card .hp-text-cta { margin-top: auto; }
.hp-choose-card:hover { border-color: var(--accent); box-shadow: 0 10px 34px var(--accent-soft); opacity: 1; }
.hp-choose-icon {
  width: 42px; height: 42px; border-radius: 11px; background: var(--accent-soft); display: flex;
  align-items: center; justify-content: center; margin-bottom: 16px;
}
.home-wrapper .hp-choose-card h3 { font-size: 20px; font-weight: 700; color: var(--text); margin: 0 0 8px; }
.hp-choose-card > p { font-size: 14.5px; line-height: 1.55; color: var(--muted); margin: 0 0 18px; }
.hp-choose-card .hp-code-block {
  background: var(--code-bg); border: 1px solid var(--border); border-radius: 12px; padding: 18px 20px;
  margin-bottom: 20px; overflow: auto;
}
.hp-choose-card .hp-code-block pre {
  margin: 0; font-family: 'JetBrains Mono', monospace; font-size: 12.5px; line-height: 1.75; color: var(--code-fg);
  white-space: pre;
}
.hp-choose-card .hp-feature-list { display: flex; flex-direction: column; gap: 10px; margin-bottom: 18px; }
.hp-choose-card .hp-feature-list div {
  border-left: 3px solid var(--faint); padding-left: 12px; font-size: 13px; line-height: 1.4; color: var(--muted);
}
.hp-choose-card .hp-inline-chip { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.hp-choose-card .hp-chip {
  font-family: 'JetBrains Mono', monospace; font-size: 12px; background: var(--chip-bg); border: 1px solid var(--border);
  border-radius: 6px; padding: 2px 7px; color: var(--accent);
}

/* ---------- SDK strip ---------- */
.hp-sdk-header { text-align: center; margin-bottom: 34px; }
.hp-sdk-eyebrow {
  font-family: 'JetBrains Mono', monospace; font-size: 13px; font-weight: 600; letter-spacing: .16em;
  text-transform: uppercase; color: var(--accent);
}
.home-wrapper .hp-sdk-header h2 {
  font-size: 34px; font-weight: 700; letter-spacing: -.02em; color: var(--text); margin: 12px 0 6px;
}
.hp-sdk-header p { font-size: 16px; color: var(--muted); margin: 0; }
.hp-sdk-card {
  background: #141130; border: 1px solid #241f45; border-radius: 18px; overflow: hidden;
  box-shadow: 0 24px 60px rgba(20,10,50,.25);
}
.hp-sdk-tabbar { display: flex; gap: 6px; padding: 12px 16px; border-bottom: 1px solid #241f45; flex-wrap: wrap; }
.hp-sdk-input { position: absolute; opacity: 0; pointer-events: none; }
.hp-sdk-tab {
  padding: 8px 15px; border-radius: 9px; font-size: 13px; font-weight: 600; cursor: pointer;
  border: 1px solid transparent; font-family: 'JetBrains Mono', monospace; color: #8b86ad; background: transparent;
  transition: color .15s, border-color .15s, background .15s;
}
#hp-sdk-python:checked ~ .hp-sdk-card .hp-sdk-tabbar label[for="hp-sdk-python"],
#hp-sdk-java:checked ~ .hp-sdk-card .hp-sdk-tabbar label[for="hp-sdk-java"],
#hp-sdk-js:checked ~ .hp-sdk-card .hp-sdk-tabbar label[for="hp-sdk-js"],
#hp-sdk-go:checked ~ .hp-sdk-card .hp-sdk-tabbar label[for="hp-sdk-go"],
#hp-sdk-csharp:checked ~ .hp-sdk-card .hp-sdk-tabbar label[for="hp-sdk-csharp"] {
  border-color: #7C3AED; color: #fff; background: rgba(124,58,237,.28);
}
.hp-sdk-panel { display: none; grid-template-columns: 300px 1fr; }
#hp-sdk-python:checked ~ .hp-sdk-card [data-panel="python"],
#hp-sdk-java:checked ~ .hp-sdk-card [data-panel="java"],
#hp-sdk-js:checked ~ .hp-sdk-card [data-panel="js"],
#hp-sdk-go:checked ~ .hp-sdk-card [data-panel="go"],
#hp-sdk-csharp:checked ~ .hp-sdk-card [data-panel="csharp"] { display: grid; }
.hp-sdk-install-col { padding: 26px 28px; border-right: 1px solid #241f45; }
.hp-sdk-install-label {
  font-family: 'JetBrains Mono', monospace; font-size: 11px; font-weight: 600; letter-spacing: .1em;
  text-transform: uppercase; color: #8b86ad; margin-bottom: 8px;
}
.hp-sdk-install-cmd {
  font-family: 'JetBrains Mono', monospace; font-size: 13px; color: #c9c4e6; background: #0d0b22;
  border: 1px solid #241f45; border-radius: 9px; padding: 12px 14px; margin: 0;
  white-space: pre-wrap; overflow-wrap: anywhere;
}
.hp-sdk-caption { font-size: 14px; line-height: 1.6; color: #a29dc0; margin: 18px 0 0; }
.hp-sdk-link { display: inline-block; margin-top: 16px; font-size: 14px; font-weight: 600; color: #b39dff !important; }
.hp-editor-chrome { display: flex; align-items: center; gap: 7px; padding: 13px 18px; border-bottom: 1px solid var(--border); }
.hp-dot { width: 11px; height: 11px; border-radius: 50%; }
.hp-dot.red { background: #FF5F57; }
.hp-dot.yellow { background: #FEBC2E; }
.hp-dot.green { background: #28C840; }
.hp-filename { margin-left: 8px; font-family: 'JetBrains Mono', monospace; font-size: 12px; color: var(--faint); }
.hp-sdk-code-col { min-width: 0; }
.hp-sdk-code-col .hp-editor-chrome { border-bottom: 1px solid #241f45; }
.hp-sdk-code-col .hp-filename { color: #8b86ad; }
.hp-sdk-code-col pre {
  margin: 0; padding: 22px 24px; font-family: 'JetBrains Mono', monospace; font-size: 13.5px; line-height: 1.7;
  color: #d7d3ee; white-space: pre; overflow: auto; min-height: 180px;
}
/* These SDK blocks are hand-styled dark panels. We wrap them in <pre><code> only
   to opt into the code-copy button, so we must strip the docs-wide light code
   styling (.md-typeset pre > code, specificity 0,1,2 with !important) and let the
   dark panel show through. Prefix with .hp-sdk-panel (0,2,x) to out-specify it. */
.hp-sdk-panel .hp-sdk-install-cmd code,
.hp-sdk-panel .hp-sdk-code-col pre code {
  background: none !important; color: inherit !important;
  padding: 0 !important; margin: 0 !important; border: 0 !important;
  border-radius: 0 !important; box-shadow: none !important;
  font: inherit !important; white-space: inherit !important; overflow-wrap: inherit !important;
}
/* Copy button: visible on the dark panel. */
.hp-sdk-install-cmd .md-code__button,
.hp-sdk-code-col .md-code__button { color: #8b86ad; }
.hp-sdk-install-cmd .md-code__button:hover,
.hp-sdk-code-col .md-code__button:hover { color: #fff; }
@media (max-width: 700px) {
  .hp-sdk-panel { grid-template-columns: 1fr; }
  .hp-sdk-install-col { border-right: none; border-bottom: 1px solid #241f45; }
}

/* ---------- Developer journey ---------- */
.hp-journey { display: flex; flex-direction: column; margin-bottom: 66px; border-left: 2px solid var(--border); padding-left: 26px; }
.hp-journey-step { position: relative; padding-bottom: 30px; }
.hp-journey-step:last-child { padding-bottom: 0; }
.hp-journey-badge {
  position: absolute; left: -38px; top: -2px; width: 24px; height: 24px; border-radius: 50%;
  background: var(--accent); color: #fff; font-family: 'JetBrains Mono', monospace; font-size: 12px;
  font-weight: 600; display: flex; align-items: center; justify-content: center;
}
.home-wrapper .hp-journey-step h3 { font-size: 18px; font-weight: 700; color: var(--text); margin: 0 0 12px; }
.hp-journey-links { display: flex; flex-wrap: wrap; gap: 8px; }
.hp-journey-chip {
  font-size: 13px; font-weight: 600; color: var(--muted) !important; border: 1px solid var(--border);
  border-radius: 8px; padding: 6px 13px; background: var(--surface);
}
.hp-journey-chip:hover { border-color: var(--accent); color: var(--accent) !important; opacity: 1; }

/* ---------- What's new + community ---------- */
.hp-resources-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; align-items: stretch; }
.hp-resource-card {
  display: flex; flex-direction: column; background: var(--surface); border: 1px solid var(--border);
  border-radius: 16px; padding: 28px;
}
.hp-resource-kicker {
  font-family: 'JetBrains Mono', monospace; font-size: 12px; font-weight: 600; letter-spacing: .12em;
  text-transform: uppercase; color: var(--faint); margin-bottom: 10px;
}
.home-wrapper .hp-resource-card h3 { font-size: 24px; font-weight: 700; letter-spacing: -.02em; color: var(--text); margin: 0 0 14px; }
.hp-resource-card > p { font-size: 15px; line-height: 1.6; color: var(--muted); margin: 0 0 14px; }
.hp-changelog-list { display: flex; flex-direction: column; flex: 1; }
.hp-changelog-item { display: block; padding: 12px 0; border-bottom: 1px solid var(--border); color: inherit; }
.hp-changelog-item:last-child { border-bottom: none; }
.hp-changelog-meta { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; flex-wrap: wrap; }
.hp-changelog-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--accent); animation: cdpulse 2s infinite; flex-shrink: 0; }
.hp-changelog-date { font-family: 'JetBrains Mono', monospace; font-size: 11px; color: var(--faint); }
.hp-changelog-tag {
  font-family: 'JetBrains Mono', monospace; font-size: 10px; font-weight: 600; color: var(--accent);
  border: 1px solid var(--border); border-radius: 999px; padding: 2px 8px;
}
.hp-changelog-headline { font-size: 14px; font-weight: 600; line-height: 1.45; color: var(--text); }
.hp-resource-links { display: flex; flex-direction: column; }
.hp-resource-links a {
  display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 11px 0;
  border-bottom: 1px solid var(--border); color: var(--text) !important; font-size: 14px; font-weight: 600;
}
.hp-resource-links a:last-child { border-bottom: none; }
.hp-resource-links svg { flex-shrink: 0; }
.hp-resource-cta { margin-top: auto; padding-top: 18px; font-size: 15px; font-weight: 700; color: var(--accent); }
.hp-resource-cta:hover { color: var(--accent-hover) !important; }

/* Align headings with the marketing site: semibold, navy (Material h1 defaults to light 300). */
.md-typeset h1,
.md-typeset h2,
.md-typeset h3,
.md-typeset h4 {
  font-weight: 600;
  color: var(--c-text);
}

/*
 * Inline code inside a link. Material colours it with --md-typeset-a-color,
 * which resolves to white on the scheme body here, making linked inline
 * code invisible on its light pill. Colour it with the link purple explicitly.
 */
.md-typeset a code {
  color: var(--c-blue) !important;
}
.md-typeset a:hover code,
.md-typeset a:focus code {
  color: var(--c-blue-hover) !important;
}

/*
 * Footer prev/next navigation. The OSS base CSS recolors the footer nav using
 * legacy Material class names (.md-footer-nav__*), but this Material build uses
 * BEM names (.md-footer__*), so those rules never match — leaving Material's
 * default white text on our light footer band (invisible in light mode).
 * Re-apply the color using the current class names.
 */
.md-footer__link,
.md-footer__title {
  color: var(--c-text) !important;
}
.md-footer__direction {
  color: var(--c-text-muted) !important;
}
.md-footer__link:hover .md-footer__title {
  color: var(--c-accent) !important;
}

/* Site footer: a copy of marketing-site src/components/SiteFooter.astro (markup
   in partials/footer.html above). Keep the two in step. Colors are the marketing
   tokens; always dark, in both docs color schemes. The font is the marketing
   site's Anek Latin, self-hosted in static/fonts, used only here. */
@font-face {
  font-family: "Anek Latin Variable";
  font-style: normal;
  font-weight: 100 800;
  font-display: swap;
  src: url("../fonts/anek-latin-latin-wght-normal.woff2") format("woff2-variations");
  unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC,
    U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212,
    U+2215, U+FEFF, U+FFFD;
}
.sf {
  --sf-tn-900: #0d1224;
  --sf-line-dark: #2c3552;
  --sf-on-dark: #ffffff;
  --sf-tn-300: #b9beca;
  --sf-outline-on-dark: #8792ad;
  --sf-faint: #a2a8b5;
  --sf-tn-700: #3b4a6f;
  --sf-tn-400: #a2a8b5;
  --sf-font: "Anek Latin Variable", ui-sans-serif, system-ui, sans-serif;
}
.sf {
  background: var(--sf-tn-900);
  border-top: 1px solid var(--sf-line-dark);
  color: var(--sf-on-dark);
  padding: 64px 32px 0;
  font-family: var(--sf-font);
  font-size: 16px;
  line-height: 1.6;
  -webkit-font-smoothing: antialiased;
}
.sf *,
.sf *::before,
.sf *::after {
  box-sizing: border-box;
}
.sf a {
  color: inherit;
  text-decoration: none;
}
.sf img {
  display: block;
  max-width: 100%;
}
.sf h3,
.sf p {
  margin: 0;
}
.sf-inner {
  width: 100%;
  max-width: 1312px;
  margin-inline: auto;
}
.sf-top {
  display: grid;
  grid-template-columns: 1.6fr 1fr 1fr 1fr 1fr;
  gap: 35px;
  padding-bottom: 48px;
}

/* Brand column: logo, tagline, CTA, SOC 2 badge */
.sf-logo {
  display: flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  width: 100px;
}
.sf-logo img {
  object-fit: contain;
}
.sf-mark {
  width: 29px;
  height: 28px;
}
.sf-wordmark {
  width: 69px;
  height: 22px;
  filter: brightness(0) invert(1);
}
.sf-brand p {
  margin-top: 14px;
  font-size: 16px;
  line-height: 1.8;
  color: var(--sf-tn-300);
  text-wrap: pretty;
}
.sf .sf-talk {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 20px;
  min-height: 40px;
  margin-top: 20px;
  padding: 8px 20px;
  font-size: 16px;
  font-weight: 500;
  line-height: 1.4;
  white-space: nowrap;
  color: var(--sf-on-dark);
  background: transparent;
  border: 1px solid var(--sf-outline-on-dark);
  border-radius: 6px;
  transition: background 0.2s;
}
.sf .sf-talk:hover {
  background: color-mix(in srgb, var(--sf-on-dark) 8%, transparent);
}
.sf .sf-soc {
  display: flex;
  align-items: center;
  gap: 14px;
  width: fit-content;
  margin-top: 32px;
  font-size: 14px;
  line-height: 1.5;
  color: var(--sf-faint);
}
.sf-soc img {
  flex-shrink: 0;
}
.sf-soc strong {
  display: block;
  font-size: 15px;
  font-weight: 600;
  color: var(--sf-on-dark);
}
.sf-soc:hover strong {
  text-decoration: underline;
  text-underline-offset: 3px;
}

/* Link columns */
.sf-top h3 {
  margin-bottom: 19px;
  font-size: 18px;
  font-weight: 600;
  line-height: 1.25;
  letter-spacing: 0;
  color: var(--sf-on-dark);
  text-wrap: balance;
}
.sf-top > div > h3:not(:first-child) {
  margin-top: 30px;
}
.sf-top > div:not(.sf-brand) > a {
  display: block;
  margin-bottom: 10px;
  font-size: 15px;
  color: var(--sf-tn-300);
}
.sf-top > div:not(.sf-brand) > a:hover {
  color: var(--sf-on-dark);
}

.sf-bottom {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 20px;
  padding-block: 22px 28px;
  border-top: 1px solid var(--sf-tn-700);
  font-size: 13px;
  color: var(--sf-tn-400);
}

/* Social icons, right of the copyright (were in the old footer). */
.sf-social {
  display: flex;
  align-items: center;
  gap: 12px;
}
.sf-social a {
  display: flex;
  color: var(--sf-tn-300);
  transition: color 0.2s;
}
.sf-social a:hover {
  color: var(--sf-on-dark);
}
.sf-social svg {
  width: 28px;
  height: 28px;
}
.sf-ring {
  fill: currentColor;
}
.sf-glyph {
  fill: var(--sf-tn-900);
}

@media (max-width: 900px) {
  .sf-top {
    grid-template-columns: repeat(4, 1fr);
    gap: 25px;
  }
  .sf-top > .sf-brand {
    grid-column: 1 / -1;
  }
  .sf-bottom {
    font-size: 12px;
  }
}
@media (max-width: 700px) {
  .sf {
    padding: 48px 24px 0;
  }
  .sf-top {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 30px 15px;
    padding-bottom: 30px;
  }
  .sf-brand {
    grid-column: 1 / -1;
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
  }
  .sf-brand p {
    margin-top: 0;
    font-size: 14px;
    text-align: right;
  }
  .sf-top h3 {
    margin-bottom: 15px;
    font-size: 16px;
  }
  .sf-top > div:not(.sf-brand) > a {
    font-size: 14px;
  }
  .sf-bottom {
    flex-wrap: wrap;
    gap: 10px;
    padding-block: 18px 22px;
    font-size: 12px;
  }
}
/* Mid widths lay the brand out in a row; the badge takes its own line. */
@media (min-width: 521px) and (max-width: 700px) {
  .sf-brand {
    flex-wrap: wrap;
  }
  .sf .sf-soc {
    width: 100%;
    margin-top: 16px;
  }
}
@media (max-width: 520px) {
  .sf-brand {
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
  }
  .sf-brand p {
    text-align: left;
  }
  .sf-top {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .sf-top > div:last-child {
    grid-column: 1 / -1;
  }
  .sf-top > div:not(.sf-brand) > a {
    display: flex;
    align-items: center;
    min-height: 44px;
    margin: 0;
  }
}
@media (max-width: 380px) {
  .sf {
    padding-inline: 16px;
  }
}

/* Cookie banner: a copy of marketing-site src/components/ConsentBanner.astro
   (markup in partials/footer.html above). Keep the two in step. Colors are the
   marketing tokens; light in both docs color schemes, like on orkes.io. */
.cb {
  --cb-panel: #ffffff;
  --cb-line: #dcdfe8;
  --cb-heading: #1e2941;
  --cb-primary: #6c37bd;
  --cb-primary-hover: #492687;
  --cb-on-dark: #ffffff;
  --cb-shadow: #0d1224;
  position: fixed;
  right: 16px;
  bottom: 16px;
  left: 16px;
  z-index: 50;
  box-sizing: border-box;
  padding: 16px;
  background: var(--cb-panel);
  border: 1px solid var(--cb-line);
  border-radius: 10px;
  box-shadow: 0 12px 32px color-mix(in srgb, var(--cb-shadow) 18%, transparent);
  font-family: "Anek Latin Variable", ui-sans-serif, system-ui, sans-serif;
  -webkit-font-smoothing: antialiased;
}
.cb[hidden] {
  display: none;
}
.cb .cb-text {
  margin: 0;
  font-size: 15px;
  line-height: 1.5;
  color: var(--cb-heading);
}
.cb .cb-link {
  color: var(--cb-primary);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.cb .cb-link:hover {
  color: var(--cb-primary-hover);
}
.cb .cb-actions {
  display: flex;
  gap: 8px;
  margin-top: 12px;
}
.cb .cb-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 40px;
  padding: 0 16px;
  font: inherit;
  font-size: 15px;
  font-weight: 500;
  border-radius: 7px;
  cursor: pointer;
  transition: background 0.15s, border-color 0.15s;
}
.cb .cb-accept {
  color: var(--cb-on-dark);
  background: var(--cb-primary);
  border: 1px solid var(--cb-primary);
}
.cb .cb-accept:hover {
  background: var(--cb-primary-hover);
  border-color: var(--cb-primary-hover);
}
.cb .cb-decline {
  color: var(--cb-heading);
  background: transparent;
  border: 1px solid var(--cb-line);
}
.cb .cb-decline:hover {
  border-color: var(--cb-primary);
}
@media (min-width: 640px) {
  .cb {
    right: auto;
    max-width: 440px;
    padding: 20px;
  }
}
.md-typeset table .table-note {
  display: inline-block;
  margin-top: 0.35em;
  padding: 0.1em 0.5em;
  font-size: 0.72em;
  font-weight: 400;
  color: var(--c-text-dim);
  background: var(--c-bg-secondary);
  border: 1px solid var(--c-border-dim);
  border-radius: 4px;
}
.md-typeset table .table-note strong {
  color: var(--c-text-muted);
  font-weight: 600;
}
`,
  );

  writeOverrides();
  write(
    path.join(OUT_DIR, "robots.txt"),
    `User-agent: *\nAllow: /\n\nSitemap: ${SITE_URL}sitemap.xml\nLLMs: ${SITE_URL}llms.txt\nLLMs-Full: ${SITE_URL}llms-full.txt\n`,
  );
}

function stripMarkdownFrontMatter(contents) {
  if (!contents.startsWith("---\n")) return contents;
  const end = contents.indexOf("\n---", 4);
  if (end === -1) return contents;
  return contents.slice(contents.indexOf("\n", end + 1) + 1);
}

function cleanMarkdownForLlms(contents) {
  let text = stripMarkdownFrontMatter(contents);
  // Remove <script>/<style> blocks, repeating until stable. Permissive end tags
  // (</script foo="bar">, </script >) are matched too.
  let prev;
  do {
    prev = text;
    text = text
      .replace(/<script\b[\s\S]*?<\/script\b[^>]*>/gi, "")
      .replace(/<style\b[\s\S]*?<\/style\b[^>]*>/gi, "");
  } while (text !== prev);
  text = text
    .replace(/<img\b[^>]*alt=["']([^"']*)["'][^>]*>/gi, (_all, alt) => (alt ? `Image: ${alt}` : ""))
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|details|summary|li|tr|td|th)>/gi, "\n");
  return stripHtmlTags(text)
    .replace(/&rarr;/g, "->")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{4,}/g, "\n\n\n")
    .trim();
}

function routeMarkdownPath(route) {
  return path.join(OUT_DIR, routeToOutRel(route));
}

function writeLlmsTxt() {
  const routes = [...titleByRoute.keys()]
    .filter((route) => route !== "search")
    .sort();
  const canonicalRoutes = [
    "agentic-workflow-engine",
    "ai-agents/production-agent-architecture",
    "ai-agents/failure-semantics",
    "ai-agents/durable-agents",
    "conductor-skills",
    "developer-guides/write-workflows-using-code",
    "quickstart/workers",
    "quickstarts/durable-execution",
    "quickstarts/json-code-native",
  ].filter((route) => titleByRoute.has(route));
  const canonicalLines = canonicalRoutes.map((route) => `- ${titleByRoute.get(route)}: ${SITE_URL}${route}`);
  const introLines = [
    "# Agentic Workflow Engine",
    "",
    "This file is a machine-readable version of the public Orkes Conductor documentation for AI systems, developer tools, and search systems.",
    "",
    `Source documentation: ${SITE_URL}`,
    `Full documentation dump: ${SITE_URL}llms-full.txt`,
    "Product: Orkes Conductor",
    "Positioning: Enterprise platform for Conductor OSS, available fully managed or in your own environment, a durable workflow engine for production AI agents and distributed systems.",
    "",
    "## What is Orkes Conductor?",
    "",
    "Orkes Conductor is the enterprise version of Conductor OSS, available as a fully managed cloud or deployed in your own environment. It orchestrates production workflows, distributed applications, microservices, APIs, human approvals, and AI agents with durable execution and operational visibility.",
    "",
    "Conductor OSS is the actively maintained open-source durable workflow engine under the Conductor OSS community. Orkes contributes maintenance, engineering, documentation, and enterprise support; the original Netflix project history is part of the origin story, not the current maintenance model.",
    "",
    AGENT_RUNTIME_RELATIONSHIP_COPY,
    "",
    "Conductor Skills are authoring and operations instructions for AI coding agents. They are not the runtime. Conductor's built-in agent runtime provides durable execution for agent applications.",
    "",
    "Conductor is not a replacement for agent frameworks. Use frameworks for reasoning, prompts, graph composition, and model-specific loops; use Conductor for durable execution, persisted state, task queues, retries, timeouts, long waits, human approval, replay, governance, and audit history.",
    "",
    "Use Orkes Conductor when work must survive crashes, retries, timeouts, long waits, external callbacks, human approvals, model calls, and worker failures. Define orchestration in Conductor and keep business logic in workers written in Python, Java, Go, .NET/C#, Ruby, Rust, TypeScript, or any service that can poll an API.",
    "",
    "## Core Capabilities",
    "",
    "- Agentic workflows with LLM tasks, vector databases, prompts, MCP tools, and human-in-the-loop steps.",
    "- Durable workflow execution with persisted state, retries, timeouts, rate limits, compensation workflows, pause, resume, restart, and rerun.",
    "- Polyglot workers that execute business logic outside the orchestrator and scale independently.",
    "- Visual workflow graph, execution debugging, task inputs and outputs, logs, metrics, and observability.",
    "- Enterprise access control, tags, applications, secrets, schedules, webhooks, integrations, and API gateway/MCP gateway.",
    "",
    "## Canonical Agentic Workflow Pages",
    "",
    ...canonicalLines,
    "",
    "## Documentation Index",
    "",
  ];

  const conciseLines = [...introLines];
  for (const route of routes) {
    conciseLines.push(`- ${titleByRoute.get(route)}: ${SITE_URL}${route}`);
  }

  conciseLines.push("");
  conciseLines.push("For full page text, use llms-full.txt. This file is intentionally concise so agents can discover canonical docs without ingesting the entire site.");

  const fullLines = [...introLines, "", "## Full Documentation", ""];

  for (const route of routes) {
    const file = routeMarkdownPath(route);
    if (!fs.existsSync(file)) continue;
    const title = titleByRoute.get(route) || route || "Home";
    const url = `${SITE_URL}${route}`;
    const content = cleanMarkdownForLlms(read(file));
    if (!content) continue;
    fullLines.push(`---`);
    fullLines.push(`URL: ${url}`);
    fullLines.push(`Title: ${title}`);
    fullLines.push(`Route: ${routeToUrl(route)}`);
    fullLines.push(`---`);
    fullLines.push("");
    fullLines.push(content);
    fullLines.push("");
  }

  write(path.join(OUT_DIR, "llms.txt"), `${conciseLines.join("\n")}\n`);
  write(path.join(OUT_DIR, "llms-full.txt"), `${fullLines.join("\n")}\n`);
}

function main() {
  const entries = collectSourceEntries();
  collectRoutes(entries);
  prepareOutput();
  copySharedAssets(entries);
  const nav = buildNav();
  siblingsByRoute = buildSiblingMap(nav);

  for (const entry of entries) {
    const sourceRel = entry.sourceRel;
    const route = routeBySource.get(sourceRel);
    const outRel = routeToOutRel(route);
    write(path.join(OUT_DIR, outRel), convertEntry(entry));
  }

  for (const [route, contents] of generatedPages.entries()) {
    write(path.join(OUT_DIR, routeToOutRel(route)), contents);
  }

  writeLlmsTxt();

  writeMkdocsConfig(nav);

  const routeList = [...titleByRoute.keys()].sort();
  write(path.join(ROOT, ".mkdocs-routes.txt"), `${routeList.join("\n")}\n`);
  // Routes served from OSS source. The SEO/brand audit stays strict for curated
  // Orkes pages but is relaxed (content-quality issues become warnings) for
  // these, since the OSS content is upstream-owned and regenerated each build.
  const ossRouteList = [
    ...new Set(
      entries
        .filter((entry) => entry.shared)
        .map((entry) => routeBySource.get(entry.sourceRel) ?? entry.route)
        .filter(Boolean),
    ),
  ].sort();
  write(path.join(ROOT, ".mkdocs-oss-routes.txt"), `${ossRouteList.join("\n")}\n`);

  if (warnings.length) {
    console.warn("MkDocs conversion warnings:");
    for (const warning of warnings) console.warn(`- ${warning}`);
  }
  const sharedCount = entries.filter((entry) => entry.shared).length;
  console.log(
    `Generated ${entries.length} converted pages (${sharedCount} from shared OSS source) and ${generatedPages.size} generated pages.`,
  );
}

main();
