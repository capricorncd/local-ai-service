# 应用 API 文档入口

本仓库提供音频、图片、剧本三个独立服务，以及由剧本服务按需启动的手机网关。默认端口如下；启动参数或桌面应用数据目录中的 `runtime.json` 可覆盖端口。各服务的 Token 独立，不能混用。

| 服务 | 默认地址 | 调用指南 | 完整接口与字段参考 |
| --- | --- | --- | --- |
| 音频 | `http://127.0.0.1:19876` | [Audio API](apps/audio/docs/API.md) | [接口参考](apps/audio/docs/API-REFERENCE.md) |
| 图片 | `http://127.0.0.1:19877` | [Image API](apps/image/docs/API.md) | [接口参考](apps/image/docs/API-REFERENCE.md) |
| 剧本 | `http://127.0.0.1:19878` | [Story API](apps/story/docs/API.md)、[MV](apps/story/docs/MV-API.md) | [接口参考](apps/story/docs/API-REFERENCE.md) |
| 手机网关 | `http://电脑局域网地址:19879` | [配对与设备 API](apps/story/docs/MOBILE-API.md) | [接口参考](apps/story/docs/MOBILE-API-REFERENCE.md) |

## 连接与鉴权

三个主服务仅绑定 `127.0.0.1`，提供无需认证的 `GET /health`、交互文档 `/docs`、ReDoc `/redoc` 和机器可读 `/openapi.json`。手机网关默认关闭，开启后绑定局域网，单独使用设备 Token，不开放这些文档地址或 `/health`。

业务请求使用 `Authorization: Bearer <token>`；JSON 请求另加 `Content-Type: application/json`。multipart 交给 HTTP 客户端生成 boundary。GET 查询参数、POST 查询参数（例如 `wait`）、JSON 字段和 multipart 表单字段不可互相替代。工作区名称、语言和文件名等动态路径段要 URL 编码。

| 服务 | 桌面应用默认 Token 位置 | 单独运行 `server/run.py` 的默认 Token 位置 |
| --- | --- | --- |
| 音频 | `%APPDATA%\studio.local-ai.manager\api-token`；启动器可指定数据目录 | `apps/audio/data/api-token` |
| 图片 | `%APPDATA%\studio.local-ai.image\api-token` | `apps/image/data/api-token` |
| 剧本 | `<项目根目录>/data/story/api-token` | `<项目根目录>/data/story/api-token` |

传入 `--data-dir` 后以该目录中的 `api-token` 为准；音频桌面启动器的数据目录覆盖也以实际启动配置为准。Token 文件由服务首次启动创建。不要把 Token 放入 URL、项目文件、提示词或版本库。

例外：音频 `GET /v1/playback/{ticket}` 通过短期文件票据访问；`/internal/*` 仅供音频桌面应用，需要 `X-Desktop-Key`。内部接口未在公共 OpenAPI 发布，在离线参考中单独注明，不应作为通用第三方 API。手机配对另见网关指南。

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
