# LibTV 实时兼容与安全操作

## 目录

- [原则](#原则)
- [1. 发现 CLI](#1-发现-cli)
- [2. 作用域绑定](#2-作用域绑定)
- [3. 模型发现门禁](#3-模型发现门禁)
- [4. 目录漂移快照](#4-2026-08-06-目录漂移快照)
- [5. 上传、创建和回读](#5-上传创建和回读)
- [6. 运行、费用与静音](#6-运行费用与静音)
- [7. 声音、尾卡与终剪门禁](#7-声音尾卡与终剪门禁)
- [8. 已知漂移](#8-已知漂移)
- [9. 完成证据](#9-完成证据)

## 原则

所有 LibTV 操作只使用官方 `libtv` CLI。静态文档和本文件的版本快照只用于发现漂移，当前二进制的 `--help` 与实时模型 schema 才是执行依据。禁止拼 HTTP 或猜字段。

## 1. 发现 CLI

Windows 示例：

```powershell
$libtvExe = (Get-Command libtv -ErrorAction SilentlyContinue).Source
if (-not $libtvExe) {
    $candidate = Join-Path $env:USERPROFILE '.libtv\libtv.exe'
    if (Test-Path -LiteralPath $candidate -PathType Leaf) { $libtvExe = $candidate }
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

所有 `use` 都把绑定写进当前工作目录的 `.libtv/project.json`。先确认并切到目标制作目录，记录预期绑定文件的绝对路径；禁止在 Skill 安装目录或不明目录执行。

已有画布：

```text
project use <UUID>
→ 回读 project 摘要
→ group list
→ 用户指定/批准的目标 group 缺失时才 group create；否则停止请求选择
→ group use
→ 回读 groupNodeKey 与组内节点范围
```

只有需要在工作区内列出或新建画布时：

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

`workspace use` 会清除旧 project/group；`project use` 会同步真实 workspace/team 并清除旧 group，所以最后绑定 group。CLI 1.1.1 的默认 group 操作不会保证自动创建，必须显式 `group list`；只有用户指定或批准的目标 group 确实缺失时才 `create → use`，不能自动新增分组。

## 3. 模型发现门禁

```powershell
& $libtvExe model search --type video
& $libtvExe model search --type video H3
& $libtvExe model search --type video Hailuo
```

搜索结果结合 stderr 与退出状态判断；网络失败可能同时打印接口错误和空 `matches`。先确认完整列表正常，再查名称。当前搜索按 modelKey 全等或 modelName 子串匹配；`MiniMax` 可能只在 key 中出现而不命中，应使用 `Hailuo` 或从完整列表检查 key。要求 H3 在完整 video `matches` 中唯一出现；零候选时标记当前环境不可用，多候选时展示差异。`Hailuo` 结果只用于诊断，禁止静默替换 H3。

读取完整 schema：

```powershell
& $libtvExe model '<候选名称或 key>'
```

核验 `modality`、prompt 上限、modeType 引用数量、duration、resolution、ratio、count、settings、advancedSettings、originalField、`rules[*].forModeTypes`、`rules[*].whenHas`、存在时的 settingsRules 和其它模式条件。

必须区分三种名称：

- **可选模型名**：`supportModels.matches[].modelName`；只有它可作为节点的 `-s model=`。
- **模型 key**：`matches[].modelKey` / `schema.modelKey`；用于精确查 schema，不得原样传给 `-s model=`。
- **schema 名称**：`schema.modelName`，以及 resolver 顶层可能回显输入值的 `modelName`；只作诊断，不得替代 supportModels 的可选模型名。

创建前记录当前唯一 match 的 `modelName ↔ modelKey`。搜索为空时，已知 key 只可做诊断性 schema 查询；即使 tool_spec 可读，只要 H3 不在当前 video `matches` 中，就停止创建与生成。

## 4. 2026-08-06 目录漂移快照

同一 CLI、账号和日期的两次查询中，H3 先出现、数分钟后又从正常工作的完整可选列表消失；精确 key 仍能读到下列残留 schema：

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
| 首尾帧模式 | `frames2video`，schema 接受 1–2 张；本工作流首尾帧要求 2 张 |
| 混合参考 | 1–15 条；视频最多 3、图片最多 9、音频最多 3 |
| 图片模式比例 | `adaptive` |
| 声音开关 | 未提供可确认字段 |
| rules | 始终要求 prompt；mixed 模式带 audio 时还要求至少 1 个 image 或 video |

能读 schema 不等于当前可选。H3 未出现在实时列表时生产状态为 blocked；只有重新出现且未运行节点创建/回读正确后才允许付费生成。不把 Hailuo 2.3/O2 schema 套到 H3；改用其他模型必须由用户明确选择并重做时长/模式规划。

## 5. 上传、创建和回读

```powershell
& $libtvExe upload 'RUN-S01-首帧' -t image -f 'C:\absolute\frame.png'

& $libtvExe node create 'RUN-S01-H3视频' -t video `
  -s 'model=<实时 modelName>' `
  -s 'modeType=singleImage2video' `
  -s 'duration=<实时支持值>' `
  -s 'resolution=<实时支持值>' `
  --prompt '<已通过长度检查的当前镜 Prompt>' `
  --left 'RUN-S01-首帧'
```

只有模型通过实时可选列表门禁后才创建未运行节点。查询节点并核对 params、data、输入边、当前实际返回的媒体顺序信息和输出状态；创建失败或模型被替换时继续阻止付费生成。首尾帧要求两张图；不要假定两个 `--left` 的命令顺序等于首尾角色，也不要预设顺序字段名。无法确认角色映射时先做获授权的低成本测试。

`--left` 只补边，不删除旧边。替换参考图前查询节点，并用当前帮助支持的 `--left-rm` 等方式显式移除过期输入。

## 6. 运行、费用与静音

```powershell
& $libtvExe node 'RUN-S01-H3视频' --run
```

`--run` 同步阻塞到终态。不要后台运行、轮询、加短 timeout 或把 task id 当作完成。未获用户额度授权时只搭脚手架。

若 schema 无声音开关，Prompt 要求 visual-only，生成后检测音轨。终剪必须明确只取 H3 视频流，最终音频只来自已验收的独立 TTS 与 BGM。不能臆造 `enableSound=false`；只有实时验证当前终剪工具能排除源音频时才自动混流，否则输出交接清单。

## 7. 声音、尾卡与终剪门禁

每次执行都先发现当前官方工具/CLI，并读取实时模型列表、schema、`--help` 与输出约定；禁止拼 HTTP 或猜字段。

| 阶段 | 自动执行前必须验证 |
|---|---|
| TTS | 当前模型可用；voice ID 来自实时目录且已试听；speed、停顿标签、格式和时长测量可用；同角色能固定同一 voice ID。 |
| BGM | 当前音乐模型可用；duration 能力已确认；输出可探测；无法精确控时时有获授权的确定性裁切/短淡出工具。Prompt 中的精确秒数不算能力证明。 |
| 静态尾卡 | 有真实 PNG、核验后的联系方式和真实二维码；有确定性工具按目标尺寸/fps 复制静态帧；能验证像素、帧数并对平台压缩版扫码。 |
| 终剪 | 当前 LibTV `video-clip` schema 或外部确定性渲染工具可验证；能只映射 H3 视频流、放入独立 TTS/BGM、建立非空时间线并导出；有媒体探测和视觉/听觉/扫码验收能力。 |

任一实时 schema、工具、权限、额度或输出能力无法验证时，停止对应自动化并输出交接清单，不得声称“自动成片”。交接清单至少包含：阻塞阶段与原因、已验证输入的绝对路径/哈希、当前模型与 schema 证据、已执行命令及状态、缺失工具/权限/额度、帧率/尺寸/时长/音轨规格、剩余步骤和验收标准。

## 8. 已知漂移

- 新建用 `node create`，不是旧式 `node <name> -t`。
- `--left` 不替换全部输入边。
- 不依赖根命令全局 `-p`，使用具体子命令参数。
- `script storyboard` 只生成分镜图片，不创建 H3 视频。
- node 类型与字段以当前 `--help` 为准。
- 不并行写同一 NDJSON 管道；stdout 留 JSON，stderr 留错误。

## 9. 完成证据

媒体 URL 为空时只是脚手架。只有使用已验证的 LibTV `video-clip` 路径时才要求 `clipTimelineData.clips` 非空；外部确定性终剪则检查真实非空时间线/工程与导出文件。时间线为空、工具门禁未通过或仍需交接时，不得称成片。只有导出文件通过时长、帧率、尺寸、音轨、帧数、视觉、听觉和扫码检查后，才进入最终验收。
