const http = require("http");
const { randomUUID } = require("crypto");
const fs = require("fs");
const path = require("path");
const {
  chatCompletionToResponsesPayload,
  extractResponsesStreamDelta,
  extractResponsesText,
  extractResponsesToolCalls,
  toChatCompletionChunk,
  toChatCompletionResponse
} = require("./transform");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const CONFIG_PATH = path.resolve(process.env.CONFIG_FILE || path.join(PROJECT_ROOT, "config.local.json"));
const CLIENT_HTML_PATH = path.join(PROJECT_ROOT, "public", "index.html");

function envBool(name, defaultValue = false) {
  const value = process.env[name];
  if (value == null || value === "") {
    return defaultValue;
  }

  return ["1", "true", "yes", "on"].includes(value.toLowerCase());
}

function stripTrailingSlashes(value) {
  return value.replace(/\/+$/, "");
}

function endpointFromBase(baseUrl, endpoint) {
  const cleanBase = stripTrailingSlashes(baseUrl);
  if (cleanBase.endsWith(`/${endpoint}`)) {
    return cleanBase;
  }

  return `${cleanBase}/${endpoint}`;
}

function parseJsonEnv(name, fallback) {
  const value = process.env[name];
  if (!value) {
    return fallback;
  }

  try {
    return JSON.parse(value);
  } catch (error) {
    throw new Error(`${name} must be valid JSON: ${error.message}`);
  }
}

function readFileConfig() {
  if (!fs.existsSync(CONFIG_PATH)) {
    return {};
  }

  try {
    const text = fs.readFileSync(CONFIG_PATH, "utf8").replace(/^\uFEFF/, "");
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`Could not read ${CONFIG_PATH}: ${error.message}`);
  }
}

function envOrFile(envName, fileConfig, fileKey, fallback = "") {
  return process.env[envName] ?? fileConfig[fileKey] ?? fallback;
}

function loadConfig() {
  const fileConfig = readFileConfig();
  const upstreamBaseUrl = envOrFile("UPSTREAM_BASE_URL", fileConfig, "upstreamBaseUrl", "");
  const upstreamResponsesUrl = envOrFile("UPSTREAM_RESPONSES_URL", fileConfig, "upstreamResponsesUrl", "")
    || (upstreamBaseUrl ? endpointFromBase(upstreamBaseUrl, "responses") : "");
  const upstreamModelsUrl = envOrFile("UPSTREAM_MODELS_URL", fileConfig, "upstreamModelsUrl", "")
    || (upstreamBaseUrl ? endpointFromBase(upstreamBaseUrl, "models") : "");
  const envHeaders = process.env.UPSTREAM_HEADERS_JSON
    ? parseJsonEnv("UPSTREAM_HEADERS_JSON", {})
    : undefined;

  return {
    configPath: CONFIG_PATH,
    corsAllowOrigin: envOrFile("CORS_ALLOW_ORIGIN", fileConfig, "corsAllowOrigin", "*"),
    defaultModel: envOrFile("DEFAULT_MODEL", fileConfig, "defaultModel", ""),
    localApiKey: envOrFile("LOCAL_API_KEY", fileConfig, "localApiKey", ""),
    port: Number(envOrFile("PORT", fileConfig, "port", 8787)),
    upstreamApiKey: process.env.SHAREDCHAT_API_KEY
      || process.env.UPSTREAM_API_KEY
      || process.env.OPENAI_API_KEY
      || fileConfig.upstreamApiKey
      || "",
    upstreamBaseUrl,
    upstreamHeaders: envHeaders ?? fileConfig.upstreamHeaders ?? {},
    upstreamModelsUrl,
    upstreamResponsesUrl,
    upstreamStream: process.env.UPSTREAM_STREAM == null
      ? Boolean(fileConfig.upstreamStream)
      : envBool("UPSTREAM_STREAM", false)
  };
}

let config = loadConfig();

function setCorsHeaders(res) {
  res.setHeader("Access-Control-Allow-Origin", config.corsAllowOrigin);
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
}

