#!/usr/bin/env bash
# Build the Linux desktop app: build/desktop/microGRASP-<version>-linux-<arch>.tar.gz.
#
# Needs uv, pnpm and internet access (Python wheels, web packages and the hand model). Run from
# anywhere: `desktop/build-linux.sh`. Unpack the archive anywhere and run microGRASP/microGRASP,
# or run microGRASP/install.sh to add it to the desktop menu.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd)"
out="$repo/build/desktop"
cd "$repo"

(cd web && pnpm install --frozen-lockfile && pnpm build)
uv sync --locked --extra desktop

# One folder, not one file: a one-file build unpacks Qt WebEngine (~300 MB) on every start.
# --add-data puts the built web app where micrograsp.desktop.BUNDLED_WEB_APP looks for it,
# and the DREAM.3D pipeline templates where micrograsp.reconstruction looks for them;
# --copy-metadata keeps importlib.metadata.version("micrograsp") working in the frozen app.
uv run pyinstaller --noconfirm --clean --windowed \
  --name microGRASP \
  --distpath "$out/dist" --workpath "$out/work" --specpath "$out" \
  --add-data "$repo/web/dist:micrograsp/webapp" \
  --add-data "$repo/python/micrograsp/pipelines:micrograsp/pipelines" \
  --copy-metadata micrograsp \
  --collect-submodules webview.platforms \
  --collect-all orix \
  --collect-all meshoptimizer \
  --hidden-import qtpy \
  "$repo/desktop/micrograsp_app.py"

app="$out/dist/microGRASP"
cp "$repo/desktop/micrograsp.desktop" "$repo/LICENSE" "$app/"
cat > "$app/install.sh" <<'INSTALL'
#!/usr/bin/env bash
# Add microGRASP to the desktop menu of the current user, run from where it was unpacked.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
mkdir -p "$HOME/.local/share/applications"
sed "s|^Exec=.*|Exec=\"$here/microGRASP\"|" "$here/micrograsp.desktop" \
  > "$HOME/.local/share/applications/micrograsp.desktop"
echo "Added microGRASP to the desktop menu."
INSTALL
chmod +x "$app/install.sh"

version="$(uv run python -c 'from importlib.metadata import version; print(version("micrograsp"))')"
archive="$out/microGRASP-$version-linux-$(uname -m).tar.gz"
tar -C "$out/dist" -czf "$archive" microGRASP
echo "Built $archive"
