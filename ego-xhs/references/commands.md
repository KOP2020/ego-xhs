# 命令说明

## 会话和编号

| 命令 | 说明 |
|---|---|
| `start [NAME]` | 返回 session UUID。后续每次传 `--session UUID`。不同空间共用浏览器账号。 |
| `list [REF...]` | 从本地列出已收集的笔记，可按编号选取。按笔记 ID 去重，via 记录发现途径。 |
| `status` | 查看本任务的标签页和近期详情缓存数量。 |
| `stats` | 本地查看会话内的取数范围、耗时和缓存命中。 |
| `corpus [REF...]` | 本地读取本次会话已取得的资料。可加 `--format jsonl`。 |
| `resume`、`finish` | 在人工确认处理完毕后接回、正常结束并清理会话。 |

`INPUT` 支持完整链接、含链接的分享文本、会话内的笔记 ID 或数字编号 `ref`。短编号只在当前会话有效。点点卡片另有 `source` 编号，可传给 preview。笔记 ID 与评论 ID 分属不同对象。

- `--brief` 用于会话内的 search、user、list、ask 和 comments。返回短编号，省略长链接和大段来源。search 和 list 可加 `--ranks` 查看各关键词及筛选条件下的原始名次。
- `--compact` 省略空值和部分元数据，媒体仅保留数量。
- `--new` 仅返回本会话还未输出的搜索卡片、正文或评论。三者分别记录。重复命中仍更新来源和排名。预览不会标记已读。泛读已交付全文后再用 read --new 读取详情，bodyOmitted 表示只补充元数据或讨论。此选项控制输出，不代表网站按发布时间排序。
- `--refresh` 强制重新获取。与 `--new` 同时使用仅适用于 comments，按评论 ID 返回新增项。点点刷新会重新提交问题。

## 引用原帖

搜索、作者笔记列表、`list` 和点点来源使用 `url`，详情、评论和一次性泛读使用 `pageUrl`，`corpus` 和配图清单使用 `source_url`。简版结果只有编号时，用 `list REF --compact --session UUID` 在本地取回分享链接。

工具在本地用同一篇笔记的 `xsec_token` 生成网页分享链接。链接保留 `source=webshare`、`xhsshare=pc_web`、`xsec_token` 和 `xsec_source=pc_share`。引用时保留完整链接。缺少可用参数时返回 `https://www.xiaohongshu.com/discovery/item/{笔记ID}`，电脑浏览器可能提示访问受限。

会话内继续阅读时传入 `ref` 或笔记 ID，工具会使用原搜索卡片或会话中保存的访问地址。生成分享链接不会发起额外请求，也不会检查链接是否仍然有效。

## 检索

| 命令 | 说明 |
|---|---|
| `search TERM [TERM...]` | 最多 10 个词，逐词检索，每词默认 20 条。按首次出现的顺序合并。queries 和 ranks 保存命中词和各列表中的位置，排名从 1 开始。 |
| `suggest TERM` | 读取页面实际给出的 refinement 和 trending。 |
| `user URL` | 作者简介和公开笔记，默认 10 篇。 |
| `ask QUESTION --sources` | 在点点新对话提交问题并读取来源。advertised 为回答声称的参考量，panel_total 为面板数量，source_count 为实际提取量，unique_notes 为有笔记 ID 的独立原帖数。partial 表示来源面板可能未读全。 |

`--limit` 控制每个搜索词或作者返回的笔记数，范围 1–30。点点来源上限单独为 100。`--more` 从上次返回的位置继续，每个关键词或作者和对应的筛选条件分别记住进度。每次续取一个查询。缓存不足时可能重新打开搜索页，按笔记 ID 合并，排名表示该次会话中首次收集的顺序。结果少于请求数量不等于网站没有其他内容。

`--sort` 支持 comprehensive、latest、most-liked、most-commented、most-collected。`--note-type` 支持 all、image、video。`--publish-time` 支持 anytime、day、week、half-year。筛选后核对页面选中状态，失败时不能假定选项生效。

点点可列出笔记、评论、视频和站外网页。相同原帖共用 ref，各条摘录保留独立 source。完整结果中 quote 保存可取得的来源片段，未必是全文。外部网页不会自动打开。相同问题及相同来源选项命中会话缓存。

## 预览与读取