function sendJson(res, status, body, { cors = true } = {}) {
  if (cors) {
    setCorsHeaders(res);
  }

  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body, null, 2));
}

function sendError(res, status, message, details = {}, options = {}) {
  sendJson(res, status, {
    error: {
      message,
      type: details.type || "proxy_error",
      code: details.code || null,
      ...details
    }
  }, options);
}

function authorizeLocalRequest(req, res) {
  if (!config.localApiKey) {
    return true;
  }

  const authorization = req.headers.authorization || "";
  const token = authorization.replace(/^Bearer\s+/i, "");
  if (token === config.localApiKey) {
    return true;
  }

  sendError(res, 401, "Invalid local proxy API key.", { type: "auth_error" });
  return false;
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    let body = "";

    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 20 * 1024 * 1024) {
        reject(new Error("Request body is too large."));
        req.destroy();
      }
    });

    req.on("end", () => resolve(body));
    req.on("error", reject);
  });
}

async function readJson(req) {
  const body = await readRequestBody(req);
  if (!body.trim()) {
    return {};
  }

  try {
    return JSON.parse(body);
  } catch (error) {
    const invalidJson = new Error(`Invalid JSON: ${error.message}`);
    invalidJson.status = 400;
    throw invalidJson;
  }
}

function upstreamHeaders({ stream = false } = {}) {
  const headers = {
    accept: stream ? "text/event-stream" : "application/json",
    "content-type": "application/json",
    ...config.upstreamHeaders
  };

  if (config.upstreamApiKey) {
    headers.authorization = `Bearer ${config.upstreamApiKey}`;
  }

  return headers;
}

async function upstreamText(response) {
  const text = await response.text();
  return text.length > 4000 ? `${text.slice(0, 4000)}...` : text;
}

async function parseUpstreamJson(response) {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return { raw: text };
  }
}

function localModelsResponse() {
  const modelId = config.defaultModel || "responses-proxy-model";
  return {
    object: "list",
    data: [
      {
        id: modelId,
        object: "model",
        created: Math.floor(Date.now() / 1000),
        owned_by: "sharedchat-responses-proxy"
      }
    ]
  };
}

async function handleModels(req, res) {
  if (!authorizeLocalRequest(req, res)) {
    return;
  }

  if (!config.upstreamModelsUrl) {
    sendJson(res, 200, localModelsResponse());
    return;
  }

  const upstream = await fetch(config.upstreamModelsUrl, {
    method: "GET",
    headers: upstreamHeaders()
  });

  if (!upstream.ok) {
    const body = await upstreamText(upstream);
    sendError(res, upstream.status, "Upstream /models request failed.", {
      type: "upstream_error",
      upstream_status: upstream.status,
      upstream_body: body
    });
    return;
  }

  const body = await parseUpstreamJson(upstream);
  sendJson(res, 200, body);
}

async function fetchModelsForClient() {
  if (!config.upstreamModelsUrl) {
    return localModelsResponse();
  }

  const upstream = await fetch(config.upstreamModelsUrl, {
    method: "GET",
    headers: upstreamHeaders()
  });

  if (!upstream.ok) {
    const body = await upstreamText(upstream);
    const error = new Error("Upstream /models request failed.");
    error.status = upstream.status;
    error.upstreamBody = body;
    throw error;
  }

  return parseUpstreamJson(upstream);
}

async function callUpstreamResponses(payload, { stream }) {
  if (!config.upstreamResponsesUrl) {
    const error = new Error("Missing UPSTREAM_RESPONSES_URL or UPSTREAM_BASE_URL.");
    error.status = 500;
    throw error;
  }

  return fetch(config.upstreamResponsesUrl, {
    method: "POST",
    headers: upstreamHeaders({ stream }),
    body: JSON.stringify(payload)
  });
}

