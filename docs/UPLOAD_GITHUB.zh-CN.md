# 上传到 GitHub

上传前先确认 `config.local.json` 没有被加入暂存区。这个文件保存你的真实上游地址和密钥，已经在 `.gitignore` 中忽略。

## 首次上传

```powershell
git init
git add .
git status
git commit -m "Initial commit"
git branch -M main
git remote add origin https://github.com/<your-name>/<your-repo>.git
git push -u origin main
```

## 推荐检查

```powershell
npm.cmd ci
npm.cmd test
```

构建桌面安装包：

```powershell
npm.cmd run tauri:build
```

## 不要上传

- `config.local.json`
- `.env`
- `node_modules/`
- `src-tauri/target/`
- `rustc-*`
- `channel-rust-*.toml`
- 本地生成的安装包和调试日志
