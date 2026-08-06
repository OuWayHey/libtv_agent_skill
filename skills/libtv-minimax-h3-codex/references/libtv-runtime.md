# LibTV 实时兼容与安全操作

## 目录

- [原则](#原则)
- [1. 发现 CLI](#1-发现-cli)
- [2. 作用域绑定](#2-作用域绑定)
- [3. 模型发现门禁](#3-模型发现门禁)
- [4. 目录漂移快照](#4-2026-08-06-目录漂移快照)
- [5. 上传、创建和回读](#5-上传创建和回读)
- [6. 运行与费用](#6-运行与费用)
- [7. 静音兜底](#7-静音兜底)
- [8. 声音、尾卡与终剪门禁](#8-声音尾卡与终剪门禁)
- [9. 已知 CLI 文档漂移](#9-已知-cli-文档漂移)
- [10. 完成证据](#10-完成证据)

## 原则

所有 LibTV 操作只使用官方 `libtv` CLI。静态文档和本文件的版本快照只用于发现漂移，当前二进制的 `--help` 与实时模型 schema 才是执行依据。禁止拼 HTTP 或猜字段。

## 1. 发现 CLI

Windows 示例：

```powershell
$libtvExe = (Get-Command libtv -ErrorAction SilentlyContinue).Source
if (-not $libtvExe) {
    $candidate = Join-Path $env:USERPROFILE '.libtv\libtv.exe'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) {
        $libtvExe = $candidate
    }
}
if (-not $libtvExe) { throw '未找到 LibTV CLI；停止并请求安装授权。' }

& $libtvExe --version
& $libtvExe --help
& $libtvExe workspace --help
& $libtvExe workspace list --help
& $libtvExe workspace create --help
& $libtvExe workspace use --help
& $libtvExe project --help
& $libtvExe project list --help
& $libtvExe project create --help
& $libtvExe project use --help
& $libtvExe group --help
& $libtvExe group list --help
& $libtvExe group create --help
& $libtvExe group use --help
& $libtvExe upload --help
& $libtvExe node --help
& $libtvExe node create --help
& $libtvExe model --help
& $libtvExe model search --help
```

PATH 缺失不等于未安装。不要因此自动重装或修改机器级 PATH。

macOS/Linux 先用 `command -v libtv`；未命中时再检查安装脚本的标准位置 `~/.libtv/libtv`。只有两处都不存在时才报告缺失，并在安装或升级前取得用户授权。

## 2. 作用域绑定

所有 `use` 都把绑定写进**当前工作目录**的 `.libtv/project.json`。执行前先确认并切到目标制作目录，记录预期绑定文件的绝对路径；禁止在 Skill 安装目录或不明目录里绑定。

已有画布时，不要先执行 `workspace use`：

```text
project use <UUID>
→ 回读 project 摘要，核对画布、workspaceId 与 teamId
→ group list
→ 用户指定/批准的目标 group 缺失时才 group create；否则停止请求选择
→ group use
→ 回读 groupNodeKey 与组内节点范围
```

只有需要在工作区内列出或新建画布时，才使用完整顺序：

```text
workspace list/create
→ workspace use <数字 ID>
→ project list/create
→ project use <UUID>
→ 回读 project 摘要
→ group list
→ 用户指定/批准的目标 group 缺失时才 group create；否则停止请求选择
→ group use
→ 回读 groupNodeKey 与组内节点范围
```

`workspace use` 会清除旧 project/group 绑定；`project use` 会同步画布实际所属的 workspace/team，并清除旧 group，因此 group 最后绑定。名称相同时不要猜 ID、UUID 或 nodeKey，先列出并精确选择。

CLI 1.1.1 的实测帮助与部分旧文档有差异：默认 group 操作不会保证自动创建。始终显式 `group list`；只有用户指定或批准的目标 group 确实缺失时才 `create → use`，不能为了方便自动新增分组。

## 3. 模型发现门禁

```powershell
& $libtvExe model search --type video
& $libtvExe model search --type video H3
& $libtvExe model search --type video Hailuo
```

搜索结果必须结合 stderr 与退出状态判断：网络失败可能同时打印接口错误和空 `matches`。先确认完整列表正常，再看名称查询。当前搜索按 modelKey 全等或 modelName 子串匹配；`MiniMax` 可能只存在于 modelKey 而不命中，应使用 `Hailuo` 或从完整列表检查 key。要求 H3 在完整 video `matches` 中唯一出现；零候选时标记当前环境不可用，多候选时展示差异。`Hailuo` 结果只能用于诊断，禁止静默替换 H3。

然后用候选的当前名称或 key 读取完整 schema：

```powershell
& $libtvExe model '<候选名称或 key>'
```

逐项检查：

- `modality` 必须是 `video`。
- `properties.prompt.maxLength`。
- `properties.modeType.items` 的模式及引用数量。
- `duration` 的 enum，或 min/max/step。
- `resolution`、`ratio`、`count`。
- `config.settings`、`advancedSettings` 和 `originalField`。
- 顶层 `rules`、`rules[*].forModeTypes`、`rules[*].whenHas`、存在时的 `settingsRules` 与其它模式条件。

必须区分三种名称：

- **可选模型名**：`supportModels.matches[].modelName`；只有它可作为节点的 `-s model=`。
- **模型 key**：`matches[].modelKey` / `schema.modelKey`；用于精确查 schema，不得原样传给 `-s model=`。
- **schema 名称**：`schema.modelName`，以及 resolver 顶层可能回显输入值的 `modelName`；只作诊断，不得替代 supportModels 的可选模型名。

创建前记录当前唯一 match 的 `modelName ↔ modelKey`。即使精确 key 或 schema 名称能拉到 tool_spec，只要 H3 不在当前 video `matches` 中，就仍然停止创建和生成。

搜索为空时，只有当前画布节点已经回读出 key，或用户提供可核验 key，才做精确 schema 查询；该查询仅用于诊断。精确 key 返回 schema 但模型不在当前可选列表时，视为残留 schema，生产门禁仍失败。不要用仓库快照盲猜或提交付费任务。

## 4. 2026-08-06 目录漂移快照

同一 CLI、账号和日期的两次只读查询出现不一致：第一次 H3 出现在搜索结果，数分钟后 H3 从完整可选列表消失；`Hailuo-2.3 Fast`、`Hailuo-O2`、`Hailuo-2.3` 仍正常列出。精确 key 此时仍能返回下列 schema：

| 字段 | 值 |
|---|---|
| `schema.modelName` | `Minimax H3` |
| `modelKey` | `MiniMax-Hailuo-H3` |
| modality | video |
| prompt | 最多 2000 字符 |
| count | 1、2、4 |
| duration | 5–15 秒，step 1 |
| resolution | 768P、2K |
| 单图 | `singleImage2video`，1 张 |
| 首尾帧模式 | `frames2video`，schema 接受 1–2 张；本工作流做首尾帧时要求 2 张 |
| 混合参考 | `mixed2video`，1–15 条；视频最多 3、图片最多 9、音频最多 3 |
| 图片模式比例 | `adaptive`，由参考图主导 |
| 声音开关 | schema 未提供可确认字段 |
| rules | 始终要求 prompt；mixed 模式带 audio 时还要求至少 1 个 image 或 video |

这只能证明服务端仍保留 H3 tool schema，不能证明当前账号可选择或执行 H3。当前生产状态应判为 blocked，直到 H3 重新出现在实时可选列表，并且未运行节点能创建、回读出正确 modelName/参数。不要把相邻的 Hailuo 2.3/O2 schema 套到 H3；如要改用它们，必须让用户明确选择并按各自时长/模式重新规划。

## 5. 上传、创建和回读

上传使用绝对路径、唯一节点名和明确类型：

```powershell
& $libtvExe upload 'RUN-S01-首帧' -t image -f 'C:\absolute\frame.png'
```

创建节点必须使用当前 `node create` 语义：

```powershell
& $libtvExe node create 'RUN-S01-H3视频' -t video `
  -s 'model=<实时 modelName>' `
  -s 'modeType=singleImage2video' `
  -s 'duration=<实时支持值>' `
  -s 'resolution=<实时支持值>' `
  --prompt '<已压缩且通过长度检查的当前镜 Prompt>' `
  --left 'RUN-S01-首帧'
```

只有目标模型通过可选列表门禁后才创建未运行节点。随后查询节点，核对 params、data、输入边、媒体顺序和输出状态，再决定运行。节点创建失败或回读模型被替换时继续阻止付费生成。

首尾帧模式要求两张图。不要假定两个 `--left` 的命令顺序必然等于首尾角色，也不要预设媒体顺序字段名；只读取当前节点实际返回且含义可确认的有序媒体数据。字段不存在或角色意义不明时，先做一次获授权的低成本测试，不宣称顺序已确定。

`--left` 只补缺失入边，不会删除额外或过期边。替换参考图前，查询当前节点并使用实时帮助支持的 `--left-rm` 等显式移除方式；否则可能超过模式引用上限。

## 6. 运行与费用

`--run` 会同步阻塞到终态：

```powershell
& $libtvExe node 'RUN-S01-H3视频' --run
```

不要后台运行、不要自行轮询、不要添加可能截断正常生成的短 timeout，也不要看到 task id 就停止。生成消耗额度；未获用户授权时只创建和核验节点。

## 7. 静音兜底

如果 H3 schema 没有声音开关：

1. Prompt 明确要求 visual-only、no audio。
2. 生成后检测输出是否含音轨。
3. 终剪必须明确只取 H3 的视频流。
4. 只有独立 TTS 和 BGM 进入最终混音。

不能臆造 `enableSound=false` 或声称模型参数已保证静音。只有实时验证当前 `video-clip` 或确定性渲染工具能够排除源音频时，才可用它自动混流；否则输出交接清单，不假定 LibTV `video-clip` 会自动去声。

## 8. 声音、尾卡与终剪门禁

这些阶段不继承历史平台能力。每次执行都先发现当前可用的官方工具/CLI，并读取实时模型列表、schema、`--help` 与输出约定；禁止拼 HTTP 或猜字段。

| 阶段 | 自动执行前必须验证 |
|---|---|
| TTS | 当前模型可用；voice ID 来自实时目录且完成试听；speed、停顿标签、输出格式与时长测量可用；同角色能固定同一 voice ID。 |
| BGM | 当前音乐模型可用；是否有 duration 参数；输出文件可探测；无法精确控时时有获授权的确定性裁切/短淡出工具。Prompt 中的 `exact N seconds` 不算能力证明。 |
| 静态尾卡 | 已取得真实 PNG、核验后的联系方式与真实二维码；有确定性工具按目标尺寸和 fps 复制静态帧；可验证像素、帧数并对平台压缩版扫码。 |
| 终剪 | 当前 LibTV `video-clip` schema 或外部确定性渲染工具可验证；能只映射 H3 视频流、放入独立 TTS/BGM、建立非空时间线并导出；有媒体探测与视觉/听觉/扫码验收能力。 |

任一实时 schema、工具、权限、额度或输出能力无法验证时，停止对应自动化并输出交接清单，不得声称“自动成片”。交接清单至少包含：阻塞阶段与原因、已验证输入的绝对路径/哈希、当前模型与 schema 证据、已执行命令及状态、缺失工具/权限/额度、帧率/尺寸/时长/音轨规格、剩余步骤和最终验收标准。

## 9. 已知 CLI 文档漂移

- 新建节点使用 `libtv node create`，不是旧示例中的 `libtv node <name> -t ...`。
- `--left` 不会替换全部输入边。
- 根命令没有可依赖的全局 `-p`；需要时使用具体子命令支持的 `-p`。
- `libtv script storyboard` 创建并运行分镜图片组，不会创建 H3 视频节点；`videoMotionPrompt` 也不会自动送进视频模型。
- 当前 node 类型和字段以 `node create --help` 为准，不依赖旧索引。
- 不并行启动多个进程写同一 NDJSON 管道；stdout 保留 JSON，stderr 保留进度和错误。

## 10. 完成证据

创建节点后检查媒体 URL 与任务终态。只有使用已验证的 LibTV `video-clip` 路径时才要求最终 `clipTimelineData.clips` 非空；使用外部确定性终剪时，改为检查真实非空时间线/工程与导出文件。URL 为空、时间线为空或工具门禁未通过时只是脚手架或待交接。导出后用媒体探测工具验证时长、帧率、尺寸、音轨和帧数，并完成视觉、听觉与扫码检查，才进入最终验收。
