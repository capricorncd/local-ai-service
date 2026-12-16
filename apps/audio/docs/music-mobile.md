# 手机 Web 音乐库

在电脑端音乐生成页的工作区列表右上角点击 **手机访问**，选择电脑的局域网地址，用手机相机或浏览器扫码打开。

- 手机和电脑连接同一 Wi-Fi / 局域网，电脑 app 保持运行。
- 工作区、专辑分为独立入口：工作区显示全部歌曲；专辑显示明确加入该专辑的歌曲，不自动包含工作区其余歌曲。
- 支持原生音频进度拖动、暂停、上一首、下一首和当前列表顺序播放。
- 1–5 星评分，再点当前星级清除；爱心收藏和「我的收藏」列表。
- 收藏页分为歌曲、工作区、专辑三个列表。工作区和专辑的收藏 / 星级由桌面端设置，三类标记独立保存。
- 评分和收藏共用电脑端 SQLite 数据，不是手机浏览器本地副本；电脑端刷新歌曲列表即可读取变化。
- 完整读取成功的历史音乐任务和外部导入，不受桌面最近 200 条任务限制。已删除、未完成、分析及识别任务不列入。
- 播放栏点击「显示歌词」打开封面 / 歌词页；竖屏上下布局，横屏左侧封面、右侧大字歌词。顶部工作区名称可点击返回该工作区歌曲列表，播放不中断；封面下方居中显示歌曲标题，收藏位于底部播放栏。
- 原歌词与选定的已有翻译逐行显示，翻译选择按歌曲分别保存在当前浏览器，互不影响；未设置或原选版本已不存在时默认使用该曲第一个可用翻译，仅在没有任何翻译时显示「仅原文」。有对齐时间轴或原歌词带 LRC 时间戳时，随播放滚动高亮，点击歌词行可跳转；手动滚动后可点击「回到当前歌词」。
- 没有时间数据时显示完整歌词，不按歌曲长度伪造时间；译文行数不匹配时在原文下方单独显示，不强行逐行配对。手机端只读取已有翻译，不自动生成新译文。
- 封面优先使用歌曲选定版本；未指定时使用当前工作区的专辑封面。电脑歌曲详情可上传、切换多版封面。
- Web 版和桌面工作区 / 专辑列表默认按星级从高到低排列，同星级按日期从新到旧（工作区使用更新日期，歌曲和专辑使用生成日期）；桌面端歌曲列表默认名称顺序。支持星级、日期、名称的顺序 / 倒序。名称使用自然排序，数字版本按 1、2、10 排列。严格星级排序不会为前缀分组打乱高低顺序；需要相同前缀相邻时选择名称排序。桌面和 Web 的歌曲列表也支持按三位歌曲序号升序或降序，同号时按歌名自然排序。Web 专辑歌曲还可选择按加入专辑的顺序排列。

## 重开页面恢复

当前浏览器会保存入口、收藏类型、工作区 / 专辑、搜索、语言筛选、排序、歌词页、滚动位置、当前歌曲、播放队列与进度。再次打开页面后恢复原位置，获取新的播放链接，并保持暂停，点击播放继续；不复用可能过期的旧播放 URL。

进度在播放中定期保存，在暂停、拖动、切后台和离开页面时即时保存。尚未读到音频时长时不会用 0 秒覆盖已记住的进度。恢复时若歌曲已删除或无音频，清除该播放记录，页面仍正常可用；若进度超过当前音频长度，会限制到音频末尾。

## 桌面端工作区 / 专辑

桌面端同样分为工作区和专辑入口。工作区读取完整生成歌曲历史及导入歌曲，不受任务列表最近 200 条限制。专辑仅显示收录成员，加入 / 移除操作仍在工作区歌曲菜单中。

列表卡片及当前工作区 / 专辑顶部可以收藏、取消收藏、评为 1–5 星，再点击当前星级清除评分。工作区与专辑即使使用同一个工作区标识，也分别保存标记，不影响其中任何歌曲的收藏或评分。支持仅看收藏和星级、名称、日期排序，工作区重命名会同步保留两类标记。

## 歌曲语言和封面版本

新版首次启动会按原歌词为全部可见的已完成歌曲（含导入和超过最近 200 条的历史任务）补填语言；之后新生成、导入和歌词对齐完成时继续补填。自动识别按文字脚本判断，主要区分中文、日语、英语、韩语；混合语言、纯音乐、无法确定分别为 `mul`、`zxx`、`und`。只有汉字的日语或使用拉丁字母的其他语言可能需要手动修正。

