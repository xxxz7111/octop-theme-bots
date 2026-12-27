# octop-theme-bots v0.1.2 决策模型页面报错审计报告

- 审计对象：`/data/octop/agents/YDA94E/projects/octop-theme-bots`（git HEAD `5876224 Release Octop Bots Pro v0.1.2`）
- 审计方式：只读源码审查 + Playwright（Chrome headless）实测 + curl 接口核对
- 约束：未修改生产代码、未修改 `/data/octop/venv` 与生产主题 `/data/octop/themes/bots-pro`、未重启 16088、未改动生产数据；仓库只新增本报告文件
- 实测日期：2026-12-27

## 一、结论

1. **用户反馈的「设置与控制台 → 模型配置 → 决策模型 → 自定义」报错，在真实后端（5198 代理 16088）上稳定复现，根因是 P0-1，而不是决策主页面本身。**
   触发点是点击「自定义」卡片底部「点击编辑此决策模型」打开编辑 Sheet；`DecisionSettingsPanel.tsx:332-349` 给 `AutoComplete` 传入 `<Input>` 作为 `children`，而 `controls.tsx:1320-1353` 的 `AutoComplete` 没有解构 `children`，`...rest` 将它透传给 `controls.tsx:1389-1400` 的原生 `<input>`。React 19.3.1 禁止 void element 拥有 children，直接抛 `Error: input is a void element tag and must neither have children nor use dangerouslySetInnerHTML.`（生产构建对应 Minified React error #137）。该异常被 `SettingsConsoleModal` 内层 compact `GlobalErrorBoundary` 捕获，表现为设置弹窗内容区显示「出错了」。JEV、Microsoft、自定义三个卡片都会触发；Laya 卡片走 `Radio.Group` 不触发；只点击卡片选中或停留在主面板不会挂载 `DrawerFields`/`AutoComplete`，因此容易误判为“无法复现”。

2. **如果用户看到的是整页/全屏「出错了」，且设置弹窗也消失，那是另一条独立崩溃链 P0-2：Chat 区常驻请求 `/api/providers/resolved` 得到 `{}`（非数组）。**
   `useChatComposerResources.ts:611-625` 把接口结果直接 `setModelCatalog({ models: data })`，`ChatInputActionsRow.tsx:511/525/533/545` 对 `availableModels` 调用 `.find/.filter`，报 `TypeError: availableModels?.find is not a function`。由于 `BotsChatStage` 在 `BotsAppShell` 中始终挂载，且 Chat 区没有独立错误边界，异常冒泡到 `App.tsx:91-95` 包住整个应用的根 `GlobalErrorBoundary`，连带让设置/控制台入口消失。真实 16088 的 `/api/providers/resolved` 返回数组、正常；但 5199 的 mock（监听 8088）对未实现路由统一返回 `200 {}`，已实测 5199 的 `/chat` 与 `/admin/models?tab=decision` 均复现该整页错误。5198 + route 拦截把 `/api/providers/resolved` 改成 `{}` 也复现出完全相同的堆栈和详情。**P0-2 与决策业务无直接关系，但会放大为整站不可用。**

3. **另有独立稳定性问题：**
   - **P1-1**：`useChatNavigation.ts:248-256` 的 `resetNavForAgentSwitch` / `markInitialNavDone` 是每次 render 新建的普通函数，导致 `useChatSessionActions` 的 `handleNewChatWithAgent` / `navigateToAgent` 以及 `Chat/index.tsx:1716-1722` 的回调引用持续变化，`Chat/index.tsx:1724-1787` 的 `registerChatStage` effect 每次 render 重新执行并 `setChatStage(new bridge)`，`BotsAppShell` context value 变化又触发 Chat 重渲染，形成 `Maximum update depth exceeded` 循环。
   - **P2-1**：`useToolUiDockButtonStyle.ts:35-70` 在 `ResizeObserver` 回调里无条件 `setButtonStyle({ top, left })` 新对象，没有相等性判断，是另一条 `Maximum update depth exceeded` 来源。
   - **P2-2**：决策接口缺乏运行时响应形状防御：GET 返回 `services: {}` 时 toast 直接显示原始 `settings.services?.find is not a function`；PUT 已保存成功但响应 `{"services":{}}` 时，`applySaved(saved)` 在保存 `try` 块内抛错被 catch，前端误报保存失败并显示原始 TypeError；`services[].endpoint` 为数字时打开抽屉会在 `endpoint.includes` 抛错并被 compact boundary 捕获。

4. **决策页正常路径经验证可用：** 主面板加载/展示四张决策服务卡片、启用开关、任务筛选卡与折叠面板正常；主面板保存（响应形状正常时）显示「决策模型设置已保存」；仅授予 `model_decision` 权限的用户只看到「决策模型」tab 且可正常使用；无权限用户显示「没有权限」页；Laya 抽屉可正常打开，Escape 只关闭抽屉、不关闭设置弹窗。

## 二、问题清单表

### 2.1 主问题清单

