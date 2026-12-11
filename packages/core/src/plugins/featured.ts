import type { PluginAuth, PluginCategory, PluginDto, PluginFieldDto } from "@conclave/contract";
import { siteLogo } from "./logos";

/**
 * The featured shelf of the plugin catalogue: services people ask for by name.
 *
 * - MCP entries point at the vendor's own hosted MCP server. Each URL is in the
 *   official MCP registry under the vendor's domain, or answered an MCP
 *   handshake (December 2026); "oauth" ones advertise OAuth protected-resource
 *   metadata, so people sign in with the service and paste nothing.
 * - API entries reach the service's REST API through the REST API module, for
 *   services with no MCP server of their own. Parts of a URL in braces, such as
 *   {your-shop}, are the person's own and are asked for when they connect.
 * - Model entries are OpenAI-compatible providers.
 *
 * The long tail, tens of thousands of servers, comes live from the MCP
 * registry (directory.ts); organisations add their own (custom plugins).
 */

const host = (url: string) => {
  try {
    return new URL(url.replace(/\{[^}]+\}\.?/g, "x.")).hostname.replace(/^(www|api|mcp|app|x)\./, "");
  } catch {
    return "";
  }
};

const keyField = (label = "API key", help?: string): PluginFieldDto => ({ key: "token", label, type: "secret", required: true, ...(help ? { help } : {}) });

type McpOpts = { auth?: PluginAuth; header?: string; site?: string; help?: string; key?: string };

/** A vendor-hosted MCP server. */
function mcp(id: string, name: string, category: PluginCategory, url: string, description: string, o: McpOpts = {}): PluginDto {
  const auth = o.auth ?? "oauth";
  const site = o.site ?? host(url);
  return {
    id,
    name,
    description,
    category,
    publisher: site,
    source: "featured",
    kind: "mcp",
    moduleId: "conclave/mcp",
    values: { url, auth: auth === "key" ? "token" : auth, ...(o.header ? { headerName: o.header } : {}) },
    fields: auth === "key" ? [keyField(o.key ?? "API key", o.help)] : [],
    auth,
    website: `https://${site}`,
    verified: true,
  };
}

type Sign = "bearer" | "basic" | `header:${string}` | `query:${string}` | "path" | "none" | { oauth: { authorize: string; token: string; scopes: string } };

type ApiOpts = { site?: string; prefix?: string; user?: string; headers?: string; key?: string; help?: string; query?: string; openapi?: string };

/** A REST API, reached through the REST API module. */
function api(id: string, name: string, category: PluginCategory, baseUrl: string, sign: Sign, description: string, o: ApiOpts = {}): PluginDto {
  const values: Record<string, string> = { baseUrl };
  const fields: PluginFieldDto[] = [];
  let auth: PluginAuth = "key";
  if (/\{(?!token\})[^}]+\}/.test(baseUrl)) {
    fields.push({ key: "baseUrl", label: "Base URL", type: "url", required: true, placeholder: baseUrl, help: "Replace the parts in braces with your own." });
  }
  if (typeof sign === "object") {
    auth = "oauth";
    Object.assign(values, { authType: "oauth2", authorizeUrl: sign.oauth.authorize, tokenUrl: sign.oauth.token, scopes: sign.oauth.scopes });
    fields.push(
      { key: "clientId", label: "OAuth client ID", type: "string", required: true, help: `From the app you register with ${name}.` },
      { key: "clientSecret", label: "OAuth client secret", type: "secret", required: true },
    );
  } else if (sign === "none") {
    auth = "none";
    values.authType = "none";
  } else {
    const [type, param] = sign.split(":") as [string, string | undefined];
    values.authType = type;
    if (param) values.authName = param;
    if (o.prefix) values.authPrefix = o.prefix;
    if (type === "basic") fields.push({ key: "username", label: o.user ?? "Username", type: "string", required: true });
    fields.push(keyField(o.key ?? (type === "basic" ? "Password or token" : "API key"), o.help));
  }
  if (o.headers) {
    values.headers = o.headers;
    if (/\{[^}]+\}/.test(o.headers)) fields.push({ key: "headers", label: "Headers", type: "string", required: true, placeholder: o.headers, help: "Replace the parts in braces with your own." });
  }
  if (o.query) {
    values.defaultQuery = o.query;
    if (/\{[^}]+\}/.test(o.query)) fields.push({ key: "defaultQuery", label: "Query on every request", type: "string", required: true, placeholder: o.query, help: "Replace the parts in braces with your own." });
  }
  if (o.openapi) values.openapiUrl = o.openapi;
  const site = o.site ?? host(baseUrl);
  return {
    id,
    name,
    description,
    category,
    publisher: site,
    source: "featured",
    kind: "api",
    moduleId: "conclave/http-api",
    values,
    fields,
    auth,
    website: `https://${site}`,
    verified: true,
  };
}

/** An OpenAI-compatible model provider. */
function model(id: string, name: string, baseUrl: string, description: string, site: string, needsKey = true): PluginDto {
  return {
    id,
    name,
    description,
    category: "ai",
    publisher: site,
    source: "featured",
    kind: "model",
    moduleId: "conclave/openai-compatible",
    values: { baseUrl },
    fields: needsKey ? [{ key: "apiKey", label: "API key", type: "secret", required: true }] : [],
    auth: needsKey ? "key" : "none",
    website: `https://${site}`,
    verified: true,
  };
}

/** A built-in module that is not reached through a preset URL. */
function own(id: string, name: string, category: PluginCategory, kind: PluginDto["kind"], moduleId: string, description: string, fields: PluginFieldDto[], site = "conclave"): PluginDto {
  return {
    id,
    name,
    description,
    category,
    publisher: site,
    source: "featured",
    kind,
    moduleId,
    values: {},
    fields,
    auth: fields.some((f) => f.type === "secret" && f.required) ? "key" : "none",
    ...(site !== "conclave" ? { website: `https://${site}` } : {}),
    verified: true,
  };
}

/**
 * A coding tool on a person's own computer, signed in to their own plan there, reached through the Local
 * Bridge (conclave-bridge plan add <tool>). The vendors allow a person to use their own plan in their own
 * official tool; the tool's sign-in never leaves that computer, and nobody else's tasks run on it.
 */
function plan(id: string, name: string, tool: string, description: string, site: string): PluginDto {
  return {
    ...own(id, name, "ai", "agent", "conclave/bridge", description, [
      { key: "device", label: "Your device", type: "string", required: true, help: `The name of your computer, as paired in Settings, Devices. On it, run: conclave-bridge plan add ${tool}` },
    ], site),
    values: { plan: "yes", target: `${tool}-plan` },
  };
}