| 命令 | 说明 |
|---|---|
| `preview REF [REF...]` | 仅读本地正文、点点摘录或卡片描述。via 为 cache、source、card 或 title。title 表示没有可预览的文字。可传点点来源编号直接查对应摘录。 |
| `skim INPUT [INPUT...]` | 读取正文并缓存。via 为 click、page 或 cache。noText 表示未取得文字，mediaCount 只说明媒体数量。 |
| `read INPUT [INPUT...]` | 获取渲染后的详情。加 `--comments` 读取一级评论，`--with-replies` 同时展开子回复。comments 为互动栏文字，discussion 才是评论数据。 |
| `note INPUT` | 读取单篇详情。 |

- preview、skim、read 每批最多接受 30 个输入。preview 默认返回 180 个字符，skim 默认 450 个。`--chars N` 设为 1–20000。`--focus TEXT` 在原文中做不区分大小写的字面匹配，优先返回首个匹配处的连续上下文。未命中时返回开头并标记 matched 为 false。truncated 为真时，start 和 length 是起点和全文字符数。用更大的窗口或 read 核实上下文。
- 读取正文、评论或配图时优先复用会话内已有的资料。需要打开搜索结果时，按笔记 ID 点击卡片，核对详情后返回列表。如果滚动后页面不再显示目标卡片，工具会回到收集它时的列表位置，再按 ID 查找。必要时重新打开来源搜索并应用原筛选条件。仍找不到时报告缺口。没有对应搜索记录的链接在浏览器详情页中打开。
- `--jobs N` 为并发上限，范围 1–3，默认 1。涉及搜索卡片的批次共用一个搜索页，始终逐篇读取。单独提供多条链接时可使用多个详情标签。实际并发上限见 stats.jobs。

## 访问中断

遇到限制时停止分派新任务，等已发出的请求结束后交还窗口。命令退出码为 1。`handoff` 表示已交还窗口。`resume` 只接回窗口，不能确认网站已恢复。用户确认前仅用本地查询。

- `access.kind` 区分 access_restricted（平台提示异常访问或限制）、rate_limited（频率限制）、login_required（登录）、verification_required（安全验证）、forbidden（拒绝请求）和 unexpected_origin（离开站点）。
- `access.transport` 记录发生问题的方式，`source` 标明判断依据。`code` 仅保存平台返回的数字错误码，图片请求可用 `http_status` 查看返回状态。
- 批量阅读返回 `partial: true` 时，`requested` 为去重后的输入数，`unstarted` 为未分派数，`results` 保留已完成的输出，仍应用 `--new` 和截断规则。用 `stats` 和 `corpus` 核对可用资料。交还期间也可用 `list`、`preview` 和 `comments --match`。

## 图片

以下四个命令都需要 `--session UUID`。REF 是笔记编号，INDEX 是配图在原帖中的顺序，从 1 开始。按需把返回的本地文件交给 Agent 的看图工具。

| 命令 | 输出 |
|---|---|
| `covers REF [...]` | 使用搜索卡片的封面，优先复用当前搜索页已加载的资源。标注 REF 和实际像素尺寸。缺少封面时不打开笔记。 |
| `gallery REF [...]` | 按输入顺序拼接多篇笔记的配图，标注 REF.INDEX。复用泛读或详情中的配图信息。缺少时才打开笔记。 |
| `images REF.INDEX [...] [--size N] [--output-dir DIR]` | 返回 `files`。省略尺寸时提供网页配图文件，指定尺寸时输出等比例缩放的 JPEG。 |
| `crop REF.INDEX --region X,Y,W,H [--size N]` | 用配图文件的原始像素坐标裁剪一张图，左上角为原点。先裁剪再缩放，越界时报告原图尺寸。 |

- 总览输出 JPEG 路径 `path` 和 `items`。每次最多 30 个输入，总览每页默认 12 张。用 `--limit 1..12` 减少张数，续页沿用同一组输入并传 `--offset N`，N 取上次的 `next_offset`。后续笔记的配图数尚未获取时 `total` 为空。部分图片缺失时检查 `partial` 和 `errors`，可用图片保留原编号。
- `--size N` 将长边设为 1–4096 像素。总览和缩放结果的 `source_width`、`source_height` 是实际解码尺寸，可能小于页面声明的宽高。裁剪用解码尺寸，不能直接套用总览坐标。
- `read` 和 `note` 也支持 `--images INDEX[,INDEX...]` 或 `--images all`，单路执行。视频可查看 hasVideo、duration 和 cover。
- 图片文件每张上限 24 MB。会话内按文件标识和尺寸复用，缺少标识时按地址复用。封面与正文图片可有不同尺寸。会话缓存会在 `finish` 时删除，已导出的文件会保留。一次性命令的图片保存在系统临时目录。搜索和泛读不会为看图额外下载或拼图，网页本身可能加载资源。

