# ==============================================================================
# AKSARA Local Print Bridge (Pure Windows PowerShell + SumatraPDF)
# Tidak membutuhkan Node.js atau Python di laptop admin gudang.
# ==============================================================================

$ErrorActionPreference = "Stop"

$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$configPath = Join-Path $scriptDir "config.json"

$port = 4789
$printerName = "EPSON LX-310 ESC/P"
$customSumatraPath = ""
$printSettings = "noscale"

if (Test-Path $configPath) {
    try {
        $cfg = Get-Content -Path $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($cfg.port) { $port = [int]$cfg.port }
        if ($cfg.printerName) { $printerName = [string]$cfg.printerName }
        if ($cfg.sumatraPath) { $customSumatraPath = [string]$cfg.sumatraPath }
        if ($cfg.printSettings) { $printSettings = [string]$cfg.printSettings }
    } catch {
        Write-Host "[WARN] Gagal membaca config.json, memakai setting default." -ForegroundColor Yellow
    }
}

function Find-SumatraPdf {
    param([string]$PreferredPath)
    $candidates = @()
    if (-not [string]::IsNullOrWhiteSpace($PreferredPath)) {
        $candidates += $PreferredPath
    }
    $candidates += @(
        (Join-Path $env:ProgramFiles "SumatraPDF\SumatraPDF.exe"),
        (Join-Path ${env:ProgramFiles(x86)} "SumatraPDF\SumatraPDF.exe"),
        (Join-Path $env:LOCALAPPDATA "SumatraPDF\SumatraPDF.exe"),
        "C:\SumatraPDF\SumatraPDF.exe"
    )
    foreach ($p in $candidates) {
        if (-not [string]::IsNullOrWhiteSpace($p) -and (Test-Path $p)) {
            return $p
        }
    }
    $cmd = Get-Command "SumatraPDF.exe" -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    return $null
}

$sumatraExe = Find-SumatraPdf -PreferredPath $customSumatraPath

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "  AKSARA PRINT BRIDGE - EPSON LX-310 (SumatraPDF)" -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "Endpoint : http://127.0.0.1:$port"
Write-Host "Printer  : $printerName"
if ($sumatraExe) {
    Write-Host "Sumatra  : $sumatraExe" -ForegroundColor Green
} else {
    Write-Host "Sumatra  : TIDAK DITEMUKAN! Pastikan SumatraPDF sudah terinstall." -ForegroundColor Red
}

try {
    $matchedPrinter = Get-Printer -Name $printerName -ErrorAction SilentlyContinue
    if ($matchedPrinter) {
        Write-Host "Status   : Printer terdeteksi di Windows ($($matchedPrinter.PrinterStatus))" -ForegroundColor Green
    } else {
        Write-Host "Status   : Printer '$printerName' belum ditemukan di daftar lokal (cek nama atau sharing printer)." -ForegroundColor Yellow
    }
} catch {
    # Abaikan jika cmdlet Get-Printer tidak tersedia
}

Write-Host ""
Write-Host "Biarkan jendela ini tetap terbuka selama jam kerja untuk cetak otomatis." -ForegroundColor Gray
Write-Host "Tekan Ctrl+C untuk menghentikan." -ForegroundColor Gray
Write-Host ""

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://127.0.0.1:$port/")
$listener.Prefixes.Add("http://localhost:$port/")

try {
    $listener.Start()
} catch {
    Write-Host "[ERROR] Gagal membuka port $port. Kemungkinan bridge sudah berjalan di jendela lain." -ForegroundColor Red
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}

function Send-JsonResponse {
    param(
        $Response,
        [int]$StatusCode,
        [object]$Payload
    )
    $Response.StatusCode = $StatusCode
    $Response.ContentType = "application/json; charset=utf-8"
    $Response.Headers["Access-Control-Allow-Origin"] = "*"
    $Response.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
    $Response.Headers["Access-Control-Allow-Headers"] = "Content-Type"
    $Response.Headers["Access-Control-Allow-Private-Network"] = "true"

    $json = $Payload | ConvertTo-Json -Depth 5 -Compress
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
    $Response.ContentLength64 = $bytes.Length
    $Response.OutputStream.Write($bytes, 0, $bytes.Length)
    $Response.OutputStream.Close()
}

