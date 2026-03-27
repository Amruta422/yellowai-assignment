# Logic Log

## GitHub API Rate Limits

The script handles GitHub rate limits in two ways:

1. It supports `GITHUB_TOKEN`, which raises the allowed request quota compared with unauthenticated requests.
2. It checks the `X-RateLimit-Remaining` and `X-RateLimit-Reset` headers. If GitHub responds with `403` and remaining requests are `0`, the script waits until the reset time before continuing.

## Why polling is safe here

- The workflow only polls a limited number of stargazer pages using `GITHUB_POLL_PAGES`.
- It stores processed usernames in `data/state.json`, so it does not re-send the same lead repeatedly.
- This keeps the number of profile enrichment calls smaller and reduces unnecessary API traffic.

## Lead Filter

A user is marked as a High-Value Lead when:

- `followers > 100`, or
- `public_repos > 50`

## AI Pitch Logic

- If `OPENAI_API_KEY` and `OPENAI_MODEL` are configured, the script asks the LLM to generate exactly one short sales sentence using the user's `bio`, `company`, follower count, and repo count.
- If AI credentials are missing or the AI request fails, the workflow falls back to a deterministic one-sentence pitch so the automation does not break.