| 编号 | 严重度 | 文件:行号 | 现象 | 根因 | 修复建议 | 是否需改后端契约 |
| --- | --- | --- | --- | --- | --- | --- |
| P0-1 | P0 | `packages/app/src/pages/Settings/Models/components/DecisionSettingsPanel.tsx:332-349`；`packages/app/src/ui/components/controls.tsx:1320-1353,1389-1400` | 点击 JEV/Microsoft/自定义卡片的「点击编辑/配置此决策模型」打开编辑抽屉，弹窗内立即显示「出错了」；Laya 正常；生产构建可能显示 Minified React error #137 | `AutoComplete` 未解构 `children`，`...rest` 将 `<Input>` 透传给原生 `<input>`；React 19.3.1 禁止 void element 有 children | `AutoComplete` 显式接收/忽略 `children`（只提取 `placeholder`/`spellCheck` 等展示 props，或改 `inputProps`），绝不透传给 `<input>`；或调用点去掉 `<Input>` 子元素直接给 `AutoComplete` 传 props | 否（纯前端） |
| P0-2 | P0 | `packages/app/src/pages/Chat/hooks/useChatComposerResources.ts:611-625`（另 `:299,:703,:762`）；`packages/app/src/pages/Chat/components/ChatInputActionsRow.tsx:511,525,533,545`；`packages/app/src/pages/Chat/hooks/useChatContextWindow.ts:51,79`；`packages/app/src/api/modules/provider.ts:28-31`；`packages/app/src/api/request.ts:478`；`packages/app/src/pages/Chat/index.tsx:2118,2431,2502` | `/api/providers/resolved` 返回 `{}` 时整页「出错了」，设置弹窗消失；技术详情为 `availableModels?.find is not a function`。5199 mock 及 5198 拦截均可复现 | `request<T>` 仅编译期泛型 `as T`，无运行时数组校验；`setModelCatalog` 把 `{}` 当数组；多个消费点假定数组；常驻 `BotsChatStage` 无独立 ErrorBoundary，异常到达根 `GlobalErrorBoundary` | `listResolvedModels`/`useChatComposerResources` 校验 `Array.isArray(data)`，否则返回 `[]` 或保持 null；`ChatInputActionsRow`、`useChatContextWindow` 等统一做数组 guard；给 `BotsChatStage` 加独立 compact ErrorBoundary；修正 mock/代理对 `/api/providers/resolved` 的响应（真实后端应返回数组） | 否（前端防御；代理/mock 需修正模拟数据，真实后端契约本身返回数组） |
| P1-1 | P1 | `packages/app/src/pages/Chat/hooks/useChatNavigation.ts:248-256`；`packages/app/src/pages/Chat/hooks/useChatSessionActions.ts:51-133`；`packages/app/src/pages/Chat/index.tsx:798,1136,1716-1722,1724-1787`；`packages/app/src/bots-theme/shell/BotsAppShell.tsx:230-237,391-424` | `/chat` 或决策页加载/停留数秒后 console 反复出现 `Maximum update depth exceeded`（实测 dev stack：`BotsAppShell.tsx:188:7 ← Chat/index.tsx:1473:7`） | `resetNavForAgentSwitch`/`markInitialNavDone` 未 `useCallback`，每次 render 新引用；下游回调与 `registerChatStage` effect 依赖每 render 变化 → `setChatStage` 新对象 → context value 变化 → Chat re-render → 循环 | 两个函数改 `useCallback(..., [])`（只使用 refs）；可选加固 `registerChatStage` 做引用/浅比较，或拆分 `BotsWorkspaceContext` 的 state 与 actions，避免 Chat 订阅自身注册状态 | 否（纯前端） |
| P1-2 | P1 | `packages/app/src/bots-theme/settings-hub/SettingsConsoleModal.tsx:563-584`；`packages/app/src/bots-theme/shell/BotsAppShell.tsx:498-511`；`packages/app/src/components/ErrorBoundary/index.tsx:97-146`；`packages/app/src/App.tsx:85-96` | Chat 区任意未捕获异常显示整页「出错了」并连带关闭/卸载设置弹窗；而设置页自身异常只显示弹窗内 compact 错误页 | compact `GlobalErrorBoundary` 只包 `nonChatRoutes` 的 `Routes`；`BotsChatStage` 与 `SettingsConsoleModal` 同级常驻；根边界包住 `ThemeProvider` 与整个 `ThemedApp`，粒度过大 | 在 `BotsChatStage`/Chat 区外围包独立 `GlobalErrorBoundary compact`（带重置 key），将异常隔离在聊天区；根边界只作全局最后兜底 | 否（纯前端） |
| P2-1 | P2 | `packages/app/src/pages/Chat/hooks/useToolUiDockButtonStyle.ts:35-70`；调用点 `packages/app/src/pages/Chat/components/MessageBubble.tsx:675-679` | 含插件工具 UI 卡片的会话出现 `Maximum update depth exceeded`（实测 stack 含 `useToolUiDockButtonStyle.ts:28:5 ← ResizeObserver`） | `update` 每次 `setButtonStyle({top,left})` 创建新对象且无相等性比较；`ResizeObserver` 触发/重渲染使 effect 重跑，形成 setState 循环 | `setButtonStyle` 用函数式更新比较 `top/left/right`，值未变返回 `prev`；或仅在尺寸确实变化时更新 | 否（纯前端） |
| P2-2 | P2 | `packages/app/src/pages/Settings/Models/components/DecisionSettingsPanel.tsx:119-165,239,432-464,533-572`；`packages/app/src/api/modules/decision.ts:128-159`；`packages/app/src/utils/apiError.ts:101-115` | (a) GET `/api/settings/decision` 返回 `services:{}` → toast 显示原始 `settings.services?.find is not a function`，面板停留初始值；(b) PUT 已保存成功但响应 `{"services":{}}` → 误报保存失败并显示原始 TypeError；(c) `services[].endpoint` 为数字 123 → 打开自定义抽屉时 `endpoint.includes is not a function`，弹窗内「出错了」 | `decisionApi`/`request` 无运行时形状校验；`savedEndpointsFrom`/`draftsFrom` 假定 `services` 是对象数组且字段为字符串；`persist` 将 `applySaved(saved)` 放在保存 `try` 块中，UI 同步异常被误判为保存失败；`apiErrorMessage` 对非 `ApiResponseError` 直接返回原始 `error.message`；`DrawerFields` 直接调用 `endpoint.includes` | 在 `decisionApi` 或 Panel 入口统一 normalize：`services` 非数组回退 `[]`、`endpoint/model` 非字符串回退默认字符串、布尔字段兜底；`persist` 中保存成功后的 `applySaved` 单独 `try/catch`，不让 UI 同步错误否定已成功保存；非 API 错误展示本地化兜底并 `console.error` 原始错误；`DrawerFields` 使用 `String(endpoint ?? "")` | 否（前端防御；若后端可能返回非契约响应，后端亦应修正） |
| P3-1 | P3 | `packages/app/src/pages/Settings/Models/components/LayaLocalInstall.tsx:50-86`；`packages/app/src/pages/Settings/Models/components/DecisionSettingsPanel.tsx:932` | 抽屉内编辑输入导致父组件重渲染时，`starting` 轮询 interval 被反复销毁/重建（每次重新计时）；若 `layaStatus()` 返回 `logs` 非数组，`next.logs.length` 抛错被 catch 吞掉但状态只更新一半 | `onStatusChange` 由父组件内联箭头函数传入，`apply` 依赖它，轮询 effect 又依赖 `apply`；`apply` 假定 `next.logs` 为数组 | 父组件对 `onStatusChange` 用 `useCallback` 稳定引用，或子组件用 ref 保存最新回调、轮询 effect 只依赖 `status.phase`；`apply` 内对 `logs` 做 `Array.isArray` 防御 | 否（纯前端） |
| P3-2 | P3 | `packages/app/src/bots-theme/settings-hub/SettingsConsoleModal.tsx:133`；`packages/app/src/api/modules/extensions.ts:22-44` | 5198 初始加载出现 `GET /api/extensions/nav` 404 控制台噪声 | 真实后端未实现可选扩展导航接口；代码已捕获 404/405/501 并按空列表处理，仅浏览器资源加载日志产生噪声 | 非决策页缺陷；后续可按需实现接口/代理层处理以消除噪声，排查时不要误判 | 否（可选接口） |