async function handleNonStreamingCompletion(res, body, { clientWantsStream = false } = {}) {
  const payload = chatCompletionToResponsesPayload(body, {
    defaultModel: config.defaultModel,
    stream: false
  });

  const upstream = await callUpstreamResponses(payload, { stream: false });
  if (!upstream.ok) {
    const upstreamBody = await upstreamText(upstream);
    sendError(res, upstream.status, "Upstream /responses request failed.", {
      type: "upstream_error",
      upstream_status: upstream.status,
      upstream_body: upstreamBody
    });
    return;
  }

  const responseJson = await parseUpstreamJson(upstream);
  const toolCalls = extractResponsesToolCalls(responseJson);
  const text = toolCalls.length > 0 ? "" : extractResponsesText(responseJson);

  if (clientWantsStream) {
    if (toolCalls.length > 0) {
      sendSyntheticToolStream(res, {
        model: payload.model,
        toolCalls,
        id: responseJson.id || `chatcmpl-${randomUUID()}`
      });
      return;
    }

    sendSyntheticStream(res, {
      model: payload.model,
      text,
      id: responseJson.id || `chatcmpl-${randomUUID()}`
    });
    return;
  }

  sendJson(res, 200, toChatCompletionResponse({
    model: payload.model,
    text,
    responseJson,
    toolCalls
  }));
}

function openSse(res) {
  setCorsHeaders(res);
  res.writeHead(200, {
    "cache-control": "no-cache, no-transform",
    connection: "keep-alive",
    "content-type": "text/event-stream; charset=utf-8",
    "x-accel-buffering": "no"
  });
}

function writeSse(res, value) {
  if (value === "[DONE]") {
    res.write("data: [DONE]\n\n");
    return;
  }

  res.write(`data: ${JSON.stringify(value)}\n\n`);
}

function sendSyntheticStream(res, { model, text, id }) {
  openSse(res);
  writeSse(res, toChatCompletionChunk({ id, model, delta: { role: "assistant" } }));

  if (text) {
    writeSse(res, toChatCompletionChunk({ id, model, delta: { content: text } }));
  }

  writeSse(res, toChatCompletionChunk({ id, model, delta: {}, finishReason: "stop" }));
  writeSse(res, "[DONE]");
  res.end();
}

function sendSyntheticToolStream(res, { model, toolCalls, id }) {
  openSse(res);
  writeSse(res, toChatCompletionChunk({ id, model, delta: { role: "assistant" } }));

  toolCalls.forEach((toolCall, index) => {
    writeSse(res, toChatCompletionChunk({
      id,
      model,
      delta: {
        tool_calls: [
          {
            index,
            id: toolCall.id,
            type: "function",
            function: {
              name: toolCall.function.name,
              arguments: toolCall.function.arguments
            }
          }
        ]
      }
    }));
  });

  writeSse(res, toChatCompletionChunk({ id, model, delta: {}, finishReason: "tool_calls" }));
  writeSse(res, "[DONE]");
  res.end();
}

function parseSseEvent(block) {
  const dataLines = block
    .split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart());

  if (dataLines.length === 0) {
    return undefined;
  }

  const data = dataLines.join("\n");
  if (data === "[DONE]") {
    return "[DONE]";
  }

  try {
    return JSON.parse(data);
  } catch {
    return undefined;
  }
}

