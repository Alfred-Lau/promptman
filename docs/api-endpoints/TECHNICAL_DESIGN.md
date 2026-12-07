# Promptman API 与模型管理技术设计

版本：0.2 · 2026-11-19 · 状态：按评审修订，未实现
关联：[PRD](./PRD.md)

## 1. 代码依据与接入面

| 当前文件 | 已观察到的行为 | 建议调整 |
|---|---|---|
| `electron/main/store.ts` | settings.ai 保存单组 provider/apiKey/baseUrl/model | 非敏感兼容信息保留；秘密迁出，读接口返回脱敏 DTO |
| `src/components/Settings.tsx` | AI 服务配置区 | 替换为管理模块入口 |
| `electron/main/aiPolish.ts` | 润色从当前配置获取地址和 Key | 接入统一 resolver/executor |
| `electron/main/ipc.ts` | ai:generate、audio:transcribe 等 | 保持业务入口，转交服务层 |
| `electron/main/gatewayServer.ts` | 代理依赖单组 AI 配置 | 解析网关独立入口绑定与显式模型策略，特征测试锁定迁移行为 |
| `electron/main/audio.ts` | 本地 Whisper pipeline | 封装 local-whisper adapter |
| `electron/preload/index.ts` | 暴露通用 invoke/send | 新模块使用限定方法与通道；审计旧通道秘密可达性 |
| `electron/main/extensionServer.ts` | 扩展本地 HTTP 服务 | 复用执行器，不新增凭证明文读取端点 |
| `electron/main/sqlitedb/schema.ts` | 本地 SQLite schema | 集成版本化迁移 |
| `src/lib/aiProviderModels.ts`、主进程同名文件 | 模型与服务预设 | 逐步收敛为共享非敏感 registry |

本设计基于当前工作区阅读，不是完整安全审计。已有未提交业务变更不属于本次文档范围。

## 2. 架构决策

React UI → 类型化 preload API → 主进程 EndpointService → SQLite Repository / SecretVault / BindingResolver / AdapterRegistry → 本地模型或远程服务。

不增加 Vercel/云服务依赖。Next.js 不承载密钥代理。所有远程模型调用在 Electron 主进程侧统一执行；现有本地网关只作为受认证的调用入口。

拟新增 `electron/main/endpoints/`，按 repository、service、vault、resolver、executor、adapters、migration、validation 拆分；共享 DTO 放 `electron/shared/endpoints.ts`；UI 放 `src/components/api-endpoints/`，调用封装放 `src/lib/apiEndpoints.ts`。这些是拟建路径，不代表当前已有实现。

首版实现配置存储、安全迁移与现有调用接入；媒体执行器、媒体测试台和调用日志 UI 后移至对应阶段。Binding 是内部实体，由服务卡片操作自动维护。

## 3. 数据模型

所有实体 UUID、UTC 时间、revision；引用关系使用外键。推荐与现有 SQLite 共用连接和迁移机制，不另建跨库事务。

| 表 | 核心字段 | 约束 |
|---|---|---|
| api_endpoints | id,name,provider_label,adapter_id,base_url,enabled,revision | adapter 明确决定路由，禁止根据 URL 猜协议 |
| api_credentials | id,label,auth_type,masked_hint,allowed_origins,status,active_version | 元数据无明文 Key；多字段凭证秘密整体加密 |
| api_credential_versions | credential_id,version,ciphertext,backend,created_at,revoked_at | 与 OS 账户绑定，不可作为便携密钥备份 |
| api_endpoint_credentials | endpoint_id,credential_id | 多对多绑定；仅绑定不等于授权新目标 |
| api_models | id,endpoint_id,remote_model_id,label,declared_capabilities,enabled | unique(endpoint_id,remote_model_id) |
| api_bindings | id,model_id,credential_id,enabled,revision | 无认证时 credential_id 可空 |
| api_binding_presets | binding_id,capability,parameters,revision | 联合唯一，参数按能力校验 |
| api_entrypoint_routes | entrypoint_id,capability,mode,binding_id,model_policy,public_alias,revision | mode=follow/fixed；fixed 必须有 binding；网关策略独立 |
| api_defaults | capability,binding_id,revision | capability 唯一 |
| api_probe_results | binding_id,config_revision,capability,status,error_code,tested_at | 配置/凭证变化后旧结果不再有效 |
| api_request_logs | request_id,binding_id,capability,status,error_code,duration_ms,created_at | 无请求正文、媒体、密钥或原始响应 |
| api_migrations | name,status,source_fingerprint,completed_at | 幂等标记，不存源秘密 |

能力枚举：text.generate、vision.understand、image.generate、image.edit、audio.transcribe、audio.synthesize、audio.understand。流式输出、文件格式、大小、voice、语言等属于能力约束而非另一个服务商类型。

