@echo off
setlocal
set "APP=%~dp0index.html"
set "URLP=%APP:\=/%"
set "BROWSER="
for %%P in ("%ProgramFiles%\Google\Chrome\Application\chrome.exe" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" "%LocalAppData%\Google\Chrome\Application\chrome.exe" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe") do if exist %%P if not defined BROWSER set "BROWSER=%%~P"
if not defined BROWSER (
  start "" "%APP%"
  exit /b
)
start "" "%BROWSER%" --app="file:///%URLP%" --window-size=1420,900
exit /b
