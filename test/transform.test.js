const assert = require("node:assert/strict");
const test = require("node:test");
const {
  chatCompletionToResponsesPayload,
  extractResponsesStreamDelta,
  extractResponsesText,
  extractResponsesToolCalls,
  messagesToInput,
  messagesToInstructions,
  toChatCompletionResponse
} = require("../src/transform");

test("messagesToInstructions collects system and developer messages", () => {
  const instructions = messagesToInstructions([
    { role: "system", content: "Be brief." },
    { role: "developer", content: "Answer in Chinese." },
    { role: "user", content: "hello" }
  ]);

  assert.equal(instructions, "Be brief.\n\nAnswer in Chinese.");
});

test("messagesToInput converts chat messages to a role transcript", () => {
  const input = messagesToInput([
    { role: "system", content: "ignored" },
    { role: "user", content: "hello" },
    { role: "assistant", content: "hi" },
    { role: "tool", tool_call_id: "call_1", content: "tool result" }
  ]);

  assert.equal(input, "User: hello\n\nAssistant: hi\n\nTool (call_1): tool result");
});

test("chatCompletionToResponsesPayload maps common fields", () => {
  const payload = chatCompletionToResponsesPayload({
    model: "codex-like-model",
    messages: [
      { role: "system", content: "Be helpful." },
      { role: "user", content: "Say hi." }
    ],
    max_tokens: 128,
    temperature: 0.2,
    stream: true
  }, { stream: false });

  assert.deepEqual(payload, {
    model: "codex-like-model",
    input: "User: Say hi.",
    stream: false,
    instructions: "Be helpful.",
    temperature: 0.2,
    max_output_tokens: 128
  });
});

test("chatCompletionToResponsesPayload forwards tools by default", () => {
  const payload = chatCompletionToResponsesPayload({
    model: "codex-like-model",
    messages: [{ role: "user", content: "hello" }],
    tools: [
      {
        type: "function",
        function: {
          name: "current_status",
          parameters: { type: "object" }
        }
      }
    ],
    tool_choice: "auto"
  });

  assert.equal(payload.tools[0].name, "current_status");
  assert.equal(payload.tool_choice, "auto");
});

test("chatCompletionToResponsesPayload can strip tools explicitly", () => {
  const payload = chatCompletionToResponsesPayload({
    model: "codex-like-model",
    messages: [{ role: "user", content: "hello" }],
    tools: [
      {
        type: "function",
        function: {
          name: "current_status",
          parameters: { type: "object" }
        }
      }
    ],
    tool_choice: "auto"
  }, { forwardTools: false });

  assert.equal(payload.tools, undefined);
  assert.equal(payload.tool_choice, undefined);
});

test("extractResponsesText reads output_text", () => {
  assert.equal(extractResponsesText({ output_text: "hello" }), "hello");
});

test("extractResponsesText reads nested Responses output content", () => {
  const text = extractResponsesText({
    output: [
      {
        type: "message",
        content: [
          { type: "output_text", text: "hello " },
          { type: "output_text", text: "world" }
        ]
      }
    ]
  });

  assert.equal(text, "hello world");
});

test("extractResponsesText reads text value wrappers", () => {
  const text = extractResponsesText({
    output: [
      {
        type: "message",
        content: [
          { type: "output_text", text: { value: "wrapped text" } }
        ]
      }
    ]
  });

  assert.equal(text, "wrapped text");
});

test("extractResponsesText falls back to nested response wrappers", () => {
  assert.equal(
    extractResponsesText({ response: { message: { content: "nested answer" } } }),
    "nested answer"
  );
});

test("extractResponsesText reports function calls instead of empty content", () => {
  assert.equal(
    extractResponsesText({ output: [{ type: "function_call", name: "lookup", arguments: "{\"q\":\"x\"}" }] }),
    "[function_call lookup: {\"q\":\"x\"}]"
  );
});

test("extractResponsesToolCalls converts Responses function calls", () => {
  assert.deepEqual(
    extractResponsesToolCalls({
      output: [
        {
          type: "function_call",
          call_id: "call_1",
          name: "current_status",
          arguments: "{\"action\":\"get\"}"
        }
      ]
    }),
    [
      {
        id: "call_1",
        type: "function",
        function: {
          name: "current_status",
          arguments: "{\"action\":\"get\"}"
        }
      }
    ]
  );
});

test("toChatCompletionResponse returns OpenAI-compatible shape", () => {
  const response = toChatCompletionResponse({
    model: "m",
    text: "ok",
    responseJson: {
      id: "resp_1",
      created_at: 123,
      usage: { input_tokens: 2, output_tokens: 3, total_tokens: 5 }
    }
  });

  assert.equal(response.id, "resp_1");
  assert.equal(response.object, "chat.completion");
  assert.equal(response.choices[0].message.content, "ok");
  assert.deepEqual(response.usage, {
    prompt_tokens: 2,
    completion_tokens: 3,
    total_tokens: 5
  });
});

test("toChatCompletionResponse returns tool_calls shape", () => {
  const response = toChatCompletionResponse({
    model: "m",
    text: "",
    responseJson: { id: "resp_tool" },
    toolCalls: [
      {
        id: "call_1",
        type: "function",
        function: {
          name: "current_status",
          arguments: "{}"
        }
      }
    ]
  });

  assert.equal(response.choices[0].finish_reason, "tool_calls");
  assert.equal(response.choices[0].message.content, null);
  assert.equal(response.choices[0].message.tool_calls[0].function.name, "current_status");
});

test("extractResponsesStreamDelta reads Responses text deltas", () => {
  assert.equal(
    extractResponsesStreamDelta({ type: "response.output_text.delta", delta: "hi" }),
    "hi"
  );
});