参数合并顺序为适配器默认、当前能力预设、本次参数。合并后统一校验；更换模型不能沿用无效参数。无执行器的模型可存储并设能力默认，执行解析必须返回 CAPABILITY_UNSUPPORTED，不得发请求。

声明能力与验证结果分离；服务商模型列表通常不足以证明能力。资格判断同时检查 adapter 支持、模型声明、配置完整和资源启用。未验证可由用户明确发起测试，不把旧测试结果当作可用性保证。

## 4. 凭证安全边界

SecretVault 提供 put、rotate、resolveForRequest、revoke、delete，renderer 只获得掩码和状态。新秘密仅经指定写入方法提交，不出现在 IPC 返回值中；清空表单，禁止持久化到 localStorage、状态缓存和调试日志。

使用 Electron safeStorage 封装 OS 保护的加密，密文入 SQLite；在 app ready 后检查能力，Linux basic_text 或加密不可用时拒绝持久保存秘密。仓库声明 Electron 39，实施时以安装版本类型与版本对应文档为准，不直接依赖最新版异步方法。官方最新文档已标记较新版本同步 API 的弃用，应将实现隔离在 Vault 内便于未来升级。[safeStorage 官方说明](https://www.electronjs.org/docs/latest/api/safe-storage)

保护范围是磁盘泄漏风险缓解，不承诺抵御被控制的当前用户会话或进程内存读取。JavaScript 字符串无法保证物理擦除，应限制秘密生命周期，不记录请求对象。应用卸载和跨机器恢复后不能假设原密文可解密，需重新输入 Key。

IPC 必须校验调用窗口与 senderFrame 来源、负载 schema、权限和长度；开启隔离并限制导航。新增窄接口不能替代对现有 settings:get、settings:update、日志通道的检查，必须防止其绕过新规则。依据 [Electron 安全指南](https://www.electronjs.org/docs/latest/tutorial/security)。

## 5. 服务契约（设计级，不是已实现 API）

统一返回 `{ok:true,data}` 或 `{ok:false,error:{code,message,requestId?,retryable}}`；message 来自受控错误映射。

| 方法 | 请求重点 | 返回/规则 |
|---|---|---|
| endpoints.list/get | 过滤、分页、id | 脱敏 EndpointDTO |
| endpoints.create/update | 元数据、expectedRevision | 新 revision；冲突 CONFIG_CONFLICT |
| endpoints.impact/delete | id | 引用列表；有引用时拒绝直接删除 |
| credentials.create/rotate | label、secret、allowedOrigins | 只返回 ID、掩码、版本 |
| credentials.disable/delete | id、expectedRevision | 事务校验引用，撤销阻止后续解密 |
| models.discover/upsert | endpointId/model | 发现不自动覆盖用户能力或默认 |
| bindings.upsert | modelId、credentialId、parameters | 校验认证和能力约束 |
| routes.set | entrypointId、mode、bindingId、网关模型策略、expectedRevision | 校验入口能力及固定绑定，广播 revision |
| defaults.set | capability、bindingId、expectedRevision | 原子修改并广播脱敏变更事件 |
| probes.run/cancel | bindingId、capability、媒体句柄 | probeId；进度按订阅窗口返回 |
| config.export/importPreview/importCommit | 文件句柄、冲突策略 | 导出无秘密；导入先预览再提交 |

外部本地 HTTP 网关不开放 credentials/config 管理方法。IPC 内部方法名与传输通道由实现确定；不对 renderer 提供通用“任意 URL + 任意认证”代理。

## 6. 请求解析与切换一致性

1. 接收可信业务入口标识与可选 bindingId；入口能力由主进程注册表确定。优先级为本次选择 > 入口 fixed binding > 入口 follow 的能力默认，禁止 renderer 伪造网关入口权限。
2. 在一致读事务中校验端点、模型、凭证、能力、版本，产生 RequestSnapshot。
3. 快照包含 requestId、bindingRevision、adapterId、最终目标、modelId、参数、credentialId/version；不含可被日志序列化的明文秘密。
4. 入队后使用固定快照。发出前再次检查端点/模型/binding 未禁用或删除、凭证版本未撤销、目标授权仍有效，再临时解密；禁止在发出时重新解析全局默认。
5. 执行后写脱敏结果；释放秘密引用。P1 媒体执行同时释放媒体句柄。

轮换创建新凭证版本，新请求使用新版本；旧版本被撤销则尚未发出的任务返回 CREDENTIAL_REVOKED。已经发出的请求无法保证撤回，UI 必须说明。默认切换通过事务 + expectedRevision 防止覆盖；事件携带配置 revision，窗口丢事件后可重新拉取。

禁用与发送准入在主进程同一调度器串行处理：禁用事务提交前已获发送准入的请求视作执行中，尝试 abort；提交后尚未获准入的请求拒绝。凭证撤销采用同样规则，避免检查与发送之间出现未定义竞态。

删除使用 RESTRICT 语义；替换引用并删除必须同事务。禁用资源前展示影响列表，可选择清空受影响默认或指定替代项；不自动选其他服务。

### 网关契约

网关独立保存固定/跟随路由，迁移及新建默认固定，不随润色切换。端点与凭证只来自受控绑定。透传模式保留调用方 model，缺失返回 MODEL_REQUIRED；不以该字段选择任意端点。固定映射只接受 public_alias，映射到绑定模型，其他值返回 MODEL_NOT_ALLOWED；执行诊断记录实际模型。

迁移前对现有 gatewayServer 的 model、协议转换、流式响应及使用量行为做特征测试，将现有行为映射到显式策略。若现有行为不能无损表达，迁移不得自动激活网关，须保留原配置并提示用户选择；不能假定“读取文字默认”就是兼容。

## 7. 适配器边界与多模态执行

本节媒体相关管线为 P1 设计边界，P0 不要求实现；P0 仅管理声明和复用现有文字、本地语音执行。

每个 adapter 声明支持的 capability、认证方式、地址规则、参数/媒体约束，以及 discoverModels、probe、execute、cancel 能力。不是所有适配器都必须实现模型发现或取消远端任务。

不要在通用层统一拼 `/v1`：适配器定义 base URL 语义与相对路由，UI 预览最终路径，测试覆盖已有路径、尾斜线、反向代理前缀等。Anthropic 原生与兼容服务使用不同明确协议标识。

多模态输入使用主进程生成的媒体句柄，校验大小、实际格式、路径作用域；不要接受 renderer 任意本地路径。大文件走文件/流式管线，避免 IPC Base64 复制。云 ASR 将既有采样数据转为适配器支持的容器，并验证采样率；本地 Whisper 保持原有输入路径。TTS 声音与编码参数由适配器定义，不能跨服务直接复用 voice ID。

支持异步任务的服务需 submit/poll/cancel 生命周期，未接入的协议直接返回 CAPABILITY_UNSUPPORTED，不冒充同步完成。图像/音频输出做内容类型、大小与下载目标校验，临时文件在正常结束/崩溃恢复清理；默认 24 小时清理周期为实现参数。

## 8. 网络策略和错误语义

远程默认 HTTPS；本地回环 HTTP 明确允许。局域网按用户授权的具体目标开放；拒绝云元数据目标、URL userinfo、秘密 query、非 HTTP(S) 协议。DNS 解析与实际连接目标均校验，防止校验后换址；默认拒绝重定向，尤其不能将 Authorization 转发到其他 origin。导入配置不授予新网络目标携带现有秘密的权限。

建议可配置初值：连接超时 10 秒、文字总时长 120 秒、媒体总时长 300 秒、最大并发 3；按真实适配器测试调整。取消本地等待不等于取消计费。

模型发现等幂等读取最多重试一次；生成、转写、合成默认不自动重试。只有服务方已验证幂等键语义才可安全增加重试；429 尊重 Retry-After 并提示，不换 Key 绕过限制。

错误码：INVALID_CONFIG、CAPABILITY_UNSUPPORTED、AUTH_FAILED、FORBIDDEN、MODEL_NOT_FOUND、RATE_LIMITED、QUOTA_EXCEEDED、TIMEOUT、NETWORK_ERROR、TLS_ERROR、VAULT_LOCKED、CREDENTIAL_REVOKED、CONFIG_CONFLICT、RESOURCE_DISABLED、MODEL_REQUIRED、MODEL_NOT_ALLOWED、CANCELLED、UPSTREAM_ERROR。区分限流与额度必须依据已验证响应，无法确定时用通用上游错误。

首版仅保留排障必需的脱敏日志，不建设调用记录 UI。日志默认保留 7 天、最多 1000 条，记录 ID、耗时、能力和错误码；不记完整 URL query、Header、prompt、媒体或原始错误对象。配置导出仅含端点、模型、无秘密参数、凭证占位标签；导入创建新 ID，缺失凭证标为待配置，不能自动更改当前默认。

### 备份与恢复

凭证密文可以存于业务 SQLite，但应用备份不得复制整个数据库或 WAL/SHM。备份服务按允许表和字段逻辑导出：排除 credential_versions、秘密字段、秘密指纹与原始迁移源；凭证只导出占位 ID/标签。一般 Header 与参数也必须通过非秘密 schema 白名单，不把任意 JSON 当作安全配置。

恢复创建待配置凭证占位，保留模型和路由引用但阻止执行；补齐 Key 后显式启用。备份格式携带 schemaVersion，导入前预览、验证、事务提交。审计所有现有整库导出入口并替换或禁止；OS 自行备份不在应用控制范围内。

## 9. 旧配置迁移与回退

1. 发布迁移前审计 settings 的磁盘序列化、备份、导出和同步路径，确认秘密实际存放位置；不能仅删除类型字段。
2. Vault 可用后，读取旧 settings.ai，按 provider 与地区解析原有效地址，不改变模型与协议。
3. SQLite 事务创建端点、密文凭证版本、模型、文字 binding/default、现有入口 fixed 路由及迁移标记。缺 Key 的旧配置迁为草稿；本地 Whisper 注册为本地识别默认并固定转写入口，除非已有新设置；网关按上述特征测试策略迁移。
4. 验证可解密与引用完整后，原子重写旧设置删除 apiKey。数据库成功而设置清理失败时，下次依据迁移标记重做清理，不重复创建。
5. 普通 settings 返回立即脱敏；旧写接口不能重新写入 apiKey。现有调用通过主进程兼容 facade 解析新 binding，禁止把解密结果再写回 settings。
6. 旧设置备份不再额外复制明文密钥；对历史副本明确说明删除并不保证存储介质物理擦除，可建议轮换旧 Key。

密钥库不可用时暂停迁移，保留源文件供重试，新 UI 提示恢复；未完成迁移的远程 AI 调用暂停，本地 Whisper 和非 AI 功能可用，不回退到旧明文调用路径。不擅自删除唯一凭证。新代码不能宣称已完成安全迁移。回退 UI/执行器可保留新库并走兼容 facade；不支持为了旧二进制降级而还原明文 Key。分阶段发布需验证失败/崩溃恢复。

### 迁移状态机

- pending：尚未开始；禁止旧 settings API 返回秘密。
- blocked：Vault 不可用或数据校验失败；保留原配置，远程 AI 暂停，可重试。
- committed_pending_cleanup：新库事务已提交但旧文件未清理；远程 AI 暂停，下次只执行校验/清理，不重复创建。
- ready：新库可解密且旧秘密清理成功；开放远程调用。

状态只能在持久化成功后推进。中途崩溃依迁移记录恢复；不写含源 Key 的临时备份。迁移失败不阻止应用启动，不自动删除旧配置。测试覆盖每个持久化边界及重启。

## 10. 验证计划与发布闸门

- 单元：选择优先级、能力匹配、地址合并、目标授权、错误脱敏、版本冲突、引用完整性。
- 集成：加密 round-trip、锁库/basic_text 拒绝、迁移中断恢复、重复迁移、凭证轮换与排队任务、设置旧接口绕过测试。
- HTTP fixture：401/403/404/429/5xx、SSE 中断、重定向、慢响应、错误模型列表、非 JSON、媒体大小与内容不符；禁止真实秘密进入 fixture。
- E2E：PRD A01–A18；原润色、生成、语音、本地网关、扩展调用回归；多窗口切换与应用重启。
- 平台：macOS Keychain、Windows DPAPI；Linux 若发布则覆盖有/无 secret service。签名版本升级后验证密文可读。
- 真服务：每个首发适配器至少一个已授权小请求，验证首版现有执行能力；P1 每增加视觉/音频执行器再验收相应能力；记录费用和服务版本，不以 mock 代替联调。
- 泄漏扫描：用专用测试假 Key，扫描数据库明文字段、设置 JSON、导出、IPC DTO、日志、崩溃报告；密文存在不是泄漏。

必须通过秘密不外泄、迁移可恢复、默认切换一致、现有调用不回归四项闸门。建议顺序：基础存储与安全 → 服务卡片与默认项 → 入口绑定/文字迁移/网关兼容 → 跨平台验收。多模态执行与入口另行安排。补充测试：参数跨能力隔离、固定网关不受润色切换影响、model 策略、禁用/发送竞态、过滤备份恢复。此文档未运行产品测试，因为本次只新增设计文档。

## 11. 未决风险

首批真实厂商仍待确定，不能提前承诺其兼容多模态 API；真实响应 schema 应在实现前查厂商官方文档。现有通用 IPC、设置返回值、日志和网关认证需做专项审查。图片生成工作台、团队共享与自动容灾会显著扩大范围，应独立立项。

## 12. v0.2 实施边界

首版交付配置管理、入口路由和已有调用兼容；通用凭证仅保管，无任意调用/复制接口。P1 才新增媒体执行器。原 3–4 周估算不再采用，先完成网关特征测试、迁移恢复和备份路径审计，再拆分工期。
