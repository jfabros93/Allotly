import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import stateHandler from "../api/state.js";
import logHandler from "../api/log.js";
import summaryHandler from "../api/summary.js";
import transcribeHandler from "../api/transcribe.js";
import coachHandler from "../api/coach.js";
import mcpHandler from "../api/mcp.js";
import { resetDevStore, mutate, readState } from "../api/_lib/store.js";
import { applyOp, makeEntry } from "../shared/model.js";
import { todayInTz } from "../shared/dates.js";
import { call, PASS } from "./helpers.js";

const today = () => todayInTz(undefined);

beforeEach(() => {
  resetDevStore();
  delete process.env.BLOB_READ_WRITE_TOKEN;
  delete process.env.ALLOTLY_DEV_FILE;
  delete process.env.ALLOTLY_BOT_TOKEN;
  delete process.env.XAI_API_KEY;
  process.env.ALLOTLY_PASSCODE = "test-pass";
});
afterEach(() => vi.unstubAllGlobals());

describe("who gets in", () => {
  it("turns away missing and wrong secrets on every endpoint", async () => {
    for (const h of [stateHandler, summaryHandler]) {
      expect((await call(h)).status).toBe(401);
      expect((await call(h, { headers: { "X-Allotly-Passcode": "nope" } })).status).toBe(401);
    }
    expect((await call(logHandler, { method: "POST", body: { items: [{ name: "x", calories: 100 }] } })).status).toBe(401);
    expect((await call(mcpHandler, { method: "POST", body: { jsonrpc: "2.0", id: 1, method: "tools/list" } })).status).toBe(401);
    expect((await call(coachHandler, { method: "POST", body: { messages: [{ role: "user", content: "hi" }] } })).status).toBe(401);
  });
  it("lets a bot in with a bearer token, the header, or ?key=", async () => {
    expect((await call(summaryHandler, { headers: { Authorization: "Bearer test-pass" } })).status).toBe(200);
    expect((await call(summaryHandler, { headers: PASS })).status).toBe(200);
    expect((await call(summaryHandler, { query: { key: "test-pass" } })).status).toBe(200);
  });
  it("keeps a bot token out of the app's own endpoint", async () => {
    process.env.ALLOTLY_BOT_TOKEN = "bot-secret";
    expect((await call(summaryHandler, { headers: { Authorization: "Bearer bot-secret" } })).status).toBe(200);
    expect((await call(stateHandler, { headers: { "X-Allotly-Passcode": "bot-secret" } })).status).toBe(401);
  });
  it("fails closed when no passcode is configured", async () => {
    delete process.env.ALLOTLY_PASSCODE;
    expect((await call(stateHandler, { headers: PASS })).status).toBe(500);
    expect((await call(summaryHandler, { headers: PASS })).status).toBe(500);
  });
});

describe("the app's endpoint", () => {
  it("applies changes on the server and returns the saved state", async () => {
    const e = makeEntry({ date: today(), kind: "food", kcal: 640, label: "Burrito" });
    const r = await call(stateHandler, { method: "POST", headers: PASS, body: { ops: [{ op: "addEntries", entries: [e] }, { op: "setSettings", patch: { weight: "185" } }] } });
    expect(r.status).toBe(200);
    expect(r.body.state.entries).toHaveLength(1);
    expect(r.body.state.settings.weight).toBe("185");
    expect(r.body.state.rev).toBe(1);
    const again = await call(stateHandler, { headers: PASS });
    expect(again.body.state.entries[0].label).toBe("Burrito");
  });
  it("takes a one-time upload of old browser data, and never over existing data", async () => {
    const v1 = { settings: { weight: "188" }, logs: { Mon: { food: "900", burn: "" } }, weighins: [] };
    const first = await call(stateHandler, { method: "POST", headers: PASS, body: { import: v1 } });
    expect(first.body.state.entries).toHaveLength(1);
    expect(first.body.state.entries[0].source).toBe("import");
    const second = await call(stateHandler, { method: "POST", headers: PASS, body: { import: { settings: { weight: "150" }, logs: { Tue: { food: "5000", burn: "" } } } } });
    expect(second.body.state.entries).toHaveLength(1);
    expect(second.body.state.settings.weight).toBe("188");
  });
  it("reads a state file left by the old version", async () => {
    resetDevStore(JSON.stringify({ settings: { weight: "190", ft: "5", inch: "9", age: "33", goal: "2", activity: "1.375" }, logs: { Mon: { food: "2630", burn: "0" } }, weighins: [{ date: "2026-11-10", weight: "190" }], plan: null, shifts: {} }));
    const r = await call(stateHandler, { headers: PASS });
    expect(r.body.state.v).toBe(2);
    expect(r.body.state.entries[0]).toMatchObject({ kcal: 2630, kind: "food", source: "import" });
    expect(r.body.state.weighins).toHaveLength(1);
  });
});

