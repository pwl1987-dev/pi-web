# 本地多代理编排协议（最小版）

这份协议只定义任务交接和验收证据，不实现第二套通用任务管理器。任务状态、变更和审查结果应回到 Git 与任务目录中；聊天记录、桌面应用状态和代理自报不能作为唯一事实来源。

## 目标

- 让 Pi、MCode、ZCode 负责执行，让 Codex 独立审查。
- 每个执行任务使用独立 Git worktree，避免执行者污染主 checkout。
- 先运行确定性检查，再决定是否消耗 Codex 审查 Token。
- 审查绑定到固定 diff 和检查结果；通过后只生成本地提交候选，不自动推送或合并。

## 任务包

每个任务包至少包含以下字段。`task.json` 可以由外部控制器生成，执行者只读取它，不修改验收标准。

```json
{
  "taskId": "20261105-example-001",
  "repository": "/absolute/path/to/repository",
  "worktree": "/absolute/path/to/worktree",
  "baseRef": "main",
  "executor": "pi",
  "objective": "一句话目标",
  "scope": ["允许修改的路径或目录"],
  "acceptance": ["可观察的验收条件"],
  "checks": ["npm test", "npm run lint"],
  "reviewRounds": 2
}
```

## 交付证据

执行者应写入任务目录，而不是只在聊天中报告：

- `diff.patch`：固定快照的补丁；
- `checks.json`：命令、退出码、摘要和时间；
- `report.md`：执行者说明，属于证据，不是验收决定；
- `tree.json`：变更文件、文件哈希和 worktree 状态；
- `review.md`：Codex 独立审查结果。

Codex 审查时必须重新读取 worktree、diff 和检查结果。执行者的“已完成”不能替代审查。若审查失败，生成明确的返工清单；达到 `reviewRounds` 后转人工处理。

## 适配器状态

| 执行器 | 当前结论 | 第一版接入方式 |
| --- | --- | --- |
| Pi | 已验证有 `--mode rpc` 和 JSONL 命令协议 | 子进程 RPC；等待 `agent_settled` 后收集证据 |
| Codex | 已验证有 `codex exec review` 非交互入口 | 独立 reviewer；输入固定 diff 和检查结果 |
| MCode | 本机应用存在且正在运行；未证明有稳定 CLI/RPC | 先写入任务文件，再通过桌面适配器启动/提交；结果必须落盘 |
| ZCode | 本机应用已安装；未证明有稳定 CLI/RPC | 同 MCode；UI 仅作薄适配层，不作为验收证据 |

## 状态机

```text
PROPOSED -> APPROVED -> EXECUTING -> CHECKING -> REVIEWING
                                      |             |
                                      |             +-> ACCEPTED -> COMMIT_CANDIDATE
                                      |             +-> REWORK -> EXECUTING
                                      +-> BLOCKED
```

`COMMIT_CANDIDATE` 只表示本地可提交。远程 push、合并和发布需要单独确认。

## AIOS 固定门禁

`aios-gate` 是执行器和 reviewer 之间的确定性边界。它读取仓库中的 gate 配置，
使用参数数组启动检查命令，禁止 shell 字符串和任务文本拼接命令。默认阶段为
`preflight`、`test`、`lint`、`diff` 和 `review-input`，生成 `preflight.json`、
`checks.json`、`diff.patch`、`tree.json`、`review-input.md` 和 `summary.json`。

门禁同时收集已跟踪和未跟踪文件。`git diff HEAD` 本身不包含未跟踪文件，不能单独作为
审查输入。`tree.json` 的哈希必须与 reviewer 读取的工作树一致，之后才能进入
`COMMIT_CANDIDATE`。

`bughunter`、`security-review`、`advisor` 和 `code-review` 可作为 `aios-gate` 的阶段名，
使用门禁生成的固定输入包。
前两者发现 P0/P1 时阻塞，advisor 默认只提供建议，code-review 重新读取工作树、diff、
检查结果和验收条件。门禁脚本不执行 commit、push 或 PR，发布适配器必须单独实现并再次
核对仓库、远端、分支和工作树哈希。

## Token 规则

1. 先做 worktree、路径范围和确定性检查，不通过时不调用 Codex。
2. 发送给 reviewer 的内容只包含任务目标、验收条件、diff、检查摘要和相关文件。
3. 默认最多两轮返工；重复失败时停止自动循环。
4. 低风险、纯文档或机械变更可只做确定性检查，不强制多代理审查。

## 事实边界

本协议借鉴 AWO 的隔离与证据思路、Orbit 的任务生命周期，以及 Pi 的官方 RPC 能力；它不是对这些项目的直接复制，也不假设 MCode/ZCode 已提供公共编程接口。
