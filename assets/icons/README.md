# Icons

No icon files are included in this scaffold.

`manifest.json` deliberately does not reference any icon path, so the extension
loads without missing-file errors. Chrome and Edge fall back to a default
toolbar icon.

Before publishing to a store, add the usual sizes and reference them from the
manifest:

| File | Size | Typical use |
| --- | --- | --- |
| `icon16.png` | 16×16 | Toolbar |
| `icon32.png` | 32×32 | Toolbar / Windows |
| `icon48.png` | 48×48 | Extensions page |
| `icon128.png` | 128×128 | Store listing / install |

Only add the `icons` and `action.default_icon` entries once the PNG files
actually exist.