在电脑歌曲详情中点击语言标签，选择语言后点击「保存」。也可选择「按歌词重新识别语言」并保存，恢复自动识别。工作区更多菜单可执行「按歌词更新所有歌曲语言」，不会覆盖手动指定值。生成日期采用已有 job.created，导入歌曲沿用原生成日期。

电脑歌曲详情的「歌曲封面」支持上传 PNG / JPEG / WebP，单张最多 5 MB。每次上传新增一个版本，不自动更换当前封面；点击「设为封面」选定，点击「使用专辑封面」恢复继承。移除当前版本后自动回退专辑封面。原图字节和内嵌元数据保留，移除版本仅隐藏记录，不物理删除图片数据。

## 服务和构建

`npm run build` 生成 `apps/audio/dist/mobile.html` 与静态资源。手机页面由 API 同源提供，入口为 `http://电脑IP:19876/mobile/`，不需要另外启动 Vite 或开放 1420 端口。`LOCAL_AI_WEB_DIST` 可指定静态资源目录。

更新后的桌面启动器绑定 `0.0.0.0`，支持局域网访问。独立运行 API 时默认仍为 `127.0.0.1`，需要显式指定：

```powershell
runtimes/api/Scripts/python.exe apps/audio/server/run.py --host 0.0.0.0 --port 19876 --data-dir YOUR_EXISTING_DATA_DIRECTORY
```

请沿用现有数据目录。缺少二维码依赖时，更新 API 环境中的 `qrcode==8.2`（已加入依赖清单）。

若手机访问超时，确认二维码地址为电脑实际 Wi-Fi / 以太网 IP，并允许 Windows 防火墙的**专用网络**入站 TCP 19876；端口改动后使用实际端口。自动识别到多块网卡时可以切换，也可手填以 `/mobile/` 结尾的地址。

## 手机权限和撤销

手机二维码包含独立的 `mobile-token`，只授权浏览音乐库、读取封面、歌词和已有翻译、播放、评分、收藏及播放记录，不授权配置、生成任务、导入、删除、语言修改或封面修改。手机评分和收藏为同一资料库的共享标注，不区分访客账号。

访问凭据放在 URL 的 `#access=` 片段中，浏览器读取后立即清除地址栏片段，存入当前站点的浏览器本地存储。请求只携带手机凭据，手机不接收桌面管理 API Key。链接持有者可以使用上述手机功能。

点击电脑端 **重置访问链接** 后，旧手机凭据与全部旧手机播放链接失效，需要重新扫码。手机凭据保存在现有数据目录的 `mobile-token` 文件中；重启保留。

## 接口

| 方法和路径 | 鉴权与返回 |
| --- | --- |
| `POST /v1/music/mobile-access` | 管理 Bearer；首次创建或读取手机入口，返回 `{token,urls,local_url}`。 |
| `POST /v1/music/mobile-access/reset` | 管理 Bearer；更换手机凭据并撤销播放链接，返回同上。 |
| `POST /v1/music/mobile-access/qr` | 管理 Bearer；JSON `{url:"http://电脑IP:19876/mobile/"}`，返回含手机凭据的 `{url,matrix}`，matrix 含四模块白边。 |
| `GET /mobile/` | 无需鉴权的页面外壳；内容接口仍需手机凭据。未构建时 503。 |
| `GET /mobile/api/library` | 手机 Bearer；返回 `{workspaces,songs}`，不含本机路径、生成提示词或服务配置。 |
| `GET /mobile/api/songs/{job_id}/{index}/lyrics` | 手机 Bearer；返回 `{lyrics,lines,translations}`。lines 只含原文与毫秒时间；不包含来源任务路径。排除音源已过期的时间轴及已删除翻译。 |
| `GET /mobile/api/songs/{job_id}/{index}/cover` | 手机 Bearer；选定歌曲封面图片，无选定版本时回退专辑；都没有时 404。 |
| `GET /mobile/api/cover?name=...` | 手机 Bearer；封面图片，缺失时 404。 |
| `PATCH /mobile/api/songs/{job_id}/{index}/annotation` | 手机 Bearer；至少提供 `rating`（严格整数 0..5）或 `favorite`（严格布尔）之一。原子更新已提供字段，保留另一个字段；返回 `{rating,favorite}`。 |
| `POST /mobile/api/songs/{job_id}/{index}/playback` | 手机 Bearer；返回 `{url}`，是 6 小时有效的单曲播放链接；音频缺失时 404。 |
| `GET /mobile/stream/{ticket}` | 单曲播放票据；支持 HTTP Range 拖动，过期、撤销、删除或文件缺失时 404。 |
| `POST /mobile/api/songs/{job_id}/{index}/played` | 手机 Bearer；实际播放开始后幂等记录，返回 `{played_indices}`。 |

