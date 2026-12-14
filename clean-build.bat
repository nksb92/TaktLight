@echo off
setlocal
cd /d "%~dp0"

set "MODE=full"
if /i "%~1"=="--fast" set "MODE=fast"
if /i "%~1"=="--workspace" set "MODE=fast"
if /i "%~1"=="--help" goto :usage
if /i "%~1"=="-h" goto :usage

echo ==================================================
echo  TaktLight - Clean Build Artifacts (%MODE%)
echo ==================================================

powershell -NoProfile -Command "$p = 'target'; if (Test-Path $p) { $s = (Get-ChildItem $p -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum; Write-Host ('Current target\ size  : {0:N2} GB' -f ($s / 1GB)) } else { Write-Host 'Current target\ size  : 0.00 GB' }"

if "%MODE%"=="fast" (
    echo Cleaning workspace crates ^(keeping third-party Cargo deps cached^)...
    call cargo clean --workspace || goto :error
    for %%D in (
        "target\debug\build\taktlight-app"
        "target\debug\build\taktlight-engine"
        "target\debug\build\taktlight-mcp"
        "target\debug\build\taktlight-bench"
        "target\debug\incremental"
        "target\llvm-cov-target"
    ) do (
        if exist %%~D (
            echo Removing %%~D...
            rmdir /s /q %%~D || goto :error
        )
    )
) else (
    echo Running full cargo clean ^(removes target\^)...
    call cargo clean || goto :error
)

for %%D in ("dist" "coverage" "test-results") do (
    if exist %%~D (
        echo Removing %%~D\...
        rmdir /s /q %%~D || goto :error
    )
)

powershell -NoProfile -Command "$p = 'target'; if (Test-Path $p) { $s = (Get-ChildItem $p -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum; Write-Host ('Remaining target\ size: {0:N2} GB' -f ($s / 1GB)) } else { Write-Host 'Remaining target\ size: 0.00 GB' }"

echo.
echo ==================================================
echo  Clean complete! ^(node_modules\ preserved^)
echo ==================================================
exit /b 0

:usage
echo Usage: clean-build.bat [--fast ^| --help]
echo.
echo   ^(default^)  Full clean: removes target\, dist\, coverage\, and test-results\.
echo   --fast     Workspace-only clean: removes stale taktlight-* artifacts,
echo              incremental caches, and llvm-cov outputs while keeping
echo              third-party Cargo dependencies cached.
exit /b 0

:error
echo.
echo Clean failed with exit code %ERRORLEVEL%.
exit /b %ERRORLEVEL%
