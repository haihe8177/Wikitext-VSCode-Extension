# BWiki Wikitext（VS Code 扩展）

<img src="media/wikitext-bwiki-icon.png" alt="BWiki Wikitext" width="128" align="right">

[![VS Marketplace](https://vsmarketplacebadges.dev/version-short/Haihe8177.bwiki-wikitext.webp?color=blueviolet&logo=visual-studio-code)](https://marketplace.visualstudio.com/items?itemName=Haihe8177.bwiki-wikitext)
[![Open VSX](https://img.shields.io/open-vsx/v/Haihe8177/bwiki-wikitext?color=purple&label=Open%20VSX)](https://open-vsx.org/extension/Haihe8177/bwiki-wikitext)
[![GitHub](https://img.shields.io/badge/GitHub-bwiki-lightgray)](https://github.com/haihe8177/Wikitext-VSCode-Extension/tree/bwiki)

这是基于 [Wikitext for VS Code](https://github.com/Frederisk/Wikitext-VSCode-Extension) 的 **BWiki 专用分支**，面向 [BWiki（wiki.biligame.com）](https://wiki.biligame.com) 的编辑者。

它在保留 Wikitext 语法高亮、预览、拉取/发布页面等能力的同时，针对 BWiki 做了这些改造：

- **扫码 / SESSDATA 登录**：支持使用哔哩哔哩 App 扫描 VS Code 内的二维码登录，也可粘贴 bilibili 的 `SESSDATA` Cookie。凭据保存在 VS Code 的 `SecretStorage` 中，不写入设置文件。
- **多子站切换**：一份 SESSDATA 覆盖整个 BWiki 农场，可在 `arknights`、`genshin`、`tools` 等子站之间随时切换，当前子站显示在状态栏；URI 的 `Site` 参数和页面 `PAGE_INFO` 中记录的 `site` 也会自动切换。
- **按需校验会话**：不再后台定时保活；只有执行需要登录的操作、手动校验会话或登录时才会请求 BWiki，启动扩展和切换子站不会发起会话校验请求。
- **EdgeOne 友好**：请求串行化，默认间隔 1 秒；识别 HTTP 567/514 风控响应并进入冷却，避免越试越封。
- **WikiParser 对接**：与 [WikiParser Language Server](https://marketplace.visualstudio.com/items?itemName=Bhsd.vscode-extension-wikiparser) 扩展正常协作，并在切换子站时同步 `wikiparser.articlePath`。

## 与主扩展共存

本扩展是**独立发布**的扩展，可以与原版 `RoweWilsonFrederiskHolme.wikitext` 同时安装：

| 项目 | 主扩展 | 本扩展 |
| --- | --- | --- |
| 扩展 ID | `RoweWilsonFrederiskHolme.wikitext` | `Haihe8177.bwiki-wikitext` |
| 命令前缀 | `wikitext.*` | `bwiki.*` |
| 设置前缀 | `wikitext.*` | `bwiki.*` |
| 页面视图类型 | `pageViewer` / `previewer` | `bwikiPageViewer` / `bwikiPreviewer` |
| 上下文键 | `wikitext.pageViewerActive` | `bwiki.pageViewerActive` |
| 语言 ID | `wikitext` | `wikitext`（共享同一套语法） |

两者共享 `wikitext` 语言 ID 是刻意的：这样 WikiParser Language Server、语法高亮和 `.wiki` 文件关联都能继续工作。两套命令、设置和视图互不覆盖。

> **同时启用两套 WikiParser 客户端**会产生重复的诊断和补全项。建议只在其中一套扩展里打开 `*.wikiparser.enable`；本扩展在检测到原扩展也启用 WikiParser 时会给出一次提示。

## 快速开始

> 需要 VS Code **1.110.0** 或更高版本。BWiki 的网络与登录功能仅在桌面版可用；Web 版（vscode.dev）只注册命令占位，不进行网络请求。

1. 安装本扩展，并用 VS Code 打开任意 `.wiki` / `.wikitext` 文件。
2. 执行命令 **BWiki: 切换子站**，选择或输入目标子站（例如 `arknights`）。也可以直接在设置中修改 `bwiki.site`。
3. 执行命令 **BWiki: 扫码登录**，使用哔哩哔哩 App 扫描二维码并确认；也可以执行 **BWiki: 登录（SESSDATA）** 手动粘贴 Cookie。状态栏应显示当前子站和用户名。
4. 执行 **BWiki: 拉取页面到编辑器** 获取页面源码；编辑后执行 **BWiki: 发布编辑到 BWiki** 保存。发布时标题直接取自 `PAGE_INFO`，只询问编辑摘要（默认为空）。
5. 按 `Ctrl+Shift+Alt+V` 打开当前编辑内容的预览。

状态栏的 `$(globe) <子站>` 项仅在当前文档的 `PAGE_INFO` 含有效 `site` 时显示，点击可打开 BWiki 菜单（切换子站、扫码/粘贴登录、退出、立即校验会话、重启 LSP、查看日志）。

## PAGE_INFO 与子站绑定

拉取页面时，源码顶部的 `PAGE_INFO` 会记录来源子站：

```text
<%-- [PAGE_INFO]
    comment = #...#
    site = #arknights#
    pageTitle = #首页#
    pageID = #...#
    revisionID = #...#
    contentModel = #wikitext#
    contentFormat = #text/x-wiki#
[END_PAGE_INFO] --%>
```

- **发布编辑**和**预览**时，如果当前子站与 `site` 不同，扩展会自动切回 `PAGE_INFO` 记录的子站，避免把编辑发到错误的 WIKI。
- 只有当前活动文档的 `PAGE_INFO` 含有效 `site` 时，左下角状态栏和编辑器右上角的预览按钮才会显示；没有 `site` 时两者都隐藏。
- 发布时不再询问页面标题，直接使用 `PAGE_INFO` 的 `pageTitle`；若缺失会报错中止，避免误发。
- 发布时只询问编辑摘要，默认空；不会自动附加 `// via BWiki Wikitext Extension for VSCode` 之类的署名。
- 从浏览器/脚本通过 URI 打开页面时，`Site=` 参数会立即切换并持久化当前子站。
- `site` 只记录代号；完整地址为 `https://wiki.biligame.com/<site>/`。

## 登录方式

### 扫码登录（推荐）

1. 执行命令 **BWiki: 扫码登录**（或点击状态栏菜单中的“扫码登录”）。
2. VS Code 中会打开二维码页面，使用哔哩哔哩 App 扫码并在手机上确认。
3. 登录成功后，SESSDATA 会写入 VS Code 的 `SecretStorage`，二维码页面自动关闭。
4. 二维码约 3 分钟内有效；关闭二维码页面即可取消登录。

### 粘贴 SESSDATA

1. 在浏览器中登录 [BWiki](https://wiki.biligame.com)。
2. 按 `F12` 打开开发者工具，进入 **Application / 存储 → Cookies → https://wiki.biligame.com**。
3. 找到 `SESSDATA`，复制它的值（通常形如 `xxxxxxxx%2Cxxxxxxxx`）。
4. 在 VS Code 中执行 **BWiki: 登录（SESSDATA）**，粘贴即可。也可以直接粘贴整段 `Cookie:` 请求头，扩展会自动提取 `SESSDATA`。

> **安全提示**：SESSDATA 等同于账号密码，请勿提交到代码仓库、截图或分享给他人。本扩展只把它保存在 VS Code 的 SecretStorage 中；设置项 `bwiki.*` 中不包含任何凭据。退出登录会删除本地保存的凭据。

## 会话校验

- 扩展启动时不会后台校验会话；只有执行需要登录的操作、登录时或手动执行 **BWiki: 校验登录会话** 时才会请求 `action=query&meta=userinfo`。
- 切换子站、修改配置和打开预览不会触发会话校验请求。
- 校验失败会区分“登录失效”和“网络/风控故障”，不会因临时网络错误误报登录失效。
- BWiki 轮换 `SESSDATA` 时会自动把新值写回 SecretStorage。

## 命令

| 命令 | 说明 |
| --- | --- |
| `bwiki.getPreview` | 预览当前编辑器内容 |
| `bwiki.login` | 粘贴 SESSDATA 登录 |
| `bwiki.loginQr` | 扫码登录 |
| `bwiki.logout` | 删除本地 SESSDATA 并退出 |
| `bwiki.switchWiki` | 切换 BWiki 子站 |
| `bwiki.checkSession` | 立即校验登录会话 |
| `bwiki.openLegacyUri` | 手动打开旧版 Wikitext URI（仅 BWiki） |
| `bwiki.readPage` | 按页面名拉取页面到编辑器 |
| `bwiki.writePage` | 把当前编辑器内容发布到 BWiki |
| `bwiki.viewPage` | 查看页面渲染结果 |
| `bwiki.refreshPageView` | 刷新页面视图 |
| `bwiki.citeWeb` | 生成网页引用 |
| `bwiki.closeEditor` | 关闭当前编辑器（不保存） |
| `bwiki.restartLsp` | 重启 WikiParser LSP |

`bwiki.statusMenu` 由状态栏调用，不在命令面板中单独列出。

## 设置

| 设置 | 默认值 | 说明 |
| --- | --- | --- |
| `bwiki.site` | `tools` | 当前子站代号 |
| `bwiki.host` | `wiki.biligame.com` | 农场域名，通常无需修改 |
| `bwiki.transferProtocol` | `https://` | API 传输协议 |
| `bwiki.autoLogin` | `Ask me` | 需要登录时的提示方式 |
| `bwiki.requestIntervalMs` | `1000` | 两次 API 请求的最小间隔（毫秒） |
| `bwiki.redirects` | `true` | 拉取页面时自动跟随重定向 |
| `bwiki.enableJavascript` | `false` | 预览器启用 JavaScript |
| `bwiki.getCss` | `false` | 预览时抓取站点 CSS |
| `bwiki.previewCssStyle` | 见设置页 | 预览器附加 CSS |
| `bwiki.webCiteFormat` | 见设置页 | 网页引用生成格式 |
| `bwiki.wikiparser.enable` | `false` | 启用 WikiParser 语言服务器 |
| `bwiki.wikiparser.syncArticlePath` | `true` | 启动 LSP 时同步 `wikiparser.articlePath` |

> 预览相关设置（`bwiki.getCss`、`bwiki.enableJavascript`、`bwiki.previewCssStyle`）在 `bwiki.*` 未显式配置时，会沿用原扩展 `wikitext.*` 的值，避免从原版迁移后预览丢失 CSS/JS 而变形。若需要不同行为，可显式设置对应的 `bwiki.*` 值。

## WikiParser Language Server 集成

1. 安装 [WikiParser Language Server](https://marketplace.visualstudio.com/items?itemName=Bhsd.vscode-extension-wikiparser)。
2. 在设置中打开 `bwiki.wikiparser.enable`。
3. 执行 **BWiki: 重启 WikiParser LSP**（或重启 VS Code）。

本扩展会用当前子站地址（`https://wiki.biligame.com/<site>/`）更新 `wikiparser.articlePath`，让链接跳转、模板补全等基于正确的站点路径工作。若安装了原版 Wikitext 扩展，建议关闭其中一边的 WikiParser 客户端，避免重复诊断。

## URI 协议

扩展注册了以下 URI 处理器，方便从浏览器或脚本直接打开页面：

```text
vscode://Haihe8177.bwiki-wikitext/PullPage?Title=首页&Site=arknights
vscode://Haihe8177.bwiki-wikitext/ViewPage?Page=首页&Site=arknights
```

`Site` 为空时使用当前子站；带 `Site` 时会立即切换并持久化当前子站，状态栏、PAGE_INFO 与后续命令都会使用该子站。浏览器 Gadget 传入的 `SiteHost`、`APIPath`、`ArticlePath` 或完整 `PageURL` 也会被用来推断子站，因此旧版 Gadget 的链接同样可以自动切换。

### 兼容旧版 Wikitext 扩展的 URI

VS Code 按 `vscode://<extension-id>` 的 authority 路由，第三方扩展**无法**直接注册另一个扩展 ID 的 URI。因此直接点击 `vscode://rowewilsonfrederiskholme.wikitext/...` 会交给原扩展（未安装时提示未安装），不会到达本扩展。

本扩展提供两个兼容入口：

1. 命令 **BWiki: 打开旧版 Wikitext URI**，粘贴旧链接。
2. 通过本扩展的 `/Open` 转发，旧 URI 需要 URL 编码：

```text
vscode://Haihe8177.bwiki-wikitext/Open?uri=vscode%3A%2F%2Frowewilsonfrederiskholme.wikitext%2FPullPage%3FTitle%3D%E9%A6%96%E9%A1%B5%26Site%3Darknights
```

兼容层只接受 BWiki 链接：需要包含 `Site`，或 `SiteHost`/`PageURL` 指向 `wiki.biligame.com`；其他 WIKI 的旧链接会被拒绝。若脚本仍直接生成旧 authority，请把 authority 改为 `Haihe8177.bwiki-wikitext`，或改用上面的转发形式。

## 开发与发布

```bash
# 安装依赖
corepack yarn install

# 开发构建 / 监听
yarn compile-debug
yarn watch

# 类型检查、Lint、BWiki 核心冒烟测试（需要网络）
yarn test:bwiki

# 打包独立 VSIX
yarn package
```

发布标签使用 `bwiki-v*`，不会与主分支的 `v*` 发布流程混用。

> 发布前请确认 `package.json` 中的 `publisher` 和 `name` 属于你的 Marketplace 账号。本分支默认使用 `Haihe8177.bwiki-wikitext`；如果以其他账号发布，请同时更新 README 中的扩展 ID 和 URI 示例。Marketplace 的发布者 ID 大小写敏感，`publisher` 必须与发布者账号的 ID 完全一致，否则 Trusted Publishing 的 OIDC 令牌交换会失败。

## 致谢与许可

- 基于 [Frederisk/Wikitext-VSCode-Extension](https://github.com/Frederisk/Wikitext-VSCode-Extension)（MIT）。
- WikiParser Language Server 由 [Bhsd](https://github.com/bhsd-harry/vscode-extension-wikiparser) 提供。
- BWiki 的 Cookie 鉴权说明来自 [BWiki Tools](https://wiki.biligame.com/tools/) 的 API 示例页面。

本扩展沿用原项目的 MIT 许可，详见 [LICENSE.txt](LICENSE.txt)。