const GOOGLE = { authorize: "https://accounts.google.com/o/oauth2/v2/auth", token: "https://oauth2.googleapis.com/token" };
const google = (scope: string): Sign => ({ oauth: { ...GOOGLE, scopes: `https://www.googleapis.com/auth/${scope}` } });
const MS = { authorize: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize", token: "https://login.microsoftonline.com/common/oauth2/v2.0/token" };
const microsoft = (scopes: string): Sign => ({ oauth: { ...MS, scopes: `offline_access ${scopes}` } });
const GRAPH = "https://graph.microsoft.com/v1.0";
const url = (key: string, label: string, placeholder?: string): PluginFieldDto => ({ key, label, type: "url", required: true, ...(placeholder ? { placeholder } : {}) });
const secret = (key: string, label: string, required = true): PluginFieldDto => ({ key, label, type: "secret", required });

const LIST: PluginDto[] = [
  // ------------------------------------------------------------ AI models
  own("anthropic", "Anthropic", "ai", "model", "conclave/anthropic", "Claude models: Opus, Sonnet and Haiku.", [secret("apiKey", "API key")], "anthropic.com"),
  // Your own plan, no API key. Each belongs to the person who connects it: only tasks they start use it.
  {
    ...own("chatgpt-plan", "ChatGPT (your plan)", "ai", "model", "conclave/chatgpt-plan", "GPT models on your own ChatGPT plan. Sign in with ChatGPT, no API key. Only tasks you start use it.", [], "chatgpt.com"),
    values: { auth: "oauth" },
    auth: "oauth",
  },
  plan("claude-plan", "Claude Code (your plan)", "claude", "Claude Code on your computer, signed in to your Claude Pro or Max plan. No API key; only tasks you start use it.", "claude.com"),
  plan("codex-plan", "Codex (your plan)", "codex", "The Codex CLI on your computer, signed in with ChatGPT. No API key; only tasks you start use it.", "openai.com"),
  plan("copilot-plan", "GitHub Copilot (your plan)", "copilot", "The Copilot CLI on your computer, signed in to your Copilot plan. No API key; only tasks you start use it.", "github.com"),
  model("openai", "OpenAI", "https://api.openai.com/v1", "GPT models, through the Chat Completions API.", "openai.com"),
  model("gemini", "Google Gemini", "https://generativelanguage.googleapis.com/v1beta/openai", "Gemini models, through Google's OpenAI-compatible endpoint.", "ai.google.dev"),
  model("mistral", "Mistral", "https://api.mistral.ai/v1", "Mistral Large, Medium and Codestral.", "mistral.ai"),
  model("groq", "Groq", "https://api.groq.com/openai/v1", "Open models on very fast inference hardware.", "groq.com"),
  model("together", "Together AI", "https://api.together.xyz/v1", "Hundreds of open models, served.", "together.ai"),
  model("fireworks", "Fireworks AI", "https://api.fireworks.ai/inference/v1", "Fast serving for open models.", "fireworks.ai"),
  model("deepseek", "DeepSeek", "https://api.deepseek.com/v1", "DeepSeek chat and reasoning models.", "deepseek.com"),
  model("xai", "xAI", "https://api.x.ai/v1", "Grok models.", "x.ai"),
  model("openrouter", "OpenRouter", "https://openrouter.ai/api/v1", "One key for models from many providers.", "openrouter.ai"),
  model("perplexity", "Perplexity", "https://api.perplexity.ai", "Sonar models that search the web as they answer.", "perplexity.ai"),
  model("cerebras", "Cerebras", "https://api.cerebras.ai/v1", "Open models on wafer-scale inference.", "cerebras.ai"),
  model("deepinfra", "DeepInfra", "https://api.deepinfra.com/v1/openai", "Open models at low per-token prices.", "deepinfra.com"),
  model("hf-inference", "Hugging Face Inference", "https://router.huggingface.co/v1", "Models on Hugging Face's inference providers.", "huggingface.co"),
  model("nvidia-nim", "NVIDIA NIM", "https://integrate.api.nvidia.com/v1", "Models served by NVIDIA.", "build.nvidia.com"),
  model("sambanova", "SambaNova", "https://api.sambanova.ai/v1", "Fast inference for large open models.", "sambanova.ai"),
  model("moonshot", "Moonshot AI", "https://api.moonshot.ai/v1", "Kimi models.", "moonshot.ai"),
  model("cohere", "Cohere", "https://api.cohere.ai/compatibility/v1", "Command models, through Cohere's compatibility API.", "cohere.com"),
  model("lm-studio", "LM Studio", "http://localhost:1234/v1", "Models running in LM Studio on your machine.", "lmstudio.ai", false),
  model("vllm", "vLLM", "http://localhost:8000/v1", "Your own vLLM server.", "vllm.ai", false),
  own(
    "local-models",
    "Local models",
    "ai",
    "model",
    "conclave/local-models",
    "Run models on this machine inside Conclave, with no other program. Finds the models already on this computer, from the apps you use, and downloads more from Hugging Face.",
    [],
  ),
  own("mock-model", "Mock model", "ai", "model", "conclave/mock-model", "Answers without a real model, at no cost. For trying workflows before you add a key.", []),
  own(
    "ollama",
    "Ollama",
    "ai",
    "model",
    "conclave/ollama",
    "Models served by the Ollama app. Conclave checks that it runs, starts it when it does not, and lets you pick its models.",
    [
      {
        key: "host",
        label: "Ollama address",
        type: "url",
        required: false,
        placeholder: "http://localhost:11434",
        help: "Leave empty when Ollama runs on this computer, also when Conclave runs in Docker here",
      },
    ],
    "ollama.com",
  ),
  own("a2a-agent", "A2A agent", "ai", "agent", "conclave/a2a", "Any agent that speaks the Agent2Agent protocol.", [url("url", "Agent URL"), secret("token", "Access token", false)], "a2a-protocol.org"),
  mcp("huggingface", "Hugging Face", "ai", "https://huggingface.co/mcp", "Search models, datasets, Spaces and papers, and run Spaces.", { site: "huggingface.co" }),
  mcp("elevenlabs", "ElevenLabs", "ai", "https://api.us.elevenlabs.io/v1/mcp", "Speech, voices and sound effects.", { site: "elevenlabs.io" }),
  mcp("assemblyai", "AssemblyAI", "ai", "https://mcp.assemblyai.com/mcp", "Transcribe and understand audio.", { site: "assemblyai.com" }),
  mcp("runway", "Runway", "ai", "https://mcp.runwayml.com/mcp", "Generate and edit video and images.", { site: "runwayml.com" }),
  api("replicate", "Replicate", "ai", "https://api.replicate.com/v1", "bearer", "Run thousands of open models through one API.", { site: "replicate.com" }),
  api("fal", "fal", "ai", "https://queue.fal.run", "header:Authorization", "Image, video and audio models on demand.", { site: "fal.ai", prefix: "Key " }),
  api("stability", "Stability AI", "ai", "https://api.stability.ai", "bearer", "Image generation and editing.", { site: "stability.ai" }),
  api("deepgram", "Deepgram", "ai", "https://api.deepgram.com/v1", "header:Authorization", "Speech to text and text to speech.", { site: "deepgram.com", prefix: "Token " }),
  api("openai-media", "OpenAI images and audio", "ai", "https://api.openai.com/v1", "bearer", "Images, speech, transcription and embeddings from OpenAI.", { site: "openai.com" }),

  // ------------------------------------------------------------ Docs and notes
  mcp("notion", "Notion", "docs", "https://mcp.notion.com/mcp", "Search, read and write pages and databases."),
  mcp("evernote", "Evernote", "docs", "https://mcp.evernote.com/mcp", "Find and write notes."),
  mcp("gamma", "Gamma", "docs", "https://mcp.gamma.app/mcp", "Make presentations, documents and sites from a prompt.", { site: "gamma.app" }),
  mcp("pandadoc", "PandaDoc", "docs", "https://mcp.pandadoc.com/v1/mcp", "Proposals, quotes and contracts to sign."),
  mcp("docusign", "Docusign", "docs", "https://mcp.docusign.com/mcp", "Send agreements for signature and track them."),
  mcp("jotform", "Jotform", "docs", "https://mcp.jotform.com/", "Forms and their submissions."),
  mcp("typeform", "Typeform", "docs", "https://api.typeform.com/mcp", "Forms, surveys and their responses.", { site: "typeform.com" }),
  api("google-docs", "Google Docs", "docs", "https://docs.googleapis.com/v1", google("documents"), "Read and edit documents.", { site: "docs.google.com" }),
  api("google-slides", "Google Slides", "docs", "https://slides.googleapis.com/v1", google("presentations"), "Read and build presentations.", { site: "slides.google.com" }),
  api("google-forms", "Google Forms", "docs", "https://forms.googleapis.com/v1", google("forms.body"), "Forms and their responses.", { site: "forms.google.com" }),
  api("onenote", "Microsoft OneNote", "docs", `${GRAPH}/me/onenote`, microsoft("Notes.ReadWrite"), "Notebooks, sections and pages.", { site: "onenote.com" }),
  api("coda", "Coda", "docs", "https://coda.io/apis/v1", "bearer", "Docs, tables and their rows.", { site: "coda.io" }),
  api("confluence-api", "Confluence with an API token", "docs", "https://{your-site}.atlassian.net/wiki/api/v2", "basic", "Spaces and pages, with an Atlassian API token.", { site: "atlassian.com", user: "Atlassian email" }),
  api("tally", "Tally", "docs", "https://api.tally.so", "bearer", "Forms and submissions.", { site: "tally.so" }),
  api("surveymonkey", "SurveyMonkey", "docs", "https://api.surveymonkey.com/v3", "bearer", "Surveys and responses.", { site: "surveymonkey.com" }),
  api("dropbox-sign", "Dropbox Sign", "docs", "https://api.hellosign.com/v3", "basic", "Signature requests and templates.", { site: "sign.dropbox.com", user: "API key", key: "Any text" }),
  api("hashnode", "Hashnode", "docs", "https://gql.hashnode.com", "header:Authorization", "Blog posts, through GraphQL.", { site: "hashnode.com" }),

  // ------------------------------------------------------------ Projects and tasks
  mcp("linear", "Linear", "projects", "https://mcp.linear.app/mcp", "Find, create and update issues, projects and comments.", { site: "linear.app" }),
  mcp("atlassian", "Jira and Confluence", "projects", "https://mcp.atlassian.com/v2/mcp", "Jira issues and Confluence pages, through Atlassian's own server.", { site: "atlassian.com" }),
  mcp("asana", "Asana", "projects", "https://mcp.asana.com/v2/mcp", "Tasks, projects, goals and portfolios."),
  mcp("monday", "monday.com", "projects", "https://mcp.monday.com/mcp", "Boards, items and updates."),
  mcp("clickup", "ClickUp", "projects", "https://mcp.clickup.com/mcp", "Tasks, lists, docs and time."),
  mcp("basecamp", "Basecamp", "projects", "https://mcp.basecamp.com/mcp", "Projects, to-dos and message boards."),
  mcp("todoist", "Todoist", "projects", "https://ai.todoist.net/mcp", "Tasks, projects and due dates.", { site: "todoist.com" }),
  mcp("smartsheet", "Smartsheet", "projects", "https://mcp.smartsheet.com", "Sheets, rows and reports."),
  mcp("productboard", "Productboard", "projects", "https://mcp.productboard.com", "Feature ideas, insights and roadmaps."),
  api("trello", "Trello", "projects", "https://api.trello.com/1", "query:token", "Boards, lists and cards.", { site: "trello.com", query: "key={your-api-key}", key: "Token" }),
  api("wrike", "Wrike", "projects", "https://www.wrike.com/api/v4", "bearer", "Tasks, folders and projects.", { site: "wrike.com" }),
  api("shortcut", "Shortcut", "projects", "https://api.app.shortcut.com/api/v3", "header:Shortcut-Token", "Stories, epics and iterations.", { site: "shortcut.com" }),
  api("ms-todo", "Microsoft To Do", "projects", `${GRAPH}/me/todo`, microsoft("Tasks.ReadWrite"), "Task lists and tasks.", { site: "to-do.office.com" }),
  api("google-tasks", "Google Tasks", "projects", "https://tasks.googleapis.com/tasks/v1", google("tasks"), "Task lists and tasks.", { site: "tasks.google.com" }),
  api("harvest", "Harvest", "projects", "https://api.harvestapp.com/v2", "bearer", "Time entries, projects and invoices.", { site: "getharvest.com", headers: "Harvest-Account-Id: {your-account-id}" }),
  api("toggl", "Toggl Track", "projects", "https://api.track.toggl.com/api/v9", "basic", "Time entries and projects.", { site: "toggl.com", user: "API token", key: "The word api_token" }),
  api("clockify", "Clockify", "projects", "https://api.clockify.me/api/v1", "header:X-Api-Key", "Time entries and reports.", { site: "clockify.me" }),
  api("teamwork", "Teamwork.com", "projects", "https://{your-site}.teamwork.com/projects/api/v3", "basic", "Projects, tasks and time.", { site: "teamwork.com", user: "API key", key: "Any text" }),

  // ------------------------------------------------------------ Chat and email
  mcp("slack", "Slack", "chat", "https://mcp.slack.com/mcp", "Read channels and threads, search, and post messages."),
  mcp("agentmail", "AgentMail", "chat", "https://mcp.agentmail.to/mcp", "Inboxes your agents can send and receive from.", { site: "agentmail.to" }),
  mcp("resend", "Resend", "chat", "https://mcp.resend.com/mcp", "Send email and manage audiences."),
  api("slack-api", "Slack with a bot token", "chat", "https://slack.com/api", "bearer", "Slack's Web API with a bot token you create.", { site: "slack.com", key: "Bot token", help: "Starts with xoxb-" }),
  api("gmail", "Gmail", "chat", "https://gmail.googleapis.com/gmail/v1", google("gmail.modify"), "Read, label, draft and send email.", { site: "mail.google.com" }),
  api("outlook", "Outlook Mail", "chat", GRAPH, microsoft("Mail.ReadWrite Mail.Send"), "Read and send email in Outlook and Microsoft 365.", { site: "outlook.com" }),
  api("teams", "Microsoft Teams", "chat", GRAPH, microsoft("ChannelMessage.Send Team.ReadBasic.All Chat.ReadWrite"), "Post to channels and chats.", { site: "teams.microsoft.com" }),
  api("discord", "Discord", "chat", "https://discord.com/api/v10", "header:Authorization", "Post and read messages with a bot.", { site: "discord.com", prefix: "Bot ", key: "Bot token" }),
  api("telegram", "Telegram", "chat", "https://api.telegram.org/bot{token}", "path", "Send and receive messages with a bot.", { site: "telegram.org", key: "Bot token" }),
  api("whatsapp", "WhatsApp Business", "chat", "https://graph.facebook.com/v21.0", "bearer", "Send messages through the WhatsApp Cloud API.", { site: "whatsapp.com" }),
  api("twilio", "Twilio", "chat", "https://api.twilio.com/2010-04-01", "basic", "SMS, voice and WhatsApp messages.", { site: "twilio.com", user: "Account SID", key: "Auth token" }),
  api("sendgrid", "SendGrid", "chat", "https://api.sendgrid.com/v3", "bearer", "Send email and manage contacts.", { site: "sendgrid.com" }),
  api("mailgun", "Mailgun", "chat", "https://api.mailgun.net/v3", "basic", "Send and track email.", { site: "mailgun.com", user: "The word api" }),
  api("postmark", "Postmark", "chat", "https://api.postmarkapp.com", "header:X-Postmark-Server-Token", "Transactional email.", { site: "postmarkapp.com", key: "Server token" }),
  api("mattermost", "Mattermost", "chat", "https://{your-server}/api/v4", "bearer", "Post to channels on your Mattermost.", { site: "mattermost.com" }),
  api("zulip", "Zulip", "chat", "https://{your-org}.zulipchat.com/api/v1", "basic", "Streams, topics and messages.", { site: "zulip.com", user: "Bot email" }),
  api("webex", "Webex", "chat", "https://webexapis.com/v1", "bearer", "Spaces, messages and meetings.", { site: "webex.com" }),
  api("ntfy", "ntfy", "chat", "https://ntfy.sh", "none", "Push notifications to phones and desktops.", { site: "ntfy.sh" }),
  api("pushover", "Pushover", "chat", "https://api.pushover.net/1", "query:token", "Push notifications.", { site: "pushover.net", key: "Application token" }),

  // ------------------------------------------------------------ Meetings and calendar
  mcp("granola", "Granola", "meetings", "https://mcp.granola.ai/mcp", "Meeting notes and transcripts.", { site: "granola.ai" }),
  mcp("fireflies", "Fireflies", "meetings", "https://api.fireflies.ai/mcp", "Meeting transcripts, summaries and action items.", { site: "fireflies.ai" }),
  mcp("otter", "Otter", "meetings", "https://mcp.otter.ai/mcp", "Meeting transcripts and summaries.", { site: "otter.ai" }),
  mcp("krisp", "Krisp", "meetings", "https://mcp.krisp.ai/mcp", "Meeting notes and action items.", { site: "krisp.ai" }),
  mcp("zoom-docs", "Zoom Docs", "meetings", "https://mcp.zoom.us/mcp/docs/streamable", "Zoom Docs and meeting content.", { site: "zoom.us" }),
  api("zoom", "Zoom", "meetings", "https://api.zoom.us/v2", "bearer", "Meetings, recordings and webinars.", { site: "zoom.us" }),
  api("google-calendar", "Google Calendar", "meetings", "https://www.googleapis.com/calendar/v3", google("calendar"), "Events, free time and invitations.", { site: "calendar.google.com" }),
  api("outlook-calendar", "Outlook Calendar", "meetings", GRAPH, microsoft("Calendars.ReadWrite"), "Events and meetings in Microsoft 365.", { site: "outlook.com" }),
  api("calendly", "Calendly", "meetings", "https://api.calendly.com", "bearer", "Event types, bookings and invitees.", { site: "calendly.com" }),
  api("cal-com", "Cal.com", "meetings", "https://api.cal.com/v2", "bearer", "Bookings and availability.", { site: "cal.com" }),
  api("eventbrite", "Eventbrite", "meetings", "https://www.eventbriteapi.com/v3", "bearer", "Events, orders and attendees.", { site: "eventbrite.com" }),
  api("luma", "Luma", "meetings", "https://public-api.lu.ma/public/v1", "header:x-luma-api-key", "Events and guests.", { site: "lu.ma" }),

  // ------------------------------------------------------------ Sales and CRM
  mcp("hubspot", "HubSpot", "crm", "https://mcp.hubspot.com/", "Contacts, companies, deals and tickets.", { site: "hubspot.com" }),
  mcp("close", "Close", "crm", "https://mcp.close.com/mcp", "Leads, opportunities and activities."),
  mcp("attio", "Attio", "crm", "https://mcp.attio.com/mcp", "Records, lists and notes in your CRM."),
  mcp("apollo", "Apollo.io", "crm", "https://mcp.apollo.io/mcp", "Find people and companies, and run sequences.", { site: "apollo.io" }),
  mcp("zoominfo", "ZoomInfo", "crm", "https://mcp.zoominfo.com/mcp", "Company and contact data."),
  mcp("gong", "Gong", "crm", "https://mcp.gong.io/mcp", "Calls, deals and what customers said.", { site: "gong.io" }),
  api("salesforce", "Salesforce", "crm", "https://{your-domain}.my.salesforce.com/services/data/v62.0", { oauth: { authorize: "https://login.salesforce.com/services/oauth2/authorize", token: "https://login.salesforce.com/services/oauth2/token", scopes: "api refresh_token" } }, "Accounts, contacts, opportunities and any object.", { site: "salesforce.com" }),
  api("pipedrive", "Pipedrive", "crm", "https://api.pipedrive.com/v1", "query:api_token", "Deals, people and activities.", { site: "pipedrive.com" }),
  api("zoho-crm", "Zoho CRM", "crm", "https://www.zohoapis.com/crm/v7", { oauth: { authorize: "https://accounts.zoho.com/oauth/v2/auth", token: "https://accounts.zoho.com/oauth/v2/token", scopes: "ZohoCRM.modules.ALL" } }, "Leads, contacts and deals.", { site: "zoho.com" }),
  api("copper", "Copper", "crm", "https://api.copper.com/developer_api/v1", "header:X-PW-AccessToken", "People, companies and opportunities.", { site: "copper.com", headers: "X-PW-Application: developer_api; X-PW-UserEmail: {your-email}" }),
  api("freshsales", "Freshsales", "crm", "https://{your-domain}.myfreshworks.com/crm/sales/api", "header:Authorization", "Contacts, accounts and deals.", { site: "freshworks.com", prefix: "Token token=" }),
  api("hunter", "Hunter", "crm", "https://api.hunter.io/v2", "query:api_key", "Find and check email addresses.", { site: "hunter.io" }),
  api("crunchbase", "Crunchbase", "crm", "https://api.crunchbase.com/api/v4", "header:X-cb-user-key", "Companies, funding rounds and people.", { site: "crunchbase.com" }),
  api("lemlist", "lemlist", "crm", "https://api.lemlist.com/api", "basic", "Campaigns and leads.", { site: "lemlist.com", user: "Leave empty", key: "API key" }),
  api("instantly", "Instantly", "crm", "https://api.instantly.ai/api/v2", "bearer", "Cold email campaigns and leads.", { site: "instantly.ai" }),

  // ------------------------------------------------------------ Marketing and SEO
  mcp("ahrefs", "Ahrefs", "marketing", "https://api.ahrefs.com/mcp/mcp", "Backlinks, keywords and site audits.", { site: "ahrefs.com" }),
  mcp("similarweb", "Similarweb", "marketing", "https://mcp.similarweb.com/mcp", "Traffic and audience data for any site."),
  mcp("bitly", "Bitly", "marketing", "https://api-ssl.bitly.com/v4/mcp", "Short links, QR codes and clicks.", { site: "bitly.com" }),
  mcp("supermetrics", "Supermetrics", "marketing", "https://mcp.supermetrics.com/mcp", "Marketing data from ad and analytics platforms."),
  mcp("coupler", "Coupler.io", "marketing", "https://mcp.coupler.io/mcp", "Business data from hundreds of sources.", { site: "coupler.io" }),
  api("mailchimp", "Mailchimp", "marketing", "https://{dc}.api.mailchimp.com/3.0", "basic", "Audiences, campaigns and reports.", { site: "mailchimp.com", user: "Any name", help: "{dc} is the end of your key, such as us21" }),
  api("klaviyo", "Klaviyo", "marketing", "https://a.klaviyo.com/api", "header:Authorization", "Profiles, lists, flows and campaigns.", { site: "klaviyo.com", prefix: "Klaviyo-API-Key ", headers: "revision: 2024-10-15" }),
  api("brevo", "Brevo", "marketing", "https://api.brevo.com/v3", "header:api-key", "Email and SMS campaigns, and contacts.", { site: "brevo.com" }),
  api("kit", "Kit", "marketing", "https://api.kit.com/v4", "header:X-Kit-Api-Key", "Subscribers, tags and broadcasts.", { site: "kit.com" }),
  api("activecampaign", "ActiveCampaign", "marketing", "https://{your-account}.api-us1.com/api/3", "header:Api-Token", "Contacts, automations and deals.", { site: "activecampaign.com" }),
  api("customer-io", "Customer.io", "marketing", "https://api.customer.io/v1", "bearer", "Messages, people and campaigns.", { site: "customer.io" }),
  api("loops", "Loops", "marketing", "https://app.loops.so/api/v1", "bearer", "Contacts and transactional email.", { site: "loops.so" }),
  api("beehiiv", "beehiiv", "marketing", "https://api.beehiiv.com/v2", "bearer", "Newsletters, posts and subscribers.", { site: "beehiiv.com" }),
  api("semrush", "Semrush", "marketing", "https://api.semrush.com", "query:key", "Keyword and domain analytics.", { site: "semrush.com" }),
  api("dataforseo", "DataForSEO", "marketing", "https://api.dataforseo.com/v3", "basic", "Search results, keywords and backlinks.", { site: "dataforseo.com", user: "Login" }),
  api("google-search-console", "Google Search Console", "marketing", "https://www.googleapis.com/webmasters/v3", google("webmasters"), "Search clicks, queries and indexing.", { site: "search.google.com" }),
  api("dub", "Dub", "marketing", "https://api.dub.co", "bearer", "Short links and their analytics.", { site: "dub.co" }),
  api("meta-ads", "Meta Ads", "marketing", "https://graph.facebook.com/v21.0", "bearer", "Ad accounts, campaigns and insights.", { site: "facebook.com" }),

  // ------------------------------------------------------------ Customer support
  mcp("intercom", "Intercom", "support", "https://mcp.intercom.com/mcp", "Conversations, contacts and help articles."),
  api("zendesk", "Zendesk", "support", "https://{your-subdomain}.zendesk.com/api/v2", "basic", "Tickets, users and help centre articles.", { site: "zendesk.com", user: "Email followed by /token" }),
  api("freshdesk", "Freshdesk", "support", "https://{your-domain}.freshdesk.com/api/v2", "basic", "Tickets, contacts and solutions.", { site: "freshdesk.com", user: "API key", key: "The letter X" }),
  api("help-scout", "Help Scout", "support", "https://api.helpscout.net/v2", "bearer", "Conversations, customers and docs.", { site: "helpscout.com" }),
  api("front", "Front", "support", "https://api2.frontapp.com", "bearer", "Shared inboxes, conversations and contacts.", { site: "front.com" }),
  api("gorgias", "Gorgias", "support", "https://{your-domain}.gorgias.com/api", "basic", "Tickets and customers for online shops.", { site: "gorgias.com", user: "Email" }),
  api("crisp", "Crisp", "support", "https://api.crisp.chat/v1", "basic", "Conversations and visitors.", { site: "crisp.chat", user: "Identifier", headers: "X-Crisp-Tier: plugin" }),
  api("servicenow", "ServiceNow", "support", "https://{your-instance}.service-now.com/api/now", "basic", "Incidents, requests and any table.", { site: "servicenow.com" }),
  api("freshservice", "Freshservice", "support", "https://{your-domain}.freshservice.com/api/v2", "basic", "IT tickets, assets and changes.", { site: "freshservice.com", user: "API key", key: "The letter X" }),

  // ------------------------------------------------------------ Finance and payments
  mcp("stripe", "Stripe", "finance", "https://mcp.stripe.com", "Customers, payments, invoices and subscriptions.", { site: "stripe.com" }),
  mcp("paypal", "PayPal", "finance", "https://mcp.paypal.com/mcp", "Invoices, orders, disputes and transactions."),
  mcp("square", "Square", "finance", "https://mcp.squareup.com/sse", "Payments, orders, catalogue and customers.", { site: "squareup.com" }),
  mcp("plaid", "Plaid", "finance", "https://api.dashboard.plaid.com/mcp/sse", "Your Plaid integration's items and usage.", { site: "plaid.com" }),
  mcp("paddle", "Paddle", "finance", "https://mcp.paddle.com/mcp", "Products, prices, subscriptions and transactions."),
  mcp("daloopa", "Daloopa", "finance", "https://mcp.daloopa.com/server/mcp", "Financial data from company filings."),
  api("quickbooks", "QuickBooks", "finance", "https://quickbooks.api.intuit.com/v3/company/{realm-id}", { oauth: { authorize: "https://appcenter.intuit.com/connect/oauth2", token: "https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer", scopes: "com.intuit.quickbooks.accounting" } }, "Invoices, bills, customers and reports.", { site: "quickbooks.intuit.com" }),
  api("xero", "Xero", "finance", "https://api.xero.com/api.xro/2.0", { oauth: { authorize: "https://login.xero.com/identity/connect/authorize", token: "https://identity.xero.com/connect/token", scopes: "offline_access accounting.transactions accounting.contacts" } }, "Invoices, contacts and bank transactions.", { site: "xero.com", headers: "Xero-tenant-id: {your-tenant-id}" }),
  api("freshbooks", "FreshBooks", "finance", "https://api.freshbooks.com", { oauth: { authorize: "https://auth.freshbooks.com/oauth/authorize", token: "https://api.freshbooks.com/auth/oauth/token", scopes: "user:profile:read user:invoices:read user:invoices:write" } }, "Invoices, expenses and clients.", { site: "freshbooks.com" }),
  api("wise", "Wise", "finance", "https://api.wise.com", "bearer", "Balances, quotes and statements.", { site: "wise.com" }),
  api("mercury", "Mercury", "finance", "https://api.mercury.com/api/v1", "bearer", "Accounts and transactions.", { site: "mercury.com" }),
  api("brex", "Brex", "finance", "https://platform.brexapis.com", "bearer", "Cards, expenses and transactions.", { site: "brex.com" }),
  api("ramp", "Ramp", "finance", "https://api.ramp.com/developer/v1", "bearer", "Cards, transactions and bills.", { site: "ramp.com" }),
  api("chargebee", "Chargebee", "finance", "https://{your-site}.chargebee.com/api/v2", "basic", "Subscriptions, invoices and customers.", { site: "chargebee.com", user: "API key", key: "Any text" }),
  api("recurly", "Recurly", "finance", "https://v3.recurly.com", "basic", "Subscriptions and billing.", { site: "recurly.com", user: "API key", key: "Any text", headers: "Accept: application/vnd.recurly.v2021-02-25+json" }),
  api("lemonsqueezy", "Lemon Squeezy", "finance", "https://api.lemonsqueezy.com/v1", "bearer", "Products, orders and subscriptions.", { site: "lemonsqueezy.com", headers: "Accept: application/vnd.api+json" }),
  api("gumroad", "Gumroad", "finance", "https://api.gumroad.com/v2", "bearer", "Products and sales.", { site: "gumroad.com" }),

  // ------------------------------------------------------------ Commerce
  mcp("wix", "Wix", "commerce", "https://mcp.wix.com/mcp", "Sites, stores, bookings and content."),
  api("shopify", "Shopify", "commerce", "https://{your-shop}.myshopify.com/admin/api/2025-01", "header:X-Shopify-Access-Token", "Products, orders, customers and inventory.", { site: "shopify.com", key: "Admin API access token" }),
  api("woocommerce", "WooCommerce", "commerce", "https://{your-site}/wp-json/wc/v3", "basic", "Products, orders and customers.", { site: "woocommerce.com", user: "Consumer key", key: "Consumer secret" }),
  api("bigcommerce", "BigCommerce", "commerce", "https://api.bigcommerce.com/stores/{store-hash}/v3", "header:X-Auth-Token", "Catalogue, orders and customers.", { site: "bigcommerce.com" }),
  api("etsy", "Etsy", "commerce", "https://openapi.etsy.com/v3", "header:x-api-key", "Shops, listings and receipts.", { site: "etsy.com" }),
  api("amazon-sp", "Amazon Selling Partner", "commerce", "https://sellingpartnerapi-na.amazon.com", "header:x-amz-access-token", "Orders, listings and inventory for sellers.", { site: "sellercentral.amazon.com" }),
  api("shipstation", "ShipStation", "commerce", "https://ssapi.shipstation.com", "basic", "Orders, shipments and labels.", { site: "shipstation.com", user: "API key", key: "API secret" }),
  api("shippo", "Shippo", "commerce", "https://api.goshippo.com", "header:Authorization", "Rates, labels and tracking.", { site: "goshippo.com", prefix: "ShippoToken " }),
  api("aftership", "AfterShip", "commerce", "https://api.aftership.com/tracking/2024-10", "header:as-api-key", "Track parcels across carriers.", { site: "aftership.com" }),

  // ------------------------------------------------------------ Design and media
  mcp("figma", "Figma", "design", "https://mcp.figma.com/mcp", "Read designs, components and variables."),
  mcp("canva", "Canva", "design", "https://mcp.canva.com/mcp", "Find, make and export designs."),
  mcp("miro", "Miro", "design", "https://mcp.miro.com/", "Boards, sticky notes and diagrams."),
  mcp("lucid", "Lucid", "design", "https://mcp.lucid.app/mcp", "Diagrams and documents in Lucidchart and Lucidspark.", { site: "lucid.co" }),
  mcp("whimsical", "Whimsical", "design", "https://mcp.whimsical.com/mcp", "Flowcharts, wireframes and docs."),
  mcp("mux", "Mux", "design", "https://mcp.mux.com", "Video assets, streams and playback data.", { site: "mux.com" }),
  api("cloudinary", "Cloudinary", "design", "https://api.cloudinary.com/v1_1/{cloud-name}", "basic", "Upload, change and deliver images and video.", { site: "cloudinary.com", user: "API key", key: "API secret" }),
  api("vimeo", "Vimeo", "design", "https://api.vimeo.com", "bearer", "Videos, folders and showcases.", { site: "vimeo.com" }),
  api("youtube", "YouTube", "design", "https://www.googleapis.com/youtube/v3", google("youtube"), "Videos, playlists, channels and comments.", { site: "youtube.com" }),
  api("unsplash", "Unsplash", "design", "https://api.unsplash.com", "header:Authorization", "Free photos to search and use.", { site: "unsplash.com", prefix: "Client-ID ", key: "Access key" }),
  api("pexels", "Pexels", "design", "https://api.pexels.com/v1", "header:Authorization", "Free photos and videos.", { site: "pexels.com" }),
  api("spotify", "Spotify", "design", "https://api.spotify.com/v1", { oauth: { authorize: "https://accounts.spotify.com/authorize", token: "https://accounts.spotify.com/api/token", scopes: "playlist-read-private playlist-modify-private" } }, "Search music and manage playlists.", { site: "spotify.com" }),

  // ------------------------------------------------------------ Websites and content
  mcp("webflow", "Webflow", "sites", "https://mcp.webflow.com/mcp", "Sites, pages and CMS collections."),
  mcp("sanity", "Sanity", "sites", "https://mcp.sanity.io", "Content, schemas and releases.", { site: "sanity.io" }),
  mcp("contentful", "Contentful", "sites", "https://mcp.contentful.com/mcp", "Entries, assets and content types."),
  mcp("mintlify", "Mintlify", "sites", "https://mcp.mintlify.com", "Your documentation site.", { site: "mintlify.com" }),
  api("wordpress", "WordPress", "sites", "https://{your-site}/wp-json/wp/v2", "basic", "Posts, pages and media.", { site: "wordpress.org", key: "Application password" }),
  api("storyblok", "Storyblok", "sites", "https://mapi.storyblok.com/v1", "header:Authorization", "Stories and components.", { site: "storyblok.com", key: "Personal access token" }),
  api("strapi", "Strapi", "sites", "https://{your-server}/api", "bearer", "Content from your Strapi server.", { site: "strapi.io" }),
  api("ghost", "Ghost", "sites", "https://{your-site}/ghost/api/content", "query:key", "Posts, pages and tags.", { site: "ghost.org", key: "Content API key" }),
  api("prismic", "Prismic", "sites", "https://{your-repo}.cdn.prismic.io/api/v2", "query:access_token", "Documents and releases.", { site: "prismic.io" }),

  // ------------------------------------------------------------ Developer tools
  mcp("github", "GitHub", "dev", "https://api.githubcopilot.com/mcp/", "Repositories, issues, pull requests and Actions.", { site: "github.com" }),
  mcp("gitlab", "GitLab", "dev", "https://gitlab.com/api/v4/mcp", "Projects, issues, merge requests and pipelines.", { site: "gitlab.com" }),
  mcp("sentry", "Sentry", "dev", "https://mcp.sentry.dev/mcp", "Errors, issues and releases.", { site: "sentry.io" }),
  mcp("postman", "Postman", "dev", "https://mcp.postman.com/mcp", "Collections, environments and APIs."),
  mcp("circleci", "CircleCI", "dev", "https://mcp.circleci.com/v1/mcp", "Pipelines, jobs and their logs."),
  mcp("buildkite", "Buildkite", "dev", "https://mcp.buildkite.com/mcp", "Pipelines, builds and test results."),
  mcp("jam", "Jam", "dev", "https://mcp.jam.dev/mcp", "Bug reports with recordings and logs.", { site: "jam.dev" }),
  mcp("context7", "Context7", "dev", "https://mcp.context7.com/mcp", "Current documentation for thousands of libraries.", { site: "context7.com" }),
  mcp("deepwiki", "DeepWiki", "dev", "https://mcp.deepwiki.com/mcp", "Ask questions about any public GitHub repository.", { auth: "none", site: "deepwiki.com" }),
  mcp("ms-learn", "Microsoft Learn", "dev", "https://learn.microsoft.com/api/mcp", "Microsoft's official documentation.", { auth: "none", site: "learn.microsoft.com" }),
  mcp("stackoverflow", "Stack Overflow", "dev", "https://mcp.stackoverflow.com", "Questions and answers.", { auth: "key", key: "Access token", site: "stackoverflow.com" }),
  mcp("semgrep", "Semgrep", "dev", "https://mcp.semgrep.ai/mcp", "Scan code for bugs and vulnerabilities.", { site: "semgrep.dev" }),
  mcp("launchdarkly", "LaunchDarkly", "dev", "https://mcp.launchdarkly.com/mcp", "Feature flags and their rollouts."),
  mcp("statsig", "Statsig", "dev", "https://api.statsig.com/v1/mcp", "Feature gates, experiments and metrics.", { site: "statsig.com" }),
  mcp("prisma", "Prisma", "dev", "https://mcp.prisma.io/mcp", "Prisma Postgres databases and migrations."),
  api("bitbucket", "Bitbucket", "dev", "https://api.bitbucket.org/2.0", "basic", "Repositories, pull requests and pipelines.", { site: "bitbucket.org", user: "Atlassian email", key: "API token" }),
  api("azure-devops", "Azure DevOps", "dev", "https://dev.azure.com/{your-org}", "basic", "Boards, repos and pipelines.", { site: "dev.azure.com", user: "Any name", key: "Personal access token" }),
  api("github-api", "GitHub REST API", "dev", "https://api.github.com", "bearer", "Every GitHub endpoint, with a personal access token.", { site: "github.com", headers: "Accept: application/vnd.github+json; X-GitHub-Api-Version: 2022-11-28" }),
  api("docker-hub", "Docker Hub", "dev", "https://hub.docker.com/v2", "bearer", "Repositories and image tags.", { site: "hub.docker.com" }),
  api("npm", "npm registry", "dev", "https://registry.npmjs.org", "none", "Package details and versions.", { site: "npmjs.com" }),
  api("pypi", "PyPI", "dev", "https://pypi.org/pypi", "none", "Python package details and versions.", { site: "pypi.org" }),
  api("hacker-news", "Hacker News", "dev", "https://hacker-news.firebaseio.com/v0", "none", "Stories, comments and users.", { site: "news.ycombinator.com" }),

  // ------------------------------------------------------------ Cloud and hosting
  mcp("vercel", "Vercel", "cloud", "https://mcp.vercel.com", "Projects, deployments and logs.", { site: "vercel.com" }),
  mcp("netlify", "Netlify", "cloud", "https://netlify-mcp.netlify.app/mcp", "Sites, deploys and forms.", { site: "netlify.com" }),
  mcp("cloudflare-docs", "Cloudflare docs", "cloud", "https://docs.mcp.cloudflare.com/mcp", "Cloudflare's documentation.", { auth: "none", site: "cloudflare.com" }),
  mcp("cloudflare-observability", "Cloudflare Workers logs", "cloud", "https://observability.mcp.cloudflare.com/mcp", "Logs and analytics for your Workers.", { site: "cloudflare.com" }),
  mcp("cloudflare-bindings", "Cloudflare Workers bindings", "cloud", "https://bindings.mcp.cloudflare.com/mcp", "Workers, KV, R2 and D1.", { site: "cloudflare.com" }),
  mcp("cloudflare-radar", "Cloudflare Radar", "cloud", "https://radar.mcp.cloudflare.com/mcp", "Internet traffic trends and scans.", { site: "cloudflare.com" }),
  mcp("cloudflare-browser", "Cloudflare Browser Rendering", "cloud", "https://browser.mcp.cloudflare.com/mcp", "Fetch pages, take screenshots and turn pages to Markdown.", { site: "cloudflare.com" }),
  mcp("digitalocean", "DigitalOcean", "cloud", "https://mcp.digitalocean.com/mcp", "Droplets, apps and databases."),
  mcp("fly", "Fly.io", "cloud", "https://mcp.fly.io", "Apps, machines and logs.", { site: "fly.io" }),
  api("render", "Render", "cloud", "https://api.render.com/v1", "bearer", "Services, deploys and logs.", { site: "render.com" }),
  api("railway", "Railway", "cloud", "https://backboard.railway.com/graphql/v2", "bearer", "Projects and deployments, through GraphQL.", { site: "railway.com" }),
  api("heroku", "Heroku", "cloud", "https://api.heroku.com", "bearer", "Apps, dynos and releases.", { site: "heroku.com", headers: "Accept: application/vnd.heroku+json; version=3" }),
  api("cloudflare-api", "Cloudflare API", "cloud", "https://api.cloudflare.com/client/v4", "bearer", "Zones, DNS, Workers and every other endpoint.", { site: "cloudflare.com" }),
  api("hetzner", "Hetzner Cloud", "cloud", "https://api.hetzner.cloud/v1", "bearer", "Servers, volumes and networks.", { site: "hetzner.com" }),
  api("linode", "Akamai Linode", "cloud", "https://api.linode.com/v4", "bearer", "Linodes, volumes and domains.", { site: "linode.com" }),
  api("vultr", "Vultr", "cloud", "https://api.vultr.com/v2", "bearer", "Instances, block storage and DNS.", { site: "vultr.com" }),

  // ------------------------------------------------------------ Data and analytics
  mcp("amplitude", "Amplitude", "data", "https://mcp.amplitude.com/mcp", "Charts, cohorts and experiments."),
  mcp("posthog", "PostHog", "data", "https://mcp.posthog.com/mcp", "Product analytics, flags and session data."),
  mcp("motherduck", "MotherDuck", "data", "https://api.motherduck.com/mcp", "Query your DuckDB data in the cloud.", { site: "motherduck.com" }),
  mcp("hex", "Hex", "data", "https://mcp.hex.tech/mcp", "Projects, notebooks and their results.", { auth: "key", key: "Hex API token", site: "hex.tech" }),
  mcp("airtable", "Airtable", "data", "https://mcp.airtable.com/mcp", "Bases, tables and records."),
  mcp("baserow", "Baserow", "data", "https://api.baserow.io/mcp", "Databases and tables.", { site: "baserow.io" }),
  api("mixpanel", "Mixpanel", "data", "https://mixpanel.com/api", "basic", "Events, funnels and cohorts.", { site: "mixpanel.com", user: "Service account username", key: "Service account secret" }),
  api("segment", "Segment", "data", "https://api.segmentapis.com", "bearer", "Sources, destinations and tracking plans.", { site: "segment.com" }),
  api("google-analytics", "Google Analytics", "data", "https://analyticsdata.googleapis.com/v1beta", google("analytics.readonly"), "Reports on traffic and conversions.", { site: "analytics.google.com" }),
  api("google-sheets", "Google Sheets", "data", "https://sheets.googleapis.com/v4", google("spreadsheets"), "Read and write spreadsheets.", { site: "sheets.google.com" }),
  api("excel", "Microsoft Excel", "data", `${GRAPH}/me/drive`, microsoft("Files.ReadWrite"), "Workbooks in OneDrive and SharePoint.", { site: "office.com" }),
  api("metabase", "Metabase", "data", "https://{your-metabase}/api", "header:x-api-key", "Questions, dashboards and their results.", { site: "metabase.com" }),
  api("looker", "Looker", "data", "https://{your-instance}.cloud.looker.com/api/4.0", "bearer", "Looks, dashboards and queries.", { site: "looker.com" }),
  api("nocodb", "NocoDB", "data", "https://{your-server}/api/v2", "header:xc-token", "Tables and records.", { site: "nocodb.com" }),
  api("grist", "Grist", "data", "https://docs.getgrist.com/api", "bearer", "Documents, tables and records.", { site: "getgrist.com" }),

  // ------------------------------------------------------------ Databases
  mcp("supabase", "Supabase", "databases", "https://mcp.supabase.com/mcp", "Projects, tables, SQL and edge functions."),
  mcp("neon", "Neon", "databases", "https://mcp.neon.tech/mcp", "Serverless Postgres projects, branches and SQL.", { site: "neon.tech" }),
  mcp("planetscale", "PlanetScale", "databases", "https://mcp.pscale.dev/mcp/planetscale", "Databases, branches and queries.", { site: "planetscale.com" }),
  mcp("appwrite", "Appwrite", "databases", "https://mcp.appwrite.io/", "Databases, storage and functions.", { site: "appwrite.io" }),
  own("search-endpoint", "Search endpoint", "databases", "knowledge", "conclave/search-endpoint", "Knowledge that lives elsewhere: a vector database or search service that answers a query.", [url("url", "Search URL"), secret("token", "Access token", false)]),
  api("snowflake", "Snowflake", "databases", "https://{your-account}.snowflakecomputing.com/api/v2", "bearer", "Run SQL through the SQL API.", { site: "snowflake.com", headers: "X-Snowflake-Authorization-Token-Type: PROGRAMMATIC_ACCESS_TOKEN" }),
  api("databricks", "Databricks", "databases", "https://{your-workspace}.cloud.databricks.com/api/2.0", "bearer", "SQL warehouses, jobs and Unity Catalog.", { site: "databricks.com" }),
  api("bigquery", "BigQuery", "databases", "https://bigquery.googleapis.com/bigquery/v2", google("bigquery"), "Datasets, tables and queries.", { site: "cloud.google.com" }),
  api("pinecone", "Pinecone", "databases", "https://api.pinecone.io", "header:Api-Key", "Vector indexes.", { site: "pinecone.io" }),
  api("qdrant", "Qdrant", "databases", "https://{your-cluster}.cloud.qdrant.io:6333", "header:api-key", "Vector collections and search.", { site: "qdrant.tech" }),
  api("weaviate", "Weaviate", "databases", "https://{your-cluster}.weaviate.cloud/v1", "bearer", "Vector collections and search.", { site: "weaviate.io" }),
  api("elasticsearch", "Elasticsearch", "databases", "https://{your-deployment}.es.io", "header:Authorization", "Indexes and search.", { site: "elastic.co", prefix: "ApiKey " }),
  api("upstash-redis", "Upstash Redis", "databases", "https://{your-db}.upstash.io", "bearer", "Redis commands over REST.", { site: "upstash.com" }),
  api("turso", "Turso", "databases", "https://{your-db}.turso.io/v2", "bearer", "SQLite databases at the edge.", { site: "turso.tech" }),
  api("firestore", "Firebase Firestore", "databases", "https://firestore.googleapis.com/v1/projects/{your-project}/databases/(default)/documents", google("datastore"), "Documents and collections.", { site: "firebase.google.com" }),

  // ------------------------------------------------------------ Monitoring and incidents
  mcp("datadog", "Datadog", "monitoring", "https://mcp.datadoghq.com/api/unstable/mcp-server/mcp", "Logs, metrics, traces and monitors.", { site: "datadoghq.com" }),
  mcp("pagerduty", "PagerDuty", "monitoring", "https://mcp.pagerduty.com/mcp", "Incidents, services and on-call."),
  mcp("grafana", "Grafana", "monitoring", "https://mcp.grafana.com/mcp", "Dashboards, alerts and data sources."),
  mcp("honeycomb", "Honeycomb", "monitoring", "https://mcp.honeycomb.io/mcp", "Query traces and events."),
  mcp("newrelic", "New Relic", "monitoring", "https://mcp.newrelic.com/mcp", "Entities, alerts and NRQL queries.", { site: "newrelic.com" }),
  mcp("axiom", "Axiom", "monitoring", "https://mcp.axiom.co/sse", "Query logs and events.", { site: "axiom.co" }),
  mcp("uptimerobot", "UptimeRobot", "monitoring", "https://mcp.uptimerobot.com/mcp", "Monitors and incidents."),
  mcp("instatus", "Instatus", "monitoring", "https://mcp.instatus.com/mcp", "Status pages and incidents."),
  api("opsgenie", "Opsgenie", "monitoring", "https://api.opsgenie.com/v2", "header:Authorization", "Alerts and on-call schedules.", { site: "atlassian.com", prefix: "GenieKey " }),
  api("betterstack", "Better Stack", "monitoring", "https://uptime.betterstack.com/api/v2", "bearer", "Monitors, incidents and status pages.", { site: "betterstack.com" }),
  api("statuspage", "Atlassian Statuspage", "monitoring", "https://api.statuspage.io/v1", "header:Authorization", "Status pages and incidents.", { site: "statuspage.io", prefix: "OAuth " }),
  api("incident-io", "incident.io", "monitoring", "https://api.incident.io/v2", "bearer", "Incidents, follow-ups and on-call.", { site: "incident.io" }),
  api("firehydrant", "FireHydrant", "monitoring", "https://api.firehydrant.io/v1", "bearer", "Incidents and runbooks.", { site: "firehydrant.com" }),

  // ------------------------------------------------------------ Security and identity
  mcp("vanta", "Vanta", "security", "https://mcp.vanta.com/mcp", "Compliance tests, controls and vendors."),
  mcp("clerk", "Clerk", "security", "https://mcp.clerk.com/mcp", "Users, organisations and sign-in setup."),
  mcp("workos", "WorkOS", "security", "https://mcp.workos.com/mcp", "SSO, directories and users."),
  mcp("stytch", "Stytch", "security", "https://mcp.stytch.dev/mcp", "Users, sessions and sign-in projects.", { site: "stytch.com" }),
  api("okta", "Okta", "security", "https://{your-org}.okta.com/api/v1", "header:Authorization", "Users, groups and apps.", { site: "okta.com", prefix: "SSWS " }),
  api("auth0", "Auth0", "security", "https://{your-tenant}.auth0.com/api/v2", "bearer", "Users, roles and logs.", { site: "auth0.com" }),
  api("virustotal", "VirusTotal", "security", "https://www.virustotal.com/api/v3", "header:x-apikey", "Check files, URLs and domains.", { site: "virustotal.com" }),
  api("shodan", "Shodan", "security", "https://api.shodan.io", "query:key", "Internet-facing hosts and services.", { site: "shodan.io" }),
  api("hibp", "Have I Been Pwned", "security", "https://haveibeenpwned.com/api/v3", "header:hibp-api-key", "Check accounts against data breaches.", { site: "haveibeenpwned.com" }),

  // ------------------------------------------------------------ Search and web data
  mcp("exa", "Exa", "search", "https://mcp.exa.ai/mcp", "Web search built for AI, with full page text.", { site: "exa.ai" }),
  mcp("tavily", "Tavily", "search", "https://mcp.tavily.com/mcp", "Web search, extraction and crawling."),
  mcp("firecrawl", "Firecrawl", "search", "https://mcp.firecrawl.dev/v2/mcp", "Scrape and crawl sites into clean Markdown.", { auth: "key", site: "firecrawl.dev" }),
  mcp("serpapi", "SerpApi", "search", "https://mcp.serpapi.com/mcp", "Google and other search results as data.", { auth: "key", site: "serpapi.com" }),
  mcp("scrapfly", "Scrapfly", "search", "https://mcp.scrapfly.io/mcp", "Scrape pages behind anti-bot protection.", { site: "scrapfly.io" }),
  mcp("apify", "Apify", "search", "https://mcp.apify.com/", "Thousands of ready-made scrapers and actors."),
  mcp("browserless", "Browserless", "search", "https://mcp.browserless.io/mcp", "Headless browsers in the cloud.", { site: "browserless.io" }),
  mcp("steel", "Steel", "search", "https://mcp.steel.dev/mcp", "Browser sessions for agents.", { site: "steel.dev" }),
  mcp("algolia", "Algolia", "search", "https://mcp.algolia.com/mcp", "Search indexes and analytics."),
  mcp("mapbox", "Mapbox", "search", "https://mcp.mapbox.com/mcp", "Places, directions and maps."),
  mcp("openweather", "OpenWeather", "search", "https://mcp.openweathermap.org/mcp", "Current weather and forecasts.", { auth: "key", site: "openweathermap.org" }),
  api("brave-search", "Brave Search", "search", "https://api.search.brave.com/res/v1", "header:X-Subscription-Token", "Web, news and image search.", { site: "brave.com" }),
  api("jina-reader", "Jina Reader", "search", "https://r.jina.ai", "bearer", "Turn any URL into clean text.", { site: "jina.ai" }),
  api("newsapi", "NewsAPI", "search", "https://newsapi.org/v2", "header:X-Api-Key", "News articles from thousands of sources.", { site: "newsapi.org" }),
  api("google-maps", "Google Maps", "search", "https://maps.googleapis.com/maps/api", "query:key", "Places, directions and geocoding.", { site: "maps.google.com" }),
  api("yelp", "Yelp", "search", "https://api.yelp.com/v3", "bearer", "Businesses and reviews.", { site: "yelp.com" }),

  // ------------------------------------------------------------ Files and storage
  mcp("box", "Box", "files", "https://mcp.box.com", "Search and read files and folders.", { site: "box.com" }),
  mcp("dropbox", "Dropbox", "files", "https://mcp.dropbox.com/mcp", "Files, folders and sharing."),
  mcp("egnyte", "Egnyte", "files", "https://mcp-server.egnyte.com/mcp", "Search and read company files.", { site: "egnyte.com" }),
  api("google-drive", "Google Drive", "files", "https://www.googleapis.com/drive/v3", google("drive"), "Files, folders and sharing.", { site: "drive.google.com" }),
  api("onedrive", "OneDrive", "files", `${GRAPH}/me/drive`, microsoft("Files.ReadWrite.All"), "Files and folders.", { site: "onedrive.live.com" }),
  api("sharepoint", "SharePoint", "files", `${GRAPH}/sites`, microsoft("Sites.ReadWrite.All"), "Sites, lists and documents.", { site: "sharepoint.com" }),

  // ------------------------------------------------------------ People and hiring
  api("gusto", "Gusto", "people", "https://api.gusto.com/v1", "bearer", "Employees, payrolls and benefits.", { site: "gusto.com" }),
  api("bamboohr", "BambooHR", "people", "https://api.bamboohr.com/api/gateway.php/{your-company}/v1", "basic", "Employees, time off and reports.", { site: "bamboohr.com", user: "API key", key: "The letter x" }),
  api("greenhouse", "Greenhouse", "people", "https://harvest.greenhouse.io/v1", "basic", "Candidates, jobs and applications.", { site: "greenhouse.io", user: "API key", key: "Any text" }),
  api("lever", "Lever", "people", "https://api.lever.co/v1", "basic", "Opportunities, postings and feedback.", { site: "lever.co", user: "API key", key: "Any text" }),
  api("ashby", "Ashby", "people", "https://api.ashbyhq.com", "basic", "Candidates, jobs and interviews.", { site: "ashbyhq.com", user: "API key", key: "Any text" }),
  api("workable", "Workable", "people", "https://{your-subdomain}.workable.com/spi/v3", "bearer", "Jobs and candidates.", { site: "workable.com" }),
  api("deel", "Deel", "people", "https://api.letsdeel.com/rest/v2", "bearer", "Contracts, people and payments.", { site: "deel.com" }),
  api("rippling", "Rippling", "people", "https://api.rippling.com/platform/api", "bearer", "Employees, groups and departments.", { site: "rippling.com" }),
  api("personio", "Personio", "people", "https://api.personio.de/v1", "bearer", "Employees, absences and attendance.", { site: "personio.com" }),
  api("hibob", "HiBob", "people", "https://api.hibob.com/v1", "basic", "People, time off and reports.", { site: "hibob.com", user: "Service user ID", key: "Service user token" }),

  // ------------------------------------------------------------ Automation
  mcp("zapier", "Zapier", "automation", "https://mcp.zapier.com/api/v1/connect", "Thousands of app actions through your Zapier account.", { site: "zapier.com" }),
  mcp("make", "Make", "automation", "https://mcp.make.com/v2", "Run your Make scenarios as tools.", { site: "make.com" }),
  mcp("ifttt", "IFTTT", "automation", "https://ifttt.com/mcp", "Applets across hundreds of services.", { site: "ifttt.com" }),
  mcp("activepieces", "Activepieces", "automation", "https://cloud.activepieces.com/mcp/platform", "Flows and hundreds of app pieces.", { site: "activepieces.com" }),
  own("n8n", "n8n", "automation", "workflow", "conclave/n8n", "Run your n8n workflows as steps and wait for their results.", [url("baseUrl", "n8n address", "https://n8n.example.com"), secret("apiKey", "API key")], "n8n.io"),
  own("webhook", "Webhook workflow", "automation", "workflow", "conclave/webhook-workflow", "Any workflow that starts from a webhook: Pipedream, Windmill, Power Automate or your own service.", [url("url", "Webhook URL", "https://flows.example.com/webhook/intake")]),
  api("pipedream", "Pipedream", "automation", "https://api.pipedream.com/v1", "bearer", "Workflows, sources and events.", { site: "pipedream.com" }),

  // ------------------------------------------------------------ Research and reference
  mcp("pitchbook", "PitchBook", "research", "https://mcp.pitchbook.com/mcp", "Private company, deal and investor data."),
  mcp("wolfram", "Wolfram", "research", "https://agenttools.wolfram.com/mcp", "Computation, maths and curated data.", { site: "wolfram.com" }),
  api("wikipedia", "Wikipedia", "research", "https://en.wikipedia.org/w/rest.php/v1", "none", "Search and read articles.", { site: "wikipedia.org" }),
  api("arxiv", "arXiv", "research", "https://export.arxiv.org/api", "none", "Search preprints in physics, maths and computer science.", { site: "arxiv.org" }),
  api("pubmed", "PubMed", "research", "https://eutils.ncbi.nlm.nih.gov/entrez/eutils", "none", "Search biomedical literature.", { site: "pubmed.ncbi.nlm.nih.gov" }),
  api("semantic-scholar", "Semantic Scholar", "research", "https://api.semanticscholar.org/graph/v1", "none", "Papers, authors and citations.", { site: "semanticscholar.org" }),
  api("openalex", "OpenAlex", "research", "https://api.openalex.org", "none", "Scholarly works, authors and institutions.", { site: "openalex.org" }),
  api("crossref", "Crossref", "research", "https://api.crossref.org", "none", "Metadata for published works by DOI.", { site: "crossref.org" }),
  api("alpha-vantage", "Alpha Vantage", "research", "https://www.alphavantage.co", "query:apikey", "Stock, currency and economic data.", { site: "alphavantage.co" }),
  api("fred", "FRED", "research", "https://api.stlouisfed.org/fred", "query:api_key", "US economic data series.", { site: "fred.stlouisfed.org", query: "file_type=json" }),
  api("sec-edgar", "SEC EDGAR", "research", "https://data.sec.gov", "none", "Company filings and financial facts.", { site: "sec.gov", headers: "User-Agent: {your-company} {your-email}" }),

  // ------------------------------------------------------------ Social and community
  api("linkedin", "LinkedIn", "social", "https://api.linkedin.com/v2", { oauth: { authorize: "https://www.linkedin.com/oauth/v2/authorization", token: "https://www.linkedin.com/oauth/v2/accessToken", scopes: "openid profile w_member_social" } }, "Post and read your profile.", { site: "linkedin.com" }),
  api("x", "X", "social", "https://api.x.com/2", "bearer", "Posts, users and timelines.", { site: "x.com" }),
  api("reddit", "Reddit", "social", "https://oauth.reddit.com", { oauth: { authorize: "https://www.reddit.com/api/v1/authorize", token: "https://www.reddit.com/api/v1/access_token", scopes: "read submit identity" } }, "Posts, comments and subreddits.", { site: "reddit.com" }),
  api("bluesky", "Bluesky", "social", "https://bsky.social/xrpc", "bearer", "Posts and profiles.", { site: "bsky.app" }),
  api("mastodon", "Mastodon", "social", "https://{your-instance}/api/v1", "bearer", "Posts and timelines on your server.", { site: "joinmastodon.org" }),
  api("instagram", "Instagram", "social", "https://graph.instagram.com", "bearer", "Media, comments and insights for business accounts.", { site: "instagram.com" }),
  api("facebook-pages", "Facebook Pages", "social", "https://graph.facebook.com/v21.0", "bearer", "Posts, comments and insights for your pages.", { site: "facebook.com" }),
  api("pinterest", "Pinterest", "social", "https://api.pinterest.com/v5", "bearer", "Pins and boards.", { site: "pinterest.com" }),
  api("twitch", "Twitch", "social", "https://api.twitch.tv/helix", "bearer", "Streams, clips and channels.", { site: "twitch.tv", headers: "Client-Id: {your-client-id}" }),
  api("discourse", "Discourse", "social", "https://{your-forum}", "header:Api-Key", "Topics, posts and users on your forum.", { site: "discourse.org", headers: "Api-Username: system" }),
  api("strava", "Strava", "social", "https://www.strava.com/api/v3", { oauth: { authorize: "https://www.strava.com/oauth/authorize", token: "https://www.strava.com/oauth/token", scopes: "read,activity:read_all" } }, "Activities and athletes.", { site: "strava.com" }),

  // ------------------------------------------------------------ Build your own
  own("custom-mcp", "Any MCP server", "other", "mcp", "conclave/mcp", "Paste the URL of any MCP server over Streamable HTTP or SSE. Sign in with OAuth, paste a key, or neither.", [url("url", "Server URL", "https://example.com/mcp"), secret("token", "Access token", false)]),
  own("custom-api", "Any REST API", "other", "api", "conclave/http-api", "A base URL and a key. Add an OpenAPI description to get one step per operation.", [
    url("baseUrl", "Base URL", "https://api.example.com/v1"),
    secret("token", "API key", false),
    { key: "openapiUrl", label: "OpenAPI description", type: "url", required: false, help: "Optional. Each operation in it becomes its own step." },
  ]),
];

/** Every featured app, each with its brand's logo. */
export const FEATURED: PluginDto[] = LIST.map((p) => {
  const logo = siteLogo(p.website);
  return logo ? { ...p, logo } : p;
});
