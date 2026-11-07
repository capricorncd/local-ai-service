# 应用 API 文档入口

本仓库提供音频、图片、剧本三个独立服务，以及由剧本服务按需启动的手机网关。默认端口如下；启动参数或桌面应用数据目录中的 `runtime.json` 可覆盖端口。各服务的 Token 独立，不能混用。

| 服务 | 默认地址 | 调用指南 | 完整接口与字段参考 |
| --- | --- | --- | --- |
| 音频 | `http://127.0.0.1:19876` | [Audio API](apps/audio/docs/API.md) | [接口参考](apps/audio/docs/API-REFERENCE.md) |
| 图片 | `http://127.0.0.1:19877` | [Image API](apps/image/docs/API.md) | [接口参考](apps/image/docs/API-REFERENCE.md) |
| 剧本 | `http://127.0.0.1:19878` | [Story API](apps/story/docs/API.md)、[MV](apps/story/docs/MV-API.md) | [接口参考](apps/story/docs/API-REFERENCE.md) |
| 手机网关 | `http://电脑局域网地址:19879` | [配对与设备 API](apps/story/docs/MOBILE-API.md) | [接口参考](apps/story/docs/MOBILE-API-REFERENCE.md) |

## 连接与鉴权

三个主服务默认绑定 `127.0.0.1`，提供无需认证的 `GET /health`、交互文档 `/docs`、ReDoc `/redoc` 和机器可读 `/openapi.json`。可按下文显式启用局域网访问。手机网关默认关闭，开启后绑定局域网，单独使用设备 Token，不开放这些文档地址或 `/health`。

业务请求使用 `Authorization: Bearer <token>`；JSON 请求另加 `Content-Type: application/json`。multipart 交给 HTTP 客户端生成 boundary。GET 查询参数、POST 查询参数（例如 `wait`）、JSON 字段和 multipart 表单字段不可互相替代。工作区名称、语言和文件名等动态路径段要 URL 编码。

| 服务 | 桌面应用默认 Token 位置 | 单独运行 `server/run.py` 的默认 Token 位置 |
| --- | --- | --- |
| 音频 | `%APPDATA%\studio.local-ai.manager\api-token`；启动器可指定数据目录 | `apps/audio/data/api-token` |
| 图片 | `%APPDATA%\studio.local-ai.image\api-token` | `apps/image/data/api-token` |
| 剧本 | `<项目根目录>/data/story/api-token` | `<项目根目录>/data/story/api-token` |

传入 `--data-dir` 后以该目录中的 `api-token` 为准；音频桌面启动器的数据目录覆盖也以实际启动配置为准。Token 文件由服务首次启动创建。不要把 Token 放入 URL、项目文件、提示词或版本库。

例外：音频 `GET /v1/playback/{ticket}` 通过短期文件票据访问；`/internal/*` 仅供音频桌面应用，需要 `X-Desktop-Key`。内部接口未在公共 OpenAPI 发布，在离线参考中单独注明，不应作为通用第三方 API。手机配对另见网关指南。

## 局域网访问

三个服务支持 `--host`，默认 `127.0.0.1`；设置为 `0.0.0.0` 后监听所有 IPv4 网卡。环境变量 `LOCAL_AI_HOST` 提供默认值，命令行参数优先。端口和 API Key 保持原配置。

桌面版启动器继承环境变量。先正常退出目标应用，再在项目根目录的 PowerShell 中启动对应程序，例如音频应用：

```powershell
$env:LOCAL_AI_HOST = '0.0.0.0'
& .\Local-AI-Service.exe
```

图片和剧本分别启动 `Local-AI-Image.exe`、`Local-AI-Story.exe`。必须从设置变量的这个终端启动；已运行的进程不会自动改变监听地址。启动器会继承这些变量，但实际加载的后端也须更新：从项目目录加载脚本时可直接使用；若打包版优先加载资源目录中的旧后端，须重新构建或更新该版本的后端资源。移除环境变量并重启可恢复默认本机监听。

单独启动 API 时，使用该应用原有 Python 环境和数据目录，追加参数即可；不要与桌面版重复占用同一端口或同时打开同一数据目录：

```powershell
# 以下 python.exe 需替换为对应应用原本使用的 Python
python.exe apps/audio/server/run.py --host 0.0.0.0 --port 19876 --data-dir "$env:APPDATA/studio.local-ai.manager"
python.exe apps/image/server/run.py --host 0.0.0.0 --port 19877 --data-dir "$env:APPDATA/studio.local-ai.image"
python.exe apps/story/server/run.py --host 0.0.0.0 --port 19878 --data-dir data/story
# 剧本启动脚本也支持显式地址
# .\apps\story\scripts\start.ps1 -BindAddress 0.0.0.0
```

客户端使用服务器电脑的实际局域网 IPv4 地址，例如 `http://192.168.1.10:19876`；不能使用客户端自己的 `127.0.0.1`，也不把 `0.0.0.0` 当作访问地址。先在客户端执行 `Test-NetConnection 192.168.1.10 -Port 19876`，再访问 `/health`。若 TCP 不通，检查服务器监听地址、Windows 防火墙、两台电脑所在网络及路由器的客户端隔离。若返回 401，检查对应应用的 Bearer Key。