### 2.2 同类防御缺口附录（静态审查，未逐一构造响应实测）

以下均为“直接把接口字段当数组/对象使用”的同类风险，当前真实后端响应正常时不一定触发，列作后续防御加固参考：

| 编号 | 严重度 | 文件:行号 | 静态风险点 | 建议 |
| --- | --- | --- | --- | --- |
| A-1 | P3 | `packages/app/src/pages/Settings/Observability/index.tsx:253-254,720` | `res.applications` 被直接赋值并 `.length` / `clsApps.map`，非数组会抛错 | 赋值前 `Array.isArray(res.applications) ? res.applications : []` |
| A-2 | P3 | `packages/app/src/pages/Settings/Security/ToolGuardRulesPanel.tsx:47-49` | 假定 `catalog.rules`、`raw.content` 存在 | 缺省值/形状校验 |
| A-3 | P3 | `packages/app/src/pages/Settings/Security/index.tsx:134-142` | 直接读取 `cfg.hitl.*`、`defaults.hitl_tool_catalog`、`defaults.hitl_tools` | 可选链与数组回退 |
| A-4 | P3 | `packages/app/src/pages/Settings/HttpsSettings/index.tsx:71` | 假定 `s.tls.domains[0]` | 可选链与数组判断 |
| A-5 | P3 | `packages/app/src/pages/Settings/AdvancedSettings/CaptchaSettings.tsx:108,141` | 假定 `view.available` 为数组并 `.includes` | `Array.isArray(view?.available)` |

注：`packages/app/src/pages/Settings/Models/useProviders.ts:188-229` 已对 providers/presets/resolved 做 `Array.isArray` 校验，并安全处理 `preferences?.preferred_model`，属于较好的现有防御点，建议其他设置页参考。

## 三、一手证据

### 3.1 版本与只读基线

```text
$ git log -1 --oneline
5876224 Release Octop Bots Pro v0.1.2

$ git status --short
?? .octop/

$ grep -n "react:" pnpm-workspace.yaml
7:  react: "^19.3.1"
8:  react-dom: "^19.3.1"

$ node -p "require('./packages/app/node_modules/react/package.json').version"
19.3.1
```

- React 生产构建错误码核对：`packages/app/node_modules/react-dom/cjs/react-dom-client.production.js` 中 `formatProdErrorMessage(137, tag)` 对应 `" is a void element tag and must neither have children nor use dangerouslySetInnerHTML."`，即生产环境会显示 `Minified React error #137`。
- 5198：Vite dev 代理真实后端 16088；5199：Vite dev 代理 mock（`/tmp/mock_octop.py`，监听 8088，未实现路由默认返回 `200 {}`）。
- 生产代码、生产数据与 16088 均未改动；所有异常响应均通过 Playwright route intercept 模拟。

### 3.2 真实后端接口基线（16088 经 5198/直连）

```text
$ curl -sS -H "Authorization: Bearer $(cat /tmp/host_token)" http://127.0.0.1:16088/api/providers/resolved
[{"provider_id":6,"provider_name":"AMD",...}]  # 数组，形状正常

$ curl -sS -H "Authorization: Bearer $(cat /tmp/host_token)" http://127.0.0.1:16088/api/settings/decision
{"enabled":true,"provider":"custom","endpoint":"https://token.sensenova.cn/sensenova-decision/v1/systemone","model":"sensenova-decision","services":[{"provider":"jev","endpoint":"https://openrouter.ai/api/alpha/decisions","model":"typesafe/jev-1.13","api_key_set":false},{"provider":"microsoft","endpoint":"","model":"","api_key_set":false},{"provider":"laya","endpoint":"http://127.0.0.1:8000/v1/systemone","model":"","api_key_set":false},{"provider":"custom","endpoint":"https://token.sensenova.cn/sensenova-decision/v1/systemone","model":"sensenova-decision","api_key_set":true}],"skills":true,"tools":false,"team":true,"threshold":0.6,"tool_min_count":8,"api_key_set":true,"active":true}

$ curl -sS -H "Authorization: Bearer $(cat /tmp/host_token)" http://127.0.0.1:16088/api/settings/decision/laya
# 对象，phase="missing"，logs=[]（形状正常）

$ curl -sS -o /dev/null -w '5198 extensions/nav status=%{http_code}\n' -H "Authorization: Bearer $(cat /tmp/host_token)" http://127.0.0.1:5198/api/extensions/nav
5198 extensions/nav status=404
```

这说明“决策接口本轮真实数据”本身符合前端类型，P2-2 是响应异常/契约破坏时的健壮性问题，不是当前 16088 正常数据导致的崩溃。

### 3.3 真实 5198：P0-1 决策页编辑抽屉崩溃复现

实测脚本：`/tmp/opencode/audit_flow1.py`、`/tmp/opencode/audit_flow2.py`、`/tmp/opencode/audit_evidence.py`

操作路径（真实 16088，无响应拦截）：

1. 打开 `http://127.0.0.1:5198/chat`，点击顶部齿轮 `button[aria-label="设置中心"]` 打开「设置与控制台」。
2. 左侧导航点击「模型配置」，URL 变为 `/admin/models`；顶部 tab 点击「决策模型」，URL 变为 `/admin/models?tab=decision`。
3. 主面板正常显示：启用开关（开启）、四张卡（Jev / Microsoft Decision / Laya / 自定义）、任务筛选卡、保存按钮。截图：
   - `/tmp/opencode/audit-shots/10_settings_open.png`
   - `/tmp/opencode/audit-shots/11_models_tab.png`
   - `/tmp/opencode/audit-shots/12_decision_tab.png`
4. 点击「自定义」卡片底部「点击编辑此决策模型」后，弹窗内容区立即变为「出错了 / 发生意外错误。 / 重试 / 返回首页 / 技术详情」，截图：
   - `/tmp/opencode/audit-shots/13_after_custom_drawer_click.png`

Console 原文（`/tmp/opencode/evidence_decision.txt`）：

