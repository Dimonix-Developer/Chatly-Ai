$ErrorActionPreference = "Stop"
$base = "C:\ChatlyAI"
$llamaDir = Join-Path $base "llama-b13007-bin-win-cpu-x64"
$exe = Join-Path $llamaDir "llama-server.exe"
$modelPath = Join-Path $base "qwen2.5-1.5b-instruct-q4_k_m.gguf"
$backend = "http://127.0.0.1:8081"
$script:llamaProcess = $null

try {
    if (!(Test-Path $exe)) { throw "llama-server.exe was not found: $exe" }
    if (!(Test-Path $modelPath)) { throw "Qwen model was not found: $modelPath" }

    Write-Host "Starting Chatly AI with Qwen..."
    Write-Host "API: http://192.168.0.136:8081/v1 (local network)"
    Write-Host "Active generation slots: 1"
    Write-Host "One request is processed at a time for stability."
    Write-Host "Context: 1024 tokens for lower memory use and faster prompt processing."
    Write-Host "Keep this window open while using Chatly AI."
    Write-Host "Direct LAN access enabled; use the PC local IP and port 8081."
    $stdoutLog = Join-Path $base "llama-server.stdout.log"
    $stderrLog = Join-Path $base "llama-server.stderr.log"
    Remove-Item $stdoutLog, $stderrLog -Force -ErrorAction SilentlyContinue
    Write-Host "Server logs: $stdoutLog and $stderrLog"

    $serverArgs = @(
        "-m", ('"' + $modelPath + '"'),
        "--host", "0.0.0.0",
        "--port", "8081",
        "-c", "1024",
        "--threads", "4",
        "--parallel", "1",
        "--cors-origins", "https://dimonix-developer.github.io"
    )
    $script:llamaProcess = Start-Process -FilePath $exe -ArgumentList $serverArgs -WorkingDirectory $llamaDir -WindowStyle Hidden -RedirectStandardOutput $stdoutLog -RedirectStandardError $stderrLog -PassThru

    $ready = $false
    Write-Host "Waiting until Qwen finishes loading (up to 180 seconds)..."
    for ($i = 0; $i -lt 360; $i++) {
        Start-Sleep -Milliseconds 500
        if ($script:llamaProcess.HasExited) {
            throw "llama-server exited during startup. Check available memory and server output."
        }
        try {
            $health = Invoke-WebRequest -Uri "$backend/health" -Method Get -TimeoutSec 2
            if ($health.StatusCode -eq 200) {
                $ready = $true
                break
            }
        } catch {}
    }
    if (!$ready) { throw "Qwen did not finish loading within 180 seconds. Check available memory." }

    Write-Host ""
    Write-Host "READY: Qwen2.5 1.5B is running with one generation slot."
    Write-Host "The server processes one generation at a time."
    Write-Host "Additional requests wait until the current generation finishes."
    while (!$script:llamaProcess.HasExited) {
        Start-Sleep -Seconds 2
    }
    throw "Qwen process stopped."
}
catch {
    Write-Host ""
    Write-Host ("Chatly AI error: " + $_.Exception.Message) -ForegroundColor Red
    Read-Host "Press Enter to close"
}
finally {
    if ($null -ne $script:llamaProcess) {
        try {
            if (!$script:llamaProcess.HasExited) {
                $script:llamaProcess.Kill()
                $script:llamaProcess.WaitForExit()
            }
        } catch {}
    }
}
