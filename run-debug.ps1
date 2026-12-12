# Jalanin Handy dan catet kenapa dia keluar (kalau keluar).
Set-Location $PSScriptRoot
$env:RUST_BACKTRACE = "1"
$p = Start-Process .\src-tauri\target\release\handy.exe -ArgumentList "--debug" -PassThru `
    -RedirectStandardError handy-err.txt -RedirectStandardOutput handy-out.txt
$null = $p.Handle
if ($p.WaitForExit(20000)) { "KELUAR, exit code: $($p.ExitCode)" } else { "MASIH JALAN, PID $($p.Id)" }
"--- stderr"
Get-Content handy-err.txt -Tail 30