while ($listener.IsListening) {
    try {
        $context = $listener.GetContext()
        $req = $context.Request
        $res = $context.Response
        $path = $req.Url.AbsolutePath.ToLowerInvariant()

        if ($req.HttpMethod -eq "OPTIONS") {
            $res.StatusCode = 204
            $res.Headers["Access-Control-Allow-Origin"] = "*"
            $res.Headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS"
            $res.Headers["Access-Control-Allow-Headers"] = "Content-Type"
            $res.Headers["Access-Control-Allow-Private-Network"] = "true"
            $res.OutputStream.Close()
            continue
        }

        if ($req.HttpMethod -eq "GET" -and $path -eq "/health") {
            $sumatraExe = Find-SumatraPdf -PreferredPath $customSumatraPath
            Send-JsonResponse -Response $res -StatusCode 200 -Payload @{
                ok = ($null -ne $sumatraExe)
                printerName = $printerName
                sumatraFound = ($null -ne $sumatraExe)
                sumatraPath = $sumatraExe
            }
            continue
        }

        if ($req.HttpMethod -eq "POST" -and $path -eq "/print") {
            $reader = New-Object System.IO.StreamReader($req.InputStream, [System.Text.Encoding]::UTF8)
            $bodyRaw = $reader.ReadToEnd()
            $reader.Close()

            $data = $bodyRaw | ConvertFrom-Json
            if (-not $data.pdfBase64) {
                Send-JsonResponse -Response $res -StatusCode 400 -Payload @{
                    success = $false
                    error = "Payload pdfBase64 kosong."
                }
                continue
            }

            $sumatraExe = Find-SumatraPdf -PreferredPath $customSumatraPath
            if (-not $sumatraExe) {
                Send-JsonResponse -Response $res -StatusCode 500 -Payload @{
                    success = $false
                    error = "SumatraPDF.exe tidak ditemukan di PC ini."
                }
                continue
            }

            $targetPrinter = $printerName
            if ($data.printerName -and -not [string]::IsNullOrWhiteSpace([string]$data.printerName)) {
                $targetPrinter = [string]$data.printerName
            }

            $safeName = "surat_jalan_" + ([DateTime]::Now.ToString("yyyyMMdd_HHmmss_fff")) + ".pdf"
            $tempPdf = Join-Path $env:TEMP $safeName

            try {
                $pdfBytes = [Convert]::FromBase64String([string]$data.pdfBase64)
                [System.IO.File]::WriteAllBytes($tempPdf, $pdfBytes)

                $argList = @(
                    "-print-to", "`"$targetPrinter`"",
                    "-print-settings", "`"$printSettings`"",
                    "-silent",
                    "`"$tempPdf`""
                )

                Write-Host "[$([DateTime]::Now.ToString('HH:mm:ss'))] Mencetak $($data.fileName) -> $targetPrinter ..." -ForegroundColor White
                $proc = Start-Process -FilePath $sumatraExe -ArgumentList $argList -Wait -PassThru -WindowStyle Hidden

                if ($proc.ExitCode -ne 0) {
                    throw "SumatraPDF exited with code $($proc.ExitCode)"
                }

                Write-Host "[$([DateTime]::Now.ToString('HH:mm:ss'))] OK terkirim ke antrian printer." -ForegroundColor Green
                Send-JsonResponse -Response $res -StatusCode 200 -Payload @{
                    success = $true
                    printerName = $targetPrinter
                }
            } finally {
                if (Test-Path $tempPdf) {
                    Remove-Item -Path $tempPdf -Force -ErrorAction SilentlyContinue
                }
            }
            continue
        }

        Send-JsonResponse -Response $res -StatusCode 404 -Payload @{
            success = $false
            error = "Endpoint tidak ditemukan."
        }
    } catch {
        Write-Host "[ERROR] $($_.Exception.Message)" -ForegroundColor Red
        try {
            Send-JsonResponse -Response $res -StatusCode 500 -Payload @{
                success = $false
                error = $_.Exception.Message
            }
        } catch {
            # Abaikan jika koneksi client sudah terputus
        }
    }
}