async function handleStreamingCompletion(res, body) {
  const payload = chatCompletionToResponsesPayload(body, {
    defaultModel: config.defaultModel,
    stream: true
  });

  const upstream = await callUpstreamResponses(payload, { stream: true });
  if (!upstream.ok) {
    const upstreamBody = await upstreamText(upstream);
    sendError(res, upstream.status, "Upstream streaming /responses request failed.", {
      type: "upstream_error",
      upstream_status: upstream.status,
      upstream_body: upstreamBody
    });
    return;
  }

  openSse(res);

  const id = `chatcmpl-${randomUUID()}`;
  let buffer = "";
  let sawDelta = false;
  let completed = false;
  const decoder = new TextDecoder();

  writeSse(res, toChatCompletionChunk({ id, model: payload.model, delta: { role: "assistant" } }));

  for await (const chunk of upstream.body) {
    buffer += decoder.decode(chunk, { stream: true });
    const blocks = buffer.split(/\r?\n\r?\n/);
    buffer = blocks.pop() || "";

    for (const block of blocks) {
      const eventJson = parseSseEvent(block);
      if (!eventJson || eventJson === "[DONE]") {
        continue;
      }

      const delta = extractResponsesStreamDelta(eventJson);
      if (delta) {
        sawDelta = true;
        writeSse(res, toChatCompletionChunk({
          id,
          model: payload.model,
          delta: { content: delta }
        }));
      }

      if (eventJson.type === "response.completed") {
        completed = true;
        if (!sawDelta) {
          const text = extractResponsesText(eventJson.response);
          if (text) {
            writeSse(res, toChatCompletionChunk({
              id,
              model: payload.model,
              delta: { content: text }
            }));
          }
        }
      }

      if (eventJson.type === "response.failed" || eventJson.type === "error") {
        writeSse(res, {
          error: {
            message: eventJson.error?.message || "Upstream stream failed.",
            type: "upstream_error",
            upstream_event: eventJson.type
          }
        });
      }
    }
  }

  if (!completed && buffer.trim()) {
    const eventJson = parseSseEvent(buffer);
    const delta = extractResponsesStreamDelta(eventJson);
    if (delta) {
      writeSse(res, toChatCompletionChunk({
        id,
        model: payload.model,
        delta: { content: delta }
      }));
    }
  }

  writeSse(res, toChatCompletionChunk({ id, model: payload.model, delta: {}, finishReason: "stop" }));
  writeSse(res, "[DONE]");
  res.end();
}

async function handleChatCompletions(req, res) {
  if (!authorizeLocalRequest(req, res)) {
    return;
  }

  const body = await readJson(req);
  const model = body.model || config.defaultModel;

  if (!model) {
    sendError(res, 400, "Missing model. Set request body model or DEFAULT_MODEL.");
    return;
  }

  if (!Array.isArray(body.messages)) {
    sendError(res, 400, "Missing messages array in Chat Completions request.");
    return;
  }

  if (body.stream === true && config.upstreamStream) {
    await handleStreamingCompletion(res, body);
    return;
  }

  await handleNonStreamingCompletion(res, body, { clientWantsStream: body.stream === true });
}

function clientConfigResponse() {
  return {
    baseUrl: `http://127.0.0.1:${config.port}/v1`,
    configPath: config.configPath,
    defaultModel: config.defaultModel,
    hasLocalApiKey: Boolean(config.localApiKey),
    hasUpstreamApiKey: Boolean(config.upstreamApiKey),
    localApiKey: "",
    upstreamApiKey: "",
    upstreamBaseUrl: config.upstreamBaseUrl,
    upstreamHeadersJson: JSON.stringify(config.upstreamHeaders || {}, null, 2),
    upstreamModelsUrl: config.upstreamModelsUrl,
    upstreamResponsesUrl: config.upstreamResponsesUrl,
    upstreamStream: config.upstreamStream
  };
}

function cleanString(value) {
  return typeof value === "string" ? value.trim() : "";
}

function parseHeadersInput(value) {
  if (!value || !String(value).trim()) {
    return {};
  }

  const parsed = JSON.parse(value);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Extra headers must be a JSON object.");
  }

  return parsed;
}

async function handleClientConfig(req, res) {
  if (req.method === "GET") {
    sendJson(res, 200, clientConfigResponse(), { cors: false });
    return;
  }

  if (req.method !== "POST") {
    sendError(res, 405, "Method not allowed.", {}, { cors: false });
    return;
  }

  const body = await readJson(req);
  const existing = readFileConfig();
  const next = {
    ...existing,
    defaultModel: cleanString(body.defaultModel),
    localApiKey: cleanString(body.localApiKey) || existing.localApiKey || "",
    upstreamApiKey: cleanString(body.upstreamApiKey) || existing.upstreamApiKey || "",
    upstreamBaseUrl: cleanString(body.upstreamBaseUrl),
    upstreamHeaders: parseHeadersInput(body.upstreamHeadersJson),
    upstreamModelsUrl: cleanString(body.upstreamModelsUrl),
    upstreamResponsesUrl: cleanString(body.upstreamResponsesUrl),
    upstreamStream: Boolean(body.upstreamStream)
  };

  fs.writeFileSync(CONFIG_PATH, `${JSON.stringify(next, null, 2)}\n`);
  config = loadConfig();

  sendJson(res, 200, {
    ok: true,
    config: clientConfigResponse()
  }, { cors: false });
}

