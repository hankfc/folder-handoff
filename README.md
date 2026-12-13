# Codex 与 WorkBuddy 的文件夹交接

把交接规则和脚本安装到当前电脑的用户目录。两端在同一个工作文件夹里读取 `AGENTS.md` 和 `HANDOFF.md`，能够按编号续接任务。安装器只使用 Node.js 内置模块，不联网，不上传文件，不迁移账号和会话，不自动信任钩子。

## 新电脑第一次使用

1. 安装需要使用的客户端并登录。WorkBuddy 请先在目标个人空间开一次本地任务，让它创建自己的配置。准备 [Node.js LTS](https://nodejs.org/)，本工具最低要求 Node.js 18。安装前保存进行中的工作。
2. 在新电脑解压整个 ZIP，或克隆你自己的私有仓库。把工具放在独立目录，业务文件放在别处。
3. 让新电脑的 Codex 在该目录执行下面这段指令，或者直接使用终端命令。

> 请阅读 README.md 和 install.mjs，先核对将要修改的配置。用本机 Node 运行 plan，确认没有冲突后执行 install 和 verify。保留现有设置，不读取或导入其他设备的登录凭据，不代我信任钩子。只装本机交接机制，不处理业务项目。

在解压后能看到 `install.mjs` 的目录打开 PowerShell 或终端，按顺序运行。先看预览，确认目标是本人的客户端。出现错误时先处理提示。

```sh
node install.mjs plan
node install.mjs install
node install.mjs verify
```

4. 在 Codex 的「设置 → Hooks」或 CLI 的 `/hooks` 里检查 `UserPromptSubmit`。核对命令指向本机用户技能目录下的 `project-handoff/scripts/handoff.mjs hook`，再由本人决定信任。[Codex 钩子审阅说明](https://learn.chatgpt.com/docs/hooks)
5. 两端开新会话。WorkBuddy 若未刷新，保存工作后重启。先用无敏感数据的普通文件夹做下面的试验。

### 只装一端或遇到冲突

给 plan、install 和 verify 都追加同一组参数即可。

| 参数 | 适用情况 |
| --- | --- |
| `--codex-only` | 只装 Codex，不依赖 WorkBuddy |
| `--workbuddy-only` | 只装 WorkBuddy，含代码模式用户规则 |
| `--no-hook` | 只安装核心规则和技能，不注册或删除钩子 |
| `--wb-profile=个人空间目录名` | 多个个人空间时，指定新电脑 `~/.workbuddy/` 下的一个 `user…personal` 目录，仅填目录名 |

使用默认用户目录。自定义配置路径、同名手改技能、非空的 Codex 全局覆盖规则或无法识别的个人空间会提示核对。不要用管理员权限强行覆盖。选择个人空间时优先使用该空间的 SOUL.md，没有个人空间子目录时兼容已有的顶层 SOUL.md。

## 用 GitHub 分发与升级

建议创建空的私有仓库，例如 `folder-handoff`。只把本工具目录中的 README、install.mjs、规则、客户端模板、脚本、测试及 Git 配置文件放入仓库。不要提交业务目录、工具的完整配置目录、个人记忆、备份、令牌或真实项目交接单。[GitHub 建仓说明](https://docs.github.com/zh/repositories/creating-and-managing-repositories/quickstart-for-repositories)

- 新电脑可选「Code → Download ZIP」，或用 Git 克隆这个私有仓库。两种方式都需要本机安装。[下载源码存档](https://docs.github.com/zh/repositories/working-with-files/using-files/downloading-source-code-archives)
- 使用克隆的电脑在工具仓库中执行 `git pull --ff-only`。先看变化，再运行上面的三条命令。使用 ZIP 的电脑重新下载并解压到新目录，再执行相同安装步骤。
- 第一次接管已安装同版组件的电脑时，安装器会登记文件摘要。以后只升级受管且未被手工修改的组件。仅下载新版不会自动替换已安装文件。
- 若仅本人使用，可按稳定版本打标签。公司与个人资料按权限分开保存，共用工具无需共用业务仓库。

## 跨设备继续已有工作

切换设备前请上一端更新交接单，保存未提交的代码、文档和附件。确认写入结束后，用获准的方式迁移实际工作文件夹，保留相对结构。Git 只会传输已提交到对应分支的内容，未跟踪文件、忽略的成果与本机改动须另外核对。不要复制登录状态、私人密钥或机器专属依赖目录。

到新设备后，先打开实际业务目录，确认两份 Markdown 和对应成果都能读取。若文档链接指向目录外的另一个仓库或 Git 工作树，需一同准备该仓库的正确版本，再修正相对路径。建议先说“只读检查交接记录、关键文件及未完成任务”，核实后再说“继续”。同一任务轮流写入，云盘副本之间的本地锁不能防止并发冲突。

## 如何确认两端都能工作

1. 在甲端选择空白可写文件夹，要求“写一份两节提纲，本次只完成第一节，保存待续进度”。
2. 检查文件夹内有提纲、`AGENTS.md` 和 `HANDOFF.md`。在乙端选相同的文件夹，先说“只读告诉我上次做到哪了”，再说“继续完成第二节”。
3. 回到甲端确认同一任务编号的进度已经更新。可交换两端再试。普通聊天、只读查询和仅打开目录不会主动建档。

`verify` 只核对文件，不能证明某个客户端的实际模型已经调用技能。自动保存取决于客户端权限与 Agent 执行，不包含后台同步。脚本用 Windows 临时用户目录做过测试，其他系统需在当地执行预览和验证。

## 写入位置与回退

- Codex 使用 `~/.codex/AGENTS.md`、`~/.codex/skills/project-handoff/` 和可选的 `~/.codex/hooks.json`。原有可识别的同一内联钩子会保留，不会复制旧设备的信任记录。
- WorkBuddy 使用当前个人空间的 `SOUL.md`、`~/.workbuddy/skills/project-handoff/` 和代码模式下的 `~/.codebuddy/rules/project-handoff.md`。同一套 CodeBuddy 用户规则也可能被其他兼容客户端加载。[WorkBuddy 官方说明](https://www.codebuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Setting)
- `~/.folder-handoff/installed.json` 只用于本机组件版本识别。改写前，已有文件在本机 `~/.folder-handoff/backups/` 按时间分开备份。备份可能有私人内容，不要上传。新增文件没有旧副本。
- 回退时，先停用相应钩子，再按备份比对并恢复改动。若包含新编辑，只移除 `local-folder-handoff:begin` 至 `local-folder-handoff:end` 的受管段，保留其余文字。新增技能和规则只移除本工具安装的部分。业务目录中的项目资料独立保留。

## 离线测试

在工具目录内执行。安装测试使用临时用户目录，无需提供任何真实账户。

```sh
node --test tests/migration.test.mjs tests/handoff.test.mjs tests/cross-folder.test.mjs
```
