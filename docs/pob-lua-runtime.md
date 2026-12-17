# PoB Lua Runtime

SuperPoE desktop calculations use one persistent LuaJIT sidecar. The renderer
communicates with it through Electron IPC; the main process uses JSON Lines over
the sidecar's standard input and output. Initialization starts asynchronously
when Electron is ready and does not block the first window.

## Version Contract

The PoB2 submodule gitlink is the authoritative upstream commit. The PoB
commit and normalized source-tree hash in `pob-runtime.lock.json` are derived
from that checkout when upgrading it, and verification checks they agree. The
lock also records:

- the PathOfBuilding-PoE2 release version and default tree version;
- the LuaJIT source commit used for our native binaries;
- the sidecar protocol version.

The current PoB snapshot is release 0.26.0 at commit
`3d6df1a6600976d50131baa5698e606f31e51db5`, with `1_0` as the default tree. Its 1342 included Lua source
files match the upstream commit after normalizing line endings; the generated
runtime bundle contains 1355 files.

PoB2 commits a prebuilt Windows `lua51.dll` but does not publish the LuaJIT
source revision used for that DLL. We therefore cannot claim binary identity
with PoB2. We guarantee LuaJIT/Lua 5.1 language semantics, run with `jit.off()`,
and pin our reproducible LuaJIT build to the commit recorded in the lock file.

## Build And Verification

### Lua ownership and directory policy

The repository keeps PoB's pinned submodule and SuperPoE-owned Lua source in
separate trees. Files under `upstreams/PathOfBuilding-PoE2/` and the generated
`public/pob-lua/` bundle are upstream/runtime inputs and must not contain
project feature code. Project bridges live under `lua/superpoe/` and are
generated into `public/superpoe-lua/` with an independent manifest. Both
generated bundle directories are Git-ignored and no longer tracked, but are
included in application packages.

```text
lua/superpoe/                  project-owned Lua source
public/pob-lua/                pinned PoB source/runtime only
public/superpoe-lua/           project Lua runtime bundle only
```

The native runner receives both bundle paths, and the browser worker mounts
the project files under `/superpoe-lua`. Both runtimes add that namespace to
Lua's module search path, so existing `require("EquipmentDifference")` calls
keep working without copying project files into the PoB bundle or shadowing
an upstream module.

For an equipped flask or charm, NSH supplies the source slot and the same
`buildItemId` in both `context` and `candidate` with `slotOnlyTooltips`.
`EquipmentDifference` checks the active slot before calculating the toggle.
A mismatch returns `stale-context`; a verified toggle returns `toggledItemId`.
Run `npm run test:native:equipment-difference` to exercise both paths.

```text
npm run upstream:init     initialize/synchronize the recorded submodule commits
npm run upstream:status   check submodule and lock alignment without changing them
npm run pipeline:lua      regenerate the browser/native PoB and SuperPoE bundles
npm run verify:lua        verify the generated bundles and native runtime hashes
npm run verify:lua:upstream also require the local PoB checkout to match the lock
npm run native:lua        build LuaJIT for the current OS and architecture
npm run test:native:lua   calculate the committed Stormweaver fixture
npm run prepare:native:lua ensure a binary exists, then run the fixture
```

After a fresh clone or branch switch, run `npm run upstream:init` and then
`npm run pipeline:lua`; Python is required to generate the bundles. Development
and packaging preparation also generate the bundles as needed, but never fetch
new upstream versions. `npm run dist:electron` runs `prepare:native:lua`
first. A local package cannot be produced silently without a working sidecar. Verified Windows x64 and macOS
Apple Silicon binaries under `native/bin/` are committed so normal packaging
does not require a native compiler toolchain.

### Rebuilding the prebuilt runtimes

Normal development and packaging only require the committed runtime for the
target platform. The following toolchains are required only when intentionally
updating the pinned LuaJIT commit or rebuilding its checked-in binaries.

Windows x64 uses one of these toolchains:

- Visual Studio 2022 Build Tools with the C++ x64 workload; or
- a portable w64devkit installation selected with `W64DEVKIT_ROOT`.

```powershell
$env:W64DEVKIT_ROOT = 'D:\tools\w64devkit'
npm.cmd run native:lua
npm.cmd run test:native:lua
```

macOS Apple Silicon requires Git, Xcode Command Line Tools, and `make`. Intel
Macs are not a supported build or distribution target:

```bash
xcode-select --install
npm run native:lua
npm run test:native:lua
```

Linux desktop packaging is intentionally out of scope. The browser Wasmoon
runtime remains platform-independent for renderer development.

The build script always checks out the LuaJIT commit from
`pob-runtime.lock.json`. It writes only the current host architecture:

```text
native/bin/win32-x64/luajit.exe
native/bin/win32-x64/lua51.dll
native/bin/darwin-arm64/luajit
```

## GitHub Actions

Both `.github/workflows/build-dev.yml` and `.github/workflows/release.yml`
build two independent packages:

| Job | Runner | Required `process.arch` | Package |
| --- | --- | --- | --- |
| Windows x64 | `windows-latest` | `x64` | NSIS |
| macOS Apple Silicon | `macos-15` | `arm64` | DMG and ZIP |

Each job performs this release gate:

1. Verify the actual runner architecture.
2. Generate and verify the pinned PoB bundle and both checked-in runtime hashes.
3. Verify the checked-in runtime for the current platform and architecture.
4. Run the native Stormweaver calculation fixture.
5. Build and package Electron with only the matching platform runtime.

The fixture must initialize the JSON Lines protocol and calculate level,
class, ascendancy, allocated nodes, and mana. A missing binary, wrong
architecture, protocol mismatch, or calculation failure stops publication.

