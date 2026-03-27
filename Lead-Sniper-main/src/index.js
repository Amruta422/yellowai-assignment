import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");
const dataDir = path.join(rootDir, "data");
const envPath = path.join(rootDir, ".env");
const statePath = path.join(dataDir, "state.json");

async function main() {
  const envFile = await readEnvFile(envPath);
  const config = buildConfig(envFile);

  await fs.mkdir(dataDir, { recursive: true });

  const state = await readState();
  const stargazers = await fetchRecentStargazers(config);
  const freshStargazers = stargazers.filter((entry) => !state.seenUsers[entry.user.login]);

  if (freshStargazers.length === 0) {
    console.log("No new stargazers found.");
    return;
  }

  console.log(`Found ${freshStargazers.length} new stargazer(s).`);

  let notifiedCount = 0;

  for (const entry of freshStargazers) {
    const profile = await fetchGitHubJson(`/users/${entry.user.login}`, config, "user profile");

    state.seenUsers[entry.user.login] = {
      starredAt: entry.starred_at,
      checkedAt: new Date().toISOString()
    };

    if (!isHighValueLead(profile, config)) {
      console.log(`Skipped ${entry.user.login}: below lead threshold.`);
      continue;
    }

    const pitch = await generateSalesPitch(profile, config);
    const message = formatLeadMessage(profile, pitch, entry.starred_at, config);

    await sendWebhookMessage(message, profile, pitch, config);
    notifiedCount += 1;

    console.log(`Sent lead alert for ${entry.user.login}.`);
  }

  await writeState(state);
  console.log(`Run complete. Alerts sent: ${notifiedCount}.`);
}

function buildConfig(envFile) {
  const env = { ...envFile, ...process.env };
  const owner = env.GITHUB_OWNER || "n8n-io";
  const repo = env.GITHUB_REPO || "n8n";

  return {
    owner,
    repo,
    githubApiBase: trimTrailingSlash(env.GITHUB_API_BASE || "https://api.github.com"),
    githubToken: env.GITHUB_TOKEN || "",
    githubPollPages: parsePositiveInt(env.GITHUB_POLL_PAGES, 2),
    followerThreshold: parsePositiveInt(env.FOLLOWER_THRESHOLD, 100),
    publicReposThreshold: parsePositiveInt(env.PUBLIC_REPOS_THRESHOLD, 50),
    slackWebhookUrl: env.SLACK_WEBHOOK_URL || "",
    discordWebhookUrl: env.DISCORD_WEBHOOK_URL || "",
    openAiApiKey: env.OPENAI_API_KEY || "",
    openAiModel: env.OPENAI_MODEL || "",
    openAiBaseUrl: env.OPENAI_BASE_URL || "https://api.openai.com/v1/responses"
  };
}

async function fetchRecentStargazers(config) {
  const collected = [];

  for (let page = 1; page <= config.githubPollPages; page += 1) {
    const pageResults = await fetchGitHubJson(
      `/repos/${config.owner}/${config.repo}/stargazers?per_page=100&page=${page}`,
      config,
      `stargazers page ${page}`,
      {
        Accept: "application/vnd.github.star+json"
      }
    );

    if (!Array.isArray(pageResults) || pageResults.length === 0) {
      break;
    }

    collected.push(...pageResults);
  }

  return collected
    .filter((item) => item?.user?.login)
    .sort((left, right) => new Date(left.starred_at) - new Date(right.starred_at));
}

async function fetchGitHubJson(endpoint, config, label, extraHeaders = {}) {
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const response = await fetch(`${config.githubApiBase}${endpoint}`, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": "lead-sniper-script",
        ...(config.githubToken ? { Authorization: `Bearer ${config.githubToken}` } : {}),
        ...extraHeaders
      }
    });

    const shouldRetry = await handleRateLimit(response, label);

    if (shouldRetry) {
      continue;
    }

    if (!response.ok) {
      const body = await safeReadText(response);
      throw new Error(`GitHub ${label} failed with ${response.status}: ${body}`);
    }

    return response.json();
  }

  throw new Error(`GitHub ${label} failed after retrying the rate-limited request.`);
}

async function handleRateLimit(response, label) {
  const remaining = response.headers.get("x-ratelimit-remaining");
  const reset = response.headers.get("x-ratelimit-reset");

  if (response.status !== 403 || remaining !== "0" || !reset) {
    return false;
  }

  const waitMs = Math.max(Number(reset) * 1000 - Date.now(), 0);
  const waitSeconds = Math.ceil(waitMs / 1000);
  console.warn(`GitHub rate limit hit during ${label}. Waiting ${waitSeconds}s before retry.`);

  if (waitMs > 0) {
    await delay(waitMs);
  }

  return true;
}

function isHighValueLead(profile, config) {
  return (
    Number(profile.followers || 0) > config.followerThreshold ||
    Number(profile.public_repos || 0) > config.publicReposThreshold
  );
}

