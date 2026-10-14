import { spawn, type ChildProcess } from 'node:child_process';

/**
 * JANELA "ESCOLHER PASTA" do Windows, aberta no PC da transmissão (botões 📁 do painel/celular).
 * Cuidado que estava escondendo a janela: com windowsHide o Windows aplica o "escondido" na PRIMEIRA
 * janela que o programa mostra — a própria janela de escolher pasta nascia invisível (e ficava presa).
 * Agora o PowerShell esconde só o console dele (-WindowStyle Hidden) e a janela aparece na frente.
 * Uma de cada vez; sem resposta em 5 min, fecha sozinha.
 */
let open: ChildProcess | null = null;

export function pickFolder(title: string, start: string): Promise<{ ok: boolean; folder?: string; error?: string }> {
  if (open) return Promise.resolve({ ok: false, error: 'a janela de escolher pasta já está aberta no PC da transmissão' });
  const esc = (s: string) => s.replace(/'/g, "''");
  const ps = [
    '[Console]::OutputEncoding=[Text.Encoding]::UTF8',
    'Add-Type -AssemblyName System.Windows.Forms',
    '$f=New-Object System.Windows.Forms.FolderBrowserDialog',
    `$f.Description='${esc(title)}'`,
    `$f.SelectedPath='${esc(start)}'`,
    '$f.ShowNewFolderButton=$true',
    // dona invisível, mas "sempre na frente": a janela abre por cima do OBS e do navegador
    '$o=New-Object System.Windows.Forms.Form -Property @{TopMost=$true;ShowInTaskbar=$false;Width=1;Height=1;StartPosition=\"CenterScreen\";Opacity=0}',
    '$o.Show();$o.Activate()',
    "if($f.ShowDialog($o) -eq 'OK'){ $f.SelectedPath }",
    '$o.Close()',
  ].join('; ');
  return new Promise((resolve) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-STA', '-WindowStyle', 'Hidden', '-Command', ps], { windowsHide: false });
    open = p;
    let out = '';
    const t = setTimeout(() => { try { p.kill(); } catch { /* */ } }, 5 * 60_000);
    p.stdout?.on('data', (d) => (out += d));
    p.on('close', () => {
      clearTimeout(t);
      open = null;
      const folder = out.trim();
      resolve(folder ? { ok: true, folder } : { ok: false, error: '' });
    });
    p.on('error', (e) => { clearTimeout(t); open = null; resolve({ ok: false, error: e.message }); });
  });
}
