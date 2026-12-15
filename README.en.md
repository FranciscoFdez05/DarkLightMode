[🇪🇸 Español](README.md) | [🇬🇧 English](README.en.md)

<p align="center">
  <img src="extension/icons/icon128Active.png" alt="DarkLightMode" width="128">
</p>

<h1 align="center">DarkLightMode</h1>

<p align="center">
  <a href="https://github.com/FranciscoFdez05/DarkLightMode/releases/latest"><img src="https://img.shields.io/github/v/release/FranciscoFdez05/DarkLightMode?label=version" alt="Version"></a>
  <img src="https://img.shields.io/badge/JavaScript-no%20dependencies-F7DF1E" alt="JavaScript with no dependencies">
  <img src="https://img.shields.io/badge/Manifest-V3-0F766E" alt="Manifest V3">
  <img src="https://img.shields.io/badge/Chromium-116%2B-4285F4" alt="Chromium 116 or later">
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue" alt="MIT License"></a>
</p>

---

A Chromium extension that gives any website a dimmed dark mode, like the Dim theme on Twitter/X, with a single click. It does not invert the page: it recalculates each color, leaves photos alone and checks that text stays readable.

<p align="center">
  <img src="docs/images/demo.png" alt="The same Wikipedia page without and with the extension" width="720">
</p>

<p align="center"><sub>Screenshot of the Spanish Wikipedia article "Luna", CC BY-SA 4.0.</sub></p>

## ✨ Features ✨

- **One click per site**: turns the mode on or off for the current site and remembers it for your next visit.
- **No white flash**: on enabled sites, the dark background is applied before the first paint.
- **Readable text**: every text color is adjusted until it meets the WCAG contrast with its background (4.5:1, or 3:1 for large text).
- **Untouched images**: no filters or opacity on photos, videos, canvas, maps or background images.
- **Brand colors**: buttons and vivid colors keep their hue; only their lightness changes when needed.
- **Dynamic pages**: adapts new content, open shadow DOM and same-origin iframes.
- **Respects native dark mode**: if the page is already dark, it is left alone and the icon shows `DARK`.
- **Reversible**: turning it off removes everything it added, with no reload.

## 🖥 Requirements

| To | You need |
|---|---|
| **Use it** | A browser based on Chromium 116 or later (Chrome, Edge, Brave...) |
| **Run the tests or regenerate the icons** | Node.js 22.2 or later, with no packages to install |

## 📦 Installation guide ⚙

1. Download [**DarkLightMode.zip**](https://github.com/FranciscoFdez05/DarkLightMode/releases/latest/download/DarkLightMode.zip) and unzip it into a folder you will not delete: the browser loads the extension from there.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the `DarkLightMode` folder, the one that contains `manifest.json`.
4. Optional: pin the icon to the browser toolbar.

### Updating

Download the new ZIP, replace the contents of the same folder and click the extension's reload button at `chrome://extensions`. If you keep the folder in the same place, your enabled sites are kept. Changes in each version are listed in the [CHANGELOG](CHANGELOG.md) (in Spanish).

### From source

```bash
git clone https://github.com/FranciscoFdez05/DarkLightMode.git
```

Follow the same steps, but select the repository's `extension` folder.

## 📋 Usage guide 🕹

1. Open a website and click the DarkLightMode icon, or press `Alt+Shift+D`.
2. Click again to restore the page.

You can change the shortcut at `chrome://extensions/shortcuts`. The extension's own messages are in Spanish.

| Badge | Meaning |
|---|---|
| `ON` | Dark mode is active in this tab |
| `DARK` | The site is enabled, but the page is already dark and is not modified |
| No text | Dark mode is off |

### Customization

The palette and settings are at the top of [`extension/content.js`](extension/content.js), in the `palette` and `config` objects. For example, `enableLogoBacking: false` turns off the light plate behind dark logos. After editing, reload the extension at `chrome://extensions`.

### Known limitations

- **Dark logos with a transparent background**: they get a light plate, but only if the browser allows the image to be read. Logos from another domain without CORS, and logos set as CSS background images, may be hard to see. The same applies to arrows and icons drawn as background images.
- **Canvas and WebGL**: their content is not modified. A chart with dark text on a transparent canvas may be hard to read.
- **Pages that constantly rewrite their styles**: they may briefly show original colors and use more CPU.
- **Very large pages**: with thousands of elements, the first pass may cause short pauses of around a tenth of a second.
- **Text over images**: it keeps its original color, because its contrast with the photo cannot be calculated.
- **Iframes from another domain**: they are not modified. Some cookie notices, ads and players stay light.
- **Closed shadow DOM**: the extension does not adapt it.
- **Opacity**: the contrast check does not account for the CSS `opacity` property.
- **Rich text editors**: while the mode is on, elements carry a `data-dlm` attribute that an editor could save along with the content.
- **Internal pages**: it does not work on `chrome://` pages or the extension store.

## 🤝 Contributing 🤝

1. Fork the repository.
2. Create a branch: `git checkout -b feature/new-feature`.
3. Make sure the tests pass:

   ```bash
   node --test tests/colorUtils.test.js
   ```

4. If you change the icon design, regenerate the files with `node tools/generateIcons.js`.
5. Commit and open a Pull Request.

## 📜 License

This project is licensed under the MIT License. See the [LICENSE](LICENSE) file.

---

Developed with ❤ by [Francisco](https://github.com/FranciscoFdez05)