async function generateSalesPitch(profile, config) {
  if (!config.openAiApiKey || !config.openAiModel) {
    return generateFallbackPitch(profile);
  }

  const prompt = [
    "You are helping a developer tools sales team.",
    "Write exactly one sentence explaining why they should reach out to this GitHub user.",
    "Keep it specific, professional, and under 30 words.",
    `Name: ${profile.name || profile.login}`,
    `Company: ${profile.company || "Unknown"}`,
    `Bio: ${profile.bio || "No bio provided"}`,
    `Followers: ${profile.followers || 0}`,
    `Public repos: ${profile.public_repos || 0}`
  ].join("\n");

  const response = await fetch(config.openAiBaseUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${config.openAiApiKey}`
    },
    body: JSON.stringify({
      model: config.openAiModel,
      input: prompt
    })
  });

  if (!response.ok) {
    const body = await safeReadText(response);
    console.warn(`LLM pitch generation failed (${response.status}). Falling back. ${body}`);
    return generateFallbackPitch(profile);
  }

  const payload = await response.json();
  const text = extractTextFromResponse(payload);
  return text || generateFallbackPitch(profile);
}

function extractTextFromResponse(payload) {
  if (typeof payload.output_text === "string" && payload.output_text.trim()) {
    return payload.output_text.trim();
  }

  const output = Array.isArray(payload.output) ? payload.output : [];

  for (const item of output) {
    const content = Array.isArray(item.content) ? item.content : [];

    for (const part of content) {
      if (part.type === "output_text" && typeof part.text === "string" && part.text.trim()) {
        return part.text.trim();
      }
    }
  }

  return "";
}

function generateFallbackPitch(profile) {
  const company = profile.company ? ` at ${profile.company}` : "";
  return `${profile.name || profile.login}${company} looks like a strong outreach target because their GitHub influence and background suggest they can amplify developer-tool adoption.`;
}

function formatLeadMessage(profile, pitch, starredAt, config) {
  const joinedDate = profile.created_at ? new Date(profile.created_at).toISOString().slice(0, 10) : "Unknown";
  const lines = [
    `High-Value Lead spotted for ${config.owner}/${config.repo}`,
    `Name: ${profile.name || "N/A"} (@${profile.login})`,
    `Company: ${profile.company || "N/A"}`,
    `Bio: ${profile.bio || "N/A"}`,
    `Followers: ${profile.followers || 0}`,
    `Public repos: ${profile.public_repos || 0}`,
    `GitHub since: ${joinedDate}`,
    `Starred at: ${starredAt || "Unknown"}`,
    `Pitch: ${pitch}`,
    `Profile: https://github.com/${profile.login}`
  ];

  return lines.join("\n");
}

async function sendWebhookMessage(message, profile, pitch, config) {
  if (!config.slackWebhookUrl && !config.discordWebhookUrl) {
    console.log("No webhook configured. Message preview:\n");
    console.log(message);
    return;
  }

  if (config.slackWebhookUrl) {
    await postJson(config.slackWebhookUrl, {
      text: message
    });
  }

  if (config.discordWebhookUrl) {
    await postJson(config.discordWebhookUrl, {
      content: message,
      embeds: [
        {
          title: `${profile.name || profile.login} starred ${config.owner}/${config.repo}`,
          url: `https://github.com/${profile.login}`,
          description: profile.bio || "No bio available",
          fields: [
            { name: "Followers", value: String(profile.followers || 0), inline: true },
            { name: "Public Repos", value: String(profile.public_repos || 0), inline: true },
            { name: "Company", value: profile.company || "N/A", inline: true },
            { name: "Sales Pitch", value: pitch, inline: false }
          ]
        }
      ]
    });
  }
}

async function postJson(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  if (!response.ok) {
    const body = await safeReadText(response);
    throw new Error(`Webhook post failed with ${response.status}: ${body}`);
  }
}

async function readEnvFile(filePath) {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return parseEnv(raw);
  } catch (error) {
    if (error.code === "ENOENT") {
      return {};
    }

    throw error;
  }
}

function parseEnv(raw) {
  const result = {};

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();

    if (!trimmed || trimmed.startsWith("#")) {
      continue;
    }

    const separatorIndex = trimmed.indexOf("=");

    if (separatorIndex === -1) {
      continue;
    }

    const key = trimmed.slice(0, separatorIndex).trim();
    const value = trimmed.slice(separatorIndex + 1).trim();
    result[key] = stripWrappingQuotes(value);
  }

  return result;
}

async function readState() {
  try {
    const raw = await fs.readFile(statePath, "utf8");
    const parsed = JSON.parse(raw);
    return {
      seenUsers: parsed.seenUsers || {}
    };
  } catch (error) {
    if (error.code === "ENOENT") {
      return { seenUsers: {} };
    }

    throw error;
  }
}

async function writeState(state) {
  await fs.writeFile(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

function parsePositiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function stripWrappingQuotes(value) {
  if (
    (value.startsWith('"') && value.endsWith('"')) ||
    (value.startsWith("'") && value.endsWith("'"))
  ) {
    return value.slice(1, -1);
  }

  return value;
}

function trimTrailingSlash(value) {
  return value.replace(/\/+$/, "");
}

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function safeReadText(response) {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