describe("two writers at once", () => {
  it("keeps both changes instead of letting the last one win", async () => {
    const add = (label: string) => mutate((s, t) => ({ state: applyOp(s, { op: "addEntries", entries: [makeEntry({ date: t, kind: "food", kcal: 100, label })] }), result: null }));
    await add("first"); // create the file
    await Promise.all(["a", "b", "c", "d", "e"].map(add));
    const labels = (await readState()).entries.map((e) => e.label).sort();
    expect(labels).toEqual(["a", "b", "c", "d", "e", "first"]);
  });
});

describe("logging from a bot", () => {
  const post = (body: unknown) => call(logHandler, { method: "POST", headers: { Authorization: "Bearer test-pass" }, body });

  it("logs items and says what is left", async () => {
    const before = (await call(summaryHandler, { headers: PASS })).body;
    const r = await post({ items: [{ name: "Chicken burrito", calories: 650 }, { name: "Coke", calories: 140 }, { name: "Walk", calories: 120, type: "exercise" }] });
    expect(r.status).toBe(200);
    expect(r.body.logged.map((l: any) => [l.name, l.calories, l.type])).toEqual([["Chicken burrito", 650, "food"], ["Coke", 140, "food"], ["Walk", 120, "exercise"]]);
    expect(r.body.summary.today).toMatchObject({ eaten: 790, burned: 120, net: 670 });
    expect(r.body.summary.week.left).toBe(before.week.left - 670);
    expect(r.body.message).toMatch(/^Logged: Chicken burrito 650, Coke 140, Walk -120\. /);
    const state = await readState();
    expect(state.entries.every((e) => e.source === "grok" && e.date === today())).toBe(true);
  });
  it("logs to another day when asked", async () => {
    const r = await post({ items: [{ name: "Pizza", calories: 900 }], date: "yesterday" });
    expect(r.body.logged[0].date).not.toBe(today());
    expect(r.body.message).toContain("Logged for ");
  });
  it("reads plain text that has numbers, with no AI key", async () => {
    const r = await post({ text: "lunch 600, ran 2 miles" });
    expect(r.body.logged.map((l: any) => l.type)).toEqual(["food", "exercise"]);
  });
  it("puts a 'yesterday' note on yesterday", async () => {
    const r = await post({ text: "yesterday lunch 600" });
    expect(r.body.logged[0]).toMatchObject({ name: "Lunch", calories: 600 });
    expect(r.body.logged[0].date < today()).toBe(true);
  });
  it("explains what to send when it can't log", async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ items: [{ name: "x", calories: -5 }] })).status).toBe(400);
    expect((await post({ items: [{ name: "x", calories: 100 }], date: "2999-01-01" })).status).toBe(400);
    const noKey = await post({ text: "chicken burrito and a coke" });
    expect(noKey.status).toBe(400);
    expect(noKey.body.error).toContain("XAI_API_KEY");
    expect((await readState()).entries).toHaveLength(0);
  });
  it("undoes only what the bot logged, newest first", async () => {
    await mutate((s, t) => ({ state: applyOp(s, { op: "addEntries", entries: [makeEntry({ date: t, kind: "food", kcal: 300, label: "Typed in the app" })] }), result: null }));
    await post({ items: [{ name: "Bagel", calories: 280 }] });
    await post({ items: [{ name: "Latte", calories: 190 }] });
    const u1 = await post({ undo: true });
    expect(u1.body.removed.name).toBe("Latte");
    const u2 = await call(logHandler, { method: "DELETE", headers: PASS });
    expect(u2.body.removed.name).toBe("Bagel");
    const u3 = await post({ undo: true });
    expect(u3.body.removed).toBeNull();
    expect((await readState()).entries.map((e) => e.label)).toEqual(["Typed in the app"]);
  });
  it("asks Grok for estimates when a key is set", async () => {
    process.env.XAI_API_KEY = "xai-test";
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const sent = JSON.parse(String(init.body));
      expect(sent.text.format.type).toBe("json_schema");
      expect((init.headers as Record<string, string>).Authorization).toBe("Bearer xai-test");
      return new Response(JSON.stringify({ output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: JSON.stringify({ items: [{ name: "Chicken burrito", calories: 652.4, type: "food" }, { name: "Coke", calories: 140, type: "food" }] }) }] }] }));
    });
    vi.stubGlobal("fetch", fetchMock);
    const r = await post({ text: "chicken burrito and a coke" });
    expect(r.body.logged.map((l: any) => [l.name, l.calories])).toEqual([["Chicken burrito", 652], ["Coke", 140]]);
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/v1\/responses$/);
  });
});