```text
%o

%s

%s
 Error: input is a void element tag and must neither have `children` nor use `dangerouslySetInnerHTML`.
    at setInitialProperties (http://127.0.0.1:5198/node_modules/.vite/deps/react-dom_client.js?v=b442b4f1:15744:31)
    ...
 The above error occurred in the <input> component. React will try to recreate this component tree from scratch using the error boundary you provided, GlobalErrorBoundary.
[GlobalErrorBoundary] Error: input is a void element tag and must neither have `children` nor use `dangerouslySetInnerHTML`.
    ...
    at input (<anonymous>)
    at div (<anonymous>)
    at div (<anonymous>)
    at AutoComplete (http://127.0.0.1:5198/src/ui/components/controls.tsx:1548:3)
    at div (<anonymous>)
    at div (<anonymous>)
    at FormItem (http://127.0.0.1:5198/src/ui/components/form.tsx:452:3)
    at form (<anonymous>)
    ...
    at DrawerFields (http://127.0.0.1:5198/src/pages/Settings/Models/components/DecisionSettingsPanel.tsx:151:3)
    ...
    at SheetContent (.../packages/ui/src/components/sheet.tsx:45:3)
    at DecisionSettingsPanel (.../DecisionSettingsPanel.tsx:423:3)
    ...
    at GlobalErrorBoundary (http://127.0.0.1:5198/src/components/ErrorBoundary/index.tsx:10:16)
    at SettingsConsoleModal (.../SettingsConsoleModal.tsx:63:23)
```

逐 provider 抽屉实测（`audit_flow2.py`）：

| Provider | 点击 hint 索引 | 结果 | 截图 |
| --- | --- | --- | --- |
| Jev | 0 | `input is a void element tag` → 弹窗内「出错了」，sheet count 0 | `/tmp/opencode/audit-shots/23_drawer_jev.png` |
| Microsoft | 1 | 同上 | `/tmp/opencode/audit-shots/23_drawer_microsoft.png` |
| Laya | 2 | 正常打开 Sheet，内容含「本机安装 / 尚未安装 / 服务未就绪 / 尚未设为默认 / 安装命令」 | `/tmp/opencode/audit-shots/23_drawer_laya.png` |
| 自定义 | 3 | `input is a void element tag` → 弹窗内「出错了」，sheet count 0 | `/tmp/opencode/audit-shots/23_drawer_custom.png` |

补充：直接访问 `http://127.0.0.1:5198/admin/models?tab=decision`（真实后端）时主面板正常渲染，说明 decision 端点与 tab 切换本身无问题，只有打开非 Laya 编辑抽屉才崩溃；截图 `/tmp/opencode/audit-shots/22_deeplink_decision.png`。手动在 16088 前端“只点卡片”不会挂载 Sheet 的 `DrawerFields`（Base UI Sheet 关闭时 portal 不渲染内容），因此不能复现，这解释了“手动点卡片没报错”的现象。

### 3.4 P0-2 整页 GlobalErrorBoundary 崩溃复现（5198 拦截 + 5199 mock）

#### A. 5198 真实入口 + 拦截 `/api/providers/resolved` 返回 `{}`

脚本 `/tmp/opencode/audit_flow2.py`（TEST A）：直接访问 `/admin/models?tab=decision`，仅将 `**/api/providers/resolved*` route fulfill 为 `{}`。

结果：

```text
URL http://127.0.0.1:5198/admin/models?tab=decision
BODY head: 出错了 |  | 发生意外错误。 |  | 重试 | 返回首页 | 技术详情
Has 出错了: True | has 设置与控制台: False
dialogs 0 modal 0
DETAIL: 技术详情 | availableModels?.find is not a function

console:error %o ... TypeError: availableModels?.find is not a function
    at ChatInputActionsRow (http://127.0.0.1:5198/src/pages/Chat/components/ChatInputActionsRow.tsx:350:43)
    at Object.react_stack_bottom_frame (...)
    ...
console:error [GlobalErrorBoundary] TypeError: availableModels?.find is not a function
```

截图：

- `/tmp/opencode/audit-shots/20_bad_resolved_direct_decision.png`
- `/tmp/opencode/audit-shots/21_bad_resolved_details.png`

#### B. 5199 mock 实际环境复现（非拦截，真实 mock 响应）

```text
$ curl -sS -i http://127.0.0.1:5199/api/providers/resolved
HTTP/1.1 200 OK
Vary: Origin
server: BaseHTTP/0.6 Python/3.12.3
content-type: application/json
content-length: 2

{}
```

脚本 `/tmp/opencode/audit_mock.py`、`/tmp/opencode/audit_mock2.py`：

```text
# 5199 /chat
URL http://127.0.0.1:5199/chat
BODY: 出错了 |  | 发生意外错误。 |  | 重试 | 返回首页 | 技术详情
Has 出错了: True | modal: 0
DETAIL: 技术详情 | availableModels?.find is not a function
NETWORK: [(200, 'GET', 'http://127.0.0.1:5199/api/auth/me'), (200, 'GET', 'http://127.0.0.1:5199/api/providers/resolved')]
console:error TypeError: availableModels?.find is not a function
    at ChatInputActionsRow (http://127.0.0.1:5199/src/pages/Chat/components/ChatInputActionsRow.tsx:350:43)
console:error [GlobalErrorBoundary] TypeError: availableModels?.find is not a function

# 5199 /admin/models?tab=decision
URL http://127.0.0.1:5199/admin/models?tab=decision
BODY: 出错了 |  | 发生意外错误。 |  | 重试 | 返回首页 | 技术详情
Has 出错了: True | modal: 0
```

截图：

- `/tmp/opencode/audit-shots/40_mock5199_chat.png`
- `/tmp/opencode/audit-shots/41_mock5199_decision.png`

上下文源码链（`useChatComposerResources.ts:611-634`）：

```ts
providerApi
  .listResolvedModels(resolvedAgentId)
  .then((data) => {
    if (!cancelled && request === latestRequest) {
      setModelCatalog({ agentId: resolvedAgentId, models: data }); // data = {} 也会被当作数组
    }
  })
```

`provider.ts:28-31` 的 `request<ResolvedModel[]>("/providers/resolved", ...)` 最终在 `request.ts:478` 仅 `return (await response.json()) as T;`，没有任何运行时形状检查。`ChatInputActionsRow.tsx:511` 第一个调用：

```ts
const reasoningModel = availableModels?.find(
  (model) => modelOptionValue(model) === reasoningModelRef,
);
```

当 `availableModels` 是 `{}` 时，`{}.find` 为 `undefined`，调用即抛 `TypeError: availableModels?.find is not a function`。

