# PoB2 Web Tree °™ Resource Pipeline Scripts

This directory contains all preprocessing scripts that convert PoB2 game data
into web-ready assets served via Vite from `public/`.

## Quick Start

Run from the repository root. The desktop app defaults to tree version `0_5`.
Pass the version explicitly because `pipeline:all` without a version and the
`pipeline:tree` shortcut use `0_4`.

```powershell
npm.cmd run pipeline:all -- 0_5
```

See the [tree generation and import audit](../docs/resource-pipeline-standard.md#131-Â§©ËµãÊ†ëÁîüÊàê‰∏éÂØºÂÖ•Áº∫Âè£) for current gaps and verification results.

## Script Reference

### `gen_tree_data.py`

Converts `upstreams/PathOfBuilding-PoE2/src/TreeData/{version}/tree.json` into `public/data/tree-web-{version}.json`.

**What it does:**
- Computes Cartesian (x,y) coordinates from polar group+orbit system
- Expands bidirectional connections (in + out edges)
- Classifies node types (Normal/Notable/Keystone/ClassStart/AscendClassStart/...)
- Extracts class/ascendancy background data for center display
- Computes `startNodeId` for each class (for BGTreeActive rotation)
- Strips unused fields for smaller payload

**Usage:**
```bash
python scripts/gen_tree_data.py              # default: 0_4
python scripts/gen_tree_data.py 0_5          # explicit version
```

### `copy_orbit_png.py`

Copies orbit sprite PNGs from `upstreams/PathOfBuilding-PoE2/src/TreeData/{version}/` to `public/assets/orbit/{version}/`.

Orbit sprites are pre-rendered ring textures used as decorative backgrounds behind
Notable/Keystone nodes.

**Usage:**
```bash
python scripts/copy_orbit_png.py             # default: 0_4
python scripts/copy_orbit_png.py 0_5         # explicit version
```

### `copy_ui_assets.py`

Copies UI-related PNGs from `upstreams/PathOfBuilding-PoE2/src/Assets/` to `public/assets/ui/`.

Includes ring.png, small_ring.png, ShadedOuterRing.png, etc.

**Usage:**
```bash
python scripts/copy_ui_assets.py
```

### `dds_to_webp.py`

Decodes DDS (DirectDraw Surface) texture files into WebP images for web rendering.

Handles:
- BC1 (DXT1) °™ pure Python decoder
- BC7 °™ requires `texconv.exe` (DirectXTex)
- RGBA uncompressed

Outputs to `public/assets/dds/{version}/` organized by:
- `icons/` °™ node skill icons
- `frames/` °™ overlay frame sprites
- `effects/` °™ active glow effects
- `backgrounds/` °™ ascendancy/class background art
- `connectors/` °™ line connector textures

**Usage:**
```bash
python scripts/dds_to_webp.py                # Full pipeline
python scripts/dds_to_webp.py --connectors-only  # Connector textures only
```

### `parse_ddscoords.py`

Parses `upstreams/PathOfBuilding-PoE2/src/TreeData/{version}/tree.lua` to extract DDS sprite coordinates.

**Usage:**
```bash
python scripts/parse_ddscoords.py
```

### `extract_game_assets.py`

Bridge script for extracting DDS files from game installation.

**Usage:**
```bash
python scripts/extract_game_assets.py --game-dir <path_to_poe2>
```

## Adding a New Game Version

1. Pin the PoB2 upstream commit and confirm that `src/TreeData/<version>/` contains the target tree and its assets.
2. Run `npm.cmd run pipeline:all -- <version>` with the target version and check the generated resources and manifest against the [resource pipeline standard](../docs/resource-pipeline-standard.md).
3. Check the version order in `public/data/tree-versions.json` and the fallback list in `src/store/treeStore.ts`. The first available version is the default.

## Dependencies

| Tool | Version | Purpose |
|------|---------|---------|
| Python | °› 3.8 | All preprocessing scripts |
| texconv.exe | DirectXTex | BC7 DDS decoding (Windows) |
| Node.js | °› 18 | npm run pipeline commands |

## Output Structure

```text
public/
|-- data/
|   `-- tree-web-<version>.json
`-- assets/
    |-- orbit/<version>/
    |-- ui/
    |-- connectors/<version>/
    `-- dds/<version>/
        |-- icons/
        |-- frames/
        |-- effects/
        `-- backgrounds/
```