describe("the MCP endpoint", () => {
  const rpc = (body: unknown) => call(mcpHandler, { method: "POST", headers: { Authorization: "Bearer test-pass" }, body });

  it("shakes hands and lists its tools", async () => {
    const init = await rpc({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "grok", version: "1" } } });
    expect(init.body.result.protocolVersion).toBe("2025-06-18");
    expect(init.body.result.capabilities.tools).toBeDefined();
    expect((await rpc({ jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    const list = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect(list.body.result.tools.map((t: any) => t.name)).toEqual(["log_food", "log_exercise", "get_summary", "undo_last_entry", "log_weight"]);
    expect(list.body.result.tools.every((t: any) => t.inputSchema.type === "object" && t.description.length > 20)).toBe(true);
    expect((await call(mcpHandler, { method: "GET" })).status).toBe(405);
  });
  it("logs food, exercise and weight, then reports and undoes", async () => {
    const tool = (name: string, args: unknown, id = 9) => rpc({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
    const food = await tool("log_food", { items: [{ name: "Chicken burrito", calories: 650 }] });
    expect(food.body.result.isError).toBeUndefined();
    expect(food.body.result.content[0].text).toContain("Logged: Chicken burrito 650.");
    await tool("log_exercise", { items: [{ name: "Run", calories: 300 }] });
    const sum = await tool("get_summary", {});
    expect(sum.body.result.structuredContent.today).toMatchObject({ eaten: 650, burned: 300 });
    const w = await tool("log_weight", { weight_lbs: 186.4 });
    expect(w.body.result.content[0].text).toContain("186.4 lbs");
    expect((await readState()).weighins[0].weight).toBe("186.4");
    const undo = await tool("undo_last_entry", {});
    expect(undo.body.result.structuredContent.removed.name).toBe("Run");
  });
  it("reports tool mistakes in a way the model can read, and unknown methods as protocol errors", async () => {
    const bad = await rpc({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "log_food", arguments: { items: [] } } });
    expect(bad.status).toBe(200);
    expect(bad.body.result.isError).toBe(true);
    const unknown = await rpc({ jsonrpc: "2.0", id: 4, method: "resources/list" });
    expect(unknown.body.error.code).toBe(-32601);
    const batch = await rpc([{ jsonrpc: "2.0", id: 5, method: "ping" }, { jsonrpc: "2.0", id: 6, method: "tools/list" }]);
    expect(batch.body).toHaveLength(2);
  });
});

describe("the in-app coach", () => {
  const ask = (content: string, history: unknown[] = []) =>
    call(coachHandler, { method: "POST", headers: PASS, body: { messages: [...history, { role: "user", content }] } });
  const reply = (body: unknown) => new Response(JSON.stringify(body));

  it("says what it needs when there is no key, and refuses empty chats", async () => {
    const r = await ask("I had a burrito");
    expect(r.status).toBe(422);
    expect(r.body.needsKey).toBe(true);
    process.env.XAI_API_KEY = "xai-test";
    expect((await call(coachHandler, { method: "POST", headers: PASS, body: { messages: [] } })).status).toBe(400);
    expect((await call(coachHandler, { method: "POST", headers: PASS, body: { messages: [{ role: "assistant", content: "hi" }] } })).status).toBe(400);
  });

  it("lets Grok log through the tools, then passes its answer back", async () => {
    process.env.XAI_API_KEY = "xai-test";
    const sent: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      sent.push(body);
      if (sent.length === 1) {
        return reply({ id: "resp_1", output: [{ type: "reasoning" }, { type: "function_call", call_id: "call_1", name: "log_food", arguments: JSON.stringify({ items: [{ name: "Chicken burrito", calories: 650 }, { name: "Coke", calories: 140 }] }) }] });
      }
      return reply({ id: "resp_2", output: [{ type: "message", content: [{ type: "output_text", text: "Logged a chicken burrito (650) and a Coke (140)." }] }] });
    }));
    const r = await ask("I had a chicken burrito and a coke");
    expect(r.status).toBe(200);
    expect(r.body.reply).toBe("Logged a chicken burrito (650) and a Coke (140).");
    expect(r.body.logged.map((l: any) => [l.name, l.calories, l.type])).toEqual([["Chicken burrito", 650, "food"], ["Coke", 140, "food"]]);

    // First request: the system prompt with today's numbers, the chat, and the tools.
    expect(sent[0].input[0].role).toBe("system");
    expect(sent[0].input[0].content).toContain("calories left today");
    expect(sent[0].input.at(-1)).toEqual({ role: "user", content: "I had a chicken burrito and a coke" });
    expect(sent[0].tools.map((t: any) => t.name)).toContain("log_food");
    expect(sent[0].tools.filter((t: any) => t.type !== "web_search").every((t: any) => t.type === "function" && t.parameters.type === "object")).toBe(true);
    // Second request: the tool result, tied to the first response.
    expect(sent[1].previous_response_id).toBe("resp_1");
    expect(sent[1].input[0]).toMatchObject({ type: "function_call_output", call_id: "call_1" });
    expect(sent[1].input[0].output).toContain("Logged: Chicken burrito 650, Coke 140.");

    const state = await readState();
    expect(state.entries.map((e) => [e.label, e.kcal, e.source])).toEqual([["Chicken burrito", 650, "grok"], ["Coke", 140, "grok"]]);
  });

  it("undoes and corrects exactly the entries it names, including ones typed in the app", async () => {
    process.env.XAI_API_KEY = "xai-test";
    const mk = (label: string, source: "app" | "grok", at: number) => makeEntry({ date: today(), kind: "food", kcal: 200, label, source, at });
    const burrito = mk("Burrito", "grok", 1), snack = mk("Snack", "app", 2);
    await mutate((s) => ({ state: applyOp(s, { op: "addEntries", entries: [burrito, snack] }), result: null }));
    let calls: any[] = [];
    let system = "";
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      if (body.input[0].role === "system") {
        system = body.input[0].content;
        expect(body.tools.map((t: any) => t.name)).not.toContain("undo_last_entry");
        return reply({ id: "r1", output: calls });
      }
      return reply({ id: "r2", output_text: "Done." });
    }));
    calls = [{ type: "function_call", call_id: "c1", name: "remove_entries", arguments: JSON.stringify({ ids: [snack.id] }) }];
    const r = await ask("undo that");
    expect(system).toContain(`[${burrito.id}] Burrito 200; [${snack.id}] Snack 200`);
    expect(r.body.removed).toEqual([snack.id]);
    expect((await readState()).entries.map((e) => e.label)).toEqual(["Burrito"]);
    calls = [{ type: "function_call", call_id: "c2", name: "update_entry", arguments: JSON.stringify({ id: burrito.id, calories: 720 }) }];
    await ask("the burrito was 720");
    expect((await readState()).entries[0].kcal).toBe(720);
  });

  it("answers a question without logging anything", async () => {
    process.env.XAI_API_KEY = "xai-test";
    vi.stubGlobal("fetch", vi.fn(async () => reply({ id: "r", output_text: "A glazed donut is about 250 calories. You have room for it." })));
    const r = await ask("can I fit a donut?", [{ role: "user", content: "hi" }, { role: "assistant", content: "Hi." }]);
    expect(r.body).toEqual({ reply: "A glazed donut is about 250 calories. You have room for it.", logged: [], removed: [], searched: false, sources: [] });
    expect((await readState()).entries).toHaveLength(0);
  });

  it("looks up a restaurant item, logs it, and passes on the source", async () => {
    process.env.XAI_API_KEY = "xai-test";
    const sent: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      if (sent.length === 1) return reply({ id: "r1", output: [{ type: "web_search_call" }, { type: "function_call", call_id: "c1", name: "log_food", arguments: JSON.stringify({ items: [{ name: "Double-Double", calories: 610 }] }) }] });
      return reply({ id: "r2", output: [{ type: "message", content: [{ type: "output_text", text: "Logged a Double-Double at 610, per In-N-Out [[1]](https://www.example.com/nutrition). You have room for dinner.", annotations: [{ type: "url_citation", url: "https://www.example.com/nutrition" }] }] }] });
    }));
    const r = await ask("I had a Double-Double from In-N-Out");
    expect(sent.every((b) => b.tools.some((t: any) => t.type === "web_search") && b.max_turns === 3)).toBe(true);
    expect(r.body).toMatchObject({ reply: "Logged a Double-Double at 610, per In-N-Out. You have room for dinner.", searched: true, sources: ["https://www.example.com/nutrition"] });
    expect((await readState()).entries).toHaveLength(1);
  });

  it("keeps working, and logs only once, if search is refused or switched off", async () => {
    process.env.XAI_API_KEY = "xai-test";
    const sent: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      sent.push(body);
      if (body.tools.some((t: any) => t.type === "web_search")) return new Response("unsupported tool", { status: 400 });
      if (body.input[0].role === "system") return reply({ id: "r1", output: [{ type: "function_call", call_id: "c1", name: "log_food", arguments: JSON.stringify({ items: [{ name: "Toast", calories: 150 }] }) }] });
      return reply({ id: "r2", output_text: "Logged toast." });
    }));
    const r = await ask("I had toast");
    expect(r.status).toBe(200);
    expect(sent).toHaveLength(3); // refused once, then not tried again
    expect((await readState()).entries).toHaveLength(1);
    sent.length = 0;
    process.env.COACH_WEB_SEARCH = "off";
    try { await ask("more toast"); } finally { delete process.env.COACH_WEB_SEARCH; }
    expect(sent.some((b) => b.tools.some((t: any) => t.type === "web_search"))).toBe(false);
  });

  it("tells the model when a tool call was bad, and never loops forever", async () => {
    process.env.XAI_API_KEY = "xai-test";
    let n = 0;
    const sent: any[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_u: string, init: RequestInit) => {
      sent.push(JSON.parse(String(init.body)));
      n++;
      return reply({ id: `r${n}`, output: [{ type: "function_call", call_id: `c${n}`, name: "log_food", arguments: "{\"items\":[]}" }] });
    }));
    const r = await ask("log nothing");
    expect(n).toBe(6); // the first ask plus five rounds
    expect(sent[1].input[0].output).toMatch(/^Error: /);
    expect(r.body.reply).toContain("didn't catch that");
    expect((await readState()).entries).toHaveLength(0);
  });

  it("reports an outage as an outage", async () => {
    process.env.XAI_API_KEY = "xai-test";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 503 })));
    const r = await ask("I had toast");
    expect(r.status).toBe(502);
    expect(r.body.error).toContain("couldn't reach Grok");
  });
});

