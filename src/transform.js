const { randomUUID } = require("crypto");

const ROLE_LABELS = {
  assistant: "Assistant",
  developer: "Developer",
  function: "Function",
  system: "System",
  tool: "Tool",
  user: "User"
};

function normalizeContent(content) {
  if (content == null) {
    return "";
  }

  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    return content.map(normalizeContentPart).filter(Boolean).join("\n");
  }

  if (typeof content === "object") {
    if (typeof content.text === "string") {
      return content.text;
    }

    if (typeof content.content === "string") {
      return content.content;
    }

    return JSON.stringify(content);
  }

  return String(content);
}

function normalizeContentPart(part) {
  if (part == null) {
    return "";
  }

  if (typeof part === "string") {
    return part;
  }

  if (typeof part.text === "string") {
    return part.text;
  }

  if (typeof part.output_text === "string") {
    return part.output_text;
  }

  if (typeof part.input_text === "string") {
    return part.input_text;
  }

  if (part.type === "image_url" && part.image_url && typeof part.image_url.url === "string") {
    return `[image: ${part.image_url.url}]`;
  }

  if (part.type === "input_image" && typeof part.image_url === "string") {
    return `[image: ${part.image_url}]`;
  }

  if (typeof part.content === "string") {
    return part.content;
  }

  if (Array.isArray(part.content)) {
    return normalizeContent(part.content);
  }

  return JSON.stringify(part);
}

function roleLabel(message) {
  const role = message.role || "user";
  const base = ROLE_LABELS[role] || role.charAt(0).toUpperCase() + role.slice(1);

  if (message.name) {
    return `${base} (${message.name})`;
  }

  if (role === "tool" && message.tool_call_id) {
    return `${base} (${message.tool_call_id})`;
  }

  return base;
}

function messagesToInstructions(messages = []) {
  return messages
    .filter((message) => message && (message.role === "system" || message.role === "developer"))
    .map((message) => normalizeContent(message.content).trim())
    .filter(Boolean)
    .join("\n\n");
}

function messagesToInput(messages = []) {
  return messages
    .filter((message) => message && message.role !== "system" && message.role !== "developer")
    .map((message) => {
      const content = normalizeContent(message.content).trim();
      const toolCalls = Array.isArray(message.tool_calls) && message.tool_calls.length > 0
        ? `\nTool calls: ${JSON.stringify(message.tool_calls)}`
        : "";

      return `${roleLabel(message)}: ${content}${toolCalls}`.trim();
    })
    .filter(Boolean)
    .join("\n\n");
}

function mapToolToResponses(tool) {
  if (!tool || typeof tool !== "object") {
    return tool;
  }

  if (tool.type === "function" && tool.function) {
    const mapped = {
      type: "function",
      name: tool.function.name,
      description: tool.function.description,
      parameters: tool.function.parameters
    };

    if (tool.function.strict != null) {
      mapped.strict = tool.function.strict;
    }

    return mapped;
  }

  return tool;
}

function mapResponseFormat(responseFormat) {
  if (!responseFormat || typeof responseFormat !== "object") {
    return undefined;
  }

  if (responseFormat.type === "json_object") {
    return { format: { type: "json_object" } };
  }

  if (responseFormat.type === "json_schema" && responseFormat.json_schema) {
    return {
      format: {
        type: "json_schema",
        name: responseFormat.json_schema.name,
        schema: responseFormat.json_schema.schema,
        strict: responseFormat.json_schema.strict
      }
    };
  }

  return undefined;
}

