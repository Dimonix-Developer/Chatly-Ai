$ErrorActionPreference = "Stop"
$base = "C:\ChatlyAI"
$llamaDir = Join-Path $base "llama-b13007-bin-win-cpu-x64"
$exe = Join-Path $llamaDir "llama-server.exe"
$models = @{
    qwen = Join-Path $base "qwen2.5-0.5b-instruct-q4_k_m.gguf"
    tinyllama = Join-Path $base "tinyllama-1.1b-chat-v1.0.Q4_4_K_M.gguf"
}
$script:llamaProcess = $null
$script:activeModel = ""
$backend = "http://127.0.0.1:8081"
$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://+:8080/")
try {
    if (!(Test-Path $exe)) { throw "Не найден исполняемый файл llama-server." }
    foreach ($key in $models.Keys) {
        if (!(Test-Path $models[$key])) { throw "Не найдена одна из файлов моделей: $key" }
    }
    $listener.Start()
    Write-Host "Chatly AI model switcher is running on port 8080."
    Write-Host "Choose Qwen or TinyLlama on the Chatly AI website."
    while ($listener.IsListening) {
        $ctx = $listener.GetContext()
        $req = $ctx.Request
        $res = $ctx.Response
        $res.Headers.Add("Access-Control-Allow-Origin", "*")
        $res.Headers.Add("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        $res.Headers.Add("Access-Control-Allow-Headers", "Content-Type, Authorization")
        $res.Headers.Add("Cache-Control", "no-store")
        try {
            if ($req.HttpMethod -eq "OPTIONS") {
                $res.StatusCode = 204
            }
            elseif ($req.HttpMethod -eq "GET" -and $req.Url.AbsolutePath -eq "/v1/models") {
                $payload = @{
                    data = @(
                        @{ id = "qwen"; object = "model" },
                        @{ id = "tinyllama"; object = "model" }
                    )
                } | ConvertTo-Json -Depth 8 -Compress
                $bytes = [Text.Encoding]::UTF8.GetBytes($payload)
                $res.ContentType = "application/json; charset=utf-8"
                $res.OutputStream.Write($bytes, 0, $bytes.Length)
            }
            elseif ($req.HttpMethod -eq "POST" -and $req.Url.AbsolutePath -eq "/v1/chat/completions") {
                $reader = New-Object IO.StreamReader($req.InputStream, $req.ContentEncoding)
                $bodyText = $reader.ReadToEnd()
                $reader.Dispose()
                $body = $bodyText | ConvertFrom-Json
                $chosen = [string]$body.model
                if (!$models.ContainsKey($chosen)) { $chosen = "qwen" }
                if ($script:activeModel -ne $chosen -or $null -eq $script:llamaProcess -or $script:llamaProcess.HasExited) {
                    if ($null -ne $script:llamaProcess -and !$script:llamaProcess.HasExited) {
                        $script:llamaProcess.Kill()
                        $script:llamaProcess.WaitForExit()
                    }
                    $modelPath = $models[$chosen]
                    $args = @("-m", ('"' + $modelPath + '"'), "--host", "127.0.0.1", "--port", "8081", "-c", "1024", "--threads", "2")
                    $script:llamaProcess = Start-Process -FilePath $exe -ArgumentList $args -WorkingDirectory $llamaDir -WindowStyle Hidden -PassThru
                    $script:activeModel = $chosen
                    $ready = $false
                    for ($i = 0; $i -lt 60; $i++) {
                        Start-Sleep -Milliseconds 500
                        if ($script:llamaProcess.HasExited) { throw "llama-server завершился с ошибкой при запуске модели." }
                        try {
                            $null = Invoke-RestMethod -Uri "$backend/v1/models" -Method Get -TimeoutSec 2
                            $ready = $true
                            break
                        } catch {}
                    }
                    if (!$ready) { throw "Модель не успела запуститься. Проверь память компьютера." }
                }
                $answer = Invoke-RestMethod -Uri "$backend/v1/chat/completions" -Method Post -Body $bodyText -ContentType "application/json; charset=utf-8" -TimeoutSec 300
                $payload = $answer | ConvertTo-Json -Depth 100 -Compress
                $bytes = [Text.Encoding]::UTF8.GetBytes($payload)
                $res.ContentType = "application/json; charset=utf-8"
                $res.OutputStream.Write($bytes, 0, $bytes.Length)
            }
            else {
                $res.StatusCode = 404
                $payload = '{"error":"Not found"}'
                $bytes = [Text.Encoding]::UTF8.GetBytes($payload)
                $res.ContentType = "application/json; charset=utf-8"
                $res.OutputStream.Write($bytes, 0, $bytes.Length)
            }
        }
        catch {
            $res.StatusCode = 502
            $safe = $_.Exception.Message.Replace('"', "'")
            $payload = '{"error":"' + $safe + '"}'
            $bytes = [Text.Encoding]::UTF8.GetBytes($payload)
            $res.ContentType = "application/json; charset=utf-8"
            $res.OutputStream.Write($bytes, 0, $bytes.Length)
            Write-Host ("Ошибка: " + $_.Exception.Message)
        }
        finally {
            $res.Close()
        }
    }
}
finally {
    if ($listener.IsListening) { $listener.Stop() }
    $listener.Close()
    if ($null -ne $script:llamaProcess -and !$script:llamaProcess.HasExited) {
        $script:llamaProcess.Kill()
        $script:llamaProcess.WaitForExit()
    }
}
