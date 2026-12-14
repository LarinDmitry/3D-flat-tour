# Сборка модели: JSON -> Blender (.blend + превью) и обновление редактора Квартира.html
# Использование: перетащите apartment.json (сохранённый из редактора) на «Собрать Blender.bat»
#                или просто запустите его — тогда берётся data\apartment.json
param([string]$Json = "")
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root
$data = Join-Path $root "data\apartment.json"

if ($Json -and (Test-Path $Json) -and ((Resolve-Path $Json).Path -ne (Resolve-Path $data).Path)) {
    $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
    Copy-Item $data (Join-Path $root "data\apartment.backup-$stamp.json")
    Copy-Item $Json $data -Force
    Write-Host "Взят файл: $Json (старый сохранён как data\apartment.backup-$stamp.json)"
}

$blender = Get-ChildItem "C:\Program Files\Blender Foundation" -Recurse -Filter blender.exe -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1 -ExpandProperty FullName
if (-not $blender) { throw "Blender не найден в C:\Program Files\Blender Foundation" }

Write-Host "1/3 Подготовка деталей..."
node tools\bake.mjs $data build\baked.json
if ($LASTEXITCODE) { throw "bake.mjs завершился с ошибкой" }

Write-Host "2/3 Сборка в Blender ($blender)..."
$ErrorActionPreference = "Continue"
& $blender -b -P blender\build_blend.py -- build\baked.json "$root\Квартира.blend" "$root\renders" 2>&1 |
    Where-Object { $_ -match "SAVED|RENDERED|Error|Traceback" } | ForEach-Object { Write-Host "   $_" }

$ErrorActionPreference = "Stop"
if (-not (Test-Path "$root\Квартира.blend")) { throw "Blender не создал файл" }
Write-Host "3/3 Обновление редактора Квартира.html и 3D-тура..."
node web\build.mjs $data

Write-Host ""
Write-Host "Готово: Квартира.blend, renders\plan_top.png, renders\view_34.png, Квартира.html, 3D-тур.html"