function chatCompletionToResponsesPayload(chatBody, options = {}) {
  const model = chatBody.model || options.defaultModel;
  const messages = Array.isArray(chatBody.messages) ? chatBody.messages : [];
  const instructions = messagesToInstructions(messages);
  const input = messagesToInput(messages) || normalizeContent(chatBody.prompt);

  const payload = {
    model,
    input,
    stream: Boolean(options.stream)
  };

  if (instructions) {
    payload.instructions = instructions;
  }

  if (chatBody.temperature != null) {
    payload.temperature = chatBody.temperature;
  }

  if (chatBody.top_p != null) {
    payload.top_p = chatBody.top_p;
  }

  const maxOutputTokens = chatBody.max_completion_tokens ?? chatBody.max_tokens;
  if (maxOutputTokens != null) {
    payload.max_output_tokens = maxOutputTokens;
  }

  if (chatBody.metadata != null) {
    payload.metadata = chatBody.metadata;
  }

  const text = mapResponseFormat(chatBody.response_format);
  if (text) {
    payload.text = text;
  }

  const forwardTools = options.forwardTools !== false;

  if (forwardTools && Array.isArray(chatBody.tools) && chatBody.tools.length > 0) {
    payload.tools = chatBody.tools.map(mapToolToResponses);
  }

  if (forwardTools && chatBody.tool_choice != null) {
    payload.tool_choice = chatBody.tool_choice;
  }

  return payload;
}

function extractTextFromContent(content) {
  if (content == null) {
    return "";
  }

  if (typeof content === "string") {
    return content;
  }

  if (Array.isArray(content)) {
    return content.map(extractTextFromContent).filter(Boolean).join("");
  }

  if (typeof content.output_text === "string") {
    return content.output_text;
  }

  if (content.output_text && typeof content.output_text.value === "string") {
    return content.output_text.value;
  }

  if (typeof content.text === "string") {
    return content.text;
  }

  if (content.text && typeof content.text.value === "string") {
    return content.text.value;
  }

  if (typeof content.value === "string") {
    return content.value;
  }

  if (typeof content.refusal === "string") {
    return content.refusal;
  }

  if (typeof content.content === "string") {
    return content.content;
  }

  if (Array.isArray(content.content)) {
    return extractTextFromContent(content.content);
  }

  return "";
}

function extractFunctionCallText(item) {
  if (!item || typeof item !== "object") {
    return "";
  }

  const looksLikeFunctionCall = item.type === "function_call" || item.name || item.arguments;
  if (!looksLikeFunctionCall) {
    return "";
  }

  const name = item.name || item.function?.name || "function";
  const args = typeof item.arguments === "string"
    ? item.arguments
    : JSON.stringify(item.arguments ?? item.function?.arguments ?? {});

  return `[function_call ${name}: ${args}]`;
}

function normalizeToolArguments(argumentsValue) {
  if (typeof argumentsValue === "string") {
    return argumentsValue;
  }

  if (argumentsValue == null) {
    return "{}";
  }

  return JSON.stringify(argumentsValue);
}

function itemToChatToolCall(item) {
  if (!item || typeof item !== "object") {
    return undefined;
  }

  const isFunctionCall = item.type === "function_call" || item.type === "tool_call" || item.function || (item.name && item.arguments != null);
  if (!isFunctionCall) {
    return undefined;
  }

  const name = item.name || item.function?.name;
  if (!name) {
    return undefined;
  }

  return {
    id: item.call_id || item.id || `call_${randomUUID().replace(/-/g, "")}`,
    type: "function",
    function: {
      name,
      arguments: normalizeToolArguments(item.arguments ?? item.function?.arguments)
    }
  };
}

function extractResponsesToolCalls(responseJson) {
  if (!responseJson || typeof responseJson !== "object") {
    return [];
  }

  const calls = [];

  if (Array.isArray(responseJson.output)) {
    for (const item of responseJson.output) {
      const direct = itemToChatToolCall(item);
      if (direct) {
        calls.push(direct);
      }

      if (Array.isArray(item.content)) {
        for (const contentItem of item.content) {
          const nested = itemToChatToolCall(contentItem);
          if (nested) {
            calls.push(nested);
          }
        }
      }
    }
  }

  if (responseJson.response) {
    calls.push(...extractResponsesToolCalls(responseJson.response));
  }

  return calls;
}

