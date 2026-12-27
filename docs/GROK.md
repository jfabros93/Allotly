# Logging with Grok

Tell Grok what you ate. Grok estimates the calories, Allotly takes them off
today's and this week's budget, and Grok tells you what's left.

There are three ways in. Pick the first one that fits how you use Grok.

## 1. Grok connector (MCP)

Allotly has an MCP endpoint, which is what Grok's custom connectors and Grok
bots speak.

- **Address:** `https://<your-app>/api/mcp` (for example `https://allotly-omega.vercel.app/api/mcp`)
- **Key:** send `Authorization: Bearer <key>`, where the key is `ALLOTLY_BOT_TOKEN`
  if you set one, otherwise your Allotly passcode.
- If the setup screen only accepts an address, use `https://<your-app>/api/mcp?key=<key>`.
  A key in an address can end up in logs, so prefer the header when you can, and
  use a separate `ALLOTLY_BOT_TOKEN` rather than your passcode.

Where to add it:

- **Grok app:** grok.com/connectors, New Connector, Custom.
- **A Grok bot:** tell it "Add this MCP server: `https://<your-app>/api/mcp`" and give it the header.
- **Your own code on the xAI API:** pass the address as a remote MCP tool.

Tools it gets:

| Tool | What it does |
| --- | --- |
| `log_food` | Logs items with Grok's calorie estimates. Replies with what's left today and this week. |
| `log_exercise` | Logs calories burned, which adds them back to the budget. |
| `get_summary` | Eaten, burned, target and left for today, left this week, and today's items. |
| `undo_last_entry` | Removes the last thing Grok logged. |
| `log_weight` | Saves a weigh-in in pounds. |

All of them take an optional `date`: `today` (default), `yesterday`, a day name, or `YYYY-MM-DD`.

Suggested instruction for the bot:

> You track my calories in Allotly. When I say what I ate or drank, estimate the
> calories for each item and call log_food once with all of them. Don't ask me
> to confirm unless the amount is really unclear. For workouts, call
> log_exercise. After logging, tell me in one line what you logged and how many
> calories I have left today. If I say that was wrong, call undo_last_entry.

## 2. Plain HTTP

For a bot that can call a URL but doesn't speak MCP. Same key, as
`Authorization: Bearer <key>`.

```bash
# Log (type is "food" unless you say "exercise")
curl -X POST https://<your-app>/api/log \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"items":[{"name":"Chicken burrito","calories":650},{"name":"Coke","calories":140}]}'

# What's left
curl https://<your-app>/api/summary -H "Authorization: Bearer $KEY"

# Undo the last thing the bot logged
curl -X DELETE https://<your-app>/api/log -H "Authorization: Bearer $KEY"
```

`POST /api/log` also accepts `{"text":"lunch 600, ran 2 miles"}`. Text with the
calories in it is read directly. Text without calories needs `XAI_API_KEY` (below).
Every reply has a `message` field the bot can repeat as-is.

## 3. Inside the app

The "What did you eat or do?" box reads notes that include calories on its own.
To let it estimate ("chicken burrito and a coke"), add an xAI API key to the
Vercel project as `XAI_API_KEY` and redeploy. This is the only part that calls
the xAI API from Allotly, so it's the only part that needs a key or costs anything.

## How entries show up

Entries Grok adds are marked **Grok** in the day's list and can be removed there
like any other. The app checks for new entries when you open or return to it, and
once a minute while it's open.