另：5199 mock 的 `/api/plugins` 也返回 `{}`，导致启动日志出现 `console:warning [plugin-ui] list/load failed: TypeError: plugins is not iterable`（`toolPluginIndex.ts:17`）；这是同一类 mock 未实现路由返回 `{}` 的附带噪声，非决策页主因。

### 3.5 P1-1 / P2-1 无限更新循环证据

#### P1-1 `useChatNavigation` 回调不稳定导致 `registerChatStage` 循环

脚本 `/tmp/opencode/audit_maxdepth.py` 在 `/admin/models?tab=decision` 加载后 8 秒内收集到 2 条 `Maximum update depth exceeded`：

```text
maxdepth count 2
--- error [MAXDEPTH-STACK] Error
    at console.error (<anonymous>:8:48)
    at console.error (http://127.0.0.1:5198/src/main.tsx:21:19)
    at getRootForUpdatedFiber (...)
    at dispatchSetState (...)
    at http://127.0.0.1:5198/src/bots-theme/shell/BotsAppShell.tsx:188:7
    at http://127.0.0.1:5198/src/pages/Chat/index.tsx:1473:7
    ...
--- error Maximum update depth exceeded. This can happen when a component calls setState inside useEffect, but useEffect either doesn't have a dependency array, or one of the dependencies changes on every render.
```

（`BotsAppShell.tsx:188:7` / `Chat/index.tsx:1473:7` 为 Vite dev 转换后的行号，分别对应源文件 `BotsAppShell.tsx:232-237` 的 `setChatStage(bridge)` 与 `Chat/index.tsx:1724-1787` 的 `registerChatStage` effect。）

脚本 `/tmp/opencode/audit_deps.py` 通过 route 拦截 dev module 注入 effect 依赖追踪，重复输出：

```text
warning [TRACKED_EFFECT_DEPS] [{"i":10,"desc":"(targetAgentId) => {\n      clearQueued()"},{"i":12,"desc":"(agentId) => {\n      if (!agentId) retur"}]
warning [TRACKED_EFFECT_DEPS] [{"i":10,"desc":"(targetAgentId) => {\n      clearQueued()"},{"i":12,"desc":"(agentId) => {\n      if (!agentId) retur"}]
...
```

对照 `Chat/index.tsx:1724-1787` 的 effect 依赖数组，索引 10 为 `handleNewChatWithAgentFromSidebar`，索引 12 为 `navigateToAgent`；两者在每次 render 都改变身份。原因是：

- `useChatNavigation.ts:248-256`：
  ```ts
  const resetNavForAgentSwitch = () => { ... }; // 普通函数，每 render 新引用
  const markInitialNavDone = (agentId: string) => { ... }; // 普通函数，每 render 新引用
  ```
- `useChatSessionActions.ts:51-133` 的 `handleNewChatWithAgent` 和 `navigateToAgent` 将它们列入 `useCallback` 依赖，因此每次 render 都重新生成；
- `Chat/index.tsx:1716-1722` 的 `handleNewChatWithAgentFromSidebar` 又依赖 `handleNewChatWithAgent`；
- `registerChatStage` effect 每次 render 重新执行，`BotsAppShell.tsx:232-237` `setChatStage(bridge)` 传入新对象；
- `BotsAppShell.tsx:391-424` 的 context value 因 `chatStage` 变化而更新，`ChatPageInner` 在 `Chat/index.tsx:161` 消费了 `useBotsWorkspaceOptional()`，于是再次 render，形成闭环。

在 `/chat` 实测日志中此前也观察到 3 条 `Maximum update depth`（除上述 BotsAppShell/Chat 链路外，还包含 `useToolUiDockButtonStyle.ts:28:5 ← ResizeObserver` 与 Base UI `FloatingPortal` 的 `chunk-B5XVGMYA.js:459:7` 噪声）。

#### P2-1 `useToolUiDockButtonStyle` 的 ResizeObserver 自触发

`useToolUiDockButtonStyle.ts:35-70`：

```ts
const update = useCallback(() => {
  ...
  const rootRect = root.getBoundingClientRect();
  const cardRect = card.getBoundingClientRect();
  setButtonStyle({
    top: Math.max(0, cardRect.top - rootRect.top) + DOCK_BTN_INSET,
    left: Math.max(0, cardRect.right - rootRect.left) - DOCK_BTN_SIZE - DOCK_BTN_INSET,
  });
}, [enabled]);

useLayoutEffect(() => {
  update();
  ...
  const ro = new ResizeObserver(() => update());
  ro.observe(root);
  ...
}, [enabled, update, ...deps]);
```

每次回调都产生新的 `{top,left}` 对象，没有比较旧值；`MessageBubble.tsx:675-679` 调用时传了 `[toolData.output, registration?.id, rendererVersion]`，且布局更新/resize 会再次触发回调和重渲染，形成 `Maximum update depth exceeded`。

### 3.6 P2-2 决策接口畸形响应与保存误报证据

脚本 `/tmp/opencode/audit_flow3.py`、`/tmp/opencode/audit_flow4.py`：

#### D1 主面板正常保存（对照）

- 拦截 `PUT /api/settings/decision` 并返回符合形状的 `DecisionSettings` 对象。
- 结果：toast/正文出现 `决策模型设置已保存`，未出现保存失败；捕获到的请求 body 正常包含 `services` 数组（jev/microsoft/laya/custom），`api_key`/`source_provider_id` 字段为 `null` 或值。
- 截图：`/tmp/opencode/audit-shots/30_save_success.png`

#### D2 PUT 响应为 `{"services":{}}`（保存成功但前端误报失败）

- 拦截 `PUT` 返回 HTTP 200 `{"services":{}}`。
- 页面正文相关行（无“保存成功” toast，出现原始异常文本）：
  ```text
  保存
  settings.services?.find is not a function
  ```
- 原因：`persist` 在 `try` 中执行 `applySaved(saved)`（`DecisionSettingsPanel.tsx:563`），`applySaved` 调用 `draftsFrom(saved)` → `settings.services?.find(...)`（`:141`）抛错，进入 `catch`（`:566`）执行 `message.error(apiErrorMessage(error, t("common.saveFailed"), t))`；而 `apiErrorMessage` 对普通 `TypeError` 返回原始 `error.message`，没有回退到本地化文案。后端其实已保存成功，但用户看到失败提示且编辑 Sheet 不关闭。
- 截图：`/tmp/opencode/audit-shots/30b_save_bad_response.png`