Packaged resources are located at:

```text
resources/pob-lua-runtime/<platform>-<architecture>/
resources/pob-lua-sidecar/pob-lua-runner.lua
resources/pob-lua/
resources/superpoe-lua/
```

Only the matching native directory is included in each package:

| Client | Executable |
| --- | --- |
| Windows x64 | `resources/pob-lua-runtime/win32-x64/luajit.exe` with `lua51.dll` |
| macOS Apple Silicon | `resources/pob-lua-runtime/darwin-arm64/luajit` |

## Client Invocation Flow

Windows and macOS use the same application protocol; only the executable path
and native loader format differ.

1. The renderer uses `src/engine/pobLuaClient.ts` for build calculations,
   skill ranking, attribute probe batches, and equipment comparisons.
2. Electron preload exposes `window.pob2Desktop`. The client initializes the
   runtime through `pob2:lua-init` and uses the operation-specific IPC below.
3. The main process delegates the request to the singleton `PobLuaService`.
4. `PobLuaService` resolves the platform-specific executable plus the shared
   `pob-lua-runner.lua`, `pob-lua` bundle, and `superpoe-lua` project bundle,
   then starts one persistent child process.
5. Windows starts `luajit.exe`; the adjacent `lua51.dll` supplies the runtime.
   macOS starts the executable `darwin-arm64/luajit`, which links only the macOS
   system library.
6. The sidecar writes a JSON Lines `ready` message with protocol version `1`.
   The main process then sends request IDs, operation names, and payloads over
   stdin and receives structured responses over stdout.
7. Results return through Electron IPC to the renderer. The renderer's
   calculation, skill ranking, probe batch, and equipment comparison paths can
   fall back to Wasmoon after native initialization or transport failure.

| Operation | Desktop entry | Renderer fallback |
| --- | --- | --- |
| Build calculation | `pob2:lua-calculate` | Wasmoon |
| Skill DPS ranking | `pob2:lua-rank-skills` | Wasmoon |
| Attribute probe batch | `pob2:lua-calculate-batch` | Wasmoon |
| Equipment difference | `pob2:lua-compare-equipment` | Wasmoon |
| Equipment inspection | Renderer worker | Wasmoon |
| Jewel-radius inspection | NSH Rust host → LuaJIT; Electron renderer worker | Shared PoB inspection module in Wasmoon |
| Find Better query and candidate evaluation | Main-process `PobLuaService` | See the trade flow and its errors |

The main process also exposes item normalization through `PobLuaService` to
the item bridge. The native operations and payloads are defined in
[the service](../electron/pobLuaService.ts) and [the runner](../native/pob-lua-runner.lua).

NSH price review can request `includeVariantStatus` on `normalizeItem`. The
runner adds `variantActive` to the view modifiers using PoB's
`CheckModLineVariant`; the raw and modifier support data are preserved. Price
review uses the flag to bind only active Mageblood Legacy options.

Equipment comparisons use a dedicated Lua session keyed by build context.
Attribute probes reuse one loaded build per batch. See
[equipment differences](equipment-difference-statistics-design.md) and
[attribute returns](build-affix-investment-analysis-design.md).

Development uses the same layout under the repository root (`native/bin/`,
`native/pob-lua-runner.lua`, and `public/pob-lua/`). Packaged clients resolve
the equivalent files relative to Electron's `process.resourcesPath`.

To update PoB2, explicitly run `npm run upstream:upgrade -- pob v0.25.0` (or
another intended ref). Review the staged gitlink, the synchronized lock and
fixture changes together. Regenerate the bundle, then [refresh the checked-in
unique catalog](resource-pipeline-standard.md#pob-与暗金补录目录的版本校验) before
running verification. Do not commit the generated Lua directories. The pipeline rejects a
source snapshot whose normalized hash does not match the lock. To add or change
project Lua, edit only `lua/superpoe/`, then run the same pipeline; `verify:lua`
checks both manifests and fails if a project bridge is placed in
`public/pob-lua/`.

To update LuaJIT, change only the locked commit first, build each runtime on its
matching pinned CI platform, run the native fixture, and commit the binaries
together with their size and SHA-256 entries in `pob-runtime.lock.json`. Do not
copy an unverified third-party binary into a release.

## Failure Behavior

The generated PoB bundle retains upstream source with normalized line endings. The Wasmoon
worker applies its `TradeHelpers.lua` Lua 5.4 compatibility replacements only
to the in-memory source immediately before mounting it; the native sidecar
never sees those replacements.

The desktop app prefers LuaJIT for full build calculations. If the native
binary is absent, cannot initialize, crashes, or fails IPC, the renderer falls
back to the existing persistent Wasmoon worker for the renderer operations
listed above. Equipment modifier inspection uses the Wasmoon worker, and item
normalization is a separate operation used by the main-process item bridge.

## Troubleshooting

- `Visual Studio C++ Build Tools or W64DEVKIT_ROOT is required`: install the
  Windows C++ workload or point `W64DEVKIT_ROOT` at a portable w64devkit root.
- `LuaJIT protocol mismatch`: the runner and Electron service protocol versions
  differ; update them together with `pob-runtime.lock.json`.
- `PoB source snapshot mismatch` from `verify:lua:upstream`: the files under
  `upstreams/` do not represent the locked PoB commit. Check
  `npm run upstream:status`, synchronize with `npm run upstream:init` when safe,
  and regenerate with `npm run pipeline:lua`.
- Native startup failure in development: inspect the main-process line prefixed
  with `[PoB LuaJIT]`; the renderer will use Wasmoon for that session.
- macOS execution denial: confirm the `luajit` file retained executable mode and
  is included in signing/notarization resources.
