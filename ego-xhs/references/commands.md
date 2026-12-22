# 命令说明

## 会话和编号

| 命令 | 说明 |
|---|---|
| `start [NAME]` | 返回 session UUID。后续每次传 `--session UUID`。不同空间共用浏览器账号。 |
| `list [REF...]` | 从本地列出已收集的笔记，可按编号选取。按笔记 ID 去重，via 记录发现途径。 |
| `status` | 查看本任务的标签页和缓存笔记数。 |
| `resume`、`finish` | 在人工确认处理完毕后接回、正常结束并清理会话。 |

`INPUT` 支持完整链接、含链接的分享文本、会话内的笔记 ID 或数字编号 `ref`。短编号只在当前会话有效。点点卡片另有 `source` 编号，可传给 preview。笔记 ID 与评论 ID 分属不同对象。

- `--brief` 用于会话内的 search、user、list 和 ask。返回短编号，省略长链接和大段来源。search 和 list 可加 `--ranks` 查看各关键词及筛选条件下的原始名次。
- `--compact` 省略空值、部分元数据和小红书链接的查询参数，媒体仅保留数量。完整输出保留可打开的原始链接。不要公开访问参数。
- `--new` 仅返回本会话还未输出的搜索卡片、正文或评论。三者分别记录。重复命中仍更新来源和排名。预览不会标记已读。泛读已交付全文后再用 read --new 读取详情，bodyOmitted 表示只补充元数据或讨论。此选项控制输出，不代表网站按发布时间排序。
- `--refresh` 强制重新获取。与 `--new` 同时使用仅适用于 comments，按评论 ID 返回新增项。点点刷新会重新提交问题。

## 检索

| 命令 | 说明 |
|---|---|
| `search TERM [TERM...]` | 最多 10 个词，逐词检索，每词默认 20 条。按首次出现的顺序合并。queries 和 ranks 保存命中词和各列表中的位置，排名从 1 开始。 |
| `suggest TERM` | 读取页面实际给出的 refinement 和 trending。 |
| `user URL` | 作者简介和公开笔记，默认 10 篇。 |
| `ask QUESTION --sources` | 在点点新对话提交问题并读取来源。advertised 为回答声称的参考量，panel_total 为面板数量，source_count 为实际提取量，unique_notes 为有笔记 ID 的独立原帖数。partial 表示来源面板可能未读全。 |

`--limit` 控制每个搜索词或作者返回的笔记数，范围 1–30。点点来源上限单独为 100。`--more` 从上次返回的位置继续，仅支持最近一次相同关键词或作者及相同筛选条件。结果少于请求数量不等于网站没有其他内容。

`--sort` 支持 comprehensive、latest、most-liked、most-commented、most-collected。`--note-type` 支持 all、image、video。`--publish-time` 支持 anytime、day、week、half-year。筛选后核对页面选中状态，失败时不能假定选项生效。

点点可列出笔记、评论、视频和站外网页。相同原帖共用 ref，各条摘录保留独立 source。完整结果中 quote 保存可取得的来源片段，未必是全文。外部网页不会自动打开。相同问题及相同来源选项命中会话缓存。

## 预览与读取

| 命令 | 说明 |
|---|---|
| `preview REF [REF...]` | 仅读本地正文、点点摘录或卡片描述。via 为 cache、source、card 或 title。title 表示没有可预览的文字。可传点点来源编号直接查对应摘录。 |
| `skim INPUT [INPUT...]` | 读取正文并缓存。via 为 html、page 或 cache。noText 表示未取得文字，mediaCount 只说明媒体数量。 |
| `read INPUT [INPUT...]` | 获取渲染后的详情。加 `--comments` 读取一级评论，`--with-replies` 同时展开子回复。comments 为互动栏文字，discussion 才是评论数据。 |
| `note INPUT` | 读取单篇详情。 |

- preview、skim、read 每批最多接受 30 个输入。preview 默认返回 180 个字符，skim 默认 450 个。`--chars N` 设为 1–20000。`--focus TEXT` 在原文中做不区分大小写的字面匹配，优先返回首个匹配处的连续上下文。未命中时返回开头并标记 matched 为 false。truncated 为真时，start 和 length 是起点和全文字符数。用更大的窗口或 read 核实上下文。
- skim 默认 `--transport auto`。优先复用缓存，有本会话搜索页时请求同站详情 HTML，核对页面、笔记 ID 和正文后提取。缺少可验证内容时改读渲染页。html 模式要求有可用搜索页和笔记链接，不回退。page 模式使用渲染页。对照测试时加 `--refresh` 跳过本地缓存。访问限制会中止队列。
- `--jobs N` 为 1–3。skim 默认 2，read 默认 1。渲染页按需分配，结束后关闭额外标签。结果保持输入顺序。多路并发共享账号，可能触发访问限制。
- `--images INDEX[,INDEX...]` 或 `--images all` 用于 read 和 note。按从 1 开始的序号下载到系统临时目录，单路执行，每张上限 24 MB。下载文件独立于会话缓存。视频可查看 hasVideo、duration 和 cover。

## 评论

`comments INPUT` 默认读取一级评论。`--comment-limit N` 控制每篇一级评论数，默认 10，指定楼层时默认检查前 30 条，范围 1–30，兼容 `--limit`。子回复另计。以下方式互斥。

| 选项 | 范围 |
|---|---|
| `--threads` | 列出一级评论及页面显示的回复数量、展开状态，不点击展开按钮。visibleReplies 为已显示数，remainingReplies 为按钮标出的剩余数。 |
| `--expand-thread COMMENT_ID` | 按一级评论的 id 展开指定楼层。threadFound 为假时检查一级评论范围。 |
| `--with-replies` | 在所选一级评论范围内逐楼展开。 |
| `--match TEXT` | 仅读会话缓存中的评论，按字面匹配文字，带回命中的回复及其一级评论。 |

parent_id 指向一级评论，reply_to 是显示的回复对象或一级作者名。is_author 只在页面有作者标记或账号链接吻合时标注。loaded 是此次范围内读取的评论条数，returned 是增量过滤后的返回数。commentTotal、missing 和 partial 相对于整篇笔记。总数未知或为缩写时不推算缺失数。

每次只点击目标讨论中的明确展开按钮。单篇最多 20 次展开、5 次滚动，循环预算 25 秒。stopReason 可标示达到范围限制、未找到楼层、页面无进展或预算用完。thread_loaded 仅指选定楼层已无可见展开按钮。complete 表示条数与当前网页总数一致。

## 缓存和耗时

会话缓存保存在用户私有的 `~/.cache/ego-xhs` 中，包含带访问参数的链接、最近搜索、点点结果及最多 60 篇笔记详情。评论按读取范围分别缓存。HTML 泛读缓存只提供文字和少量元数据，完整详情、图片和评论仍需渲染页。finish 清理会话。不要分享缓存文件。

stats.elapsed_ms 是命令内总耗时。fetches 为 HTML 请求数，navigations 为显式页面跳转数。fetch_ms、navigation_ms、wait_ms、evaluation_ms 为对应操作累计耗时，并发时可超过总耗时。cache_hits 表示缓存命中，tab_hits 表示详情页复用。texts、truncated 统计此次泛读中有文字和被截断的条数。local 为真表示整个命令只访问本地文件。