#### E1 GET `/api/settings/decision` 返回 `services:{}`

- 拦截 GET 返回 `{"services":{},"enabled":true,...}`。
- 页面正文只剩「保存」与 toast `settings.services?.find is not a function`，主面板仍停留在初始默认表单（未填充真实 settings）。
- 截图：`/tmp/opencode/audit-shots/30c_bad_get_services.png`

#### E2 `services[].endpoint` 为数字 123

- 拦截 GET 返回 `services:[...,{"provider":"custom","endpoint":123,"model":456,...}]`。
- 点击自定义卡片 hint 后，弹窗内容区显示「出错了」，sheet 未打开；console：
  ```text
  TypeError: endpoint.includes is not a function
      at DrawerFields (http://127.0.0.1:5198/src/pages/Settings/Models/components/DecisionSettingsPanel.tsx:169:32)
      ...
  [GlobalErrorBoundary] TypeError: endpoint.includes is not a function
  ```
  （dev 转换行 `169:32` 对应源码 `DecisionSettingsPanel.tsx:239` `const keyRequired = endpoint.includes("openrouter.ai") ...`。）
- 截图：`/tmp/opencode/audit-shots/31_bad_endpoint_type.png`

### 3.7 权限、Laya 与正常交互验证（未发现缺陷）

- **仅授予 `model_decision` 权限**（拦截 `/api/auth/me` 返回 `role:"user", permissions:["model_decision"]`）：设置弹窗仍打开，tab 仅显示 `决策模型`，决策面板正常渲染，不暴露对话/向量等无权 tab；截图 `/tmp/opencode/audit-shots/32_limited_permission.png`。
- **无任何权限**（`permissions:[]`）：弹窗显示「没有权限 / 你没有访问此页面的权限，请联系管理员开通。/ 返回聊天」；截图 `/tmp/opencode/audit-shots/33_no_permission.png`。说明 `RequirePermission`/`pathPermissionKeys` 对 `/admin/models` 的 any-of `modelsPage` 权限映射正常。
- **Laya 抽屉 Escape**：真实后端打开 Laya 抽屉后按 Escape，`sheet-content` 从 1 变 0，设置弹窗仍在且仍显示「选择默认服务」；未出现弹窗被误关闭。
- **真实 5198 主面板**：四张卡片与任务卡均可操作，Laya 状态正常显示「尚未安装 / 服务未就绪 / 尚未设为默认」；未发现与用户描述相符的页面加载错误（除上述抽屉与独立 console 噪声）。

### 3.8 截图清单

所有截图位于 `/tmp/opencode/audit-shots/`：

- `10_settings_open.png`：设置中心打开
- `11_models_tab.png`：模型配置页
- `12_decision_tab.png`：决策模型主面板
- `13_after_custom_drawer_click.png`：点击自定义编辑后弹窗内错误页
- `22_deeplink_decision.png`：真实后端深链 `/admin/models?tab=decision` 正常打开
- `23_drawer_jev.png`、`23_drawer_microsoft.png`、`23_drawer_custom.png`：三张卡打开抽屉均出现弹窗内错误页
- `23_drawer_laya.png`：Laya 抽屉正常
- `20_bad_resolved_direct_decision.png`、`21_bad_resolved_details.png`：5198 拦截 `/api/providers/resolved` 为 `{}` 的整页错误
- `40_mock5199_chat.png`、`41_mock5199_decision.png`：5199 mock 环境的整页错误
- `30_save_success.png`：正常保存成功
- `30b_save_bad_response.png`：PUT 畸形响应导致误报错误
- `30c_bad_get_services.png`：GET 畸形响应导致原始 TypeError toast
- `31_bad_endpoint_type.png`：`endpoint` 非字符串导致抽屉崩溃
- `32_limited_permission.png`：仅 `model_decision` 权限的决策页
- `33_no_permission.png`：无权限页

## 四、修复方案（按优先级，最小改动思路，未实际修改）

### 4.1 P0-1：阻止 `AutoComplete` 把 `children` 传给 `<input>`

**最小改动点（推荐，改公共控件一次修复所有调用方）**：

在 `packages/app/src/ui/components/controls.tsx` 的 `AutoComplete` 参数解构中显式取出 `children`，不要让它进入 `...rest`；如需要兼容现有调用点传 `<Input placeholder=... />` 的写法，可从子元素 props 中只提取 `placeholder`、`spellCheck`、`id`、`name`、`autoComplete`、`aria-*` 等非事件展示属性，再合并到自有受控属性之前（确保 `value`、`onChange`、`onFocus` 不被子元素覆盖）：

```tsx
export function AutoComplete({
  value,
  defaultValue,
  onChange,
  onSelect,
  options = [],
  filterOption,
  placeholder,
  disabled,
  allowClear,
  className,
  style,
  children,
  ...rest
}: { /* 现有类型 */ }) {
  const childProps = isValidElement(children)
    ? {
        placeholder: (children.props as any).placeholder,
        spellCheck: (children.props as any).spellCheck,
        // 仅提取安全的展示属性
      }
    : undefined;

  return (
    <div ...>
      <div ref={anchorRef} ...>
        <input
          {...childProps}
          value={current}
          placeholder={placeholder ?? childProps?.placeholder}
          disabled={disabled}
          onFocus={() => setOpen(true)}
          onChange={(event) => { update(event.target.value); setOpen(true); }}
          className="..."
          {...rest}
        />
```

注意：`...rest` 中也必须不再包含 `children`；不要简单把 `children` 透传下去。若不想兼容子元素写法，也可直接在 `DecisionSettingsPanel.tsx:332-349` 删除 `<Input>` 包装，改为：

```tsx
<AutoComplete
  value={model}
  options={preset === "custom" ? [] : modelOptions}
  filterOption={...}
  onChange={onModel}
  placeholder={defaultModel(preset) || JEV_MODEL}
  spellCheck={false}
/>
```

并让 `AutoComplete` 始终忽略/拒绝 `children`。建议同时加一条组件测试：打开 JEV/Microsoft/自定义抽屉时断言 `SheetContent` 存在、`input` 正常渲染且捕获不到 `void element` 错误。

### 4.2 P0-2 + P1-2：接口形状防御与 Chat 区错误隔离

