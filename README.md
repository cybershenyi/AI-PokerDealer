<p align="center">
  <img src="src/renderer/art/rail.png" width="84" alt="AI 发牌手图标">
</p>
<h1 align="center">AI 发牌手 · AI-PokerDealer</h1>
<p align="center"><strong>在 Photoshop 里圈一次选区，写一句提示词，让多个 AI 模型各修一版。</strong></p>
<p align="center">0.9.4 Beta 4　·　Apple 芯片 Mac　·　macOS 13 及以上　·　<a href="LICENSE">MIT 开源</a></p>

同一张照片，到底哪个模型修得更自然？我把常用的模型做成了一副牌。想试哪几个，就把哪几张翻到正面。每个模型的返图都会对准原来的选区，开关图层就能比较。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/dealer-dark.png">
  <img src="assets/readme/dealer-light.png" width="100%" alt="AI 发牌手独立版的四席牌桌，左边设置选区与融合，中央选择模型，底部填写共享提示词和添加参考图">
</picture>

*独立版四席牌桌。人物图案是牌背，翻出模型名称和勾选标记才会参与这次生成。*

## 第一次发牌

本仓库提供 **AI 发牌手独立版** 的源码和构建脚本，目前尚未发布独立版安装包。如果你已有 Mac 测试包，可以按下面的步骤操作。开发者请看[源码构建](#源码构建)。独立版已在 Photoshop 2026（27.5.0）上测试，Windows 版尚未完成实机验证。

### 1. 打开 Photoshop 联动

将 DMG 里的「AI发牌手 Beta 4」拖到「应用程序」，首次打开时选中 Photoshop 版本，点「安装插件」，按提示授权并重启 Photoshop。之后也能在「设置 → Photoshop 联动插件」中安装或修复。测试版使用 Developer ID 签名，未提交 Apple 公证。

- **展开工具**　保持「显示 Photoshop 右侧图标」开启，启动 Photoshop 后单击右侧图标。也可以从「文件 → 自动」打开「AI 发牌手 · 牌桌」或「AI 发牌手 · 图像工具」。
- **安排窗口**　拖动工具窗标题栏靠近 Photoshop 窗口或发牌手主窗边缘，松手吸附。按住 <kbd>Option</kbd> 松手可自由摆放。点「收起」缩回图标，再展开会恢复位置。
- **只想单独生图**　跳过插件安装，配置好 API 后，打开「AI 创作台」，选择「创建」即可使用文字和参考图生成图片。

<details>
<summary>能像「图层」一样停靠在 Photoshop 里面吗？</summary>

默认工具窗独立运行，可以贴边，无需 Creative Cloud 桌面应用。Photoshop 27 及以上还提供可选的 UXP 快捷面板。点「设置 → Photoshop 联动插件 → 打开停靠版安装包」，通过 Creative Cloud 桌面应用安装 CCX。

快捷面板可查看文档和选区尺寸、按选区外框新建文档，并打开三个工作区。完整牌桌、创作台和图像工具仍在独立窗口中打开。可选面板已通过打包和模拟测试，实际停靠与分组仍待实机验证。

</details>

### 2. 配置模型

点「API 配置」，选择厂商并保存自己的 API Key。没填密钥的厂商收在「未配置 API」里。可以先配一家，再按需添加。已有 PCS 配置的 Mac 用户可点 **「从 PCS 刷新」**，复用本机的模型和钥匙串凭据。

内置 OpenAI、Gemini、豆包、千问等接口预设，也可以点「新增接口」，填写兼容协议、HTTPS 根地址和模型 ID。具体可用模型和费用取决于你的服务商与账号。

### 3. 试着把陶瓷杯换成玻璃杯

1. **圈选杯子。** 在 Photoshop 打开一张 RGB、8 位/通道的照片，框住杯子。默认自动取图并新建选区副本文档，无需先复制图层。
2. **翻牌选模型。** 在「AI 发牌手」里选「编辑」。牌桌可切换 4、6、8 席，点每张牌下方的厂商名选择模型和张数，每席可选 1 至 4 张。点击牌背选中模型，再点一次取消。
3. **写一句提示词。** 所有翻到正面的牌共用这段描述和参考图。

   > 把陶瓷杯换成透明玻璃杯，保留杯柄方向、桌面纹理和原来的光影，让桌面的颜色自然透过杯身。

4. **核对张数再发牌。** 翻开两张牌，每张各选 1 张，按钮就会显示「发牌 · 付费生成 2 张」。**点击即向服务商提交，可能产生费用，不再弹窗确认。**
5. **在原图里比较。** 从「任务」查看进度。局部编辑完成后，符合写回条件的结果会作为独立智能对象放回取图时的文档。开关图层比较杯身和投影，整批写回可一次撤销。

## 选图与融合

| 工作区 | 适合做什么 |
| --- | --- |
| **AI 发牌手** | 用同一份选区、提示词和参考图对比多个模型的结果。 |
| **AI 创作台** | 集中写提示词、添加参考图、查看候选图和导出 PNG。「创建」的结果留在图库里。 |
| **AI 图像工具** | 在 Photoshop 旁边快速移除杂物、局部编辑或创建图片。可以拆成竖向小窗，用完收回主窗。 |

如果担心新杯子和桌面之间留下一圈接缝，可以在发牌前调节两条滑块。写回后，还能在 Photoshop 里分别修改两张蒙版。

- **边缘融合**　在每个智能对象的蒙版上柔化取图区域的边缘，保留原选区里的孔洞和羽化。
- **深度融合**　给整组结果再加一张蒙版，让靠近边缘的内容进一步过渡到原图。

滑块设置在三个工作区之间同步。设为 0 表示不增加该项过渡效果，原选区仍会保留。整图写回不使用这两项融合设置。

<details>
<summary>想自己挑图再写回，或者没有看到返图？</summary>

- 在「设置」中可分别关闭「自动获取 Photoshop 选区」「为选区新建副本文档」和「生成后自动写回为智能对象」。想先选后写时，关闭自动写回，在图库中选中同一次取图的结果，点「写回原文档」。
- 如果原文档已经关闭、画布或来源发生变化，应用会阻止不安全的写回。先检查原图，再重新取图。比例不符的候选图仍可在图库中导出。
- 如果右侧图标不见了，检查「显示 Photoshop 右侧图标」是否开启，点击「恢复默认位置」。刚安装或修复插件后需要重启 Photoshop。

</details>

## MCP 与隐私

顶部的 **MCP** 按钮可将发牌手接入本机 AI 客户端，服务默认关闭。

- **Codex**　点击「一键配置 Codex」，应用会通过本机 Codex CLI 注册 `ai_fapaishou`。连接后仍可点「一键复制到新对话」，随时把连接说明贴到新窗口，内容不含 API Key。
- **其他客户端**　点击「复制其他客户端配置」，将对应服务项合并到客户端的 `mcpServers`，保留已有配置。
- **验证连接**　看到「已连接」后，可以试着说「查看 AI 发牌手的版本和可用模型，不提交任务」。关闭 MCP 服务会断开本机连接，保留客户端配置。

MCP 通过标准输入输出和本地套接字通信。已连接的客户端能取图、查看缩略图和任务、停止任务。由 MCP 发起的生成、复制选区或写回仍需在本机确认。请只连接你信任的客户端。

Mac 版把手填的密钥保存在系统钥匙串中。取图和预览不会触发云端生成。提交时会将提示词、相关图像和参考图发送给所选服务商。**局部编辑发送的是选区的外接矩形，可能包含选区轮廓以外的像素。** 请先检查画面中的敏感内容。已发出的请求即使取消也可能计费。

## 源码构建

Mac 版采用 Swift、AppKit 和系统 WebKit，应用内包含单独签名的 Node.js 后台程序。Electron 用于桌面开发和跨平台测试。准备 Apple 芯片 Mac、Node.js 22 或更新版、npm 和包含 Swift、Clang、Rez 的 Xcode 工具链。

```sh
git clone https://github.com/cybershenyi/AI-PokerDealer.git
cd AI-PokerDealer
npm ci
mkdir -p build
npm start
```

开发模式可调试主窗口和拆出的图像工具。Photoshop 右侧跟随图标由 AppKit 控制，请在安装后的 Mac 应用中验证。

<details>
<summary>运行测试、构建应用和 DMG</summary>

| 命令 | 用途 |
| --- | --- |
| `npm test` | 验证任务队列、模型协议、MCP 和窗口交互。需要图形桌面及本机 Codex CLI。 |
| `npm run test:mac` | 通过 WebKit 检查浅色和深色主题、翻牌、工具窗吸附、融合设置及 MCP 菜单。 |
| `npm run test:bridge` | 驱动真实 Photoshop 创建测试文档，依赖本机 PCS 测试配置。默认模拟模型响应。只有显式设置 `LIVE_SEEDREAM_ONCE=1` 才会尝试真实付费生成。 |
| `node tests/autoPhotoshop.cjs` | 使用本地测试图验证自动取图、跨文档写回和智能对象。 |
| `node tests/fusionPhotoshop.cjs` | 在 Photoshop 验证四组融合强度、选区孔洞和双层蒙版。 |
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