### 保存配图和来源

用 `images REF.INDEX [...] --output-dir DIR` 把选中的配图保存到会话缓存以外的目录。相对路径以运行命令时的工作目录为准。缺少的目录会自动创建。每批使用单独目录，已有同名图片或 `manifest.json` 时停止导出，不覆盖原文件。

- `files[].path` 是导出文件的绝对路径，`manifest` 是来源清单的绝对路径。与 `--size` 合用时保存缩放后的 JPEG。未要求缩放且所有选图均已缓存时，可完全离线导出，包括窗口已交还时。
- `manifest.json` 包含 `schema: 1` 和按选择顺序排列的 `files`。每项记录相对文件名 `file`、笔记编号 `ref`、配图序号 `image_index`、笔记 ID `note_id`、原帖分享链接 `source_url`、标题 `title` 和作者 `author`。缺失的标题或作者为 null。
- 部分配图不可用时，清单仅列出成功导出的文件。检查命令返回的 `partial` 和 `errors`，按原图序号核对。

## 评论

`comments INPUT [...]` 可批量读取最多 30 篇笔记。多篇按笔记分组，顺序与输入一致。每篇默认 10 个主楼，`--limit N` 或 `--comment-limit N` 设置每批 1–30 个，子回复另计。可以在同一会话中多次续读。

| 命令或选项 | 返回内容 |
|---|---|
| `comments REF [...]` | 一级评论的原始字段。页面上已呈现的子回复同时进入缓存，cachedReplies 记录额外缓存的数量。 |
| `comments REF [...] --brief` | 按楼层列出主楼和已呈现的回复。保留原话，不点击展开。 |
| `--threads` | 只列主楼和展开状态。可加 `--brief`。visibleReplies 为已显示数，完整版 remainingReplies 为按钮标出的剩余数。 |
| `--more` | 每篇略过已经浏览的主楼 ID，续读下一批。可与 `--brief`、`--threads`、`--with-replies` 或 `--new` 搭配。 |
| `--expand-thread THREAD` | 核对一篇笔记的指定楼层。接受主楼原始 ID 或简版返回的 thread。可加 `--new` 只取新增回复。 |
| `--with-replies` | 在本批主楼范围内逐楼展开。 |
| `--match TEXT` | 只查已缓存的文字，带回已缓存的主楼和直接回复对象。省略输入时查询整场会话。多篇只列有匹配的笔记，searched 为查询篇数。可加 `--brief`。 |

`--threads`、`--expand-thread`、`--with-replies` 和 `--match` 互斥。`--brief`、`--more`、`--match` 和楼层短编号均需 `--session UUID`。

### 按楼层阅读

简版的 results 每项是一层，thread 形如 `tREF.N`，按本会话首次返回主楼的顺序编号。原始 ID 仍可通过 corpus 查到。text 是主楼原文，replies 为其子回复，is_author 标识笔记作者，images 为图片数量，canExpand 表示还有可展开的回复。子回复的 to 指向同一组 replies 中从 1 开始的位置，缺少明确关联时保留可取得的回复对象。核实身份、时间和原始关系可用完整版或 corpus。

`--new` 只过滤已经返回过的评论 ID，和翻页分别记录。仅缓存的回复仍可作为新增项返回。简版里如果只有回复是新增的，主楼会标明 context 并保留原文，不计入 returned。完整版的 parent_id 指向主楼，reply_to_id 在网页提供时指向直接回复对象。

### 翻页与完整性

