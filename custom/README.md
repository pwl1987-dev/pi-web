# Pi Web 私有定制层

这部分是面向本机部署的可回滚定制层。Pi Web 核心保持上游兼容；模型、凭据、会话和
`~/.pi/agent/settings.json` 仍由 Pi 自己管理。

## 目录

- `pi-package/`：可通过 `pi install ./custom/pi-package` 安装的扩展包。
- `presets/`：无密钥的模型与推理预设，供人工核对后合并到运行时设置。
- `manifests/`：定制包来源与版本锁定记录，不保存凭据。
- `policies/`：质量与证据要求的可读版本。
- `orchestration/`：Pi、MCode、ZCode 与 Codex 的最小任务交接和验收协议。
- `pi-package/bin/aios-gate.mjs`：固定命令、完整 diff 和证据包门禁，不执行 commit、push 或 PR。
- `tests/`：只验证定制层自身格式的快速检查。
- `../scripts/custom/install.mjs`：检查或显式安装定制包；默认只检查，不写入运行时。
- `../scripts/custom/compatibility-audit.mjs`：只读探测本机 Pi RPC 和 Codex review 入口。
- `../scripts/custom/orchestration-pilot.mjs`：在临时 Git 仓库中验证任务包、隔离 worktree 和证据包，不调用模型。
- `../scripts/custom/aios-gate.mjs`：运行定制包中的 AIOS 门禁脚本。
- `../scripts/custom/upstream-audit.mjs`：检查上游基线、远程跟踪引用和定制路径冲突；默认不抓取上游。

## 安装

先在仓库根目录执行：

```bash
node scripts/custom/install.mjs --check
node scripts/custom/install.mjs --apply
```

`--apply` 只调用 Pi 官方 `install` 命令安装本目录的包，不修改 API key、会话或模型
凭据。若只想安装到当前项目，使用 `--project`；默认目标是全局 Pi agent 目录。

安装后新建的会话会加载 `pi-quality` 扩展。已有正在运行的 Pi Web 进程不会被脚本重启。

## AIOS 门禁

在 AIOS 仓库根目录保存 `.aios/gate.json`，内容可从
`custom/orchestration/aios-gate.example.json` 复制后按仓库实际入口调整。
门禁命令使用参数数组和 `shell: false`，检查命令只在当前 worktree 执行。

```bash
node /path/to/pi-web/scripts/custom/aios-gate.mjs --repo /path/to/AIOS --stage all --full
```

Pi 会话中可使用 `/aios all`、`/aios test`、`/aios lint`、`/aios diff`、
`/aios bughunter`、`/aios security-review`、`/aios advisor`、
`/aios code-review` 和 `/aios review-input`。审查阶段只生成绑定到固定
工作树和 diff 的输入包，供对应 reviewer 独立复核。证据默认写入系统临时目录的
`<tmp>/aios-gate/<task-id>/`；需要留档时可显式传入 `--evidence`。
门禁不会自动提交、推送或创建 PR。发布动作必须读取固定证据并由单独的发布适配器处理。

## 设计约束

- 扩展必须同时适用于 Pi CLI 和 Pi Web。
- 质量检查只提供证据快照和完成约束，不代替测试，也不把静态检查冒充运行时通过。
- 预设不包含 API key、OAuth token、代理地址或会话内容。
- 上游同步先做隔离检查；不使用 `git reset --hard upstream/main`。
