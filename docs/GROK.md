# Grok in Allotly

Grok does the calorie lookup so you don't have to. There are two ways to use it:
the coach built into the app, and your own Grok app or bot connected from outside.

## The coach (inside the app)

One tap opens it: the round button in the middle of the tab bar on a phone, the
**Ask Coach** button or the `/` key on a computer.

- "2 eggs and toast with a latte" - it estimates each item, logs them, and says what's left.
- "A Double-Double from In-N-Out" - it searches the web for the published calories and links the source.
- "Can I fit a bowl of pho?" - it answers and logs nothing.
- "Undo that" or "the latte was 120" - it removes or corrects that exact entry. Each logged item in the chat also has its own × button.
- "Yesterday lunch 600" - it goes on yesterday.
- "lunch 600" - notes that already have the calories are logged instantly, without calling Grok.

**Voice:** tap the mic and talk. It sends when you stop (or tap Done), and reads the answer aloud; the speaker button turns that off. The recording goes to xAI to be turned into text and Allotly does not keep it.

**Setup:** create a key at console.x.ai, add it to the Vercel project as
`XAI_API_KEY` (Production and Preview), and redeploy. The xAI API is billed by
usage. Without the key, the coach still logs notes that include calories and
tells you what's missing for the rest.

The chat keeps today's conversation on your device and starts fresh each day.
Calorie figures are Grok's estimates.

## Your own Grok app or bot (outside the app)

### Grok connector (MCP)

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

### Plain HTTP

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
calories in it is read directly. Text without calories needs `XAI_API_KEY`.
Every reply has a `message` field the bot can repeat as-is.

## How entries show up

Entries Grok adds are marked **Grok** in the day's list and can be removed there
like any other. The app checks for new entries when you open or return to it, and
once a minute while it's open.
