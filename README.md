# SharedChat Responses Proxy

一个本地 OpenAI Compatible 代理：接收 `/v1/chat/completions` 请求，转发到只支持 `/v1/responses` 的上游中转接口，并把返回结果转换回常见客户端能识别的 Chat Completions 格式。

适合这类场景：上游接口在 Codex 中可以用 Responses 协议调用，但其他 OpenAI Compatible 应用直接调用 `/v1/chat/completions` 会遇到 `403`、空回复或协议不兼容。

## 功能

- Tauri 桌面客户端，中文界面，支持白天/黑夜皮肤。
- 启动/停止代理使用滑块控制。
- 点击窗口关闭按钮时最小化到系统托盘，不会直接结束程序。
- 托盘左键恢复窗口，右键菜单可选择“退出”并彻底关闭后台代理。
- 自动从上游地址推导 `/v1/models`，用户手动选择模型。
- 自动生成本地转发密钥，可一键重置。
- 提供 OpenAI Compatible Base URL：`http://127.0.0.1:8787/v1`。
- 支持 `/v1/models` 和 `/v1/chat/completions`。
- 支持把 Chat Completions `tools` 转发给 Responses 上游。
- 支持把 Responses `function_call` 转换为 Chat Completions `tool_calls`。
- 支持非流式上游，并为下游流式客户端模拟 SSE 输出。

## 使用方式

下载或构建桌面应用后，打开 `Responses Proxy`：

1. 填入上游地址，支持填中转站根地址、`/v1`、`/v1/responses` 或 `/v1/models`。
2. 填入上游密钥。
3. 点击“获取模型”，选择一个模型。
4. 复制“OpenAI 兼容接口地址”和“本地转发密钥”。
5. 打开右上角启动滑块。

点窗口右上角关闭按钮时，程序会隐藏到系统托盘并继续运行。需要彻底退出时，在托盘图标上右键选择“退出”。

在其他软件中选择 OpenAI Compatible / Chat Completions：

```text
Base URL: http://127.0.0.1:8787/v1
API Key: 桌面应用里显示的本地转发密钥
Model: 桌面应用中选择的模型
```

## 开发环境

需要：

- Node.js 18+
- Rust/Cargo
- Tauri Windows 构建依赖

安装依赖：

```powershell
npm.cmd install
```

开发运行：

```powershell
npm.cmd run tauri:dev
```

构建 Windows exe、MSI、NSIS 安装包：

```powershell
npm.cmd run tauri:build
```

当前 Tauri 壳会启动本机 `node.exe` 来运行代理核心，因此安装后的电脑需要能在 PATH 中找到 Node.js。后续可以把 Node 作为 sidecar 打包进去，或把代理核心迁移到 Rust。

## 配置

桌面客户端会把本地配置保存为 `config.local.json`。这个文件包含真实上游地址和密钥，已经被 `.gitignore` 忽略，不要上传到 GitHub。

可以参考 [config.example.json](config.example.json)：

```json
{
  "upstreamResponsesUrl": "https://relay.example.com/v1/responses",
  "upstreamModelsUrl": "https://relay.example.com/v1/models",
  "defaultModel": "your-model-name",
  "upstreamApiKey": "sk-your-upstream-key",
  "localApiKey": "sk-local-change-me",
  "upstreamStream": false,
  "upstreamHeaders": {},
  "port": 8787
}
```

也可以使用环境变量启动纯 Node 代理：

| 变量 | 说明 |
| --- | --- |
| `UPSTREAM_RESPONSES_URL` | 上游 Responses 地址，例如 `https://relay.example.com/v1/responses`。 |
| `UPSTREAM_MODELS_URL` | 上游 Models 地址。 |
| `UPSTREAM_BASE_URL` | 上游 `/v1` 根地址，可自动推导 responses/models。 |
| `SHAREDCHAT_API_KEY` | 上游密钥，也兼容 `UPSTREAM_API_KEY` / `OPENAI_API_KEY`。 |
| `DEFAULT_MODEL` | 默认模型。 |
| `LOCAL_API_KEY` | 本地转发密钥。 |
| `PORT` | 本地端口，默认 `8787`。 |
| `UPSTREAM_STREAM` | 是否请求上游流式响应，默认 `false`。 |
| `UPSTREAM_HEADERS_JSON` | 额外上游请求头 JSON。 |

## 命令行代理

```powershell
$env:UPSTREAM_RESPONSES_URL="https://your-relay.example/v1/responses"
$env:UPSTREAM_MODELS_URL="https://your-relay.example/v1/models"
$env:SHAREDCHAT_API_KEY="sk-your-upstream-key"
$env:DEFAULT_MODEL="your-model-name"
npm.cmd start
```

## 测试

```powershell
npm.cmd test
```

测试 `/v1/models`：

```powershell
curl.exe http://127.0.0.1:8787/v1/models
```

测试 `/v1/chat/completions`：

```powershell
curl.exe http://127.0.0.1:8787/v1/chat/completions `
  -H "Content-Type: application/json" `
  -H "Authorization: Bearer sk-local-change-me" `
  -d "{\"model\":\"your-model-name\",\"messages\":[{\"role\":\"user\",\"content\":\"hello\"}],\"stream\":false}"
```

## 目录结构

```text
src/                 Node 代理核心
test/                转换逻辑测试
tauri-ui/            Tauri 桌面前端
src-tauri/           Rust + Tauri 桌面壳
public/              旧版浏览器配置页
docs/                项目说明文档
```

## 上传 GitHub

见 [docs/UPLOAD_GITHUB.zh-CN.md](docs/UPLOAD_GITHUB.zh-CN.md)。

## 安全说明

- 不要提交 `config.local.json`、`.env` 或任何真实密钥。
- 本地转发密钥只用于保护 `127.0.0.1` 上的代理接口，不等同于上游密钥。
- 如果上游中转站按客户端指纹或策略阻止非 Codex 请求，本项目不能保证绕过该策略。

## License

MIT
