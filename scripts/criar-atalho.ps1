# Cria o atalho "Copa Aranãs" na área de trabalho (o Copa Aranas.bat chama isto sozinho na 1ª vez)
# -SeFaltar: só cria se ainda não existir
param([switch]$SeFaltar)
$root = Split-Path -Parent $PSScriptRoot
$desk = [Environment]::GetFolderPath('Desktop')
$lnk = Join-Path $desk 'Copa Aranãs.lnk'
if ($SeFaltar -and (Test-Path $lnk)) { exit 0 }
$sh = New-Object -ComObject WScript.Shell
$s = $sh.CreateShortcut($lnk)
$s.TargetPath = "$env:WINDIR\System32\cmd.exe"
$s.Arguments = '/c "' + (Join-Path $root 'Copa Aranas.bat') + '"'
$s.WorkingDirectory = $root
$s.IconLocation = (Join-Path $root 'scripts\copa-aranas.ico') + ',0'
$s.WindowStyle = 7   # minimizado (a janelinha preta não aparece)
$s.Description = 'Copa Aranãs — liga tudo e abre a lista Preparar o jogo'
$s.Save()
Write-Host "[ok] atalho criado: $lnk"
