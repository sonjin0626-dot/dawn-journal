$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

# Java 21 を自動検出（DAWN_JDK_HOME -> JAVA_HOME -> PATH -> 標準 JDK フォルダ。Java 17 等とは取り違えない）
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
    Write-Error "ERROR: Java 21 が見つかりません（既存 Java 17 等への自動切替は禁止）。Java 21 をインストールするか、環境変数 DAWN_JDK_HOME で指定してください。"
    exit 1
}
$Javac = Join-Path $JdkHome "bin\javac.exe"
$Java  = Join-Path $JdkHome "bin\java.exe"

$BuildDir = Join-Path ([System.IO.Path]::GetTempPath()) ("dawn_build_" + [System.Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $BuildDir | Out-Null

try {
    $Sources = @(
        Get-ChildItem -Path "src\main\java" -Recurse -Filter "*.java" | ForEach-Object { $_.FullName }
        Get-ChildItem -Path "src\test\java" -Recurse -Filter "*.java" | ForEach-Object { $_.FullName }
    )
    & $Javac -encoding UTF-8 --release 21 -d $BuildDir @Sources
    if ($LASTEXITCODE -ne 0) {
        Write-Output "COMPILATION ERROR"
        Write-Output "BUILD FAILURE"
        exit 1
    }
    & $Java "-Dfile.encoding=UTF-8" "-Dstdout.encoding=UTF-8" "-Dstderr.encoding=UTF-8" -cp $BuildDir dawn.DawnSelfTest
    exit $LASTEXITCODE
} finally {
    Remove-Item -Path $BuildDir -Recurse -Force -ErrorAction SilentlyContinue
}
