# 更新日志

这里写面向用户的版本更新说明。发版时由 `packaging/release-notes.mjs` 按版本号提取对应段落，写入桌面端更新提示（`latest.json` 的 `notes`）和 GitHub Release 正文。每个版本用 `## vX.Y.Z` 标题开头；某个版本没有写段落时，会回退为从 commit 中筛选出的 `feat` / `fix` / `perf` 条目。

## v0.2.4

- 会话可在项目间移动，并支持通过 URL 直接打开会话
- 技能调用以胶囊样式展示，`@文件`、`/skill` 与会话引用支持高亮
- 修复：没有助手回复的 round 不再显示元信息栏
- 修复：输入框 textarea 基线错位
