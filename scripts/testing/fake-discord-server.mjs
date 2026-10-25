import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const FAKE_DISCORD = Object.freeze({
  clientId: "100000000000000001",
  guildId: "100000000000000002",
  userId: "100000000000000003",
  channelId: "100000000000000004",
  displayName: "FAKE-DISPLAY-NAME-MARKER",
  username: "FAKE-USERNAME-MARKER",
  clientSecret: "FAKE-CLIENT-SECRET-MARKER",
  botToken: "FAKE-BOT-TOKEN-MARKER.HEADER-MARKER.SIGNATURE-MARKER-ONLY",
  accessToken: "FAKE-ACCESS-TOKEN-MARKER-1",
  refreshToken: "FAKE-REFRESH-TOKEN-MARKER",
});

/** @typedef {{ method: string, path: string, headers: import('node:http').IncomingHttpHeaders, body: object | null, rawBody: string }} RecordedRequest */
/** @typedef {{ status: number, body?: object, headers?: Record<string, string> }} ScriptedResponse */

/** A loopback-only Discord fake. Requests retain synthetic credentials so tests can assert the wire contract. */
export async function startFakeDiscordServer({ port = 0 } = {}) {
  /** @type {RecordedRequest[]} */
  const requests = [];
  /** @type {Map<string, ScriptedResponse[]>} */
  const failures = new Map();
  const members = new Set(); const channels = new Map();
  let nextCode = 0; let nextToken = 0;
  function failNext(route, response) {
    const queue = failures.get(route) ?? []; queue.push(response); failures.set(route, queue);
  }
  function scripted(method, path) {
    const key = failures.has(`${method} ${path}`) ? `${method} ${path}` : path;
    const queue = failures.get(key); const response = queue?.shift();
    if (queue?.length === 0) failures.delete(key);
    return response;
  }
  function send(response, status, body = {}, headers = {}) {
    response.writeHead(status, { "Content-Type": "application/json", ...headers });
    response.end(status === 204 ? undefined : JSON.stringify(body));
  }
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://127.0.0.1"); const path = url.pathname; const method = request.method;
      let rawBody = "";
      for await (const chunk of request) {
        rawBody += chunk.toString("utf8");
        if (Buffer.byteLength(rawBody) > 65_536) { send(response, 413); return; }
      }
      const body = rawBody === "" ? null : request.headers["content-type"]?.startsWith("application/x-www-form-urlencoded")
        ? Object.fromEntries(new URLSearchParams(rawBody)) : JSON.parse(rawBody);
      if (method === "GET" && path === "/__fake/health") { send(response, 200, { ok: true }); return; }
      if (method === "GET" && path === "/__fake/requests") { send(response, 200, requests); return; }
      if (method === "POST" && path === "/__fake/fail-next") {
        if (typeof body?.route !== "string" || !Number.isInteger(body?.response?.status) || body.response.status < 200 || body.response.status > 599) {
          send(response, 400); return;
        }
        failNext(body.route, body.response); send(response, 204); return;
      }
      requests.push({ method, path, headers: { ...request.headers }, body, rawBody });
      const failure = scripted(method, path);
      if (method === "GET" && path === "/oauth2/authorize" && (!failure || failure.status === 302)) {
        const callback = new URL(url.searchParams.get("redirect_uri"));
        callback.searchParams.set("state", url.searchParams.get("state") ?? "");
        if (failure?.body?.error) callback.searchParams.set("error", failure.body.error);
        else callback.searchParams.set("code", `FAKE-CODE-${++nextCode}`);
        response.writeHead(302, { ...failure?.headers, Location: callback.toString() }); response.end(); return;
      }
      if (failure) { send(response, failure.status, failure.body, failure.headers); return; }
      if (method === "POST" && path === "/api/oauth2/token") {
        send(response, 200, { access_token: `FAKE-ACCESS-TOKEN-MARKER-${++nextToken}`, refresh_token: FAKE_DISCORD.refreshToken,
          token_type: "Bearer", expires_in: 604800, scope: "identify guilds.join" }); return;
      }
      if (method === "POST" && path === "/api/oauth2/token/revoke") { send(response, 204); return; }
      if (method === "GET" && path === "/api/v10/users/@me") {
        send(response, 200, { id: FAKE_DISCORD.userId, global_name: FAKE_DISCORD.displayName, username: FAKE_DISCORD.username }); return;
      }
      const member = /^\/api\/v10\/guilds\/([0-9]{17,20})\/members\/([0-9]{17,20})$/u.exec(path);
      if (method === "PUT" && member) {
        const added = !members.has(path); members.add(path);
        send(response, added ? 201 : 204, { user: { id: member[2] } }); return;
      }
      if (method === "POST" && path === "/api/v10/users/@me/channels") {
        const userId = body?.recipient_id;
        if (typeof userId !== "string" || !/^[0-9]{17,20}$/u.test(userId)) { send(response, 400, { code: 10013 }); return; }
        if (!channels.has(userId)) channels.set(userId, (BigInt(FAKE_DISCORD.channelId) + BigInt(channels.size)).toString());
        send(response, 200, { id: channels.get(userId) }); return;
      }
      const message = /^\/api\/v10\/channels\/([0-9]{17,20})\/messages$/u.exec(path);
      if (method === "POST" && message) {
        if (![...channels.values()].includes(message[1])) { send(response, 404, { code: 10003 }); return; }
        send(response, 200, { id: "100000000000000005" }); return;
      }
      send(response, 404, { code: 0 });
    } catch { if (!response.headersSent) send(response, 400); else response.end(); }
  });
  await new Promise((accept, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", () => { server.off("error", reject); accept(); }); });
  return { origin: `http://127.0.0.1:${server.address().port}`, requests, failNext,
    close: () => new Promise((accept, reject) => { server.close((error) => error ? reject(error) : accept()); server.closeAllConnections(); }) };
}

const invokedPath = process.argv[1] ? pathToFileURL(resolve(process.argv[1])).href : undefined;
if (invokedPath === import.meta.url) {
  const position = process.argv.indexOf("--port");
  const port = position < 0 ? 0 : Number(process.argv[position + 1]);
  try {
    if (!Number.isInteger(port) || port < 0 || port > 65_535) throw new Error("Invalid port");
    const fake = await startFakeDiscordServer({ port });
    console.log(`Fake Discord server listening at ${fake.origin}`);
    const stop = () => { void fake.close().then(() => process.exit(0)); };
    process.once("SIGTERM", stop); process.once("SIGINT", stop);
  } catch { console.error("Fake Discord server failed to start"); process.exitCode = 1; }
}