describe("voice notes", () => {
  const audio = (body: unknown, type = "audio/webm;codecs=opus", auth = true) =>
    call(transcribeHandler, { method: "POST", headers: { ...(auth ? PASS : {}), "X-Audio-Type": type }, body });
  it("turns a recording into text, with the file sent last as xAI requires", async () => {
    process.env.XAI_API_KEY = "xai-test";
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toMatch(/\/v1\/stt$/);
      const fields = [...(init.body as FormData).entries()];
      expect(fields.at(-1)![0]).toBe("file");
      expect((fields.at(-1)![1] as File).name).toBe("note.webm");
      return new Response(JSON.stringify({ text: " Lunch 600. " }));
    }));
    expect((await audio(Buffer.from("abc"))).body).toEqual({ text: "Lunch 600." });
  });
  it("refuses strangers, empty audio, odd formats and missing keys, and reports outages", async () => {
    expect((await audio(Buffer.from("abc"), "audio/webm", false)).status).toBe(401);
    expect((await audio(Buffer.from("abc"))).status).toBe(422);
    process.env.XAI_API_KEY = "xai-test";
    expect((await audio(undefined)).status).toBe(400);
    expect((await audio(Buffer.from("abc"), "text/html")).status).toBe(415);
    expect((await audio(Buffer.alloc(4_000_001))).status).toBe(413);
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 500 })));
    expect((await audio(Buffer.from("abc"))).status).toBe(502);
  });
});
