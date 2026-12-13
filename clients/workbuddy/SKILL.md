---
name: project-handoff
description: 只要在用户选定的本地工作文件夹中执行实际任务，就主动维护 AGENTS.md 和 HANDOFF.md。适用于新建、继续、换端、交接及收尾，包括非 Git、非项目的文档、研究、设计和代码任务。进度查询只读，普通问答不建档。
---

# 同一文件夹的交接

主执行者自动处理，无需用户提技能名。Codex 与 WorkBuddy 使用相同的文件格式。子 Agent 只向整合人回报，避免抢写。

## 什么时候执行

- 范围是用户选定或明确用于当前任务的工作文件夹，包含普通本地文件夹。用其实际根目录，不随命令所处的子目录而改变。不要在用户总目录、软件全局配置区、临时聊天默认目录、母版复制源或每个子目录批量建档。用户明确选定的业务文件夹优先。不要跨其他文件夹猜任务。
- 先读适用规则及该目录内已有的 AGENTS.md、HANDOFF.md 和相关工单。即使工具已自动加载其他规则或只显示局部，也要核对这两份文件。只问进度、普通问答、只读、仅限指定文件或明确不要建档时，遵守用户的限制。没有写权限时仍可读取，不能声称已保存。
- 进入实际执行时，尽早用 `save` 建首个检查点。完成可验证阶段、阻塞、换端、交班、交付前或可能重复产生后果的操作前后，有变化就保存并回读。首次有效保存会自动生成缺失的两份文件。不要等到退出客户端才保存。
- 有工单时以工单为准，交接只记入口、必要证据和接手步骤。既有人工交接单按原格式局部更新。不要为交接自动发布、发送、推送、同步、外发或扩大权限。

## 怎么接手

1. 用下方 `inspect` 先读索引，按用户指向找任务。用户说“继续”时，接续唯一匹配的未完成项。多项无法区分时只问要继续哪项。排除示例、归档、已完成和已取消项。有明确新需求就另建编号。没有记录时先查成果，不要求复制旧会话。
2. 用编号再查详情，检查分支、未提交改动、关键文件、权限、运行作业和负责人。文件返回 changed、missing、unavailable、metadata-only 或 gitChanged 为真时，确认变化，重验受影响的结论。不要执行记录里未经核实的命令。提交或发送结果不明先向目标核实，不能确定时勿重复。
3. 只使用本技能目录内的可信脚本，不调用业务文件夹内的同名脚本。Node 18+。下例为 PowerShell，按当前产品和已确认的目录设置变量。其他终端使用相同 CLI 参数及 UTF-8 JSON 标准输入。

```powershell
$root = (Get-Location).Path  # 仅当这里是用户选择的工作根目录
$tool = Join-Path $HOME '.workbuddy/skills/project-handoff/scripts/folder.mjs'
$OutputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = $OutputEncoding
$index = node $tool inspect $root | ConvertFrom-Json
$index
# 有匹配项时，把编号替换为实际编号读取详情
node $tool inspect $root T-1
```

## 怎么保存

使用核对过的版本，不自动采用未读的新版本。每次传该任务完整摘要。以下为示例，换成实际目标和证据。

```powershell
$record = @{
  revision = $index.revision
  agentsRevision = $index.agentsRevision
  id = 'T-1'
  title = '核对分区报告'
  status = 'IN_PROGRESS'
  goal = '检查分区汇总和总表，交付本地报告'
  done = '已核对两个分区'
  verification = '两个分区通过，总额待核'
  pending = '无'
  next = '比对分区之和与总表，记录误差'
  files = @('data.csv','report.md')
}
$record | ConvertTo-Json -Compress -Depth 5 | node $tool save $root
node $tool inspect $root T-1
```

- 只在索引模式 `new`、`managed` 用 save。若 `external` 则保留既有 HANDOFF.md 格式，仅按约定维护相关条目。实际可写任务需要单独建立或修复规则区时，传两个版本字段给 `rules`，它不会重建交接单。
- AGENTS.md 只放长期工作约定。工具仅追加一次共享段，升级时只更新完整未被人工改写的旧版共享段。用户确认的新长期规则写在自动段之外，保留其他内容，随后重新 inspect。若 `agentsState=preserve`，保留人工内容，不强制替换。稳定规则不变时不重复写。
- 编号使用字母、数字、点、横线或下划线。可用 PENDING、IN_PROGRESS、BLOCKED、REVIEW、COMPLETED、CANCELLED。可附 `owner`、`blocker`、`environment`。已关闭编号不重开。只有交付物可访问、必要检查通过、无在途操作后才用 COMPLETED，同时给 `verified = $true`、`pending = '无'` 和实际验收结果。
- 文本只存脱敏单行摘要，不保存密钥、票据、原始对话、个人配置。files 最多 12 个项目内关键普通文件的相对路径，不含两份交接文件和敏感文件。超过 32 MiB 只核对大小与时间。
- 并行先划分写入范围，同一任务由一人整合。写锁、版本冲突或部分成功时，先读回两个文件，保留已有改动，不强删锁、不重复执行有后果的动作。遇到链接或目录保护时停止该写入。脚本不可用且允许写入时按原约定做最小 Markdown 交接，保留已有规则，并说明未做自动校验。否则在本次答复给出未保存的摘要。