1. **在 API 边界或 Hook 做运行时数组校验**（最小改动是两处都加，防未来回归）：

   `packages/app/src/pages/Chat/hooks/useChatComposerResources.ts:611-625`：

   ```ts
   .then((data) => {
     if (cancelled || request !== latestRequest) return;
     const models = Array.isArray(data) ? data : [];
     setModelCatalog({ agentId: resolvedAgentId, models });
   })
   ```

   同时 `providerApi.listResolvedModels` 可改为：

   ```ts
   listResolvedModels: async (agentId?: string | null) => {
     const data = await request<unknown>("/providers/resolved", {
       headers: bridgeAgentHeaders(agentId),
     });
     return Array.isArray(data) ? (data as ResolvedModel[]) : [];
   },
   ```

2. **消费侧数组 guard**：`ChatInputActionsRow.tsx` 顶部计算 `const models = Array.isArray(availableModels) ? availableModels : [];` 并替换 `availableModels?.find` / `(availableModels ?? []).filter` / `.find` 等；`useChatContextWindow.ts:51,79` 同样先做 `const models = Array.isArray(availableModels) ? availableModels : [];`；`useChatComposerResources.ts:299,703,762` 用局部 `models` 数组。`Chat/index.tsx:2118,2431,2502` 的 `.length === 0` 在数组 guard 后自然安全。

3. **给 Chat 区独立错误边界**（P1-2）：

   在 `BotsChatStage.tsx:19-25` 或 `BotsAppShell.tsx:499-502` 外包一层 compact 边界，使聊天区异常不会打爆设置弹窗：

   ```tsx
   <GlobalErrorBoundary compact resetKey={`${agentId ?? ""}:${threadId ?? ""}`}>
     <ChatPage routeParamsOverride={{ agentId, threadId }} />
   </GlobalErrorBoundary>
   ```

   注意不要改变现有 `BotsChatStage` 的常驻语义；只在异常兜底时显示聊天区局部错误 UI，用户仍可打开设置与控制台。

4. **环境修复**：不要用 mock 的 `200 {}` 代表未实现接口；`/tmp/mock_octop.py`（或实际代理）应为 `/api/providers/resolved` 返回数组（至少 `[]`，或真实样例数组）。生产/测试代理若未命中路由，返回 404 比返回 `{}` 更安全（前端 `.catch` 会安全处理）。

### 4.3 P1-1：稳定导航回调，打断 Chat↔Shell 循环

`packages/app/src/pages/Chat/hooks/useChatNavigation.ts:248-256` 改为 `useCallback`（文件顶部已导入 `useCallback`）：

```ts
const resetNavForAgentSwitch = useCallback(() => {
  initialNavDone.current = null;
  ensureThreadAttemptRef.current = null;
  preferEmptyChatRef.current = false;
}, []);

const markInitialNavDone = useCallback((agentId: string) => {
  initialNavDone.current = agentId;
}, []);
```

这样 `handleNewChatWithAgent`、`navigateToAgent`、`handleNewChatWithAgentFromSidebar` 的引用在下游依赖稳定时不再每次 render 变化，`registerChatStage` effect 不会每次 render 触发 `setChatStage`。

可选加固（降低未来回归）：

- `BotsAppShell.tsx:232-237` 的 `registerChatStage` 可先判断 `chatStageRef.current === bridge` 再 `setChatStage`，避免相同引用重复 setState；
- 将 `BotsWorkspaceContext` 中频繁变化的 `chatStage` 与稳定 actions/ref 拆成两个 context，或让 `Chat/index.tsx` 通过稳定 ref/selector 获取 `registerChatStage`，避免 Chat 因自身注册的 bridge 状态重渲染。

回归测试建议：在 `Chat`/`BotsAppShell` 集成测试中渲染后等待数个 tick，断言 `handleNewChatWithAgentFromSidebar` / `navigateToAgent` 引用稳定，且 `console.error` 不出现 `Maximum update depth exceeded`。

### 4.4 P2-1：消除 `useToolUiDockButtonStyle` 的 ResizeObserver setState 循环

`packages/app/src/pages/Chat/hooks/useToolUiDockButtonStyle.ts:35-55` 在设置前比较新旧值，例如：

```ts
const next = {
  top: Math.max(0, cardRect.top - rootRect.top) + DOCK_BTN_INSET,
  left: Math.max(0, cardRect.right - rootRect.left) - DOCK_BTN_SIZE - DOCK_BTN_INSET,
};
setButtonStyle((prev) =>
  prev &&
  prev.top === next.top &&
  prev.left === next.left &&
  prev.right === next.right
    ? prev
    : next,
);
```

`undefined`/无 card 分支也用函数式更新比较，避免每次 ResizeObserver 初始回调都产生新对象触发重渲染。另可考虑将 `ro.observe` 目标限定为 card/root 中实际影响布局的元素，并避免 `useLayoutEffect` 因调用方 `deps` 数组每次重建 observer 后立即再次 `update()` + `setButtonStyle`。

### 4.5 P2-2：决策接口响应 normalize 与保存结果分离

1. **响应 normalize**（可在 `decisionApi.get/save` 返回前或 Panel 的 `applySaved` 入口）：

   ```ts
   const services = Array.isArray(saved.services) ? saved.services : [];
   const safeServices = services
     .filter((s): s is DecisionServiceConfig => Boolean(s) && typeof s === "object")
     .map((s) => ({
       provider: s.provider,
       endpoint: typeof s.endpoint === "string" ? s.endpoint : "",
       model: typeof s.model === "string" ? s.model : "",
       api_key_set: Boolean(s.api_key_set),
     }));
   ```

   `DecisionSettingsPanel.tsx:119-165` 的 `savedEndpointsFrom`/`draftsFrom` 统一基于 normalized 数组；`DrawerFields` 的 `endpoint.includes` 前保证 `endpoint` 为字符串（或调用处传入 `String(endpoint ?? "")`）。

2. **保存成功与 UI 同步解耦**：`DecisionSettingsPanel.tsx:533-568` 中，`await decisionApi.save(body)` 成功后先记录保存成功，再单独同步 UI：

   ```ts
   const saved = await decisionApi.save({ ... });
   try {
     applySaved(saved);
   } catch (syncError) {
     console.error("[decision] apply saved response failed", syncError);
   }
   message.success(t("models.decisionSaved"));
   return true;
   ```

   如果希望形状异常时立即重拉真实设置，可在 `catch` 中调用 `decisionApi.get()` 再 apply，但不要进入用户可见的“保存失败”分支。

