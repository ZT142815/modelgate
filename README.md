# ModelGate v1.0 · 本地桌面端与 Web 全协议 AI 网关

专为 **OpenAI Codex / `codex app-server`** (`/v1/responses`)、**Claude Code** (`/v1/messages` & `/v1/messages/count_tokens`) 及通用 OpenAI 客户端 (`/v1/chat/completions`) 打造的本地桌面网关（Electron + Node.js/TypeScript + SQLite + React 18）。

## 核心特性

1. **12 路全协议双向流式互通（3 入口 × 4 出口）**
   - 任意上游协议（`OpenAI Responses`、`OpenAI Chat / OneAPI / NewAPI 中转`、`Google Gemini v1beta 原生`、`Anthropic Messages`）均通过 Canonical IR 状态机实时流式互转，无缝供给 Codex 与 Claude Code 使用。
   - 内置 Gemini 3/4 多轮工具调用 `thought_signature` 自动缓存回填、Codex `custom_tool_call` (`apply_patch`) 自由补丁双向解包、工具调用参数增量流式透传（`tool_call_start / delta / done`）以及多模态图片与 JSON Schema 清洗。
2. **五维精准 Token 计量与官方模型单价额度熔断**
   - 自动抹平 OpenAI / Gemini / Anthropic 缓存计量口径差异，按「非缓存输入 / 缓存读取 / 缓存写入 / 可见输出 / 思考推理」五维独立核算。
   - 按**供应商独立建账**，严格依据**官方公开模型单价**（含 `>200K` 长上下文 `2.0x` 输入 / `1.5x` 输出阶梯倍率）实时扣减额度；当 `已用官方价金额 >= 设定总额度` 时自动停用该供应商并零中断切往下一优先级渠道。
   - 内置 **官方 Token 与额度试算器**（`/admin/calculate`）与 **SQLite 日志无损归档裁剪**（超出 `max_log_records` 的旧日志自动将消耗金额结转入供应商 `initial_spent_usd` 基线）。
3. **生产级高可用与客户端无痕接管**
   - **一键接管与退出无痕还原**：一键原子备份并接管 `~/.codex/config.toml`（直连 Bearer 头，免配环境变量）与 `~/.claude/settings.json`，软件退出时按字节级原样恢复原配置。
   - **OAuth2 PKCE (S256) 本地回调与静默续期**：内置 `/admin/oauth/start` 与 `/admin/oauth/callback`，到期前 5 分钟自动通过 `refresh_token` 静默换新。
   - **流式防假死与中断止损**：支持可配置的**首包假死超时自动切流**（默认 15s）、深度推理期间 **SSE 保活心跳**（`: modelgate-keepalive`）以及客户端 `Esc / Ctrl+C` 断开时毫秒级透传 `AbortController` 掐断上游连接并按 **HTTP 499** 结算已生成止损 Token。
   - **自定义网关监听地址与端口热重载**：支持在「设置」中修改 `Bind Host`、`Port` 与 `Public Base URL`，带端口冲突预检与热切换。

## 目录结构

```text
modelgate/
├── electron/               # Electron 桌面端主进程、系统托盘与退出自动还原钩子
│   ├── main.cjs
│   └── preload.cjs
├── server/                 # Node.js + TypeScript 核心网关与 SQLite 账本引擎
│   ├── index.ts            # HTTP/SSE 网关主入口、热重载监听、中断透传与容灾调度
│   ├── adminApi.ts         # 管理控制台 REST API、算价接口、OAuth2 与客户端接管接口
│   ├── upstream.ts         # 首包超时守卫、SSE 保活心跳、499 止损与协议流式分发
│   ├── db.ts               # SQLite 持久化、五维账本聚合、额度熔断与无损日志归档
│   ├── usage.ts            # 各厂商缓存口径归一、CJK/Base64 估算与 >200K 官方阶梯算价
│   ├── router.ts           # 模型路由映射、通配符匹配、30s 冷却避让与并发防超额锁
│   ├── oauthManager.ts     # OAuth2 PKCE (S256) 会话与 Refresh Token 到期前 5 分钟静默续期
│   ├── clientTakeover.ts   # ~/.codex/config.toml 与 ~/.claude/settings.json 原子备份与还原
│   ├── signatureCache.ts   # Gemini thought_signature 多轮工具调用签名缓存
│   └── protocols/          # 12 路双向流式协议转换器 (responses / anthropic / chat / gemini)
├── web/                    # React 18 + Vite 桌面与网页统一控制台 (Graphite on Paper 设计规范)
├── tests/
│   └── e2e.test.ts         # 覆盖全部 17 项核心跨协议、算价熔断与生产闭环的自动化端到端测试
└── standalone-preview/     # 单文件离线可交互控制台预览 (modelgate-live-preview.html)
```

## 快速启动

环境要求：**Node.js >= 18**（推荐 Node.js 20 / 22 LTS）。

```bash
# 1. 安装依赖
npm install

# 2. 编译后端网关与前端控制台
npm run build

# 3a. 启动 Electron 桌面客户端（含窗口 + 系统托盘 + 退出自动还原配置）
npm run desktop

# 3b. 或以纯本地网关服务模式启动（浏览器打开 http://127.0.0.1:8787）
npm start
```

## 运行全量 17 项端到端闭环自测

```bash
npm run test:e2e
```
