const invoke = window.__TAURI__?.core?.invoke;

const relayUrl = document.querySelector("#relayUrl");
const upstreamKey = document.querySelector("#upstreamKey");
const modelSelect = document.querySelector("#modelSelect");
const baseUrl = document.querySelector("#baseUrl");
const localKey = document.querySelector("#localKey");
const themeSwitch = document.querySelector("#themeSwitch");
const themeLabel = document.querySelector("#themeLabel");
const runSwitch = document.querySelector("#runSwitch");
const runLabel = document.querySelector("#runLabel");
const statusDot = document.querySelector("#statusDot");
const statusText = document.querySelector("#statusText");
const log = document.querySelector("#log");

let switching = false;
let switchingTheme = false;
const themeKey = "responses-proxy-theme";

function appendLog(message) {
  const stamp = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  log.textContent += `\n[${stamp}] ${message}`;
  log.scrollTop = log.scrollHeight;
}

function setStatus(message, mode = "idle") {
  statusText.textContent = message;
  statusDot.classList.toggle("ok", mode === "ok");
  statusDot.classList.toggle("err", mode === "error");
}

function setRunning(running) {
  switching = true;
  runSwitch.checked = running;
  runLabel.textContent = running ? "运行中" : "已停止";
  switching = false;
}

function applyTheme(theme) {
  const nextTheme = theme === "dark" ? "dark" : "light";
  document.documentElement.dataset.theme = nextTheme;
  switchingTheme = true;
  themeSwitch.checked = nextTheme === "dark";
  themeLabel.textContent = nextTheme === "dark" ? "黑夜" : "白天";
  switchingTheme = false;
}

function loadTheme() {
  const saved = localStorage.getItem(themeKey);
  applyTheme(saved || "light");
}

function selectedModel() {
  return modelSelect.value || modelSelect.dataset.current || "";
}

function setModels(models, current = "") {
  modelSelect.innerHTML = "";
  for (const model of models) {
    const option = document.createElement("option");
    option.value = model;
    option.textContent = model;
    modelSelect.appendChild(option);
  }

  if (current && models.includes(current)) {
    modelSelect.value = current;
  } else if (models.length > 0) {
    modelSelect.value = models[0];
  }
}

async function copyText(text, label) {
  await navigator.clipboard.writeText(text);
  appendLog(`${label}已复制。`);
}

async function loadConfig() {
  if (!invoke) {
    setStatus("Tauri 运行时不可用。", "error");
    return;
  }

  const config = await invoke("load_config");
  relayUrl.value = config.relayUrl || "";
  baseUrl.value = config.baseUrl || "http://127.0.0.1:8787/v1";
  localKey.value = config.localApiKey || "";
  modelSelect.dataset.current = config.model || "";
  if (config.model) {
    setModels([config.model], config.model);
  }
  upstreamKey.placeholder = config.hasUpstreamKey ? "已保存；留空则保留" : "";
  setRunning(Boolean(config.running));
  setStatus("就绪。", "ok");
}

async function loadModels() {
  setStatus("正在获取模型...");
  const models = await invoke("load_models", {
    input: {
      relayUrl: relayUrl.value,
      upstreamApiKey: upstreamKey.value
    }
  });

  setModels(models, selectedModel());
  appendLog(`已获取 ${models.length} 个模型。`);
  setStatus("模型已更新。", "ok");
}

async function startProxy() {
  setStatus("正在启动代理...");
  await invoke("start_proxy", {
    input: {
      relayUrl: relayUrl.value,
      upstreamApiKey: upstreamKey.value,
      model: selectedModel(),
      localApiKey: localKey.value
    }
  });
  upstreamKey.value = "";
  setRunning(true);
  appendLog("代理已启动。");
  setStatus("代理运行中。", "ok");
}

async function stopProxy() {
  setStatus("正在停止代理...");
  await invoke("stop_proxy");
  setRunning(false);
  appendLog("代理已停止。");
  setStatus("代理已停止。");
}

document.querySelector("#loadModels").addEventListener("click", async () => {
  try {
    await loadModels();
  } catch (error) {
    appendLog(`获取模型失败：${error}`);
    setStatus("获取模型失败。", "error");
  }
});

document.querySelector("#copyBase").addEventListener("click", () => {
  copyText(baseUrl.value, "接口地址").catch((error) => appendLog(`复制失败：${error}`));
});

document.querySelector("#copyKey").addEventListener("click", () => {
  copyText(localKey.value, "转发密钥").catch((error) => appendLog(`复制失败：${error}`));
});

document.querySelector("#resetKey").addEventListener("click", async () => {
  try {
    localKey.value = await invoke("reset_local_key");
    appendLog("转发密钥已重置。");
  } catch (error) {
    appendLog(`重置密钥失败：${error}`);
  }
});

themeSwitch.addEventListener("change", () => {
  if (switchingTheme) {
    return;
  }

  const theme = themeSwitch.checked ? "dark" : "light";
  localStorage.setItem(themeKey, theme);
  applyTheme(theme);
});

runSwitch.addEventListener("change", async () => {
  if (switching) {
    return;
  }

  try {
    if (runSwitch.checked) {
      await startProxy();
    } else {
      await stopProxy();
    }
  } catch (error) {
    appendLog(`代理操作失败：${error}`);
    setStatus(String(error), "error");
    setRunning(!runSwitch.checked);
  }
});

loadTheme();
loadConfig().catch((error) => {
  appendLog(`加载配置失败：${error}`);
  setStatus("加载配置失败。", "error");
});