function collectFallbackText(value, results = []) {
  if (value == null) {
    return results;
  }

  if (typeof value === "string") {
    return results;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectFallbackText(item, results);
    }
    return results;
  }

  if (typeof value !== "object") {
    return results;
  }

  for (const [key, nested] of Object.entries(value)) {
    if (typeof nested === "string") {
      const lowerKey = key.toLowerCase();
      const usefulTextKey = ["answer", "content", "message", "output_text", "response", "text", "value"].includes(lowerKey);
      if (usefulTextKey && nested.trim()) {
        results.push(nested);
      }
      continue;
    }

    collectFallbackText(nested, results);
  }

  return results;
}

function extractResponsesText(responseJson) {
  if (!responseJson) {
    return "";
  }

  if (typeof responseJson === "string") {
    return responseJson;
  }

  if (typeof responseJson.output_text === "string") {
    return responseJson.output_text;
  }

  if (Array.isArray(responseJson.output)) {
    const outputText = responseJson.output
      .map((item) => extractTextFromContent(item.content ?? item) || extractFunctionCallText(item))
      .filter(Boolean)
      .join("");

    if (outputText) {
      return outputText;
    }
  }

  if (Array.isArray(responseJson.content)) {
    const contentText = extractTextFromContent(responseJson.content);
    if (contentText) {
      return contentText;
    }
  }

  if (responseJson.response) {
    const nestedText = extractResponsesText(responseJson.response);
    if (nestedText) {
      return nestedText;
    }
  }

  if (responseJson.data && !Array.isArray(responseJson.data)) {
    const nestedText = extractResponsesText(responseJson.data);
    if (nestedText) {
      return nestedText;
    }
  }

  if (Array.isArray(responseJson.choices)) {
    const choicesText = responseJson.choices
      .map((choice) => extractTextFromContent(choice.message?.content ?? choice.delta?.content ?? choice.text ?? ""))
      .filter(Boolean)
      .join("");

    if (choicesText) {
      return choicesText;
    }
  }

  const fallback = collectFallbackText(responseJson)
    .map((text) => text.trim())
    .filter(Boolean);

  return fallback[0] || "";
}

function mapUsage(usage) {
  if (!usage || typeof usage !== "object") {
    return undefined;
  }

  const promptTokens = usage.prompt_tokens ?? usage.input_tokens ?? 0;
  const completionTokens = usage.completion_tokens ?? usage.output_tokens ?? 0;

  return {
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    total_tokens: usage.total_tokens ?? promptTokens + completionTokens
  };
}

function toChatCompletionResponse({ model, text, responseJson, toolCalls = [] }) {
  const message = {
    role: "assistant",
    content: toolCalls.length > 0 ? text || null : text || ""
  };

  if (toolCalls.length > 0) {
    message.tool_calls = toolCalls;
  }

  return {
    id: responseJson?.id || `chatcmpl-${randomUUID()}`,
    object: "chat.completion",
    created: responseJson?.created ?? responseJson?.created_at ?? Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        message,
        finish_reason: toolCalls.length > 0 ? "tool_calls" : "stop"
      }
    ],
    usage: mapUsage(responseJson?.usage)
  };
}

function toChatCompletionChunk({ id, model, delta, finishReason = null }) {
  return {
    id,
    object: "chat.completion.chunk",
    created: Math.floor(Date.now() / 1000),
    model,
    choices: [
      {
        index: 0,
        delta,
        finish_reason: finishReason
      }
    ]
  };
}

function extractResponsesStreamDelta(eventJson) {
  if (!eventJson || typeof eventJson !== "object") {
    return "";
  }

  if (eventJson.type === "response.output_text.delta" && typeof eventJson.delta === "string") {
    return eventJson.delta;
  }

  if (eventJson.type === "response.refusal.delta" && typeof eventJson.delta === "string") {
    return eventJson.delta;
  }

  if (typeof eventJson.delta === "string") {
    return eventJson.delta;
  }

  if (eventJson.delta && typeof eventJson.delta.content === "string") {
    return eventJson.delta.content;
  }

  return "";
}

module.exports = {
  chatCompletionToResponsesPayload,
  extractResponsesStreamDelta,
  extractResponsesText,
  extractResponsesToolCalls,
  messagesToInput,
  messagesToInstructions,
  normalizeContent,
  toChatCompletionChunk,
  toChatCompletionResponse
};
