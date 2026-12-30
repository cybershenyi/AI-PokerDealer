<p align="center">
  <img src="src/renderer/art/rail.png" width="84" alt="AI 发牌手图标">
</p>
<h1 align="center">AI 发牌手 · AI-PokerDealer</h1>
<p align="center">
  <a href="https://github.com/cybershenyi/AI-PokerDealer/releases/latest"><img src="https://img.shields.io/github/v/release/cybershenyi/AI-PokerDealer?label=release&amp;color=22863a" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%C2%B7%20Windows-65717e" alt="macOS · Windows">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2176b8" alt="MIT license"></a>
</p>
<p align="center"><strong>简体中文</strong> · <a href="README.en.md">English</a></p>
<p align="center"><strong>在 Photoshop 里圈一次选区，写一句提示词，让多个 AI 模型各修一版。</strong></p>
<p align="center"><a href="https://github.com/cybershenyi/AI-PokerDealer/releases/latest">下载最新版</a>　·　macOS 13+（Apple 芯片）　·　Windows x64</p>

AI 发牌手把 [PhotoCraft Station（PCS）](https://github.com/cybershenyi/PhotoCraft-Station) 和 [Patchy Station（PS）](https://github.com/cybershenyi/Patchy-Station) 的多模型修图功能带到了 Photoshop。圈一次选区，写一句提示词，翻开几张牌，让不同模型各修一版。挑中喜欢的结果，直接放回原图。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/dealer-icons-dark.png">
  <img src="assets/readme/dealer-icons-light.png" width="100%" alt="AI 发牌手独立版的八席牌桌">
</picture>

*独立版八席牌桌。豆包·豆姐使用角色卡，其余七席使用厂商图标。点击牌背，翻到正面并勾选模型即可参与生成。*

## 版本与更新

- **Photoshop 兼容性**　Mac 版支持 Apple 芯片和 macOS 13 及以上，已在 Photoshop 2026（27.5.0）测试。Windows x64 版通过 COM 联动，尚待真机验证。可选 UXP 插件要求 Photoshop 27.0 及以上，其他版本的独立联动兼容性尚未逐一验证。
- **检测更新**　打开「设置 → 检测更新」查询 GitHub 最新正式版，可前往发布页手动下载。内置中英文「更新日志」可离线查看，升级后首次打开主窗会提醒一次。

## 第一次发牌

### 1. 打开 Photoshop 联动

- **Mac**　退出旧测试版，将 DMG 里的「AI发牌手」拖到「应用程序」。打开后选中 Photoshop 版本，点「安装插件」，按提示授权并重启 Photoshop。1.0.0 已通过 Apple 公证。
- **Windows**　完整解压 ZIP 后运行 AI-Dealer.exe。需要系统 WebView2 和正在运行的 Photoshop，使用 COM 联动。已通过交叉构建与界面模拟，仍待 Windows 真机联调。
- **小面板**　点击「弹出小面板」，在画布旁就能取图、选模型、调融合和置入。

<img src="assets/readme/panel-dark.png" width="310" alt="小面板与模型选择">

- **展开工具**　保持「显示 Photoshop 右侧图标」开启，启动 Photoshop 后单击右侧图标。也可以从「文件 → 自动」打开「AI 发牌手 · 牌桌」或「AI 发牌手 · 贴边面板」。
- **安排窗口**　拖动工具窗标题栏靠近 Photoshop 窗口或发牌手主窗边缘，松手吸附。按住 <kbd>Option</kbd> 松手可自由摆放。点「收起」缩回图标，再展开会恢复位置。
- **快速选模型**　点击「弹出小面板」，在贴边面板里勾选厂商即可沿用上次选择。点厂商右侧箭头，可同时勾选多个模型。
- **跟随退出**　在设置中开启「退出 Photoshop 时同时退出 AI 发牌手」。退出最后一个 Photoshop 后，发牌手会等生成任务结束再退出。默认关闭。
- **只想单独生图**　跳过插件安装，配置好 API 后，打开「AI 创作台」，选择「创建」即可使用文字和参考图生成图片。

<details>
<summary>能像「图层」一样停靠在 Photoshop 里面吗？</summary>

默认工具窗独立运行，可以贴边，无需 Creative Cloud 桌面应用。Photoshop 27 及以上还提供可选的 UXP 快捷面板。点「设置 → Photoshop 联动插件 → 打开停靠版安装包」，通过 Creative Cloud 桌面应用安装 CCX。

快捷面板可查看文档和选区尺寸、按选区外框新建文档，并打开三个工作区。完整牌桌、创作台和贴边面板仍在独立窗口中打开。可选面板已通过打包和模拟测试，实际停靠与分组仍待实机验证。

</details>

### 2. 配置模型

点「API 配置」，选择厂商并保存自己的 API Key。没填密钥的厂商收在「未配置 API」里。可以先配一家，再按需添加。已有 PCS 配置的 Mac 用户可点 **「从 PCS 刷新」**，复用本机的模型和钥匙串凭据。

内置 OpenAI、Gemini、豆包、千问等接口预设，也可以点「新增接口」，填写兼容协议、HTTPS 根地址和模型 ID。具体可用模型和费用取决于你的服务商与账号。

### 3. 试着把陶瓷杯换成玻璃杯

1. **圈选杯子。** 在 Photoshop 打开一张 RGB、8 位/通道的照片，框住杯子。默认自动取图，停留在原文档，无需先复制图层。
2. **翻牌选模型。** 在「AI 发牌手」里选「编辑」。牌桌可切换 4、6、8 席，点击牌背选中这一席，在正面直接切换模型并选择 1 至 4 张。点空白处或勾选标记翻回背面，取消参与。点牌面上的厂商名或右键点牌可更换厂商。
3. **写一句提示词。** 所有翻到正面的牌共用这段描述和参考图。

   > 把陶瓷杯换成透明玻璃杯，保留杯柄方向、桌面纹理和原来的光影，让桌面的颜色自然透过杯身。

4. **核对张数再发牌。** 翻开两张牌，每张各选 1 张，点「提交编辑」就会生成 2 张。**点击即向服务商提交，可能产生费用，不再弹窗确认。**
5. **在原图里比较。** 从「任务」查看进度。局部编辑完成后，符合置入条件的结果会作为独立智能对象置入取图时的文档。开关图层比较杯身和投影，整批置入可一次撤销。

## 对比返图

![并排对比示例](assets/readme/compare-dark.png)

*对比界面用两张内置角色卡演示，未调用付费模型。滑动和并排模式会记住上次选择。*

点击预览图，按 ← / → 切换图片。可选单图、滑动对比、并排对比或同批对比。勾选多张候选图后，点「对比已选」可只看这些图。8 张图在宽窗口里分两排显示。拖动弹窗边缘或四角调整大小，双击标题栏可最大化或还原。编辑时可以对照取图时的 Photoshop 原图，续改时优先对照上一轮。也可切换到同批候选图、参考图，或临时选择一张本地图片。两张图比例不同时会自动并排显示。选择本地图片仅用于预览，不会上传。

## 继续修改一张结果

假设杯子已经换成了玻璃杯，接下来只想给它加一个蓝色杯垫。

1. 打开候选图，点 **继续修改**。这张图会成为下一轮底图，输入框会清空。直接写「给杯子加一个蓝色杯垫，保持杯身和光影不变」，选好模型再提交。可沿用原来的模型，也可以换一个。
2. 如果只想借用另一张图的风格，点它的 **用作参考**。它会进入参考图区，当前底图和提示词都会保留。
3. 点 **查看上一轮** 可以回到旧结果，从那里试另一种改法。点 **退出续改** 会还原进入续改前的提示词、参考图和操作模式。

续改沿用原始选区和文档。置入成功后，每张返图都是独立的智能对象，按模型和提示词命名。上一轮的返图会隐藏，可随时打开比较。原文档被改动、关闭，或返图比例不适合原位置入时，结果会留在图库。独立创建的图片也可以续改。

千问 Image 3.5 在单张不透明底图、无额外参考图时自动开启持续编辑。选区保护由发牌手在本地处理。多轮生成时细节仍可能变化，重要区域请放大检查。

## 牌桌和界面

- 按住卡面约 350 毫秒再拖动可排序。默认未配置时显示厂商图标，配置后自动切换角色。手动选的卡面会保留，点「跟随 API 配置」可恢复自动切换。
- 点击选区历史左右箭头，在当前文档内首尾循环。每份文档各自记录，切回上个区域即可重新提交。
- 手动置入时勾选「不再提醒」并确认，之后直接置入。可在「设置 → Photoshop 联动」恢复确认。MCP 置入仍需要确认。

- 点击返图打开预览，点图片周围的空白或牌框翻牌。右键点牌，在「卡面样式」选择厂商图标、主题卡、角色卡，或上传自己的图片。自选图片按 5∶7 居中裁切，原文件保留。
- 点顶部百分比，在 50% 到 150% 之间切换。主窗口和小面板分别记住倍率。点国旗切换简体中文、繁體中文、English、日本語、한국어。太阳或月亮切换明暗主题，齿轮打开设置。
- 在 Mac 上提交关联 Photoshop 选区的编辑任务时，发牌手会尝试在原文档添加「正在编辑中」空图层。请保留该层的名称和锁定状态，任务结束时会自动清理。

## 选图与融合

| 工作区 | 适合做什么 |
| --- | --- |
| **AI 发牌手** | 用同一份选区、提示词和参考图对比多个模型的结果。 |
| **AI 创作台** | 集中写提示词、添加参考图、查看候选图和导出 PNG。「创建」的结果留在图库里。 |
| **AI 贴边面板** | 在 Photoshop 旁边快速移除杂物、局部编辑或创建图片。点击直接拆成竖条，可调界面缩放，收起为悬浮圆图标，单击图标恢复。 |

三个工作区分别显示任务和候选图。同批任务同时提交，实际速度取决于服务商。放大预览后可用左右方向键切换，也可对比同批返图。右键移除候选图会保留本地文件和已写入的图层。

每张选区返图只带一张蒙版。在同一次 Photoshop 会话中切换返图图层，面板会恢复各自的「边缘融合」和「深度融合」。拖动边缘融合可实时调整羽化，松开深度融合滑块会按原始选区重新计算蒙版，覆盖选区范围内的手绘蒙版内容。未选中返图时，滑块用于预设下次置入的融合强度。

<details>
<summary>想自己挑图再置入，或者没有看到返图？</summary>

- 「自动获取 Photoshop 选区」和「生成后自动以智能对象置入」默认开启。需要独立副本时，可在「设置」开启「为选区新建副本文档」。想先挑图时，关闭自动置入，在图库中选中同一次取图的结果，点「置入文档」。
- 如果原文档已经关闭、画布或来源发生变化，应用会阻止不安全的置入。先检查原图，再重新取图。比例不符的候选图仍可在图库中导出。
- 如果右侧图标不见了，检查「显示 Photoshop 右侧图标」是否开启，点击「恢复默认位置」。刚安装或修复插件后需要重启 Photoshop。

</details>

## MCP 与隐私

顶部的 **MCP** 按钮可将发牌手接入本机 AI 客户端，服务默认关闭。

- **Codex**　点击「一键配置 Codex」，应用会通过本机 Codex CLI 注册 `ai_fapaishou`。连接后仍可点「一键复制到新对话」，随时把连接说明贴到新窗口，内容不含 API Key。
- **其他客户端**　点击「复制其他客户端配置」，将对应服务项合并到客户端的 `mcpServers`，保留已有配置。
- **验证连接**　看到「已连接」后，可以试着说「查看 AI 发牌手的版本和可用模型，不提交任务」。关闭 MCP 服务会断开本机连接，保留客户端配置。

使用 `set_card` 可按席位切换厂商、模型、正反面、张数和卡面样式，`moveTo` 调整顺序。使用 `set_interface` 可调整主题、语言、缩放、融合、小面板、席数、选区历史、对比偏好、手动置入确认和跟随退出设置。

MCP 通过标准输入输出和本地套接字通信。已连接的客户端能取图、查看缩略图和任务、停止任务。由 MCP 发起的生成、复制选区或置入仍需在本机确认。请只连接你信任的客户端。

Mac 版把手填的密钥保存在系统钥匙串中。设置里默认以星号显示，点「显示」可查看，点「复制」会将密钥放到系统剪贴板。需要手填模型 ID 时，在模型列表里选择「自定义模型…」。取图和预览不会触发云端生成。提交时会将提示词、相关图像和参考图发送给所选服务商。**局部编辑发送的是选区的外接矩形，可能包含选区轮廓以外的像素。** 请先检查画面中的敏感内容。已发出的请求即使取消也可能计费。

## 源码构建

### Windows x64 开发预览

Windows 分支使用 C++17、Win32 和系统 WebView2。运行时不需要安装 Node.js 或 Electron。当前交叉构建环境为 macOS，需安装 Node.js、Xcode 命令行工具。首次准备时会下载并校验 LLVM-MinGW、WebView2 SDK 和 nlohmann/json。

```sh
bash scripts/windows-deps.sh
node scripts/pack-win.js
```

复制整个 `build/win-native/AI-Dealer` 文件夹到 Windows，在解压后的目录中启动 `AI-Dealer.exe`。如需压缩卡牌资源，先在开发机运行 `npx --no-install electron scripts/pack-art.cjs` 后再打包。界面模拟测试使用 `npx --no-install electron tests/native-win.cjs`。Windows 本机可运行 `AI-Dealer.exe --self-test` 检查加载器、密钥加解密和资源，退出码 0 表示通过。

Windows 版从运行中的 Photoshop COM 接口取图和置入。需单独配置 API 密钥。MCP 通过本机命名管道和 `--mcp-stdio` 通信，默认关闭。当前仍需在 Windows 真机验证 WebView2、Photoshop 联动及真实模型请求。

### Mac


Mac 版采用 Swift、AppKit 和系统 WebKit，应用内包含单独签名的 Node.js 后台程序。Electron 用于桌面开发和跨平台测试。准备 Apple 芯片 Mac、Node.js 22 或更新版、npm 和包含 Swift、Clang、Rez 的 Xcode 工具链。

```sh
git clone https://github.com/cybershenyi/AI-PokerDealer.git
cd AI-PokerDealer
npm ci
mkdir -p build
npm start
```

开发模式可调试主窗口和拆出的贴边面板。Photoshop 右侧跟随图标由 AppKit 控制，请在安装后的 Mac 应用中验证。

<details>
<summary>运行测试、构建应用和 DMG</summary>

| 命令 | 用途 |
| --- | --- |
| `npm test` | 验证任务队列、模型协议、MCP 和窗口交互。需要图形桌面及本机 Codex CLI。 |
| `npm run test:mac` | 通过 WebKit 检查浅色和深色主题、翻牌、工具窗吸附、融合设置及 MCP 菜单。 |
| `npm run test:bridge` | 驱动真实 Photoshop 创建测试文档，依赖本机 PCS 测试配置。默认模拟模型响应。只有显式设置 `LIVE_SEEDREAM_ONCE=1` 才会尝试真实付费生成。 |
| `node tests/autoPhotoshop.cjs` | 使用本地测试图验证自动取图、跨文档置入和智能对象。 |
| `node tests/fusionPhotoshop.cjs` | 在 Photoshop 验证五组融合强度、选区孔洞和单层蒙版。 |
| `npm run pack:mac` | 构建签名的 arm64 应用及联动插件，应用路径见 `build/latest`，可选面板见 `build/AIPokerDealer.ccx`。 |
| `zsh scripts/dmg.sh` | 将已签名应用制作成 DMG 并验证，输出路径见 `build/dmg-path`。 |

打包需要钥匙串中的 Developer ID Application 证书。构建脚本下载并校验 Node.js 22.24.0 官方 arm64 归档，按需安装 Adobe 的 UXP 打包工具，签名时启用 Hardened Runtime 和安全时间戳。

</details>

[Mac 窗口](src/mac) · [Photoshop 插件](src/photoshop) · [任务与模型](src/main) · [界面](src/renderer) · [测试](tests)

[反馈问题](https://github.com/cybershenyi/AI-PokerDealer/issues)时，请附上应用版本、操作系统、Photoshop 版本和复现步骤。请勿上传 API Key、配置目录、原始客户文档或未脱敏的任务记录。

## 想在编辑器里直接发牌？首推 PhotoCraft Station 😁

**[下载 PhotoCraft Station（PCS）](https://github.com/cybershenyi/PhotoCraft-Station/releases/latest)**　·　[看看工作区](https://github.com/cybershenyi/PhotoCraft-Station#readme)

我把 **AI 发牌手** 和 **AI 创作台** 都做进了 PCS 这款开源修图软件。直接在画布上圈选、发牌，每张返图单独放一层。挑好一张，接着改字、排版、导出，省去了单独装插件和来回切窗口的麻烦。

我维护的另一款开源编辑器 **[Patchy Station（PS）](https://github.com/cybershenyi/Patchy-Station/releases/latest)** 也内置了 AI 发牌手，欢迎下载体验。两款编辑器都支持 **Windows 和 macOS**，使用云端模型时需要自己的 API Key。

## 许可与署名

代码按 [MIT 许可证](LICENSE) 开源。应用名称、商标、图标与角色立绘等品牌和美术素材另有许可，详见[角色署名](src/renderer/art/NOTICE.txt)和 [Patchy 许可](src/renderer/art/LICENSE-Patchy)。分发时请保留第三方依赖和素材的许可声明。

AI 发牌手是独立项目，与 Adobe 没有隶属或授权背书关系。
