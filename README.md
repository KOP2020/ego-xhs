# ego-xhs

让 Codex 通过本机 [ego lite](https://lite.ego.app/) 搜索小红书，打开原帖、看配图、读评论和楼中楼，也能用点点找线索。所有命令输出 JSON，可独立作为 CLI 使用。

[下载 Skill](https://github.com/KOP2020/ego-xhs/releases/latest/download/ego-xhs.zip) · [命令说明](ego-xhs/references/commands.md) · [查看 Skill](ego-xhs/SKILL.md)

在同一个任务空间中，搜索结果和点点来源按笔记 ID 合并。可直接用短编号批量泛读、查缓存片段、查看原始排名或展开指定评论楼层。完整详情、图片和评论按需加载。

## 安装

准备 Node.js 22 或更高版本。安装 ego lite，完成初次设置，在浏览器里登录小红书。先在终端检查 `node --version` 和 `ego-browser skill`。运行时不依赖 OpenCLI 服务或额外的 npm 包。

**让 Codex 安装**。把下面这句发给 Codex。

```text
请用 $skill-installer 从 https://github.com/KOP2020/ego-xhs/tree/main/ego-xhs 安装 ego-xhs。
```

**手动安装**。下载 [ego-xhs.zip](https://github.com/KOP2020/ego-xhs/releases/latest/download/ego-xhs.zip)，解压后将整个 `ego-xhs` 目录放入 `~/.agents/skills/`，确认文件位于 `~/.agents/skills/ego-xhs/SKILL.md`。如果已有同名技能，请先备份自己的改动。

在新会话中输入 `$ego-xhs` 和你的问题。Skill 可以直接运行随包提供的 Node.js 脚本，无需全局安装命令。

## 在终端使用

在仓库根目录运行 `node ego-xhs/scripts/xhs.mjs --help`。安装后也可以把脚本路径换成 `"$HOME/.agents/skills/ego-xhs/scripts/xhs.mjs"`。

| 操作 | 命令参数 |
|---|---|
| 建立会话 | `start [NAME]` |
| 搜索 | `search TERM [TERM...] --brief --session UUID` |
| 查看已收集的排名 | `list --brief --ranks --session UUID` |
| 查看本地片段 | `preview REF [REF...] --session UUID` |
| 批量泛读 | `skim REF [REF...] --session UUID` |
| 阅读原帖 | `read REF --compact --session UUID` |
| 查看楼层 | `comments REF --threads --session UUID` |
| 读取指定楼层的新增内容 | `comments REF --expand-thread COMMENT_ID --new --session UUID` |
| 结束会话 | `finish --session UUID` |

UUID 取自 start 返回的 session，REF 是笔记的 ref，COMMENT_ID 是一级评论的 id。一次性命令可直接使用完整笔记链接。具体选项见[命令说明](ego-xhs/references/commands.md)。

遇到登录或验证提示时，先停下并在 ego lite 中处理，完成后用 `resume --session "$sid"` 接回任务。遇到访问限制时停止请求。

## 如何判断信息是否完整

| 内容 | 建议检查的字段 |
| --- | --- |
| 评论与子回复 | `discussion.loaded` 是实际读取条数，`commentTotal` 是页面显示总数。查看 `partial` 和 `stopReason` 判断是否仍有缺口。 |
| 点点来源 | `advertised` 是回答声称参考的数量，`panel_total` 是来源面板列出的数量，`source_count` 是实际提取数量。点开原帖后再引用。 |
| 图片和视频 | `--images 1,2` 将指定图片保存到临时目录。视频只提取可用的链接、时长、封面等信息，不自动转写。 |
| 多次检索 | `list` 按笔记 ID 去重，`via` 保留发现途径。需要更新缓存时使用 `--refresh`。 |

## 账号和数据

- 使用当前浏览器的登录状态。分开的任务空间仍可能使用同一小红书账号。脚本不提供发帖、点赞、关注或发表评论的命令。
- `ask` 会把问题提交给小红书点点，可能留在账号历史中。不要提交隐私信息。
- 完整输出可能包含带访问参数的链接。公开引用时用 `pageUrl`，分享日志前请移除令牌、用户信息和本机路径。
- 正常执行 `finish` 后会清除该会话在 `~/.cache/ego-xhs/` 中的缓存。单次命令默认自动结束。下载的图片需另行清理。
- 已在 macOS 上测试。网页结构或账号权限变化可能影响结果。请遵守平台规则，避免高频采集。

## 开发与许可

在仓库根目录执行离线测试。测试使用合成页面，不需要小红书账号。真实页面的取数耗时和完整性见[读取基线与复测方法](tests/benchmarks.md)。

```bash
npm ci --prefix tests --ignore-scripts
npm test --prefix tests
```

本项目采用 [Apache-2.0](LICENSE)。部分搜索、筛选和内容提取逻辑改编自 [OpenCLI](https://github.com/jackwener/OpenCLI)，详见[上游版本及修改说明](ego-xhs/references/upstream.md)。本项目由社区独立维护。
