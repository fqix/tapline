# Tapline

[English](README.md) | 简体中文

[![VS Code Marketplace installs](https://vsmarketplacebadges.dev/installs-short/fqix.tapline.svg?label=VS%20Code%20Marketplace%20installs)](https://marketplace.visualstudio.com/items?itemName=fqix.tapline)
[![Open VSX downloads](https://img.shields.io/open-vsx/dt/fqix/tapline?label=Open%20VSX%20downloads)](https://open-vsx.org/extension/fqix/tapline)

不离开 VS Code 即可捕获、检查、改写和重放 HTTP、HTTPS、HTTP/2、HTTP/3、gRPC、WebSocket
和 SSE 流量。集成终端和调试会话经由本地代理转发——同一个端口同时接受 HTTP CONNECT 和
SOCKS5——并使用 Tapline 根 CA 解密选中的域名。默认选中全部主机，被排除的主机原样透传。

从 [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=fqix.tapline)
或 [Open VSX](https://open-vsx.org/extension/fqix/tapline) 安装。

![Tapline：证书安装、HTTP 抓包、重发、Diff 与 gRPC 字段解析](docs/demo/tapline-walkthrough.gif)

_安装并信任 CA，抓取 httpbin 请求，编辑并重发，与原请求 Diff，再用工作区的 `.proto`
解出 grpcbin 的字段名。_ [MP4](docs/demo/tapline-walkthrough.mp4) ·
[录制说明](docs/demo/README.md)

## 功能

- **流量面板** — 侧边栏是 _结构_ 树（主机 → 路径 → 请求），编辑区只有一个面板：可排序、
  虚拟滚动的 _序列_ 表格（状态码/方法快捷筛选、按主机查看、多选、右键高亮颜色、可调列宽），
  详情放在下方或右侧。
- **详情** — 请求与响应并排：带时序瀑布图的概览、Raw、参数（Query、Cookie、表单、
  multipart）、Headers 与 Trailers，正文支持 JSON 树 / XML / 文本 / 十六进制 / 图片并可
  在正文中查找。gzip、deflate、br、zstd 正文自动解码。请求头中的 JWT 会解码出注册声明，
  时间转为本地时间，并标明有效 / 尚未生效 / 已过期。
- **流式消息** — WebSocket 帧、SSE 事件、gRPC 消息实时到达；可搜索、单条复制、暂停与
  跟随最新、按方向筛选，并在原连接上重发 WebSocket 消息。
- **gRPC** — 拆出 length-prefixed 消息（含 gzip/deflate 与 gRPC-Web），用工作区的
  `.proto` 解出字段名，没有 schema 时按字段编号解码；`grpc-status` 决定行的颜色。
- **过滤语法** — 支持 `status:5xx`、`method:post`、`host:api.*`、`path:/v1`、
  `type:json`、`type:js`、`proto:h2`、`size>10k`、`dur>500`、`ip:10.0.`、`body:"not found"`、
  `header:x-id=1`、`rule:any`、`param:ssrf`、`color:red` 以及 `-status:2xx` 这样的取反；普通词匹配 URL、方法或
  状态码。快捷标签支持一键过滤状态码（2xx/3xx/4xx/5xx/errors）、媒体类型（JSON、JS、HTML）及 WebSocket。_统计_ 按主机汇总当前过滤出的请求。
- **目标** — 工具栏的目标按钮会为匹配所选域名/子域名或文件扩展名的请求显示目标标记，其他请求仍然可见。
- **规则** — 断点、改写、映射到本地、映射到远程、拦截、限速和故障注入，可按 URL、方法、
  请求头、查询参数和正文匹配（[见下文](#规则)）。
- **模糊测试** — （重）放面板的第一个标签页：选择本地字典文件，在请求任意位置插入 `$FUZZ$`，逐条发送；结果显示在流量表格中。
- **可疑参数** — 命中内置 SSRF、SQLi、NoSQLi、XSS、LFI、OpenRedirect、RCE、SSTI、文件上传、认证、XXE、GraphQL、JWT、访问控制、原型污染参数名的请求会在序列表格中标记，详情里对应参数名高亮（[见下文](#可疑参数)）。
- **原生右键菜单、（重）放与对比** — 右键点击请求支持重放、_发送到模糊测试_、对 401/403 请求执行 _绕过 401/403_、_编辑并重发_、复制为 cURL、以文本打开、对比、星标、备注与删除；支持从零编写请求或粘贴 curl 命令；任选两行或重发记录与原请求在原生差异编辑器中对比。
- **自动抓包** — 新终端和调试会话（`node`、`python`、`go`、`java`……按调试类型自动选择）自动获得
  `HTTP(S)_PROXY` 和常见工具的 CA 变量（`SSL_CERT_FILE`、`NODE_EXTRA_CA_CERTS`、
  `REQUESTS_CA_BUNDLE`、`CURL_CA_BUNDLE`、`GIT_SSL_CAINFO`、`JAVA_TOOL_OPTIONS`……）。
  其他程序用 _复制代理环境变量_：一行 `https_proxy`、`http_proxy` 和 `all_proxy`
  （SOCKS5），并按所选 shell 转义。
- **抓包浏览器** — _打开浏览器_ 会以独立配置启动 Chrome、Firefox、Edge、Brave 或
  Chromium，其代理默认为 Tapline。
- **根证书** — 在 macOS、Windows、Linux 的系统证书存储中一键安装、信任和卸载 CA
  （[见下文](#根证书)）。
- **每个窗口独立抓包** — 每个 VS Code 窗口拥有独立的流量、控制和代理端口
  （`tapline.port`，默认 3606，被占用时自动退回空闲端口）；同一扩展存储下的窗口共用
  一个 sing-box 进程和 CA，最后关闭的窗口负责关停。
- **MCP 服务器** — Copilot Chat、Claude Code、Cursor 等助手可以列出、搜索、读取、重放
  和发送抓到的请求，管理规则，并让停在断点上的请求继续（[见下文](#mcp-服务器)）。
- 原生右键菜单、复制为 cURL、导出 HAR、状态栏控制、中英文界面。

## （重）放请求

打开 _Tapline: （重）放请求…_，将 cURL 命令粘贴到编辑器，或使用顶部的 _cURL_ 导入按钮。点击序列表格中的任意请求，会把方法、URL、请求头和正文填入这里；模糊测试设置就在同一面板的第一个标签页。
解析使用 curlconverter，支持多行命令和 UTF-8 数据文件，例如
`curl -d @data.json https://example.com/api`。发送前请查看导入警告：文件缺失、multipart
文件引用及无法映射的传输选项都会提示；上传二进制文件请在 Body 中选择文件。

- **Params 和 Headers：** 以键值行编辑，勾选要发送的条目；取消勾选的内容仍保留在
  编辑器中。Headers 也支持批量文本编辑。
- **Authorization：** 配置 Basic、Bearer 或自定义 Authorization 请求头；下方会显示
  实际将要发送的请求头。
- **Body：** 支持 `none`、`form-data`、`x-www-form-urlencoded`、`raw`、`binary` 和
  `GraphQL`。multipart 支持文本和文件字段；URL 编码表单支持勾选、描述和批量编辑；
  binary 按原始字节发送所选文件。GraphQL 提供 Query、Variables 和 Operation Name，
  并校验变量 JSON。
- 按 **⌘↩ / Ctrl+↩** 发送，然后查看捕获结果或与原请求对比。_Fuzz_ 标签页使用同一份请求。

[ReqBin 测试覆盖报告](docs/reqbin-curl-coverage.md)列出了已验证的示例和导入限制。

## 模糊测试

模糊测试是（重）放面板的第一个标签页。从工具栏打开（重）放，或点击抓到请求的 _Fuzz_ 按钮；也可以在序列表格或结构树中右键请求，选择 _发送到模糊测试_，直接填入该请求。点击序列表格中的请求也会填入同一份编辑器。选好本地字典（每行一个载荷，每个文件最多 5 MB / 20,000 行）、勾选要使用的文件后即可开始；点击字典可在右侧查看或修改其载荷，修改仅用于本次运行，不会保存到文件。_Fuzz targets_ 表格会分别列出每个 `$FUZZ$` 标记，可勾选要测试的标记。

要指定任意位置，可在任意请求字段中选中一段文本——URL、参数名或值、请求头名或值、授权凭据、正文——点击 _设置模糊点_：选中的文本会变成 `$FUZZ$`，逐条用载荷原样替换，适用于 JSON 字符串内部、URL 路径或请求头 token 等局部内容。每个勾选的标记会独立进行模糊测试；未勾选的标记保持不变。_Fuzz_ 标签页会用“位置 / 元素”表格列出所有已标记的值，可在开始前选择具体测试位置。

右键点击 `401` 或 `403` 请求并选择 _绕过 401/403_，会发送 gobypass403 风格的变体：路径前后缀、编码字符、大小写变化、其他 HTTP 方法，以及路由/IP/URL/Host 头。进度和每个变体的名称会显示在 _Fuzz_ 标签页，所有尝试都会出现在表格中以便对比。

## 可疑参数

查询字符串、表单、multipart 或 JSON 正文中，名称命中内置列表的请求会在序列表格中显示盾牌图标和警告色；详情的 Query/Form 表格里对应参数名也会高亮。列表覆盖 SSRF、SQLi、NoSQLi、XSS、LFI、OpenRedirect、RCE、SSTI、文件上传、认证、XXE、GraphQL、JWT、访问控制和原型污染，并包含西班牙语、法语、德语、中文、俄语、日语、韩语和阿拉伯语的名称变体。

可用 `param:ssrf`、`param:sqli`、`param:nosqli`、`param:xss`、`param:lfi`、`param:redirect`、`param:rce`、`param:ssti`、`param:upload`、`param:auth`、`param:xxe`、`param:graphql`、`param:jwt`、`param:access`、`param:prototype` 或 `param:any` 过滤；加 `-` 取反。只检查参数名，不检查参数值。`id`、`page`、`q` 等常见名称出现在多个列表中，因此命中只是提示，不是结论。

## 设置

_Tapline: 设置_（或流量面板的齿轮）打开带搜索的设置标签页。设置和规则保存在扩展的
全局存储中，同一 VS Code 配置文件下的所有项目共用，不写入 `settings.json`。该页还可以
把 VS Code 自身的代理指向当前抓包端口，也可以再撤销。

| 设置项                                      | 默认值           | 作用                                                        |
| ------------------------------------------- | ---------------- | ----------------------------------------------------------- |
| `tapline.autoStart`                         | `false`          | VS Code 启动时自动开始抓包                                  |
| `tapline.port`                              | `3606`           | 抓包端口；被占用时退回空闲端口，`0` 表示总是由系统分配      |
| `tapline.terminal.profiles`                 | openssl, git     | 向新终端注入的变量                                          |
| `tapline.ssl.hosts` / `ssl.noHosts`         | `["*"]` / `[]`   | 解密哪些主机，以及排除哪些主机                              |
| `tapline.ssl.insecureUpstream`              | `true`           | 解密连接是否接受任意上游证书                                |
| `tapline.ssl.noProxy`                       | `[]`             | 追加到抓包环境 `NO_PROXY` 的域名                            |
| `tapline.maxEntries` / `tapline.maxBodyKiB` | `2000` / `512`   | 保留的请求数与正文字节数                                    |
| `tapline.mcp.enabled` / `tapline.mcp.port`  | `true` / `3607`  | 供 AI 助手使用的 MCP 端点                                   |
| `tapline.mcp.allowRuleChanges`              | `false`          | 允许 MCP 客户端创建、修改和删除规则                         |
| `tapline.grpc.protoFiles`                   | `["**/*.proto"]` | 解码 gRPC 消息用的 schema                                   |
| `tapline.filter.*`                          | 全部 `true`      | 隐藏 CDN、分析、字体、媒体、组件、认证/支付及静态扩展名请求 |
| `tapline.rules`                             | `[]`             | 拦截规则，用 _Tapline: 规则…_ 编辑                          |

请求表格工具栏的眼睛按钮只在请求/响应和模糊测试视图中隐藏常见噪声请求头，抓包、发送、
存储和规则保持不变。逗号分隔的列表位于 设置 → 常规（`hiddenHeaders.list`）：`Prefix-*`
按前缀匹配，不含 `*` 的名称精确匹配，均不区分大小写；列表留空则不隐藏任何请求头。

## 规则

规则按顺序应用于 URL 匹配通配模式（`*` 匹配任意内容，不含 `*` 时按前缀匹配，留空匹配
全部）、方法匹配（可选）且满足 `match` 中条件（可选）的每个请求。点击尺子按钮或 _Tapline: 规则…_ 打开编辑器；行的
右键菜单中的 _在此 URL 上设置断点_ 直接添加断点。规则数据示例：

```jsonc
[
    {
        "kind": "breakpoint",
        "url": "https://api.example.com/v1/orders*",
        "request": true,
        "response": true
    },
    {
        "kind": "rewrite",
        "url": "*/v1/*",
        "request": { "headers": { "X-Debug": "1", "Authorization": null } },
        "response": {
            "status": 500,
            "bodyReplace": { "pattern": "\"ok\":true", "replacement": "\"ok\":false" }
        }
    },
    { "kind": "mapLocal", "url": "*/users.json", "file": "mocks/users.json" },
    { "kind": "mapLocal", "url": "*/feature-flags", "body": "{\"beta\": true}", "status": 200 },
    { "kind": "mapRemote", "url": "https://api.example.com/*", "to": "http://localhost:8080" },
    { "kind": "block", "url": "*://telemetry.*", "status": 403 },
    { "kind": "throttle", "url": "*", "latencyMs": 800, "kbps": 256 },
    {
        "kind": "fault",
        "url": "*/v1/payments*",
        "method": "POST",
        "match": {
            "headers": { "X-Env": "staging", "Authorization": "Bearer *" },
            "query": { "dryRun": "" },
            "body": "\"amount\":0"
        },
        "fault": "close"
    }
]
```

`match` 可以进一步收窄任意规则，其中的条件必须全部满足：

- `headers` 和 `query` 把名称映射到它必须具有的值。值按精确匹配；包含 `*` 时按不区分
  大小写的通配匹配；留空只要求该请求头或参数存在。请求头名称不区分大小写。
- `body` 是请求正文（解压后）必须包含的文本。带正文条件的规则会在转发前缓冲整个请求正文。

| 类型         | 效果                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------- |
| `breakpoint` | 暂停请求和/或响应；详情面板显示编辑器，带 _继续_ 和 _中止_。                                      |
| `rewrite`    | `method`、`url`（正则 → 替换）、`status`、`headers`（`null` 表示删除）、`body` 或 `bodyReplace`。 |
| `mapLocal`   | 用 `file`（相对工作区或绝对路径）或 `body` 响应；`contentType` 留空时自动推断。                   |
| `mapRemote`  | 把请求发到 `to`（源，可带路径前缀），保留路径和查询串；`Host` 头随之更新。                        |
| `block`      | 不访问服务器，直接以 `status`（默认 403）拒绝。                                                   |
| `throttle`   | 转发前延迟 `latencyMs`，两个方向的正文都按 `kbps` 限速。                                          |
| `fault`      | `timeout` 一直不响应，直到客户端放弃；`close` 不响应并直接断开连接。                              |

`fault` 不会访问服务器。`close` 会断开客户端的整条连接，因此在 HTTP/2 下同一连接上的其他
请求也会失败；在 HTTP/3 下则改为返回 502。

改写或编辑过的正文以未压缩形式发送并移除 `Content-Encoding`；`text/event-stream` 响应
不会被缓冲，只能改状态码和头。被规则处理过的请求在列表中显示铅笔图标，概览里列出规则名。

## 拦截器

拦截器是独立的可编程层，运行在规则和断点**之后**：请求转发到上游之前、响应到达客户端之前各运行一次，
因此规则已本地响应或中断时规则优先，断点编辑后的内容即拦截器看到的内容。
用 `tapline.ssl.noHosts` 排除的主机完全绕过拦截器，保持直通。

请求拦截器按注册顺序运行；响应拦截器按注册逆序运行（洋葱模型），即第一个请求拦截器最后看到最终响应。
每个拦截器可声明 `scope`，复用规则的语法——通配符 `url`、逗号分隔的 `method`，
以及对头、查询参数和正文的 `match` 条件——或不填而作用于全部流量。回调可为异步。

请求拦截器可读取并修改方法、URL、头和正文，用合成的 `respond` 响应直接回答而不访问上游，
或使请求失败。响应拦截器可修改状态码、头和正文，用 `response` 替换整个响应，或使其失败。
失败（抛错或返回 `error`）不会使代理崩溃：客户端收到指明拦截器的可读 502（带 `disconnect: true` 时不响应直接断开连接，
HTTP/3 除外，其保留 502），失败写入日志，交易记录 `interceptedBy`（最后一个生效的拦截器）和 `interceptorError`。
合成响应是正常的本地回答，与该错误路径不同。

工具栏和 Tapline 视图标题栏中的暂停/播放按钮切换拦截模式：启用后，每个请求和每个非流式响应都会停在断点处，直到继续或中止。
暂停拦截器链本身（`set_interceptors_active`）只会停止已注册拦截器的运行。
拦截器按抓包会话注册：

- **MCP**——`list_interceptors`、`add_request_interceptor`、`add_response_interceptor`、
  `remove_request_interceptor`、`remove_response_interceptor` 和 `set_interceptors_active`，
  与规则变更一样需要开启 **允许 MCP 修改规则**。
  通过线缆传输的拦截器是声明式描述符（`method`、`url`、`headers`、`body`、`status`、`respond`/`response`、`error`、`disconnect` 及 `scope`），
  因为函数无法跨进程传输，由代理将其转成回调。
- **进程内**——`engine.addRequestInterceptor({ id, scope, onRequest })` /
  `addResponseInterceptor({ id, scope, onResponse })`（返回值即移除函数），
  以及按 id 注销的 `removeRequestInterceptor(id)` / `removeResponseInterceptor(id)`。

## 根证书

CA 位于扩展的全局存储目录（_Tapline: 复制根证书路径_）。只有系统信任了 CA 才会开始
抓包；侧边栏和状态栏会提示安装，_Tapline: 卸载根证书_ 可将其移除。

| 平台    | 证书存储                                              |
| ------- | ----------------------------------------------------- |
| macOS   | 登录钥匙串，通过 `security`（系统密码对话框）         |
| Windows | 当前用户受信任的根证书，通过 `certutil`（确认对话框） |
| Linux   | 发行版锚点目录 + 更新命令，在终端中以 `sudo` 执行     |

_打开浏览器_ 会让 Firefox 信任系统证书存储（Windows/macOS 使用企业根证书，Linux 加载
p11-kit trust 模块），因此已安装的 Tapline CA 可用于 HTTPS；snap/flatpak 浏览器仍需手动导入。
将 `tapline.ssl.hosts` 设为 `[]` 可在不解密、不安装证书的情况下抓包。

TLS 解密按域名启用和排除。与 Charles 默认不解密不同，Tapline 保留
`tapline.ssl.hosts = ["*"]`，默认解密全部主机。设为 `[]` 或排除指定域名后，
对应 HTTPS/WSS 连接原样透传，列表标记**未解密**，只记录连接信息和字节数。客户端看到服务端原始证书，
包括启用 SSL pinning 的客户端。未配置解密域名时，终端和调试会话只注入代理配置，
保留客户端原有的 CA 信任设置。

在 `tapline.ssl.hosts` 添加域名或通配符即可解密，`*` 表示全部主机；
`tapline.ssl.noHosts` 和 `!` 模式用于排除，且排除规则优先。已有保存的配置保持不变。
配置修改只影响新连接，需重新连接或重启抓包才能替换已有隧道。
（重）放是主动发出的检查请求，仅解密自身连接，不改变其他客户端的域名策略。

主动开启解密后遇到 TLS 错误，不自动重试或改为透传。请提前排除有 pinning 的域名。
Tapline 使用 Go TLS，无法保证与 Charles 对异常证书的接受范围完全相同；
`ssl.insecureUpstream` 也不能绕过证书格式解析错误。

## MCP 服务器

只要有窗口加载了 Tapline，抓包代理就在 `http://127.0.0.1:3607/mcp` 提供
[MCP](https://modelcontextprotocol.io) 端点（Streamable HTTP，仅监听本地回环，无额外
进程）。工具：`list_sessions`、`status`、`list_requests`、`search`、`get_request`、
`get_body`、`get_context`、`replay`、`send`、`export_har`、`start_capture`、`stop_capture`、
`set_recording`、`clear`、`delete`、`list_rules`、`create_rule`、`update_rule`、
`delete_rules`、`resume_request`、`abort_request`；资源
`tapline://sessions/{sessionId}/requests/{id}`。
窗口隔离下每个窗口是一个会话：`list_sessions` 列出它们，其他工具接受 `sessionId`
（多个窗口时必填）。

`create_rule`、`update_rule` 和 `delete_rules` 默认关闭，需在 **Tapline 设置 → MCP** 中
打开**允许 MCP 修改规则**：MCP 端点没有鉴权，而规则会改动所有窗口的实时流量，直到被删除。
这些工具使用与[规则](#规则)编辑器相同的规则数据，但有两点不同：`url` 必填（匹配全部 URL
时写 `"*"`），映射到本地规则只能用内联 `body` 响应，不能指定 `file`。助手创建的规则对
新请求立即生效，与其他规则保存在一起，并显示在 _Tapline: 规则…_ 中，可在那里停用或删除。

停在断点上的请求可用 `list_requests` 的 `status: "paused"` 列出，`send` / `replay` 发出的
请求一旦被断点拦住也会立即返回。`resume_request` 让它继续，并可修改方法、URL、状态码、
请求头或正文，`abort_request` 则使它失败；这两个工具不受上述设置限制。

在表格中多选请求后使用 **Tapline: 发送到 MCP**（工具栏、右键菜单或命令）会把它们按抓取
顺序保存为一组；`get_context` 列出所有分组，并按编号返回某组请求的备注、高亮颜色、请求头、
正文和 cURL，助手因此能把 登录 → 购物车 → 结算 这样的流程当作整体分析。

_Tapline: 配置 MCP 服务器…_ 提供一键安装到 Cursor、复制 URL、`mcp.json` 片段或
`claude mcp add` 命令。**Tapline 设置 → MCP** 中也有同一对话框的入口，并显示当前生效的端点。

在 **Tapline 设置 → MCP** 中，**每次 MCP 分析的请求数**用于设置每次 `list_requests`
调用最多返回的最新请求数（默认 **15**，可设为 1 到 500），同时限制自动分析并发数。
MCP 客户端可以请求更少；超过设置值的请求数会被限制。

### 使用本地模型自动分析流量

Tapline 还可以将已完成的请求发送给本地 OpenAI 兼容模型，并标记包含安全问题的请求。
安装 Llama CLI 并启动 Nexus Security 模型：

```sh
curl -LsSf https://llama.app/install.sh | sh
llama serve -hf King3Djbl/nexus-security-GGUF:Q4_K_M
```

在 **Tapline 设置 → MCP** 中，将 **本地 LLM API 地址**设为
`http://127.0.0.1:9931/v1`，然后选择 **MCP 分析模式**和**分析内容**：

- **自动**会在每个请求完成后自动发送；**手动**仅在命令面板对选中行执行**使用 MCP 分析**时发送。自动模式下也可以手动分析；**启用 MCP 服务**关闭时不会进行分析。
- **关闭**：禁用分析（默认）。
- **元数据和请求头**：发送 URL、状态和请求/响应头。
- **完整请求和响应**：还会发送已捕获的文本正文（每个正文最多 12,000 个字符）；不会发送二进制正文。
- **分析范围**默认仅分析 Tapline“目标”列表中的主机和扩展名；选择**全部**可自动分析所有已捕获请求。
- **MCP 超时时间（秒）**设置每次模型 API 请求的等待上限（默认 **60** 秒，可设为 1 到 600 秒）。
- **每次 MCP 分析的请求数**同时限制自动分析的并发数。

分析通过 Llama 的 OpenAI 兼容 API 在本地运行，并使用 `/models` 返回的第一个模型。
发现问题的流量行会显示盾牌图标和高亮；悬停图标可查看详情。分析遵守每次分析的请求数上限，失败会记录到
Tapline 输出通道。

此自动分析直接调用配置的模型 API，不通过 MCP 协议调用模型。Tapline 的 MCP 服务器仍可供
外部 MCP 客户端使用。请求头和正文可能包含凭据或个人数据，即使使用本地模型，也请谨慎选择
分析模式。

## 工作原理

Node agent 驱动随扩展打包的、打了补丁的 [sing-box](third_party/patches/sing-box/README.md)：
sing-box 用 Tapline CA 签发的叶证书终止 TLS，把正文流式传给 agent，后者记录、应用规则
后转发。

## 开发

需要 Node 24 LTS、Go 1.27+ 和 git。

```sh
git clone --recurse-submodules https://github.com/fqix/tapline.git && cd tapline
nvm use               # Node 24 LTS (.nvmrc)
npm ci --ignore-scripts # 使用 WASM 解析器，跳过未使用的原生插件
npm rebuild esbuild
npm run core:build     # 打补丁并构建 sing-box 到 core/<platform>-<arch>/
npm run build          # esbuild → dist/
npm test               # vitest：单元测试 + 针对核心的集成测试
npm run test:e2e       # 在真实 VS Code 中运行扩展（首次运行会下载 VS Code）
npm run package        # 当前平台的 VSIX（package:all 构建全部六个）
```

按 F5 启动扩展开发宿主。CI 在每个 pull request 和每次推送到 `main` 时构建、测试并打包所有平台，
并在每个操作系统的一台 runner 上运行端到端测试。

维护者通过评论处理 pull request：`/lgtm` 表示已 review（github-actions 随即批准这个 PR），
`/approve` 表示批准合并，各自添加一个标签，`/lgtm cancel`、`/approve cancel` 可去掉对应标签。两个标签都有后，
[lgtm 工作流](.github/workflows/lgtm.yml)会等待检查全部通过，再以 merge commit 方式合并。在最新一次推送之前
给出的 `lgtm` 不算数，新的提交需要重新 `/lgtm`。

### 排错

**`Tapline could not start capture: ENOENT ... core/<platform>-<arch>/sing-box.build.json`** -
缺少打包的 sing-box 核心。源码开发时，为当前平台构建核心后重载：

```sh
npm run core:build
```

打包/安装 VSIX 时，使用打包脚本把对应平台核心放入 VSIX：

```sh
node scripts/package.mjs --target linux-x64
code --install-extension tapline-linux-x64-*.vsix --force
```

把 `linux-x64` 换成你的目标平台（`darwin-arm64`、`darwin-x64`、`linux-arm64`、
`win32-x64`、`win32-arm64`）。直接 `npx @vscode/vsce package` 不会放入核心。

**Firefox 对每个网站都报 `SEC_ERROR_BAD_SIGNATURE`（对端证书签名无效）** - 浏览器里仍信任着旧的
Tapline 根证书。根证书每次安装只生成一次；重新生成后名称仍是 `Tapline Root CA`，但密钥已变，
Firefox 会选中旧证书并拒绝所有叶证书。在 设置 → 隐私与安全 → 证书 → 查看证书 → 证书颁发机构
中删除旧条目，再重新导入当前证书（_Tapline: Copy Root Certificate Path_）。_Open Captured
Browser_ 读取系统证书库，不受影响。可用以下命令核对指纹：

```sh
openssl x509 -in <证书路径> -noout -fingerprint -sha256
```

## 身份验证安全测试

上下文相关测试目录（src/webview/lib/authTests.ts）：仅显示适用于当前请求的测试，
应用测试会把编辑器草稿改写为对应的探测请求（例如设置 `alg:none`、遍历 `redirect_uri`、
删除 SAML 的 `<Signature>`）。可在“设置 → 安全测试”（位于“过滤”下方）启用或停用单个测试；所有测试默认启用。重放与观测类探测（重用授权码、ticket、`jti` 或 refresh token、
时序比较与响应缓存检查）原样重发请求——重复提交本身就是探测。这类结构性探测使用占位符
攻击者值（`https://attacker.example` 等）：发送前请替换为你自己控制的基础设施。

### Cookie

- 0.1 base64-tamper
- 0.2 base64url-tamper
- 0.3 hex-tamper
- 0.4 url-encoded-tamper
- 0.5 json-tamper
- 0.6 jwt-in-cookie
- 0.7 null-byte
- 0.8 truncation
- 0.9 quoted-string
- 0.10 name-case
- 0.11 signature-strip
- 0.12 duplicate-name
- 0.13 prefix-confusion
- 0.14 httponly-strip
- 0.15 samesite-strip
- 0.16 domain-override
- 0.17 path-override
- 0.18 php-serialized
- 0.19 java-serialized

### JWT

- 1.1 alg:none acceptance
- 1.2 RS256->HS256 confusion via public key
- 1.3 ES256/PS256->HS256 confusion
- 1.4 jku remote JWKS trust
- 1.5 x5u remote cert trust
- 1.6 kid path traversal / injection
- 1.7 kid pointing to known file
- 1.8 stripped signature with altered claims
- 1.9 aud not validated
- 1.10 iss not validated
- 1.11 exp/nbf ignored
- 1.12 token without exp accepted
- 1.13 jti replay
- 1.14 weak HS256 secret
- 1.15 token accepted in query/cookie
- 1.16 typ confusion
- 1.17 nested JWT

### OAuth 2.0 / OIDC

- 2.1 redirect_uri path traversal
- 2.2 redirect_uri deceptive subdomain
- 2.3 redirect_uri scheme/port change
- 2.4 redirect_uri param pollution
- 2.5 redirect_uri loose matching
- 2.6 reusable authorization code
- 2.7 long-lived authorization code
- 2.8 code used with other client_id
- 2.9 code used with other redirect_uri
- 2.10 code used by other user
- 2.11 missing PKCE on public client
- 2.12 weak PKCE method
- 2.13 PKCE downgrade
- 2.14 missing state (login CSRF)
- 2.15 predictable/reusable state
- 2.16 missing nonce
- 2.17 id_token aud/azp mismatch
- 2.18 id_token alg:none
- 2.19 scope elevation
- 2.20 scope not validated on resource
- 2.21 implicit flow enabled
- 2.22 response_mode leak
- 2.23 client auth none accepted
- 2.24 client_secret in URL
- 2.25 no refresh token rotation
- 2.26 refresh token after revocation
- 2.27 refresh token reuse detection
- 2.28 open redirect post_logout
- 2.29 prompt=none without session
- 2.30 max_age/auth_time ignored
- 2.31 open DCR
- 2.32 untrusted request/request_uri

### SAML 2.0

- 3.1 unsigned assertion accepted
- 3.2 XSW1
- 3.3 XSW2
- 3.4 XSW3-XSW8 variants
- 3.5 comment injection in canonicalization
- 3.6 namespace confusion
- 3.7 signature on Response vs Assertion
- 3.8 NotOnOrAfter/NotBefore ignored
- 3.9 SAMLResponse replay
- 3.10 Recipient/Destination not validated
- 3.11 InResponseTo not validated
- 3.12 Audience not validated
- 3.13 Issuer not allowlisted
- 3.14 XXE
- 3.15 billion laughs
- 3.16 AuthnRequest redirect to attacker IdP
- 3.17 RelayState open redirect
- 3.18 weak signature algorithm
- 3.19 attacker KeyInfo trusted
- 3.20 IdP/SP confusion

### WS-Federation

- 4.1 wresult tampering
- 4.2 wctx not bound
- 4.3 wreply open redirect
- 4.4 wreply traversal/subdomain
- 4.5 unsigned/wrapped assertion in wresult
- 4.6 insecure deserialization
- 4.7 wctx leaked in cookie
- 4.8 logout CSRF
- 4.9 wtrealm/wreply not allowlisted
- 4.10 wfresh/wauth ignored

### CAS

- 5.1 service ticket replay
- 5.2 long-lived ticket
- 5.3 login CSRF
- 5.4 service path traversal
- 5.5 service origin change
- 5.6 pgtUrl SSRF
- 5.7 ticket path traversal
- 5.8 renew ignored
- 5.9 gateway leaks auth
- 5.10 ticket validation without TLS

### SSO chain

- 6.1 aud not validated across services
- 6.2 ID token used as access token
- 6.3 SAML assertion as OIDC token
- 6.4 AuthnRequest to OIDC endpoint
- 6.5 cross-tenant token acceptance
- 6.6 role escalation via act/may_act
- 6.7 subject confusion across protocols
- 6.8 logout not propagated
- 6.9 insecure SSO cookies
- 6.10 token exchange type confusion

### 横切

- 7.1 non-constant-time signature compare
- 7.2 case-insensitive token validation
- 7.3 duplicate Authorization headers
- 7.4 token accepted in multiple transports
- 7.5 token existence enumeration
- 7.6 CORS * with credentials
- 7.7 cached token responses
- 7.8 tokens in logs/Referer

### WAF Bypass

- 8.1 WAF fingerprint evasion
- 8.2 Header obfuscation
- 8.3 Parameter pollution
- 8.4 Encoding bypass (double encoding, Unicode)
- 8.5 HTTP verb tampering
- 8.6 Chunked encoding bypass

### 401 / 403

- 9.1 401 bypass via Authorization header manipulation
- 9.2 403 bypass via path traversal
- 9.3 403 bypass via header spoofing (X-Forwarded-For, etc.)
- 9.4 403 bypass via method override
- 9.5 401/403 response caching confusion

## 发版

Push/PR CI 只构建和测试。在 [CHANGELOG.md](CHANGELOG.md) 中加入新版本，升级版本号并推送 tag：

```sh
npm version patch && git push --follow-tags
```

[release 工作流](.github/workflows/release.yml)会重新构建所有平台，创建 GitHub release 并把
VSIX 附加到该 release 上；不会发布到任何扩展市场，因此 fork 无需市场凭据也能得到可安装的包。

## 许可证

MIT。随扩展打包的 sing-box 核心为 GPL-3.0，其源码修订、补丁和声明随每个二进制一起发布。
