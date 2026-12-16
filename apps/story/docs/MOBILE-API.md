# 手机网关与配对 API

[剧本主服务](API.md) · [完整字段参考](MOBILE-API-REFERENCE.md)

网关默认关闭，默认端口 19879，启用后监听 `0.0.0.0` 并仅接受局域网/回环来源。电脑主服务 19878 的 Bearer Token 用于管理网关，手机使用批准后获得的独立设备 Token，不能互换。网关不开放 `/docs`、`/redoc`、`/openapi.json`、`/health`。

## 电脑管理（19878，剧本 Token）

| 操作 | 请求 | 成功响应 |
| --- | --- | --- |
| GET `/v1/mobile` | 无 | `{enabled,port,addresses,devices,pending,error}` |
| PUT `/v1/mobile` | `{enabled:true,port:19879}` | 同状态响应；端口 1024..65535 |
| POST `/v1/mobile/pair` | `{address:"192.168.1.10"}` | `{url,expires,svg}` |
| POST `/v1/mobile/pending/{id}` | `{approve:true}` 或 false | `{ok:true}` |
| POST `/v1/mobile/devices/{id}/revoke` | 无请求体 | `{ok:true}` |

开启前须构建 `apps/story/dist/mobile.html`；未构建或端口占用 409，启动失败 503。pair.address 必须取当前 addresses 列表中的地址。enabled 为当前启用状态，error 为错误信息。

pair.url 形如 `http://192.168.1.10:19879/mobile#pair=一次性code`。expires 为 Unix 秒，5 分钟有效；svg 为 SVG 字符串。新建配对码使旧码失效。

## 手机配对（19879，暂不使用 Token）

1. 手机打开 `/mobile`，从 URL fragment 取 code。
2. POST `/pair/claim`，JSON `{code:"...",name:"我的手机"}`，返回 `{id,secret}`。code 单次使用，name 最多 80 字符。
3. 用返回的 secret 轮询 POST `/pair/{id}/poll`，JSON `{secret:"..."}`。
4. 电脑 pending 列表出现请求，由电脑调用 approve。
5. poll 得到 `{status:"approved",token:"..."}`；待审批 pending，拒绝 rejected。

绑定请求也在 5 分钟后失效，过期/secret 不匹配为 410；重复消费 code 也为 410。最多 50 个待绑定请求，超过 429。审批过期或已处理请求返回 404。Token 只在批准后的 poll 提供，状态接口不返回 Token。设备 Token 有效期 90 天，数据库只保存其哈希；撤销或过期后重新配对。

## 设备调用（19879，设备 Token）

请求头 `Authorization: Bearer <device-token>`。

| 方法与路径 | 成功响应 |
| --- | --- |
| GET `/v1/session` | `{id,name}` |
| GET `/v1/changes` | `{projects}`，项目列表或内容提交后的变更计数 |
| GET `/v1/projects` | `{id,name,updated,episodes}` 数组 |
| GET `/v1/projects/{id}` | 完整 Project |
| PUT `/v1/projects/{id}` | 完整 Project 和当前 revision，返回新 Project，保存历史 |
| GET `/v1/projects/{id}/media/{name}` | 媒体文件 |
| GET `/v1/projects/{id}/history` | `{id,revision,reason,updated,name}` 数组 |
| GET `/v1/projects/{id}/history/{revision}` | `{reason,project}`；路径用列表的 8 位字符串 id |

手机没有设置、生成、事务、恢复历史或桌面凭据管理接口；`/assets/*` 用于静态页面资源。POST/PUT/PATCH 最大 20 MiB，关闭网关 503，来源不允许 403，无效/撤销/过期 Token 401，版本冲突 409。编辑前读取最新完整 Project，冲突后保留本地编辑并合并。