async function handleClientTestModels(req, res) {
  try {
    const body = await fetchModelsForClient();
    sendJson(res, 200, body, { cors: false });
  } catch (error) {
    sendError(res, error.status || 500, error.message, {
      type: "upstream_error",
      upstream_body: error.upstreamBody
    }, { cors: false });
  }
}

async function handleClientTestChat(req, res) {
  const body = await readJson(req);
  const model = cleanString(body.model) || config.defaultModel;
  const prompt = cleanString(body.prompt) || "hello";

  if (!model) {
    sendError(res, 400, "Missing model.", {}, { cors: false });
    return;
  }

  const payload = chatCompletionToResponsesPayload({
    model,
    messages: [{ role: "user", content: prompt }]
  }, {
    defaultModel: config.defaultModel,
    stream: false
  });

  const upstream = await callUpstreamResponses(payload, { stream: false });
  if (!upstream.ok) {
    const upstreamBody = await upstreamText(upstream);
    sendError(res, upstream.status, "Upstream /responses request failed.", {
      type: "upstream_error",
      upstream_status: upstream.status,
      upstream_body: upstreamBody
    }, { cors: false });
    return;
  }

  const responseJson = await parseUpstreamJson(upstream);
  sendJson(res, 200, {
    text: extractResponsesText(responseJson),
    raw: responseJson
  }, { cors: false });
}

function serveClient(res) {
  fs.readFile(CLIENT_HTML_PATH, "utf8", (error, html) => {
    if (error) {
      sendError(res, 500, `Could not read client UI: ${error.message}`, {}, { cors: false });
      return;
    }

    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
  });
}

async function handleRequest(req, res) {
  if (req.method === "OPTIONS") {
    const url = new URL(req.url, "http://localhost");
    if (url.pathname.startsWith("/v1/")) {
      setCorsHeaders(res);
    }

    res.writeHead(204);
    res.end();
    return;
  }

  const url = new URL(req.url, "http://localhost");
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (req.method === "GET" && path === "/") {
    serveClient(res);
    return;
  }

  if ((req.method === "GET" || req.method === "POST") && path === "/api/config") {
    await handleClientConfig(req, res);
    return;
  }

  if (req.method === "POST" && path === "/api/test-models") {
    await handleClientTestModels(req, res);
    return;
  }

  if (req.method === "POST" && path === "/api/test-chat") {
    await handleClientTestChat(req, res);
    return;
  }

  if (req.method === "GET" && (path === "/health" || path === "/v1/health")) {
    sendJson(res, 200, {
      ok: true,
      upstream_responses_configured: Boolean(config.upstreamResponsesUrl),
      upstream_models_configured: Boolean(config.upstreamModelsUrl),
      upstream_stream: config.upstreamStream
    });
    return;
  }

  if (req.method === "GET" && path === "/v1/models") {
    await handleModels(req, res);
    return;
  }

  if (req.method === "POST" && path === "/v1/chat/completions") {
    await handleChatCompletions(req, res);
    return;
  }

  sendError(res, 404, `No route for ${req.method} ${path}.`);
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((error) => {
    if (res.headersSent) {
      res.end();
      return;
    }

    sendError(res, error.status || 500, error.message || "Proxy failed.", {
      type: error.status ? "request_error" : "internal_error"
    });
  });
});

if (require.main === module) {
  server.listen(config.port, "127.0.0.1", () => {
    console.log(`sharedchat-responses-proxy listening on http://127.0.0.1:${config.port}`);
    console.log(`client UI: http://127.0.0.1:${config.port}/`);
    console.log(`config file: ${config.configPath}`);
    console.log(`upstream responses: ${config.upstreamResponsesUrl || "(not configured)"}`);
    console.log(`upstream stream: ${config.upstreamStream ? "enabled" : "disabled; synthetic downstream stream"}`);
  });
}

module.exports = { server, get config() { return config; } };