3. **错误展示兜底**：在决策 Panel 的 `.catch` 中优先使用 `parseApiError(error)` 判断是否为后端业务错误；对非 `ApiResponseError` 的普通 JS `TypeError` 显示本地化 `models.decisionLoadFailed`/`common.saveFailed`，同时在 `console.error` 保留原始错误供排查。避免直接把 `settings.services?.find is not a function` 暴露给最终用户。

4. `decisionApi.ts` 的 GET/PUT 类型 `services?: DecisionServiceConfig[]` 可考虑在 API 层使用运行时 schema 校验，至少对 `get()`/`save()` 返回体做统一 normalize。

### 4.6 P3-1：Laya 轮询与日志防御

- `DecisionSettingsPanel.tsx:932` 的内联 `onLayaStatus={(status) => setLayaReady(status.running)}` 改为 `useCallback` 稳定引用（或在 `LayaLocalInstall` 内用 `useRef` 保存最新 `onStatusChange`/`onReady`，轮询 effect 只依赖 `status.phase`）。
- `LayaLocalInstall.tsx:50-57` 的 `apply` 中 `next.logs` 做 `Array.isArray` 检查；`phase` 非法时回退 `EMPTY.phase`，避免状态对象半更新。

### 4.7 建议回归测试与验证命令

- 为 `DecisionSettingsPanel` 增加组件测试：mock `decisionApi`，依次点击四张卡片的编辑 hint，断言 JEV/Microsoft/自定义 Sheet 正常渲染且不抛 `void element`；Laya Sheet 仍正常。
- 为 `useChatComposerResources` / `ChatInputActionsRow` 增加异常响应测试：`listResolvedModels` 返回 `{}`、`null`、`[]`、合法数组；断言不抛异常且 composer 仍渲染。
- 为 `BotsChatStage` 错误隔离增加测试：模拟 Chat 抛错，断言设置弹窗/其他区域仍可渲染。
- 为 `useChatNavigation` / `Chat` 增加回调引用稳定性与 `Maximum update depth` 回归断言。
- 为决策 API 增加 GET/PUT 畸形响应测试：`services:{}`、`services:{...}`、`endpoint:123`，断言不显示原始 TypeError 且保存成功不被误报。
- 通用质量门禁：`pnpm -r --if-present run typecheck`、`pnpm -r --if-present run lint`、`pnpm test`（按仓库脚本执行）。

## 五、无法复现时的排查建议

1. **先区分“整页错误”还是“弹窗内错误”**
   - 若整个页面只显示「出错了 / 发生意外错误。 / 重试 / 返回首页 / 技术详情」，设置弹窗完全不存在（`modal count 0`）：优先按 **P0-2** 排查，抓取 `/api/providers/resolved` 的实际响应。匹配 `availableModels?.find is not a function` 即可确认。
   - 若「设置与控制台」弹窗仍在，仅内容区显示「出错了」，且是在点击某张卡片底部「点击编辑/配置此决策模型」之后：按 **P0-1** 排查，重点看 console 是否有 `input is a void element tag`（生产构建为 Minified React error #137）。
   - 若只是打开决策页主面板就整页错误，但 `/api/providers/resolved` 是正常数组，继续检查浏览器 console 首个未捕获异常与 Network 失败请求，及是否为旧缓存 chunk（`isChunkLoadError` 会尝试自动刷新）。

2. **确认触发动作**
   - 仅点击卡片选中服务、浏览主面板不会挂载编辑 Sheet，不会触发 P0-1；必须点击卡片底部「点击编辑此决策模型 / 点击配置此决策模型」打开抽屉。
   - JEV、Microsoft、自定义三张卡片都应触发 P0-1；Laya 卡片不触发（使用 `Radio.Group`），可作为对照。

3. **核对 `/api/providers/resolved` 响应原文**
   ```bash
   # 浏览器 DevTools Network 或：
   curl -sS -i -H "Authorization: Bearer <token>" http://<host>:<port>/api/providers/resolved
   ```
   必须确认响应是 JSON 数组 `[]`/`[...]`，不是 `{}`、`null` 或 HTML。如果使用 5199/8088 mock 或自建代理，检查未实现路由的默认返回是否为 `{}`；真实 16088 当前返回数组。可对比 `curl` 响应与前端 dev proxy 配置。

4. **抓取 console/pageerror 原文并对照**
   - `input is a void element tag...` / `Minified React error #137` → P0-1，查 `controls.tsx` 的 `AutoComplete` 是否仍把 `children` 放进 `...rest`。
   - `availableModels?.find is not a function`（`ChatInputActionsRow` / `useChatContextWindow`）→ P0-2，查 `/api/providers/resolved` 是否非数组及当前运行的是否 mock/代理环境。
   - `Maximum update depth exceeded` 且 stack 包含 `BotsAppShell`/`Chat/index.tsx` → P1-1；包含 `useToolUiDockButtonStyle`/`ResizeObserver` → P2-1。这两类通常不直接造成决策页主面板“出错了”，但会污染 console 和影响稳定性。
   - `settings.services?.find is not a function` / `endpoint.includes is not a function` → P2-2，抓取 `/api/settings/decision` 响应体，确认 `services` 是否为数组、`endpoint`/`model` 是否为字符串。
   - `GET /api/extensions/nav` 404、`[plugin-ui] list/load failed` 属于可选接口/ mock 噪声，不应作为决策页主因。

5. **确认实际运行环境与版本**
   - 当前审计基线是 `5876224`（v0.1.2），5198 代理真实 16088，5199 代理 mock。用户环境若为生产构建，React 错误信息可能是 `Minified React error #137`，可通过版本与源码映射确认；若版本不同，请提供实际 commit/构建包。
   - 提供以下信息可快速定位：浏览器 URL（`/admin/models?tab=decision` 或从设置弹窗进入）、是否点击了哪张卡片的编辑 hint、完整 console/pageerror 与 componentStack、Network 中 `/api/providers/resolved` 与 `/api/settings/decision` 的状态码和响应原文、当前用户 `role`/`permissions`、是否使用 mock(5199/8088) 或反向代理、以及“出错了”截图（整页或弹窗内）。

6. **权限与正常数据排除项**
   - 无 `modelsPage` any-of 权限（`providers`/`ollama_models`/`onnx_models`/`model_generation`/`voice`/`model_decision`/`search`）是预期显示「没有权限」，不是页面崩溃。
   - 仅 `model_decision` 权限时只显示「决策模型」tab，属预期；此时决策页可用。
   - 真实 16088 的 `/api/settings/decision` 当前 `services` 为 4 项数组，若抓到不是该形状，先检查请求是否被代理/旧服务或测试 mock 改写。
