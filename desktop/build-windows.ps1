# Build the Windows desktop app: build\desktop\microGRASP-<version>-windows-x64-setup.exe.
#
# Needs uv, pnpm, Inno Setup 6 (iscc.exe on PATH, or in its default folder) and internet access
# (Python wheels, web packages and the hand model). Run from anywhere in PowerShell 7:
# `desktop\build-windows.ps1`. The installer installs for the current user, no admin needed.
$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $true

$repo = Resolve-Path "$PSScriptRoot\.."
$out = "$repo\build\desktop"
Set-Location $repo

Push-Location web
pnpm install --frozen-lockfile
pnpm build
Pop-Location
uv sync --locked --extra desktop

# One folder, not one file: a one-file build unpacks itself on every start.
# --add-data puts the built web app where micrograsp.desktop.BUNDLED_WEB_APP looks for it,
# and the DREAM.3D pipeline templates where micrograsp.reconstruction looks for them;
# --copy-metadata keeps importlib.metadata.version("micrograsp") working in the frozen app.
# Only pywebview's Windows backends: the others import toolkits that are not installed.
uv run pyinstaller --noconfirm --clean --windowed `
  --name microGRASP `
  --distpath "$out\dist" --workpath "$out\work" --specpath "$out" `
  --add-data "$repo\web\dist;micrograsp\webapp" `
  --add-data "$repo\python\micrograsp\pipelines;micrograsp\pipelines" `
  --copy-metadata micrograsp `
  --hidden-import webview.platforms.winforms `
  --hidden-import webview.platforms.edgechromium `
  --collect-all orix `
  --collect-all meshoptimizer `
  "$repo\desktop\micrograsp_app.py"
Copy-Item "$repo\LICENSE" "$out\dist\microGRASP\"

$version = uv run python -c "from importlib.metadata import version; print(version('micrograsp'))"
$iscc = (Get-Command iscc.exe -ErrorAction SilentlyContinue).Source
if (-not $iscc) { $iscc = "${env:ProgramFiles(x86)}\Inno Setup 6\ISCC.exe" }
& $iscc "/DAppVersion=$version" "/DAppDir=$out\dist\microGRASP" "/O$out" `
  "$repo\desktop\micrograsp.iss"
Write-Output "Built $out\microGRASP-$version-windows-x64-setup.exe"