- 每篇的进度独立。先用 comments 或 read 的评论选项读取首批。续读时可改变批量大小，不能同时刷新、匹配或指定展开楼层。刷新会重新检查第一页，保留原有编号。网页重排、隐藏或删除评论都可能影响覆盖。无 ID 的主楼无法可靠续读，unidentified 表示因此跳过的条数。
- hasMore 表示是否还可尝试读取更多主楼，无法判断时省略。主楼到底也可能有折叠回复。已到底的笔记再次续读返回空列表，stopReason 为 end。遇到加载停滞或访问限制应检查原因。
- loaded 是本次范围内的评论条数，returned 是增量过滤后的新增条数。commentTotal 为整篇显示的评论总量。missing 和 partial 用当前批次与整篇比较。总数未知或为缩写时不推算缺失数。会话累计覆盖量见 stats 的 available 和 returned。
- 按原始 ID 首次定位默认检查前 30 个主楼，已浏览的楼层可按 ID 在更深处查找。单次每篇最多 20 次展开、5 次滚动，循环预算 25 秒。threadFound 为假表示在本次范围中未找到。thread_loaded 仅指目标楼层已无可见展开按钮。complete 表示本次读取与当前网页总数一致。

## 会话数据

`corpus [REF...] --session UUID` 默认返回 `schema: 1` 和 `records`。加 `--format jsonl` 后标准输出每行一个对象，失败时写入标准错误并返回非零退出码。省略编号时包含整个会话，指定编号时只保留相关笔记及其来源。可按 `note_id` 关联，`ref` 只在本会话有效。`source_url` 保留原帖分享参数，站外来源会去掉查询参数和片段。

| source_type | 内容 |
|---|---|
| note | 每篇一条。title、author、author_id、via、ranks、snippet、text、body_status、body_returned、image_count、cached_comments。snippet 是卡片片段，text 是已取得的正文。 |
| comment | 按笔记和 comment_id 去重。thread 为已有楼层编号。text、author、author_id、parent_id、reply_to_id、is_author、image_count。只覆盖已取得的讨论，父评论可能缺失。 |
| image | 以 note_id 和 image_index 定位。width、height 为网页提供的尺寸，available 表示有可用地址，未必已下载。 |
| diandian | source 为独立来源编号，kind 是原卡片类型，query 为提问，text 为摘录。仅在能对应到笔记时提供 note_id 和 ref。 |

`body_status` 为 available、empty、unread 或 unavailable，分别表示本地有正文、已读但没有文字、尚未读取、曾返回但旧会话中已无正文。`body_returned` 为 none、excerpt 或 full，表示泛读和详情命令此前交付的正文范围。预览、匹配和 corpus 不改变增量标记。命令不会补抓缺失内容，也不输出内部缓存、图片地址或会话文件路径。原文和作者信息仍可能含个人信息。

`published_at`、`updated_at`、`commented_at` 由页面明确提供的时间转换为 UTC ISO 8601。`retrieved_at` 是获取时间。未知时省略，页面相对日期保留在 date 中。评论按多次读取的并集保留，可能含历史内容。判断当前完整性时核对最近一次评论读取的范围与停止原因。

## 缓存和耗时

私有目录 `~/.cache/ego-xhs` 包含带访问参数的链接、各查询进度、点点来源和图片文件。最多保留近期 60 篇的完整详情缓存。较早的正文、已取得的评论和图片索引仍可在本会话内访问。结束时运行 `finish` 清理。不要分享缓存文件。

每条命令的 stats.elapsed_ms 是命令内部耗时。card_clicks 为搜索卡片点击数，card_restores 为恢复列表位置后重新找到目标卡片的次数，card_misses 为未找到卡片的次数，search_reopens 为重新打开搜索的次数。navigations 为显式页面跳转数。navigation_ms、wait_ms、evaluation_ms 为对应操作累计耗时，并发时可超过总耗时。cache_hits 表示缓存命中，tab_hits 表示详情页复用。texts、truncated 统计此次泛读中有文字和被截断的条数。local 为真表示整个命令只访问本地文件。

`stats --session UUID` 仅读取本地累计值。

- totals 累计本版本记录的浏览器命令次数、错误、耗时及操作计数。result_bytes 为结果主体的 UTF-8 字节数，不含外层命令、会话和计时字段。image_downloads、image_bytes 仅统计工具额外下载的图片，browser_image_hits 和 image_cache_hits 分别表示浏览器资源和本地图片缓存命中。
- available 列出已收集的笔记、取得详情的笔记、缓存的评论、配图索引和点点来源数量。returned 按增量输出记录统计独立卡片、笔记正文和有 ID 的评论，full_bodies 为此前返回全文的笔记数。
- 计数不含模型推理、视觉 token 和实际阅读情况。仅读本地文件的命令不会改动累计值。
