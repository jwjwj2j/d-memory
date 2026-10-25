@echo off
call "E:\Microsoft Visual Studio\18\BuildTools\VC\Auxiliary\Build\vcvars64.bat" >nul
npx tauri build --bundles nsis
