# Slack Coding Agent

A Slack-triggered Pi recipe that lazily clones one granted GitHub repository, implements a coding request, verifies it, opens a pull request, and reports progress in the originating Slack thread.

The recipe uses the runtime repository-grant model: `runtime.github.repositories` authorizes the repository without making it an eager task checkout. At task time the agent resolves the sole grant and uses normal HTTPS `git clone` and `gh` commands with short-lived managed credentials.

## Package shape

- `SYSTEM.md` defines the repository, Slack, safety, and memory workflow.
- `package.json` declares the Slack channel (`pi.channels`), limited to the `read`, `reply` and `react` commands. The agent uses the provider-neutral `channels` tool, and Slack's bot token never enters the sandbox.
- `agents/agent.yaml` selects the managed model, the built-in tools and `channels`.
- `extensions/continue-until-reply.mjs` treats the final `channels reply` as the end of a request: a turn that ends without one is continued, up to 12 times (`MAX_CONTINUATIONS`), then asked to report what it has. It replaces the channel's own required-reply guard, which `requireReply: false` turns off so only one handler reacts when a turn ends.
- `slack-app/manifest.template.json` and `scripts/configure-slack-app.mjs` create or update the Slack app through Slack's Manifest API.
- `.introspection/slack-coding-agent.yaml` declares the GitHub grant; deployment binds the required `slack` connector to the runtime environment.

## Repository prerequisite

The manifest ships a placeholder, `your-org/your-repo`. Replace it with a repository you can write to that is already registered with the Introspection project.

An unregistered slug does not fail the deploy. It is logged and skipped, so a runtime still carrying the placeholder starts normally and simply has no repository to work in, and the agent reports that it cannot find one.

The agent opens pull requests and never pushes directly to an upstream it cannot write.

## Slack setup (shortest path)

Deploy the recipe first so the runtime `slack-coding-agent` exists.

`<control-plane-host>` below is the API host your CLI is logged into, which `introspection whoami` prints as the base URL. Slack has to reach that host over the public internet to verify the events URL.

1. At [api.slack.com/apps](https://api.slack.com/apps), create a **Blank app** in the target workspace. On **Basic Information**, copy its Client ID, Client Secret, and Signing Secret.

2. Put the Client Secret on line 1 and Signing Secret on line 2 of a temporary `secret-file`, then create the connector. Replace `<client-id>` with the non-secret Client ID shown by Slack.

```bash
chmod 600 secret-file
exec 3<secret-file
IFS= read -r SLACK_CLIENT_SECRET <&3
IFS= read -r SLACK_SIGNING_SECRET <&3
exec 3<&-

introspection connectors create \
  --name "Slack Coding Agent (staging)" \
  --slug slack \
  --provider slack \
  --auth-mode oauth-stored \
  --environment staging \
  --client-id '<client-id>' \
  --client-secret "$SLACK_CLIENT_SECRET" \
  --signing-secret "$SLACK_SIGNING_SECRET" \
  --authorization-endpoint https://slack.com/oauth/v2/authorize \
  --token-endpoint https://slack.com/api/oauth.v2.access \
  --api-host slack.com \
  --scope chat:write --scope app_mentions:read \
  --scope channels:history --scope channels:read --scope channels:join \
  --scope groups:history --scope groups:read \
  --scope im:history --scope im:read \
  --scope mpim:history --scope mpim:read \
  --scope reactions:write --scope users:read \
  --yes --non-interactive

unset SLACK_CLIENT_SECRET SLACK_SIGNING_SECRET
```

3. Copy the connector `id` from the command output. In the Slack app's **App Manifest** page, paste [`slack-app/manifest.template.json`](slack-app/manifest.template.json), replacing its two placeholders with:

```text
SLACK_OAUTH_REDIRECT_URL=https://<control-plane-host>/v1/oauth/connections/callback
SLACK_EVENTS_REQUEST_URL=https://<control-plane-host>/v1/webhooks/slack/<connector-id>
```

Save the manifest and confirm that Slack marks the Events API request URL **Verified**. Then activate the same URL on the connector:

```bash
introspection connectors update slack \
  --webhook-url 'https://<control-plane-host>/v1/webhooks/slack/<connector-id>' \
  --status active \
  --yes --non-interactive
```

4. Bind the workspace to the deployed runtime. Open the single-use URL printed by this command and click **Allow** in Slack:

```bash
introspection connectors authorize slack \
  --runtime slack-coding-agent \
  --subject app
```

5. In a Slack channel, run `/invite @Coding Agent`, then send `@Coding Agent inspect the repository and summarize its structure`.

After authorization succeeds, delete `secret-file`; the encrypted connector copy is the source of truth.

## Memory

When an authenticated task has durable memory, the agent maintains a concise `/workspace/memories/MEMORY.md` index and per-repository notes under `/workspace/memories/repos/`. It stores verified conventions and preferences only. Memory remains environment- and owner-scoped and is never used for secrets or transient task state.

## Validate

```bash
introspection check
```

To try a change against real Slack events, run `introspection dev` from this repository: an event sent to the development runtime starts a cloud sandbox with your local files. `introspection local` has no Slack ingress or provider proxy, so channel tools do not work there.

To let the agent read files people attach in Slack (logs, screenshots), add `fetch_file` to the channel's `commands` and the `files:read` scope to the Slack app and the connector, then authorize the workspace again.

## License

Apache-2.0. The starter template attribution and license are preserved in `LICENSE`.
