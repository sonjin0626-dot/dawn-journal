param(
    [int]$Port = 8080,
    [string]$DataDir = ""
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName PresentationFramework -ErrorAction SilentlyContinue

function Show-DawnError([string]$Message) {
    try {
        [System.Windows.MessageBox]::Show($Message, "Dawn 起動エラー", "OK", "Error") | Out-Null
    } catch {
        Write-Error $Message
    }
}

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
        $jw = Join-Path $dir "bin\javaw.exe"
        if ((Test-Path $jc) -and (Test-Path $jw)) {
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
    Show-DawnError "Java 21 が見つかりません（既存 Java 17 等への自動切替は行いません）。Java 21 をインストールするか、環境変数 DAWN_JDK_HOME で指定してください。"
    exit 1
}
$Javac = Join-Path $JdkHome "bin\javac.exe"
$Javaw = Join-Path $JdkHome "bin\javaw.exe"

function Test-PortInUse([int]$CheckPort) {
    $tcp = New-Object System.Net.Sockets.TcpClient
    try {
        $ar = $tcp.BeginConnect("127.0.0.1", $CheckPort, $null, $null)
        if ($ar.AsyncWaitHandle.WaitOne(200, $false) -and $tcp.Connected) {
            $tcp.Close()
            return $true
        }
        return $false
    } catch {
        return $false
    } finally {
        $tcp.Dispose()
    }
}

# 1. すでに Dawn が起動中なら再利用してブラウザだけ開く（8080〜8099 を探索）
$SelectedPort = -1
for ($candidate = $Port; $candidate -le ($Port + 19); $candidate++) {
    if (-not (Test-PortInUse $candidate)) {
        if ($SelectedPort -lt 0) {
            $SelectedPort = $candidate
        }
        continue
    }
    try {
        $ProgressPreference = "SilentlyContinue"
        $boot = Invoke-RestMethod -Uri ("http://127.0.0.1:$candidate/api/bootstrap") -TimeoutSec 2
        if ($boot.app -eq "dawn-journal") {
            Start-Process ("http://127.0.0.1:$candidate/")
            exit 0
        }
    } catch {
        # 別アプリが使用中なので次ポートを確認
    }
}

if ($SelectedPort -lt 0) {
    Show-DawnError "ポート $Port〜$($Port + 19) がすべて他のアプリで使用中のため、起動を中止しました。"
    exit 1
}

$Port = $SelectedPort
$Url = "http://127.0.0.1:$Port/"

if (-not $DataDir) {
    $DataDir = Join-Path $env:LOCALAPPDATA "DawnDevData"
}
New-Item -ItemType Directory -Path $DataDir -Force | Out-Null

$BuildDir = Join-Path $env:LOCALAPPDATA "DawnClasses"
if (Test-Path $BuildDir) {
    Remove-Item -Path $BuildDir -Recurse -Force -ErrorAction SilentlyContinue
}
New-Item -ItemType Directory -Path $BuildDir -Force | Out-Null

$ProjectRoot = Split-Path -Parent $PSScriptRoot
Push-Location $ProjectRoot
try {
    $Sources = Get-ChildItem -Path "src\main\java" -Recurse -Filter "*.java" | ForEach-Object { $_.FullName }
    & $Javac -encoding UTF-8 --release 21 -d $BuildDir @Sources
    if ($LASTEXITCODE -ne 0) {
        Show-DawnError "Dawn のコンパイルに失敗しました。"
        exit 1
    }

    $WebRoot = Join-Path $ProjectRoot "src\main\resources\web"
    $ArgList = @(
        "-Dfile.encoding=UTF-8",
        "-cp", "`"$BuildDir`"",
        "dawn.DawnMain",
        "--port", "$Port",
        "--data-dir", "`"$DataDir`"",
        "--web-root", "`"$WebRoot`""
    )
    Start-Process -FilePath $Javaw -ArgumentList $ArgList -WorkingDirectory $ProjectRoot -WindowStyle Hidden

    # 起動待機（最大5秒）
    $ready = $false
    for ($i = 0; $i -lt 25; $i++) {
        Start-Sleep -Milliseconds 200
        try {
            $ProgressPreference = "SilentlyContinue"
            $boot = Invoke-RestMethod -Uri ("http://127.0.0.1:$Port/api/bootstrap") -TimeoutSec 1
            if ($boot.app -eq "dawn-journal") {
                $ready = $true
                break
            }
        } catch {
        }
    }

    if (-not $ready) {
        Show-DawnError "Dawn サーバーの起動を確認できませんでした。"
        exit 1
    }

    Start-Process $Url
} finally {
    Pop-Location
}
