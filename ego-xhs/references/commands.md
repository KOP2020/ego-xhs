# 命令说明

| 命令 | 读取范围 |
|---|---|
| `search TERM [TERM...]` | 每个词默认 10 篇，按 ID 去重并保留 queries。最多 10 个不同词，顺序检索。 |
| `suggest TERM` | 与搜索结果页关联的细分词 refinement 和大家都在搜 trending。 |
| `user URL` | 作者简介及公开笔记。与关键词搜索共用标签页。 |
| `ask QUESTION --sources` | 在点点新对话提问，保留回答和可见来源，默认最多 100 条。linked 只表示提取到链接，打开原帖后才算核验。partial 对比来源面板数量，未知时为 true。 |
| `list --session UUID` | 返回本任务中已收集的原帖，按 ID 去重，via 记录发现途径。独立站外链接保留在点点结果中。 |
| `read INPUT [INPUT...]` | 顺序读取最多 10 篇。加 --comments 读取一级评论，加 --with-replies 同时展开子回复。结果中 comments 是互动栏文字，discussion 是评论数据。 |
| `note INPUT`、`comments INPUT` | 单独读取正文或评论，后者可加 --with-replies。 |
| `start [NAME]`、`status`、`resume`、`finish` | 创建、查看、人工处理后接回、结束任务。除 start 外需要 --session UUID。 |

## 选项

- `--sort` 支持 comprehensive、latest、most-liked、most-commented、most-collected。笔记类型 `--note-type` 支持 all、image、video。发布时间 `--publish-time` 支持 anytime、day、week、half-year。筛选后会检查页面的实际选中状态，失败时不要假定已应用。
- `--limit` 为 1 到 30，控制每个搜索词、作者主页的笔记数或每篇笔记的一级评论数，子回复另计。点点来源上限单独为 100。短于请求数量不代表网站没有其他内容。
- `--more` 仅用于同一会话最近一个相同条件的单词搜索或作者主页。传入相同筛选项。从未返回的结果继续，必要时滚动加载。不同关键词重新进入站内搜索，避免列表重叠。
- `--compact` 省略作者链接、引用摘要、空值等，媒体仅返回数量，原帖链接去掉参数。会话内可按 id 打开笔记。需要原始链接或媒体地址时用完整输出。
- `--images 1,3` 或 `--images all` 把指定配图保存到系统临时目录，索引从 1 开始。每张上限 24 MB。文件独立于会话缓存，查看后清理不再需要的临时文件。
- `--refresh` 强制重新访问。用于数据过时或部分加载后用户要求重新核对。对点点使用会再次提交问题。

## 完整性与计时

评论按 ID 去重。topLevel 是一级评论条数，replies 是子回复数，parent_id 指向该讨论的一级评论，reply_to 记录页面显示的直接回复对象。图片和纯表情也计数。总数为缩写或无法确认时，missing 保持未知。complete 仅表示与当前网页显示的总数一致。

展开每次只点一个明确的回复按钮，每篇最多 20 次、5 次滚动，循环预算 25 秒。limit 表示一级评论达到限制，top_level_only 表示仅请求一级，replies_stalled 或 scroll_stalled 表示展开或滚动后无新增，end_with_gap 表示到达末尾但仍有缺口，budget 表示用尽展开预算。遇到访问限制立即停止。

会话在本机用户私有的 ~/.cache/ego-xhs 下保存带参数的链接、最近搜索、最近点点结果和最多 30 篇笔记的缓存。不同评论参数分开缓存。finish 负责清理。不要分享缓存文件。stats 中 elapsed_ms 为命令内总耗时，startup_ms 包含启动和接入空间，navigation_ms 为显式页面跳转，wait_ms 为条件等待，evaluation_ms 包括页面脚本运行，snapshot_ms 为快照。cache_hits 是数据缓存命中，tab_hits 是当前详情页复用。未发生的计时项可能省略。
