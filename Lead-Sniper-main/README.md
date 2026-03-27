# Lead Sniper Assignment

This project is a JavaScript implementation of the "Lead Sniper" automation.

## What it does

1. Polls GitHub stargazers for a chosen repository.
2. Detects newly seen stargazers using a local `data/state.json` file.
3. Enriches each new stargazer with the GitHub `/users/{username}` API.
4. Filters the lead if `followers > 100` or `public_repos > 50`.
5. Generates a one-sentence sales pitch.
6. Sends the result to Slack or Discord via webhook.

## Files for submission

- Workflow JSON: [workflow/lead-sniper.workflow.json](/c:/Users/amrut/OneDrive/Documents/amruta/ASSIGNMENT-1/workflow/lead-sniper.workflow.json)
- Logic Log: [LOGIC_LOG.md](/c:/Users/amrut/OneDrive/Documents/amruta/ASSIGNMENT-1/LOGIC_LOG.md)
- Main script: [src/index.js](/c:/Users/amrut/OneDrive/Documents/amruta/ASSIGNMENT-1/src/index.js)

## Setup

1. Copy `.env.example` to `.env`.
2. Fill in `GITHUB_TOKEN` and either `SLACK_WEBHOOK_URL` or `DISCORD_WEBHOOK_URL`.
3. Optional: add `OPENAI_API_KEY` and `OPENAI_MODEL` if you want live LLM pitch generation.
4. Run:

```powershell
npm install
npm start
```

## Notes

- If no webhook is configured, the script prints the formatted message to the console.
- If no LLM key/model is configured, the script uses a fallback pitch template so the workflow still completes.
- The first run will store users in `data/state.json`. Later runs only alert on newly discovered stargazers.

## How to capture the screenshot

1. Configure a Discord or Slack webhook.
2. Run `npm start`.
3. When a qualifying lead is found, open the channel message and take a screenshot.
4. Save the screenshot as `submission-screenshot.png` in the project root if your instructor wants all artifacts together.

## How to record the demo

1. Start with the `.env` file configured.
2. Show the repository structure.
3. Run `npm start`.
4. Show the webhook message in Slack or Discord.
5. Briefly explain the filter rule and the rate-limit handling from `LOGIC_LOG.md`.