Windows 防火墙需要放行时，在服务器管理员 PowerShell 中按实际开放的端口建立规则（示例为全部三个服务，仅私人网络和本地子网）：

```powershell
New-NetFirewallRule -DisplayName 'Local AI APIs (LAN)' -Direction Inbound -Action Allow -Protocol TCP -LocalPort 19876,19877,19878 -Profile Private -RemoteAddress LocalSubnet
```

Python、curl、PowerShell 等客户端不受浏览器 CORS 限制。自建网页跨域调用时，使用可重复的 `--cors-origin http://客户端网页地址:端口`，或在启动服务前设置逗号分隔的环境变量；填写网页的来源，不是 API 地址，也不含路径：

```powershell
$env:LOCAL_AI_CORS_ORIGINS = 'http://192.168.1.20:3000,http://192.168.1.20:5173'
```

这会追加允许的来源，保留原桌面与本机开发来源，业务请求仍需 Bearer Key。主服务的局域网访问和剧本手机网关是独立配置；应用间已有的本机集成地址限制不变。

## 请求完成与任务完成

| 服务 | 提交响应 | 成功终态 | 取消方法 |
| --- | --- | --- | --- |
| 音频 | 支持 `wait=false` 的推理接口返回 202 Job；`wait=true` 等待结果 | `succeeded` | `DELETE /v1/jobs/{job_id}`；已结束返回 409 |
| 图片 | 生成接口固定返回 202 ImageJob | `completed` | `POST /v1/jobs/{id}/cancel`；终态原样返回 |
| 剧本 | 生成/配音提交为 200 StoryJob，之后轮询 | `completed` | `POST /v1/projects/{id}/jobs/{jid}/cancel` |

三者均可能出现 `queued`、`running`、`failed`、`cancelled`。轮询接口正常读取失败任务也会返回 200，须检查 `status` 与 `error`。不要仅凭 HTTP 200/202 或进度数值判断生成成功。剧本任务还需调用 `apply` 才会写入项目。模型任务不保证短时间结束，调用方应设定自己的轮询间隔、总等待期限和取消策略。

## 错误处理

通常返回 `{"detail":"错误说明"}`，`detail` 也可能是结构化对象或 FastAPI 字段校验数组。音频同步推理失败可能直接返回完整失败 Job；双模式分离还可能返回已接受的部分任务。

| HTTP | 含义与处理 |
| --- | --- |
| 400 | 空上传、无效图片或 LoRA 文件等；检查具体 detail |
| 401 | 缺少或错误 Token；手机设备可能过期或被撤销 |
| 403 | 桌面内部权限不足，或手机网关来源不允许 |
| 404 | 资源、索引、文件、服务或历史版本不存在 |
| 409 | revision/重名/任务状态冲突、运行时未配置；先读取最新状态，不能盲目重试写入 |
| 410 | 手机配对码或绑定请求已失效，需要重新配对 |
| 413 | 请求或上传文件超过对应接口上限 |
| 415 | 音频上传不支持的媒体扩展名 |
| 422 | 参数、路径、引用、交叉字段或业务校验失败 |
| 429 | 音频任务队列已满或手机待绑定设备过多；保留已接受任务，稍后再试 |
| 500 | 推理或本地处理失败；检查 Job.error / 应用日志 |
| 502 / 503 | 下游服务连接/认证失败、模型服务未就绪或网关关闭 |

文件端点支持的 HTTP Range 由文件响应实现；客户端也应处理 206 和无效区间的 416。CORS 只允许应用配置的前端来源，持有 Token 不会自动增加浏览器跨域许可；外部脚本可直接调用本机 HTTP API。

## 文档维护与验证

接口参考从真实注册路由生成，覆盖 83 个音频操作（含 10 个内部操作）、20 个图片操作、42 个剧本操作和 11 个手机操作。参数位置、必填项、默认值、枚举、范围、模型关联取自当前 FastAPI/Pydantic；行为和响应说明来自 `tools/api_doc_notes.json`。未声明响应模型的接口不能把 OpenAPI 的空 schema 当成完整响应契约，具体以调用指南和行为说明为准。

在仓库根目录，用安装了应用 API 依赖的 Python 执行：

```powershell
# 使用当前项目测试环境；也可换为准备好的 API Python
.venv/Scripts/python.exe tools/api_docs.py
.venv/Scripts/python.exe tools/api_docs.py --check
```

导出使用隔离子进程和临时数据目录，不启动 lifespan、推理 Worker、模型下载或监听端口，也不读取现有用户数据库。`--check` 校验所有注册接口是否都有行为说明，以及参考文档是否与当前参数/模型一致；新增、删除接口或修改请求模型后，更新说明并重新生成。它不替代响应行为测试或真实模型质量验收。
