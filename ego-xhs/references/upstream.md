# 上游代码

OpenCLI 仓库 [clis/xiaohongshu](https://github.com/jackwener/OpenCLI/tree/03f01ac95bee1a3d444377537507d8b763eb7f64/clis/xiaohongshu)，基准提交 03f01ac95bee1a3d444377537507d8b763eb7f64，Apache-2.0，许可文本见根目录 LICENSE。

- extract.mjs 摘取 search.js、note.js、note-helpers.js、note-media.js、comments.js 的展示字段和计数解析，适配点赞、日期、视频流和时长。
- filters.mjs 摘取 search.js 的筛选及 suggest.js 的关联词逻辑，保留排序、时间和类型三组条件。
- ask.mjs 参考 ask.js 的来源字段，使用点点界面和来源面板中的卡片读取数据。comments.mjs 基于评论区 DOM 独立控制多轮加载。

升级时按提交比较上述文件的选择器、数据结构与选项变化。在开发工作区 tests 目录执行 npm ci 后运行 npm test。实测时仅选少量公开笔记，不将带 token 的链接、账号信息或缓存保存进测试样本。