手机凭据无效时接口返回 401，页面提示重新扫码。错误时保留已保存评分与收藏，不显示虚假的成功状态。

### 管理接口（需要管理 Bearer，手机凭据不可调用）

| 方法和路径 | 请求与行为 |
| --- | --- |
| `GET /v1/music/jobs/{job_id}/songs/{index}/covers` | 返回 `{covers,selected_id,album_cover,effective_source}`；covers 为版本元数据及读取 URL，album_cover 为 data URL 或 null。 |
| `POST /v1/music/jobs/{job_id}/songs/{index}/covers` | JSON `{name?,cover_base64,cover_mime}`，201 返回 `{id,...封面列表}`；不自动选定。 |
| `GET /v1/music/jobs/{job_id}/songs/{index}/covers/{cover_id}` | 返回 `{cover:"data:image/...;base64,..."}`，缺失或已隐藏时 404。 |
| `PUT /v1/music/jobs/{job_id}/songs/{index}/covers/selection` | JSON `{cover_id:"版本ID"}` 选定；`{cover_id:null}` 回退专辑。返回封面列表。 |
| `DELETE /v1/music/jobs/{job_id}/songs/{index}/covers/{cover_id}` | 隐藏该版本，保留原图；返回封面列表。 |
| `PUT /v1/music/jobs/{job_id}/songs/{index}/language` | JSON `{language:"ja"}` 手动设置；`{language:null}` 自动识别。返回 `{language,source}`。 |
| `POST /v1/music/languages/backfill` | 按原歌词补填所有成功歌曲，保留手动设置。返回 `{updated,languages}` 计数。 |
| `GET /v1/music/library` | 返回完整生成音乐 Job 历史，不含导入及分析 / 识别任务；无 200 条限制。导入歌曲仍由 `/v1/music/imports` 获取。 |
| `GET /v1/music/albums` | 返回专辑目录及已收录歌曲数，包含显式专辑资料、收录成员或非零收藏 / 评分的专辑。 |
| `GET /v1/music/collections/annotations` | 返回 `{annotations:[{kind,name,rating,favorite}]}`，kind 为 workspace 或 album。 |
| `PATCH /v1/music/collections/{kind}/annotation` | JSON `{name,rating?,favorite?}`，至少一个标记字段；rating 为严格整数 0..5，favorite 为严格布尔。原子更新提供的字段，返回 `{rating,favorite}`；不改变歌曲标记。 |

Job 新增 `song_languages`（以歌曲索引字符串为键）；手机 library 每首歌新增 `language`、`created`、`cover_id`。`created` 是 Unix 秒，`cover_id` 为选定歌曲封面 ID 或 null。

手机 library 另含独立 `workspaces` 和 `albums` 数组，均包含 `rating`、`favorite`、`created`；工作区 `count` 为全部歌曲数，专辑 `count` 为已收录歌曲数。

### 工作区更新日期

工作区新增 `updated`（Unix 秒，可为 null），值为当前工作区全部未删除歌曲中最大的 `job.created`；导入歌曲沿用原生成日期，不使用导入或编辑时间。启动时迁移并补齐历史数据；生成、导入、移入、移出或删除歌曲后重新计算，修改标题、说明、评分或收藏不会改变它。空工作区为 null。工作区创建日期 `created` 保留。

桌面端和手机端工作区的日期排序使用 `updated`，菜单标为“更新日期”；星级相同时也按更新时间从新到旧。歌曲和专辑的日期排序保持原行为。`GET /v1/music/workspaces` 默认仍返回名称数组；指定 `?details=true` 返回 `{name,created,updated}` 数组。详情接口与手机音乐库的工作区对象也包含这两个日期字段。

### 桌面端目录与歌曲范围

工作区 / 专辑总列表在顶部标题处使用 `Workspaces` / `专辑` Tab，默认工作区。进入歌曲列表后不再显示重复切换按钮；筛选弹层的“歌曲范围”提供“工作区 / 专辑”单选项。工作区显示当前工作区全部歌曲，专辑仅显示其中已收录歌曲。重置筛选恢复工作区范围；从专辑总列表直接进入时仍使用专辑范围。
