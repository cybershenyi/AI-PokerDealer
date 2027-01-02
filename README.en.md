<p align="center">
  <img src="src/renderer/art/rail.png" width="84" alt="AI Dealer icon">
</p>
<h1 align="center">AI Dealer · Multi-model editing plugin for Adobe Photoshop</h1>
<p align="center">
  <a href="https://github.com/cybershenyi/AI-PokerDealer/releases/latest"><img src="https://img.shields.io/github/v/release/cybershenyi/AI-PokerDealer?label=release&amp;color=22863a" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%C2%B7%20Windows-65717e" alt="macOS · Windows">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2176b8" alt="MIT license"></a>
</p>
<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>
<p align="center"><strong>Make one selection in Photoshop, write one prompt and compare edits from up to eight AI models.</strong></p>
<p align="center"><a href="https://github.com/cybershenyi/AI-PokerDealer/releases/latest">Download the latest release</a> · macOS 13+ (Apple silicon) · Windows x64 · <a href="https://github.com/cybershenyi/AI-PokerDealer/issues">Report an issue</a></p>

AI Dealer is an **Adobe Photoshop plugin** with its own tool window. Flip cards to choose models, compare their edits, then place your favorites back into the original document as Smart Objects. The workflow comes from [PhotoCraft Station (PCS)](https://github.com/cybershenyi/PhotoCraft-Station) and [Patchy Station (PS)](https://github.com/cybershenyi/Patchy-Station). You don’t need either editor to use the plugin.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/dealer-icons-dark.png">
  <img src="assets/readme/dealer-icons-light.png" width="100%" alt="Eight seats with OpenAI and Qwen selected">
</picture>

*OpenAI and Qwen are selected at the eight-seat table. Enter a prompt on the left and submit it to generate an image with each model.*

**Switch to English** by clicking the flag in the upper-right corner and choosing **English**. Version 1.1 starts in Simplified Chinese and remembers your choice.

## Compatibility and updates

- **Photoshop compatibility**　In principle, the standalone window works with all desktop versions of Photoshop that run on the supported systems and provide the required scripting interfaces. We need more testing across versions. Please share your OS version, Photoshop version and results in [Issues](https://github.com/cybershenyi/AI-PokerDealer/issues).
- **Mac** requires Apple silicon and macOS 13 or later. We tested Photoshop 2026 (27.5.0).
- **Windows x64** uses WebView2 and Photoshop COM automation. Cross-compilation and simulated UI tests passed. Testing with Photoshop on a physical Windows machine is still pending.
- **Optional dockable panel**　The UXP panel requires Photoshop 27.0 or later. This version requirement does not apply to the standalone window.
- **Updates** are available under **Settings → Check for Updates**. Download a new version from GitHub. Read the bilingual release notes offline at any time. The main window shows them once after an upgrade.

## Your first edit

### 1. Connect Photoshop

**Mac** — Quit any previous beta, open the DMG and drag AI发牌手 into Applications. Launch it, select your Photoshop version, install the plugin, approve the requested permissions and restart Photoshop. Apple has notarized version 1.1.

**Windows** — Extract the entire ZIP, start Photoshop and run `AI-Dealer.exe`. Make sure the WebView2 runtime is installed.

**Standalone generation** — You can skip the plugin, configure an API key and choose **Create** in **AI Studio** to generate images from text and references.

<img src="assets/readme/panel-dark.png" width="310" alt="Compact panel with model selection and blending controls">

- **Pop out panel** opens a narrow workspace next to your canvas. Check a provider to reuse your last selection, or click its arrow to select several models.
- **On Mac**, open AI Dealer and Photoshop, then click the side icon. To start both together, turn on “Start AI Dealer with Photoshop”. You can also launch the table or panel from **File → Automate**. Drag the title bar near Photoshop or the main window to snap it to an edge. Hold <kbd>Option</kbd> when releasing to position it freely. Collapse the panel into an icon and click it to restore its position.
- **Quit AI Dealer when Photoshop quits** is off by default. When enabled, AI Dealer waits for active jobs to finish after you close the last Photoshop instance.

<details>
<summary>Can I dock it next to Layers?</summary>

The regular panel runs in a separate window and needs no Creative Cloud desktop app. For Photoshop 27 or later, open the optional dockable panel installer from the Photoshop integration settings and install the CCX with Creative Cloud Desktop.

The UXP panel shows document and selection dimensions, creates a document from the selection bounds and launches all three workspaces in separate windows. Packaging and simulation tests passed. Docking and grouping in Photoshop still need verification.

</details>

### 2. Configure a model

Open **API setup**, choose a provider and save your own API key. Start with one provider. Providers without keys stay in a collapsed list. On Mac, refresh from PCS to reuse local models and Keychain credentials.

Presets include OpenAI, Gemini, Doubao and Qwen. To add a compatible endpoint, choose its protocol and enter the HTTPS base URL and model ID. Your provider and account determine availability and pricing.

### 3. Submit an edit

1. Select the area you want to edit in Photoshop.
2. Flip cards to choose models, enter a prompt and check the image count.
3. Click **Submit edit**. **Requests are sent immediately and may incur charges.**

## Compare results

![Side-by-side comparison](assets/readme/compare-dark.png)

*This example uses two bundled character illustrations. No paid generation was needed.*

Click a preview and use ← or → to browse. Choose a single image, swipe comparison, side-by-side comparison or the whole batch. Select several results to compare just those images. A wide window fits eight images in two rows. Drag an edge or corner to resize, or double-click the title bar to maximize or restore.

The viewer remembers your last comparison mode. It starts with the original Photoshop capture or the previous round when refining an edit. You can compare against another result, a reference or a local file. Different aspect ratios switch to side-by-side automatically. Local comparison files stay on your device.

## Refine a result

1. Choose **Edit further** to use the result as your new base. Enter a new prompt and keep the same model or try another.
2. Choose **Use as reference** to borrow another image’s style while keeping the current base and prompt.
3. Return to a previous round to try another direction. Exit refinement to restore your original prompt, references and mode.

Refinements retain the source selection and document. Each placed Smart Object is named after the model and prompt. Previous results are hidden so you can show them again to compare. If the source changes, closes or no longer fits the result, the image stays in the gallery. You can refine standalone creations too.

Qwen Image 3.5 automatically continues edits with one opaque base image and no extra references. AI Dealer protects the selection locally. Inspect important details at full resolution after several rounds.

## Cards and controls

- **Order** — Hold a card for about 350 ms, then drag it to another seat.
- **Covers** — Unconfigured providers show icons. Adding an API key switches the default to a character. Right-click for an icon, themed card, character or custom photo. Custom images are center-cropped to 5∶7 without changing the original. Manual choices persist until you restore automatic selection.
- **Selection history** — Use the arrows to cycle through previous selections in either direction. Each document keeps its own history.
- **Placement** — Select the option to skip future prompts when confirming manual placement. Restore prompts in Photoshop integration settings. MCP placement still requires confirmation.
- **Preview** — Click a result to enlarge it. Click the frame or the blank space around the image to flip the card.
- **Appearance** — Click the percentage to zoom from 50% to 150%. The main window and panel remember separate values. The flag offers Simplified Chinese, Traditional Chinese, English, Japanese and Korean. The sun or moon switches themes. The gear opens settings.
- **Mac progress layer** — During selection edits, AI Dealer may create a temporary empty layer in the source document. Leave its name and lock state unchanged so the app can remove it when the job ends.

## Workspaces and blending

| Workspace | Best for |
| --- | --- |
| **AI Dealer** | Compare models using the same selection, prompt and references. |
| **AI Studio** | Write prompts, add references, review candidates and export PNG files. Created images stay in the gallery. |
| **Mini panel** | Remove objects, edit or create beside Photoshop. Collapse to a floating icon and click to restore. |

Each workspace lists its own jobs and results. Models receive a batch together, but completion times depend on the providers. Removing a candidate from the gallery via right-click leaves local files and placed layers intact.

Each placed edit has one mask. Within the same Photoshop session, selecting a result layer restores its edge and depth blending values. Edge blending previews feathering live. **Releasing the depth slider recalculates the mask from the original selection and replaces hand-painted mask changes inside it.** Without a result layer selected, the sliders set defaults for the next placement.

<details>
<summary>How do I pick results manually or recover a missing result?</summary>

- Automatic capture and Smart Object placement start enabled. You can create a separate copy document in Settings. To choose results first, turn off automatic placement, select results from the same capture and click **Place in document**.
- If the source closes or the canvas changes, check the original and capture it again. You can still export mismatched results from the gallery.
- If the Photoshop side icon disappears, enable it and reset its position in Settings. Restart Photoshop after installing or repairing the plugin.

</details>

## MCP and privacy

The toolbar’s **MCP** button connects AI Dealer to trusted local clients. On Mac, background wake is off by default. Connecting or listing tools never launches the app. If you enable wake, a tool call can start the app in the background.

- **Codex** — Use the setup button on Mac to register `ai_fapaishou` with the local Codex CLI. The connection instructions you can copy into another chat contain no API keys.
- **Other clients** — Copy the client configuration and merge its service entry into your existing `mcpServers`.
- **Verify** — Once connected, try “List the AI Dealer version and available models without submitting a job.” Turning the service off disconnects clients and retains their configuration.

Use `set_card` to change the provider, model, face, image count or cover. Use `moveTo` to reorder seats. With `set_interface`, control the theme, language, zoom, blending, panel, seat count, selection history, comparison preferences, placement prompts and quit behavior. Set `op` to `updates` with `value` set to `check` or `notes` for update checks or release notes.

MCP uses standard input/output and local sockets or named pipes. Connected clients can capture selections, inspect thumbnails and jobs, and stop jobs. Generation, copying a selection and placing results through MCP require local confirmation.

Mac stores manually entered keys in Keychain. Keys are masked in Settings. Copying a key puts it on the system clipboard. Choose the custom model option to enter a model ID manually.

Capturing and previewing do not start cloud generation. Submitting sends the prompt, relevant images and references to the selected providers. **Local edits send the bounding rectangle of the selection, which can include pixels outside its outline.** Check for sensitive content first. Providers may charge for requests already sent even if you cancel.

## Prefer an editor with AI Dealer built in?

[Download PhotoCraft Station (PCS)](https://github.com/cybershenyi/PhotoCraft-Station/releases/latest) · [Explore the workspace](https://github.com/cybershenyi/PhotoCraft-Station#readme)

PCS includes both AI Dealer and AI Studio. Select an area on the canvas, send a batch and get each result on its own layer. Continue with typography, layout and export in the same editor.

[Patchy Station (PS)](https://github.com/cybershenyi/Patchy-Station/releases/latest) also includes AI Dealer. Both open-source editors run on Windows and macOS. Cloud models require your own API key.

## License and credits

The code is available under the [MIT License](LICENSE). Branding and artwork, including names, trademarks, icons and character illustrations, have separate terms. See the [art credits](src/renderer/art/NOTICE.txt) and [Patchy license](src/renderer/art/LICENSE-Patchy). Preserve third-party license notices when redistributing.

AI Dealer is an independent project. It is not affiliated with or endorsed by Adobe.
