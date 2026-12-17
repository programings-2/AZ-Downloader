$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..\..")
$port = if ($env:PORT) { $env:PORT } else { "12000" }
if (-not (Test-Path ".venv")) { py -3 -m venv .venv }
$py = ".venv\Scripts\python.exe"
& $py -m pip install --quiet --upgrade pip
& $py -m pip install --quiet -r server/requirements.txt
& $py server/api.py $port
