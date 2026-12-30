<p align="center">
  <img src="src/renderer/art/rail.png" width="84" alt="AI Dealer icon">
</p>
<h1 align="center">AI Dealer · AI-PokerDealer</h1>
<p align="center">
  <a href="https://github.com/cybershenyi/AI-PokerDealer/releases/latest"><img src="https://img.shields.io/github/v/release/cybershenyi/AI-PokerDealer?label=release&amp;color=22863a" alt="Latest release"></a>
  <img src="https://img.shields.io/badge/platform-macOS%20%C2%B7%20Windows-65717e" alt="macOS · Windows">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-2176b8" alt="MIT license"></a>
</p>
<p align="center"><a href="README.md">简体中文</a> · <strong>English</strong></p>
<p align="center"><strong>Make one selection in Photoshop, write one prompt and compare edits from up to eight AI models.</strong></p>
<p align="center"><a href="https://github.com/cybershenyi/AI-PokerDealer/releases/latest">Download the latest release</a> · macOS 13+ (Apple silicon) · Windows x64</p>

AI Dealer brings the multi-model editing workflow from [PhotoCraft Station (PCS)](https://github.com/cybershenyi/PhotoCraft-Station) and [Patchy Station (PS)](https://github.com/cybershenyi/Patchy-Station) to Photoshop. Flip a card for each model you want to try, compare the results, then place your favorites back into the original document.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/readme/dealer-icons-dark.png">
  <img src="assets/readme/dealer-icons-light.png" width="100%" alt="Eight seats with the Doubao character and seven provider icons">
</picture>

*Each card represents a seat. Flip a card face up and check its model to include it in the next batch.*

**Switch to English** by clicking the flag in the upper-right corner and choosing **English**. Version 1.0.0 starts in Simplified Chinese and remembers your choice.

## Compatibility and updates

- **Mac** requires Apple silicon and macOS 13 or later. We tested Photoshop 2026 (27.5.0). The optional UXP panel requires Photoshop 27.0 or later. Compatibility with other Photoshop versions varies and has not been fully tested.
- **Windows x64** uses WebView2 and Photoshop COM automation. Cross-compilation and simulated UI tests passed. Testing with Photoshop on a physical Windows machine is still pending.
- **Updates** are available under **Settings → Check for Updates**. Download a new version from GitHub. Read the bilingual release notes offline at any time. The main window shows them once after an upgrade.

## Your first edit

### 1. Connect Photoshop

**Mac** — Quit any previous beta, open the DMG and drag AI发牌手 into Applications. Launch it, select your Photoshop version, install the plugin, approve the requested permissions and restart Photoshop. Apple has notarized version 1.0.0.

**Windows** — Extract the entire ZIP, start Photoshop and run `AI-Dealer.exe`. Make sure the WebView2 runtime is installed.

**Standalone generation** — You can skip the plugin, configure an API key and choose **Create** in **AI Studio** to generate images from text and references.

<img src="assets/readme/panel-dark.png" width="310" alt="Compact panel with model selection and blending controls">

- **Pop out panel** opens a narrow workspace next to your canvas. Check a provider to reuse your last selection, or click its arrow to select several models.
- **On Mac**, enable the Photoshop side icon and click it to open the tools. You can also launch the table or panel from **File → Automate**. Drag the title bar near Photoshop or the main window to snap it to an edge. Hold <kbd>Option</kbd> when releasing to position it freely. Collapse the panel into an icon and click it to restore its position.
- **Quit AI Dealer when Photoshop quits** is off by default. When enabled, AI Dealer waits for active jobs to finish after you close the last Photoshop instance.

<details>
<summary>Can I dock it next to Layers?</summary>

The regular panel runs in a separate window and needs no Creative Cloud desktop app. For Photoshop 27 or later, open the optional dockable panel installer from the Photoshop integration settings and install the CCX with Creative Cloud Desktop.

The UXP panel shows document and selection dimensions, creates a document from the selection bounds and launches all three workspaces in separate windows. Packaging and simulation tests passed. Docking and grouping in Photoshop still need verification.

</details>

### 2. Configure a model

Open **API setup**, choose a provider and save your own API key. Start with one provider. Providers without keys stay in a collapsed list. On Mac, refresh from PCS to reuse local models and Keychain credentials.

Presets include OpenAI, Gemini, Doubao and Qwen. To add a compatible endpoint, choose its protocol and enter the HTTPS base URL and model ID. Your provider and account determine availability and pricing.

### 3. Turn a ceramic mug into a glass mug

1. Open an 8-bit RGB photo in Photoshop and select the mug. Automatic capture is on by default. Stay in the original document.
2. Choose **Edit** in AI Dealer. Pick 4, 6 or 8 seats. Flip cards face up, choose a model and request 1–4 images per card. Click the provider name or right-click a card to change providers. Click the empty frame or the check mark to turn a card off.
3. All active cards share one prompt and the same references. Try this prompt.

   > Replace the ceramic mug with a clear glass mug. Keep the handle pointing the same way, preserve the lighting and shadows, and let the wood grain show through the glass.

4. Check the total. Two active cards set to one image each will generate two images. **Submit edit sends the batch immediately. Your provider may charge you without another confirmation.**
5. Track progress in **Tasks**. Eligible results are placed as separate Smart Objects in the source document by default. Toggle layer visibility to compare shadows and reflections. You can undo the whole placement in one step.

## Compare results

![Side-by-side comparison](assets/readme/compare-dark.png)

*This example uses two bundled character illustrations. No paid generation was needed.*

Click a preview and use ← or → to browse. Choose a single image, swipe comparison, side-by-side comparison or the whole batch. Select several results to compare just those images. A wide window fits eight images in two rows. Drag an edge or corner to resize, or double-click the title bar to maximize or restore.

The viewer remembers your last comparison mode. It starts with the original Photoshop capture or the previous round when refining an edit. You can compare against another result, a reference or a local file. Different aspect ratios switch to side-by-side automatically. Local comparison files stay on your device.

## Refine a result

1. Choose **Edit further** to use a result as the new base. The prompt clears. Try “Add a blue coaster under the mug and keep the glass and lighting unchanged.” Keep the model or switch to another.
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

The toolbar’s **MCP** button connects AI Dealer to trusted local clients. The service starts disabled.

- **Codex** — Use the setup button on Mac to register `ai_fapaishou` with the local Codex CLI. The connection instructions you can copy into another chat contain no API keys.
- **Other clients** — Copy the client configuration and merge its service entry into your existing `mcpServers`.
- **Verify** — Once connected, try “List the AI Dealer version and available models without submitting a job.” Turning the service off disconnects clients and retains their configuration.

Use `set_card` to change the provider, model, face, image count or cover. Use `moveTo` to reorder seats. With `set_interface`, control the theme, language, zoom, blending, panel, seat count, selection history, comparison preferences, placement prompts and quit behavior. Set `op` to `updates` with `value` set to `check` or `notes` for update checks or release notes.

MCP uses standard input/output and local sockets or named pipes. Connected clients can capture selections, inspect thumbnails and jobs, and stop jobs. Generation, copying a selection and placing results through MCP require local confirmation.

Mac stores manually entered keys in Keychain. Keys are masked in Settings. Copying a key puts it on the system clipboard. Choose the custom model option to enter a model ID manually.

Capturing and previewing do not start cloud generation. Submitting sends the prompt, relevant images and references to the selected providers. **Local edits send the bounding rectangle of the selection, which can include pixels outside its outline.** Check for sensitive content first. Providers may charge for requests already sent even if you cancel.

## Build from source

### Windows x64

The C++17 Win32 host uses the system WebView2 runtime. End users need neither Node.js nor Electron. Cross-build on macOS with Node.js and Xcode command line tools. The dependency script downloads and verifies LLVM-MinGW, the WebView2 SDK and nlohmann/json.

```sh
bash scripts/windows-deps.sh
node scripts/pack-win.js
```

Copy the entire `build/win-native/AI-Dealer` folder to Windows and launch `AI-Dealer.exe`. To compress card assets first, run `npx --no-install electron scripts/pack-art.cjs` before packaging. Run simulated UI tests with `npx --no-install electron tests/native-win.cjs`. On Windows, `AI-Dealer.exe --self-test` checks the loader, key encryption and decryption, and resources. Exit code 0 means success.

Configure Windows keys separately. Photoshop must be running for COM capture and placement. MCP uses a named pipe and `--mcp-stdio`. WebView2, Photoshop integration and live model requests still need native Windows testing.

### Mac

The Mac app uses Swift, AppKit, system WebKit and a separately signed Node.js backend. Electron supports development and cross-platform testing. Use an Apple silicon Mac, Node.js 22 or newer, npm and Xcode with Swift, Clang and Rez.

```sh
git clone https://github.com/cybershenyi/AI-PokerDealer.git
cd AI-PokerDealer
npm ci
mkdir -p build
npm start
```

Development mode runs the main window and detached panel. Verify the AppKit side icon in the installed Mac app.

<details>
<summary>Tests, signing and packaging</summary>

| Command | Purpose |
| --- | --- |
| `npm test` | Queue, protocols, MCP and window interactions. Requires a graphical desktop and the Codex CLI. |
| `npm run test:mac` | WebKit tests for themes, cards, snapping, blending and MCP. |
| `npm run test:bridge` | Controls Photoshop using local PCS test settings. Model responses are mocked unless you explicitly enable a paid request with `LIVE_SEEDREAM_ONCE=1`. |
| `node tests/autoPhotoshop.cjs` | Automatic capture, cross-document placement and Smart Objects. |
| `node tests/fusionPhotoshop.cjs` | Five blend strengths, selection holes and single-layer masks. |
| `npm run pack:mac` | Build the signed arm64 app and plugin. See `build/latest` and `build/AIPokerDealer.ccx`. |
| `zsh scripts/dmg.sh` | Build and verify the DMG. See `build/dmg-path`. |

Packaging requires a Developer ID Application certificate in Keychain. The build verifies the official Node.js 22.24.0 arm64 archive, installs Adobe UXP packaging tools as needed and signs with Hardened Runtime and a secure timestamp.

</details>

[Mac windows](src/mac) · [Photoshop integration](src/photoshop) · [Jobs and models](src/main) · [UI](src/renderer) · [Tests](tests)

When [reporting an issue](https://github.com/cybershenyi/AI-PokerDealer/issues), include the app, OS and Photoshop versions and steps to reproduce. Omit API keys, configuration folders, original client documents and unredacted job records.

## Prefer an editor with AI Dealer built in?

[Download PhotoCraft Station (PCS)](https://github.com/cybershenyi/PhotoCraft-Station/releases/latest) · [Explore the workspace](https://github.com/cybershenyi/PhotoCraft-Station#readme)

PCS includes both AI Dealer and AI Studio. Select an area on the canvas, send a batch and get each result on its own layer. Continue with typography, layout and export in the same editor.

[Patchy Station (PS)](https://github.com/cybershenyi/Patchy-Station/releases/latest) also includes AI Dealer. Both open-source editors run on Windows and macOS. Cloud models require your own API key.

## License and credits

The code is available under the [MIT License](LICENSE). Branding and artwork, including names, trademarks, icons and character illustrations, have separate terms. See the [art credits](src/renderer/art/NOTICE.txt) and [Patchy license](src/renderer/art/LICENSE-Patchy). Preserve third-party license notices when redistributing.

AI Dealer is an independent project. It is not affiliated with or endorsed by Adobe.
