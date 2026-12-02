param(
    [int]$Port = 8080,
    [string]$DataDir = ""
)

$ErrorActionPreference = "Stop"
function Resolve-Jdk21Home {
    $candidates = New-Object System.Collections.Generic.List[string]
    if ($env:DAWN_JDK_HOME) { $candidates.Add($env:DAWN_JDK_HOME) }
    if ($env:JAVA_HOME) { $candidates.Add($env:JAVA_HOME) }
    $cmdJavac = Get-Command javac.exe -ErrorAction SilentlyContinue
    if ($cmdJavac -and $cmdJavac.Source) {
        $candidates.Add((Split-Path -Parent (Split-Path -Parent $cmdJavac.Source)))
    }
    $searchRoots = @(
        (Join-Path $env:USERPROFILE ".jdks"),
        "C:\Program Files\Microsoft",
        "C:\Program Files\Eclipse Adoptium",
        "C:\Program Files\Java"
    )
    foreach ($root in $searchRoots) {
        if (-not (Test-Path $root)) { continue }
        Get-ChildItem -Path $root -Directory -ErrorAction SilentlyContinue | ForEach-Object {
            if (Test-Path (Join-Path $_.FullName "bin\javac.exe")) {
                $candidates.Add($_.FullName)
            }
            Get-ChildItem -Path $_.FullName -Directory -ErrorAction SilentlyContinue | ForEach-Object {
                if (Test-Path (Join-Path $_.FullName "bin\javac.exe")) {
                    $candidates.Add($_.FullName)
                }
            }
        }
    }
    foreach ($dir in ($candidates | Select-Object -Unique)) {
        if (-not $dir) { continue }
        $jc = Join-Path $dir "bin\javac.exe"
        $ja = Join-Path $dir "bin\java.exe"
        if ((Test-Path $jc) -and (Test-Path $ja)) {
            try {
                $ver = (& $jc -version 2>&1) -join " "
                if ($ver -match "javac\s+21(\.|\b)") { return $dir }
            } catch {}
        }
    }
    return $null
}

$JdkHome = Resolve-Jdk21Home
if (-not $JdkHome) {
    Write-Error "ERROR: Java 21 が見つかりません。Java 21 をインストールするか、環境変数 DAWN_JDK_HOME で指定してください。"
    exit 1
}
$Javac = Join-Path $JdkHome "bin\javac.exe"
$Java  = Join-Path $JdkHome "bin\java.exe"

if (-not $DataDir) {
    $DataDir = Join-Path ([System.IO.Path]::GetTempPath()) "dawn-dev-data"
}
New-Item -ItemType Directory -Path $DataDir -Force | Out-Null

$BuildDir = Join-Path ([System.IO.Path]::GetTempPath()) "dawn-dev-classes"
New-Item -ItemType Directory -Path $BuildDir -Force | Out-Null

$ProjectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $ProjectRoot
try {
    $Sources = Get-ChildItem -Path "src\main\java" -Recurse -Filter "*.java" | ForEach-Object { $_.FullName }
    & $Javac -encoding UTF-8 --release 21 -d $BuildDir @Sources
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

    Write-Host "Dawn (開発試用モード) を起動します: http://127.0.0.1:$Port/"
    Write-Host "一時データ保存先: $DataDir"
    & $Java "-Dfile.encoding=UTF-8" -cp $BuildDir dawn.DawnMain --port $Port --data-dir $DataDir
} finally {
    Pop-Location
}
